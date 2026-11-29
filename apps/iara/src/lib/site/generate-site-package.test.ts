import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockSaveGeneratedSitePackage = vi.fn()
const mockSaveGeneratedSitePackageIfAbsent = vi.fn()
vi.mock('@/lib/firebase/site-package-admin', () => ({
  saveGeneratedSitePackage: (...args: unknown[]) => mockSaveGeneratedSitePackage(...args),
  saveGeneratedSitePackageIfAbsent: (...args: unknown[]) => mockSaveGeneratedSitePackageIfAbsent(...args),
}))

const mockCallGenAI = vi.fn()
const mockCreateTranscriptionFile = vi.fn()
const mockCleanupTranscriptionFile = vi.fn()
vi.mock('@/lib/llm/client', () => ({
  callGenAI: (...args: unknown[]) => mockCallGenAI(...args),
  createTranscriptionFile: (...args: unknown[]) => mockCreateTranscriptionFile(...args),
  cleanupTranscriptionFile: (...args: unknown[]) => mockCleanupTranscriptionFile(...args),
}))

const mockEnqueue = vi.fn((fn: () => Promise<unknown>) => fn())
vi.mock('@/lib/llm/queue', () => ({
  llmQueue: { enqueue: (fn: () => Promise<unknown>) => mockEnqueue(fn) },
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { LLMError } from '@/lib/llm/errors'
import type { Podcast } from '@/types/podcast'
import type { Video } from '@/types/video'

import { prepareSitePackageGeneration } from './generate-site-package'

const SRT = '1\n00:00:01,000 --> 00:00:05,000\nOlá\n'

const episode = {
  id: 'video-1',
  title: 'Episódio sobre IA',
  description: 'Discussão sobre IA generativa',
  videoType: 'episode',
  duration: 3600,
  transcriptionSRT: SRT,
  guests: [{ name: 'Ana', role: 'CTO', company: 'Acme' }],
} as unknown as Video

const podcast = {
  id: 'pptnc',
  personas: { writer: { role: 'Redator', objective: 'Escrever', resume: 'Experiente' } },
  prompts: {
    site: {
      site_package: { description: 'Escreva o texto de {{video.title}}', expectedOutput: 'summary, keyPoints, guestsText' },
    },
  },
  llmConfig: { textModel: 'gemini-2.5-flash', provider: 'gemini' },
} as unknown as Podcast

const llmData = {
  summary: 'Resumo do episódio.',
  keyPoints: ['00:01:00', '00:10:00', '00:20:00', '00:30:00', '00:40:00'].map((time, i) => ({
    time,
    text: `Ponto ${i + 1}`,
  })),
  guestsText: 'Ana é CTO da Acme.',
}
const content = {
  summary: 'Resumo do episódio.',
  keyPoints: [60, 600, 1200, 1800, 2400].map((time, i) => ({ time, text: `Ponto ${i + 1}` })),
  guestsText: 'Ana é CTO da Acme.',
}
const usage = { promptTokens: 10, completionTokens: 20, totalTokens: 30 }

function prepare(video: Video = episode, pod: Podcast = podcast, debugComponent?: string) {
  return prepareSitePackageGeneration(video, pod, { podcastId: 'pptnc', debugComponent })
}

function prepared() {
  const preparation = prepare()
  if (!preparation.ok) throw new Error('preparation should be ok')
  return preparation
}

describe('prepareSitePackageGeneration', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockCreateTranscriptionFile.mockResolvedValue('/tmp/srt.txt')
    mockCleanupTranscriptionFile.mockResolvedValue(undefined)
    mockCallGenAI.mockResolvedValue({ data: llmData, usage })
    mockSaveGeneratedSitePackage.mockResolvedValue({ previousStatus: 'reviewed' })
    mockSaveGeneratedSitePackageIfAbsent.mockResolvedValue({ saved: true })
  })

  describe('pré-requisitos (sem chamar o LLM)', () => {
    it.each([
      ['corte', { ...episode, videoType: 'cut' }, podcast, 'INVALID_VIDEO_TYPE'],
      ['sem SRT', { ...episode, transcriptionSRT: undefined }, podcast, 'MISSING_TRANSCRIPTION'],
      ['SRT em branco', { ...episode, transcriptionSRT: '  ' }, podcast, 'MISSING_TRANSCRIPTION'],
      ['sem duração', { ...episode, duration: 0 }, podcast, 'MISSING_DURATION'],
      ['sem prompt', episode, { ...podcast, prompts: {} }, 'MISSING_PROMPT'],
    ])('%s → %s', (_label, video, pod, code) => {
      const preparation = prepare(video as Video, pod as Podcast)
      expect(preparation).toMatchObject({ ok: false, code })
      expect(mockCallGenAI).not.toHaveBeenCalled()
    })

    it('mensagem "Episódio sem transcrição"', () => {
      expect(prepare({ ...episode, transcriptionSRT: undefined } as Video)).toEqual({
        ok: false,
        code: 'MISSING_TRANSCRIPTION',
        message: 'Episódio sem transcrição',
      })
    })
  })

  it('chama o LLM pela fila, com o SRT anexado, prompt interpolado, llmConfig e temperatura 0,3', async () => {
    await prepared().generate({ save: 'none' })

    expect(mockEnqueue).toHaveBeenCalledTimes(1)
    expect(mockCreateTranscriptionFile).toHaveBeenCalledWith(SRT, 'site-package')
    const [systemPrompt, userPrompt, , attachment, debugContext, model, provider, , temperature] =
      mockCallGenAI.mock.calls[0]
    expect(systemPrompt).toContain('Seu papel: Redator')
    expect(systemPrompt).toContain('Escreva o texto de Episódio sobre IA')
    expect(userPrompt).toContain('**Duração:** 01:00:00')
    expect(attachment).toBe('/tmp/srt.txt')
    expect(debugContext).toBeUndefined()
    expect(model).toBe('gemini-2.5-flash')
    expect(provider).toBe('gemini')
    expect(temperature).toBe(0.3)
    expect(mockCleanupTranscriptionFile).toHaveBeenCalledWith('/tmp/srt.txt')
  })

  it('usa o componente de depuração informado', async () => {
    const preparation = prepare(episode, { ...podcast, features: { llmDebugMode: true } } as Podcast, 'site-package/batch')
    if (!preparation.ok) throw new Error('should be ok')
    await preparation.generate({ save: 'none' })
    expect(mockCallGenAI.mock.calls[0][4]).toEqual({
      component: 'site-package/batch',
      videoId: 'video-1',
      videoType: 'episode',
      podcastId: 'pptnc',
    })
  })

  it("modo 'none': devolve o conteúdo e não grava", async () => {
    const result = await prepared().generate({ save: 'none' })
    expect(result).toEqual({ saved: false, reason: 'NOT_PERSISTED', content, usage })
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
    expect(mockSaveGeneratedSitePackageIfAbsent).not.toHaveBeenCalled()
  })

  it("modo 'overwrite': sobrescreve e devolve o estado anterior", async () => {
    const result = await prepared().generate({ save: 'overwrite' })
    expect(mockSaveGeneratedSitePackage).toHaveBeenCalledWith('video-1', content)
    expect(result).toEqual({ saved: true, content, usage, previousStatus: 'reviewed' })
  })

  it("modo 'if-absent': grava só se não há pacote", async () => {
    const result = await prepared().generate({ save: 'if-absent' })
    expect(mockSaveGeneratedSitePackageIfAbsent).toHaveBeenCalledWith('video-1', content)
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
    expect(result).toEqual({ saved: true, content, usage, previousStatus: null })
  })

  it("modo 'if-absent' com pacote já existente: não sobrescreve", async () => {
    mockSaveGeneratedSitePackageIfAbsent.mockResolvedValue({ saved: false })
    const result = await prepared().generate({ save: 'if-absent' })
    expect(result).toEqual({ saved: false, reason: 'ALREADY_HAS_PACKAGE', content, usage })
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  it('saída fora das regras vira INVALID_RESPONSE e nada é gravado', async () => {
    mockCallGenAI.mockResolvedValue({ data: { ...llmData, keyPoints: llmData.keyPoints.slice(0, 3) }, usage })
    const error = await prepared().generate({ save: 'if-absent' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LLMError)
    expect((error as LLMError).code).toBe('INVALID_RESPONSE')
    expect((error as LLMError).message).toContain('pontos principais')
    // A chamada foi paga: tokens e custo seguem no erro.
    expect((error as LLMError).failedCall?.usage).toEqual(usage)
    expect((error as LLMError).failedCall?.estimatedCostUsd).toBeGreaterThan(0)
    expect(mockSaveGeneratedSitePackageIfAbsent).not.toHaveBeenCalled()
    expect(mockCleanupTranscriptionFile).toHaveBeenCalled()
  })

  it('erro do provedor propaga e o anexo é removido', async () => {
    mockCallGenAI.mockRejectedValue(new LLMError('RATE_LIMIT', 'Limite', true))
    await expect(prepared().generate({ save: 'overwrite' })).rejects.toMatchObject({ code: 'RATE_LIMIT' })
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
    expect(mockCleanupTranscriptionFile).toHaveBeenCalledWith('/tmp/srt.txt')
  })
})
