import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// --- Mocks ---

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

const mockGetVideoAdmin = vi.fn()
const mockGetPodcastAdmin = vi.fn()
vi.mock('@/lib/firebase/videos-admin', () => ({
  getVideoAdmin: (...args: unknown[]) => mockGetVideoAdmin(...args),
}))
vi.mock('@/lib/firebase/podcasts-admin', () => ({
  getPodcastAdmin: (...args: unknown[]) => mockGetPodcastAdmin(...args),
}))

vi.mock('@/lib/firebase/config', () => ({
  PODCAST_ID: 'pptnc',
}))

const mockSaveGeneratedSitePackage = vi.fn()
const mockSaveGeneratedSitePackageIfAbsent = vi.fn()
vi.mock('@/lib/firebase/site-package-admin', () => ({
  saveGeneratedSitePackage: (...args: unknown[]) => mockSaveGeneratedSitePackage(...args),
  saveGeneratedSitePackageIfAbsent: (...args: unknown[]) => mockSaveGeneratedSitePackageIfAbsent(...args),
}))

const mockCreateJob = vi.fn()
const mockUpdateJob = vi.fn()
vi.mock('@/lib/firebase/jobs-admin', () => ({
  createJob: (...args: unknown[]) => mockCreateJob(...args),
  updateJob: (...args: unknown[]) => mockUpdateJob(...args),
}))

const mockCallGenAI = vi.fn()
const mockCreateTranscriptionFile = vi.fn()
const mockCleanupTranscriptionFile = vi.fn()
vi.mock('@/lib/llm/client', () => ({
  callGenAI: (...args: unknown[]) => mockCallGenAI(...args),
  createTranscriptionFile: (...args: unknown[]) => mockCreateTranscriptionFile(...args),
  cleanupTranscriptionFile: (...args: unknown[]) => mockCleanupTranscriptionFile(...args),
}))

// Registra o modo de gravação pedido pela rota, sem mudar a geração real.
const mockGenerateSaveModes: string[] = []
vi.mock('@/lib/site/generate-site-package', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/site/generate-site-package')>()
  return {
    ...actual,
    prepareSitePackageGeneration: (...args: Parameters<typeof actual.prepareSitePackageGeneration>) => {
      const preparation = actual.prepareSitePackageGeneration(...args)
      if (!preparation.ok) return preparation
      return {
        ...preparation,
        generate: (options: { save: 'overwrite' | 'if-absent' | 'none' }) => {
          mockGenerateSaveModes.push(options.save)
          return preparation.generate(options)
        },
      }
    },
  }
})

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => mockNotifySite(...args),
}))

