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

import { finalizeSitePackageResponse, prepareSitePackageGeneration } from './generate-site-package'

const SRT = '1\n00:00:01,000 --> 00:00:05,000\nOlá do SRT\n'
const TXT = 'Olá do TXT,\ncom quebra\n\n  e espaços.'
/** O texto do site recebe a transcrição em texto puro, sem tempos (decisão de 30/11). */
const PLAIN = 'Olá do TXT, com quebra e espaços.'

const episode = {
  id: 'video-1',
  title: 'Episódio sobre IA',
  description: 'Discussão sobre IA generativa',
  videoType: 'episode',
  duration: 3600,
  transcriptionSRT: SRT,
  transcriptionTXT: TXT,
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
  keyPoints: [1, 2, 3, 4, 5].map((i) => ` Ponto ${i} `),
  guestsText: 'Ana é CTO da Acme.',
}
const content = {
  summary: 'Resumo do episódio.',
  keyPoints: [1, 2, 3, 4, 5].map((i) => `Ponto ${i}`),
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
      ['sem TXT e sem SRT', { ...episode, transcriptionTXT: undefined, transcriptionSRT: undefined }, podcast, 'MISSING_TRANSCRIPTION'],
      ['TXT e SRT em branco', { ...episode, transcriptionTXT: ' \n ', transcriptionSRT: '  ' }, podcast, 'MISSING_TRANSCRIPTION'],
      ['sem prompt', episode, { ...podcast, prompts: {} }, 'MISSING_PROMPT'],
    ])('%s → %s', (_label, video, pod, code) => {
      const preparation = prepare(video as Video, pod as Podcast)
      expect(preparation).toMatchObject({ ok: false, code })
      expect(mockCallGenAI).not.toHaveBeenCalled()
    })

    it('mensagem "Episódio sem transcrição"', () => {
      expect(prepare({ ...episode, transcriptionTXT: '', transcriptionSRT: undefined } as Video)).toEqual({
        ok: false,
        code: 'MISSING_TRANSCRIPTION',
        message: 'Episódio sem transcrição',
      })
    })
  })

  it('chama o LLM pela fila, com a transcrição em texto puro anexada, prompt interpolado, llmConfig e temperatura 0,3', async () => {
    await prepared().generate({ save: 'none' })

    expect(mockEnqueue).toHaveBeenCalledTimes(1)
    // 30/11: texto puro (TXT normalizado), sem marcações de tempo (só no texto do site).
    expect(mockCreateTranscriptionFile).toHaveBeenCalledWith(PLAIN, 'site-package')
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

describe('lote assíncrono: request e finalize (story 33.7, 30/11)', () => {
  const claudePodcast = { ...podcast, llmConfig: { provider: 'claude' } } as unknown as Podcast

  beforeEach(() => {
    vi.clearAllMocks()
    delete process.env.LLM_PROVIDER_OVERRIDE
    mockSaveGeneratedSitePackageIfAbsent.mockResolvedValue({ saved: true })
  })

  function preparedFor(pod: Podcast) {
    const preparation = prepare(episode, pod)
    if (!preparation.ok) throw new Error('preparation should be ok')
    return preparation
  }

  it('request traz o mesmo pedido que o generate passaria ao callGenAI', async () => {
    mockCreateTranscriptionFile.mockResolvedValue('/tmp/srt.txt')
    mockCallGenAI.mockResolvedValue({ data: llmData, usage })
    const preparation = preparedFor(podcast)
    await preparation.generate({ save: 'none' })
    const [systemPrompt, userPrompt, , , , model, provider, , temperature] = mockCallGenAI.mock.calls[0]

    expect(preparation.request).toEqual({
      systemPrompt,
      userPrompt,
      attachment: { mimeType: 'text/plain', content: PLAIN },
      provider,
      model,
      temperature,
    })
    // O transcrito vai no anexo, não no texto do usuário.
    expect(preparation.request.userPrompt).not.toContain('00:00:01,000')
  })

  it('claude sem textModel resolve o modelo padrão do provider (como o callGenAI)', () => {
    const { request } = preparedFor(claudePodcast)
    expect(request.provider).toBe('claude')
    expect(request.model).toBe('claude-sonnet-5-5')
  })

  it('LLM_PROVIDER_OVERRIDE vence a configuração do podcast (como o factory)', () => {
    process.env.LLM_PROVIDER_OVERRIDE = 'claude'
    try {
      expect(preparedFor({ ...podcast, llmConfig: {} } as unknown as Podcast).request.provider).toBe('claude')
    } finally {
      delete process.env.LLM_PROVIDER_OVERRIDE
    }
  })

  it('finalize com texto cru: mesmo parse de JSON (tolerante a cerca de código) e gravação if-absent', async () => {
    const text = '```json\n' + JSON.stringify(llmData) + '\n```'
    const result = await preparedFor(claudePodcast).finalize({ text }, usage, { save: 'if-absent' })
    expect(result).toEqual({ saved: true, content, usage, previousStatus: null })
    expect(mockSaveGeneratedSitePackageIfAbsent).toHaveBeenCalledWith('video-1', content)
    expect(mockCallGenAI).not.toHaveBeenCalled()
  })

  it("finalize modo 'none' não grava", async () => {
    const result = await preparedFor(claudePodcast).finalize({ text: JSON.stringify(llmData) }, usage, { save: 'none' })
    expect(result).toEqual({ saved: false, reason: 'NOT_PERSISTED', content, usage })
    expect(mockSaveGeneratedSitePackageIfAbsent).not.toHaveBeenCalled()
  })

  it("finalize 'if-absent' com pacote já existente: não sobrescreve (coletar duas vezes é seguro)", async () => {
    mockSaveGeneratedSitePackageIfAbsent.mockResolvedValue({ saved: false })
    const result = await preparedFor(claudePodcast).finalize({ data: llmData }, usage, { save: 'if-absent' })
    expect(result).toEqual({ saved: false, reason: 'ALREADY_HAS_PACKAGE', content, usage })
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  it('texto que não é JSON vira PARSE_ERROR com o custo e nada é gravado', async () => {
    const error = await preparedFor(claudePodcast)
      .finalize({ text: 'não é json' }, usage, { save: 'if-absent' })
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(LLMError)
    expect((error as LLMError).code).toBe('PARSE_ERROR')
    expect((error as LLMError).failedCall?.response).toBe('não é json')
    expect((error as LLMError).failedCall?.usage).toEqual(usage)
    expect(mockSaveGeneratedSitePackageIfAbsent).not.toHaveBeenCalled()
  })

  it('INVALID_RESPONSE leva o custo com o fator do lote (50%)', async () => {
    const bad = JSON.stringify({ ...llmData, keyPoints: llmData.keyPoints.slice(0, 3) })
    const bigUsage = { promptTokens: 100_000, completionTokens: 20_000, totalTokens: 120_000 }
    const full = (await preparedFor(claudePodcast)
      .finalize({ text: bad }, bigUsage, { save: 'none' })
      .catch((e: unknown) => e)) as LLMError
    const half = (await preparedFor(claudePodcast)
      .finalize({ text: bad }, bigUsage, { save: 'none', costFactor: 0.5 })
      .catch((e: unknown) => e)) as LLMError
    expect(full.code).toBe('INVALID_RESPONSE')
    expect(half.code).toBe('INVALID_RESPONSE')
    expect(full.failedCall?.estimatedCostUsd).toBeGreaterThan(0)
    expect(half.failedCall?.estimatedCostUsd).toBeCloseTo((full.failedCall?.estimatedCostUsd ?? 0) / 2, 10)
  })

  it('sem TXT: o texto puro sai do SRT, sem índices nem tempos', () => {
    const preparation = prepare({ ...episode, transcriptionTXT: '  ' } as Video, claudePodcast)
    if (!preparation.ok) throw new Error('should be ok')
    expect(preparation.request.attachment).toEqual({ mimeType: 'text/plain', content: 'Olá do SRT' })
  })

  it('sem duração: gera assim mesmo (a duração não é mais pré-requisito) e o prompt não traz a linha da duração', () => {
    const preparation = prepare({ ...episode, duration: 0 } as Video, claudePodcast)
    if (!preparation.ok) throw new Error('should be ok')
    expect(preparation.request.userPrompt).not.toContain('**Duração:**')
  })

  it('finalizeSitePackageResponse depende só de id e modelo do custo (sem prompt nem transcrição)', async () => {
    const result = await finalizeSitePackageResponse(
      { videoId: 'video-9', costModel: 'claude-sonnet-5-5' },
      { text: JSON.stringify(llmData) },
      usage,
      { save: 'if-absent' }
    )
    expect(result).toEqual({ saved: true, content, usage, previousStatus: null })
    expect(mockSaveGeneratedSitePackageIfAbsent).toHaveBeenCalledWith('video-9', content)
  })

  it('finalizeSitePackageResponse: ponto de 200 caracteres é aceito e gravado como Rascunho (30/11/2026)', async () => {
    const long = 'x'.repeat(200)
    const result = await finalizeSitePackageResponse(
      { videoId: 'video-9', costModel: 'claude-sonnet-5-5' },
      { data: { ...llmData, keyPoints: [...llmData.keyPoints.slice(0, 4), long] } },
      usage,
      { save: 'if-absent', costFactor: 0.5 }
    )
    const expected = { ...content, keyPoints: [...content.keyPoints.slice(0, 4), long] }
    expect(result).toEqual({ saved: true, content: expected, usage, previousStatus: null })
    expect(mockSaveGeneratedSitePackageIfAbsent).toHaveBeenCalledWith('video-9', expected)
  })
})