vi.mock('@/lib/llm/queue', () => ({
  llmQueue: {
    enqueue: (fn: () => Promise<unknown>) => fn(),
  },
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { LLMError } from '@/lib/llm/errors'

import { POST } from './route'

// --- Fixtures ---

const validSession = {
  user: { id: 'user-1', name: 'Test', email: 'test@test.com', role: 'admin' },
  expires: new Date(Date.now() + 86400000).toISOString(),
} as Session

function createContext(videoId = 'video-1') {
  return { params: Promise.resolve({ videoId }) }
}

function createRequest(query = '') {
  return new Request(`http://localhost/api/videos/video-1/site-package/generate${query}`, {
    method: 'POST',
  })
}

const SRT = '1\n00:00:01,000 --> 00:00:05,000\nOlá\n'

const validEpisode = {
  id: 'video-1',
  title: 'Episódio sobre IA',
  description: 'Discussão sobre IA generativa',
  videoType: 'episode',
  duration: 3600,
  transcriptionSRT: SRT,
  transcriptionTXT: 'Olá',
  guests: [{ name: 'Ana', role: 'CTO', company: 'Acme' }],
}

const validPodcast = {
  id: 'pptnc',
  personas: {
    writer: { role: 'Redator', objective: 'Escrever', resume: 'Experiente' },
  },
  prompts: {
    site: {
      site_package: { description: 'Escreva o texto de {{video.title}}', expectedOutput: 'summary, keyPoints, guestsText' },
    },
  },
  llmConfig: { textModel: 'gemini-2.5-flash', provider: 'gemini' },
}

const llmData = {
  summary: 'Resumo do episódio.',
  keyPoints: ['00:01:00', '00:10:00', '00:20:00', '00:30:00', '00:40:00'].map((time, i) => ({
    time,
    text: `Ponto ${i + 1}`,
  })),
  guestsText: 'Ana é CTO da Acme.',
}

const usage = { promptTokens: 10, completionTokens: 20, totalTokens: 30 }

async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('POST /api/videos/[videoId]/site-package/generate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockGenerateSaveModes.length = 0
    mockAuthFn.mockResolvedValue(validSession)
    mockGetVideoAdmin.mockResolvedValue(validEpisode)
    mockGetPodcastAdmin.mockResolvedValue(validPodcast)
    mockCreateTranscriptionFile.mockResolvedValue('/tmp/srt.txt')
    mockCleanupTranscriptionFile.mockResolvedValue(undefined)
    mockCallGenAI.mockResolvedValue({ data: llmData, usage })
    mockSaveGeneratedSitePackage.mockResolvedValue({ previousStatus: 'draft' })
    mockNotifySite.mockResolvedValue({ ok: true })
    mockCreateJob.mockResolvedValue('job-1')
    mockUpdateJob.mockResolvedValue(undefined)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(401)
  })

  it('returns 404 when video not found', async () => {
    mockGetVideoAdmin.mockResolvedValue(null)
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(404)
  })

  it('returns 400 INVALID_VIDEO_TYPE for non-episode', async () => {
    mockGetVideoAdmin.mockResolvedValue({ ...validEpisode, videoType: 'cut' })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('INVALID_VIDEO_TYPE')
  })

  it('returns 400 "episódio sem transcrição" without SRT and saves nothing', async () => {
    mockGetVideoAdmin.mockResolvedValue({ ...validEpisode, transcriptionSRT: undefined })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('MISSING_TRANSCRIPTION')
    expect(body.error.message).toBe('Episódio sem transcrição')
    expect(mockCallGenAI).not.toHaveBeenCalled()
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  it.each([
    ['ausente', undefined],
    ['zero', 0],
  ])('returns 400 MISSING_DURATION when duration is %s and saves nothing', async (_label, duration) => {
    mockGetVideoAdmin.mockResolvedValue({ ...validEpisode, duration })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('MISSING_DURATION')
    expect(body.error.message).toBe('Episódio sem duração')
    expect(mockCallGenAI).not.toHaveBeenCalled()
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  it('returns 400 MISSING_DURATION in async mode without creating a job', async () => {
    mockGetVideoAdmin.mockResolvedValue({ ...validEpisode, duration: 0 })
    const res = await POST(createRequest('?mode=async'), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('MISSING_DURATION')
    expect(mockCreateJob).not.toHaveBeenCalled()
    expect(mockCallGenAI).not.toHaveBeenCalled()
  })

  it.each([
    ['ausente', { ...validPodcast, prompts: {} }],
    ['vazio', { ...validPodcast, prompts: { site: { site_package: { description: '', expectedOutput: '' } } } }],
    ['sem expectedOutput', { ...validPodcast, prompts: { site: { site_package: { description: 'x', expectedOutput: '' } } } }],
  ])('returns 400 MISSING_PROMPT when prompt is %s and saves nothing', async (_label, podcast) => {
    mockGetPodcastAdmin.mockResolvedValue(podcast)
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('MISSING_PROMPT')
    expect(mockCallGenAI).not.toHaveBeenCalled()
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  it('generates, converts times to seconds and saves as draft (sync)', async () => {
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.data.keyPoints.map((p: { time: number }) => p.time)).toEqual([60, 600, 1200, 1800, 2400])

    expect(mockSaveGeneratedSitePackage).toHaveBeenCalledWith('video-1', {
      summary: 'Resumo do episódio.',
      keyPoints: [60, 600, 1200, 1800, 2400].map((time, i) => ({ time, text: `Ponto ${i + 1}` })),
      guestsText: 'Ana é CTO da Acme.',
    })
    expect(mockCleanupTranscriptionFile).toHaveBeenCalledWith('/tmp/srt.txt')
    // Anterior era Rascunho: o site não mostrava o texto, nada a avisar.
    expect(mockNotifySite).not.toHaveBeenCalled()
    expect(body.data).not.toHaveProperty('siteNotify')
  })

  it("story 33.7: a rota gera com save 'overwrite' (nunca o modo do lote)", async () => {
    await POST(createRequest(), createContext())
    expect(mockGenerateSaveModes).toEqual(['overwrite'])
    expect(mockSaveGeneratedSitePackage).toHaveBeenCalledTimes(1)
    expect(mockSaveGeneratedSitePackageIfAbsent).not.toHaveBeenCalled()
  })

  it('story 33.5: regerar um Revisado avisa o site depois de gravar o Rascunho', async () => {
    const order: string[] = []
    mockSaveGeneratedSitePackage.mockImplementation(async () => {
      order.push('save')
      return { previousStatus: 'reviewed' }
    })
    mockNotifySite.mockImplementation(async () => {
      order.push('notify')
      return { ok: true }
    })

    const body = await (await POST(createRequest(), createContext())).json()

    expect(order).toEqual(['save', 'notify'])
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'episode', videoId: 'video-1' })
    expect(body.data.siteNotify).toEqual({ ok: true })
  })

  it('story 33.5: falha do aviso não desfaz a geração e vai no resultado', async () => {
    mockSaveGeneratedSitePackage.mockResolvedValue({ previousStatus: 'reviewed' })
    const failure = { ok: false, code: 'NETWORK_ERROR', message: 'não foi possível falar com o site (fetch failed)' }
    mockNotifySite.mockResolvedValue(failure)

    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.siteNotify).toEqual(failure)
    expect(body.data.keyPoints).toHaveLength(5)
  })

  it('story 33.5: episódio Novo não avisa o site', async () => {
    mockSaveGeneratedSitePackage.mockResolvedValue({ previousStatus: null })
    await POST(createRequest(), createContext())
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('sends the 30 s compacted transcript as attachment, interpolated prompt, writer persona, llmConfig and temperature 0.3', async () => {
    await POST(createRequest(), createContext())

    // 30/11 ("Compacte a cada 30 s."): o texto do site recebe a transcrição em blocos de 30 s, não o SRT cru.
    expect(mockCreateTranscriptionFile).toHaveBeenCalledWith('[00:00:01] Olá', 'site-package')
    const args = mockCallGenAI.mock.calls[0]
    const [systemPrompt, userPrompt, , attachment, , model, provider, , temperature] = args
    expect(systemPrompt).toContain('Seu papel: Redator')
    expect(systemPrompt).toContain('Escreva o texto de Episódio sobre IA')
    expect(systemPrompt).not.toContain('{{video.title}}')
    expect(systemPrompt).toContain('"keyPoints"')
    expect(userPrompt).toContain('**Título:** Episódio sobre IA')
    expect(userPrompt).toContain('**Duração:** 01:00:00')
    expect(userPrompt).toContain('Ana (CTO, Acme)')
    expect(attachment).toBe('/tmp/srt.txt')
    expect(model).toBe('gemini-2.5-flash')
    expect(provider).toBe('gemini')
    expect(temperature).toBe(0.3)
  })

  it.each([
    ['menos de 5 pontos', { ...llmData, keyPoints: llmData.keyPoints.slice(0, 4) }],
    ['mais de 7 pontos', { ...llmData, keyPoints: [...llmData.keyPoints, ...llmData.keyPoints.slice(0, 3)] }],
    ['minuto fora da duração', { ...llmData, keyPoints: [...llmData.keyPoints.slice(0, 4), { time: '01:30:00', text: 'x' }] }],
    ['campo vazio', { ...llmData, guestsText: '' }],
  ])('returns 422 and saves nothing on invalid output (%s)', async (_label, data) => {
    mockCallGenAI.mockResolvedValue({ data, usage })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('INVALID_RESPONSE')
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
    expect(mockCleanupTranscriptionFile).toHaveBeenCalled()
  })

  it('passes fallbackProvider and debugContext to callGenAI', async () => {
    mockGetPodcastAdmin.mockResolvedValue({
      ...validPodcast,
      llmConfig: { ...validPodcast.llmConfig, fallbackProvider: 'gemini' },
      features: { llmDebugMode: true },
    })
    await POST(createRequest(), createContext())

    const args = mockCallGenAI.mock.calls[0]
    expect(args[4]).toEqual({
      component: 'site-package/generate',
      videoId: 'video-1',
      videoType: 'episode',
      podcastId: 'pptnc',
    })
    expect(args[7]).toBe('gemini')
  })

  it('passes undefined debugContext when llmDebugMode is off', async () => {
    await POST(createRequest(), createContext())
    expect(mockCallGenAI.mock.calls[0][4]).toBeUndefined()
  })

  it('returns 500 INTERNAL_ERROR when saving fails (sync)', async () => {
    mockSaveGeneratedSitePackage.mockRejectedValue(new Error('firestore down'))
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
    expect(mockCleanupTranscriptionFile).toHaveBeenCalled()
  })

  it('returns 429 on rate limit', async () => {
    mockCallGenAI.mockRejectedValue(new LLMError('RATE_LIMIT', 'Limite', true))
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(429)
    expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
  })

  describe('async mode', () => {
    it('returns 202 with jobId and completes the job with the payload', async () => {
      const res = await POST(createRequest('?mode=async'), createContext())
      expect(res.status).toBe(202)
      expect(await res.json()).toEqual({ jobId: 'job-1', podcastId: 'pptnc', status: 'pending' })
      expect(mockCreateJob).toHaveBeenCalledWith('pptnc', { type: 'site-package', context: { videoId: 'video-1' } })

      await flush()

      expect(mockSaveGeneratedSitePackage).toHaveBeenCalledTimes(1)
      const complete = mockUpdateJob.mock.calls.find((c) => c[2].status === 'complete')
      expect(complete).toBeDefined()
      expect(complete![2].result.keyPoints).toHaveLength(5)
      expect(complete![2].usage).toEqual(usage)
    })

    it('story 33.5: inclui o resultado do aviso no resultado do job ao regerar um Revisado', async () => {
      mockSaveGeneratedSitePackage.mockResolvedValue({ previousStatus: 'reviewed' })
      const failure = { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' }
      mockNotifySite.mockResolvedValue(failure)

      await POST(createRequest('?mode=async'), createContext())
      await flush()

      const complete = mockUpdateJob.mock.calls.find((c) => c[2].status === 'complete')
      expect(complete![2].result.siteNotify).toEqual(failure)
    })

    it('marks the job failed with the validation message and saves nothing', async () => {
      mockCallGenAI.mockResolvedValue({ data: { ...llmData, keyPoints: llmData.keyPoints.slice(0, 3) }, usage })
      const res = await POST(createRequest('?mode=async'), createContext())
      expect(res.status).toBe(202)

      await flush()

      expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
      const failed = mockUpdateJob.mock.calls.find((c) => c[2].status === 'failed')
      expect(failed).toBeDefined()
      expect(failed![2].error.code).toBe('INVALID_RESPONSE')
      expect(failed![2].error.message).toContain('pontos principais')
    })

    it('marks the job failed with the provider message on LLM error', async () => {
      mockCallGenAI.mockRejectedValue(new LLMError('RATE_LIMIT', 'Limite de requisições atingido.', true))
      await POST(createRequest('?mode=async'), createContext())

      await flush()

      const failed = mockUpdateJob.mock.calls.find((c) => c[2].status === 'failed')
      expect(failed![2].error).toEqual({ code: 'RATE_LIMIT', message: 'Limite de requisições atingido.', retryable: true })
      expect(mockSaveGeneratedSitePackage).not.toHaveBeenCalled()
    })
  })
})
