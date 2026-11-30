import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({ auth: () => mockAuthFn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))

const mockGetPodcastAdmin = vi.fn()
vi.mock('@/lib/firebase/podcasts-admin', () => ({
  getPodcastAdmin: (...args: unknown[]) => mockGetPodcastAdmin(...args),
}))

const mockGetSiteTopicWithEpisodes = vi.fn()
const mockSaveGeneratedTopicIntro = vi.fn()
const mockSaveGeneratedTopicIntroIfAbsent = vi.fn()
vi.mock('@/lib/firebase/topics-admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/topics-admin')>('@/lib/firebase/topics-admin')
  return {
    SiteTopicIntroStateError: actual.SiteTopicIntroStateError,
    getSiteTopicWithEpisodes: (...args: unknown[]) => mockGetSiteTopicWithEpisodes(...args),
    saveGeneratedTopicIntro: (...args: unknown[]) => mockSaveGeneratedTopicIntro(...args),
    saveGeneratedTopicIntroIfAbsent: (...args: unknown[]) => mockSaveGeneratedTopicIntroIfAbsent(...args),
  }
})

const mockCreateJob = vi.fn()
const mockUpdateJob = vi.fn()
vi.mock('@/lib/firebase/jobs-admin', () => ({
  createJob: (...args: unknown[]) => mockCreateJob(...args),
  updateJob: (...args: unknown[]) => mockUpdateJob(...args),
}))

const mockCallGenAI = vi.fn()
vi.mock('@/lib/llm/client', () => ({
  callGenAI: (...args: unknown[]) => mockCallGenAI(...args),
}))

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => mockNotifySite(...args),
}))

vi.mock('@/lib/llm/queue', () => ({
  llmQueue: { enqueue: (fn: () => Promise<unknown>) => fn() },
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { SiteTopicIntroStateError } from '@/lib/firebase/topics-admin'
import { LLMError } from '@/lib/llm/errors'
import { SITE_TOPIC_INTRO_MAX_LENGTH } from '@/lib/schemas/site-package'

import { POST } from './route'

const session = { user: { id: 'u1' }, expires: new Date(Date.now() + 86400000).toISOString() } as Session

function createContext(topicId = 'Inteligência Artificial') {
  return { params: Promise.resolve({ topicId }) }
}

function createRequest(query = '', body?: unknown) {
  return new Request(`http://localhost/api/site/topics/x/generate${query}`, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

const topic = {
  id: 'Inteligência Artificial',
  name: 'Inteligência Artificial',
  episodeCount: 2,
  siteIntro: null,
  siteIntroStatus: null,
  episodeTitles: ['Agentes em produção', 'IA no dia a dia'],
}

const podcast = {
  id: 'pptnc',
  personas: { writer: { role: 'Redator', objective: 'Escrever', resume: 'Experiente' } },
  prompts: {
    site: {
      site_topic_intro: { description: 'Introdução de {{topic.name}}', expectedOutput: 'text' },
    },
  },
  llmConfig: { textModel: 'gemini-2.5-flash', provider: 'gemini', fallbackProvider: 'claude' },
}

const usage = { promptTokens: 10, completionTokens: 20, totalTokens: 30 }

async function flush() {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0))
}

describe('POST /api/site/topics/[topicId]/generate', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
    mockGetSiteTopicWithEpisodes.mockResolvedValue(topic)
    mockGetPodcastAdmin.mockResolvedValue(podcast)
    mockCallGenAI.mockResolvedValue({ data: { text: ' Parágrafo 1.\n\nParágrafo 2. ' }, usage })
    mockSaveGeneratedTopicIntro.mockResolvedValue({ previousStatus: null })
    mockNotifySite.mockResolvedValue({ ok: true })
    mockCreateJob.mockResolvedValue('job-1')
    mockUpdateJob.mockResolvedValue(undefined)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    expect((await POST(createRequest(), createContext())).status).toBe(401)
  })

  it('returns 404 when the topic does not exist', async () => {
    mockGetSiteTopicWithEpisodes.mockResolvedValue(null)
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(404)
    expect(mockCallGenAI).not.toHaveBeenCalled()
  })

  it('decodes an encoded topic id', async () => {
    await POST(createRequest(), createContext('Intelig%C3%AAncia%20Artificial'))
    expect(mockGetSiteTopicWithEpisodes).toHaveBeenCalledWith('pptnc', 'Inteligência Artificial')
  })

  it('returns 400 NO_EPISODES for a topic without episodes', async () => {
    mockGetSiteTopicWithEpisodes.mockResolvedValue({ ...topic, episodeCount: 0, episodeTitles: [] })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('NO_EPISODES')
  })

  it.each([
    ['missing', { ...podcast, prompts: {} }],
    ['empty', { ...podcast, prompts: { site: { site_topic_intro: { description: ' ', expectedOutput: 'x' } } } }],
  ])('returns 400 MISSING_PROMPT when prompt is %s, without job or LLM', async (_label, p) => {
    mockGetPodcastAdmin.mockResolvedValue(p)
    const res = await POST(createRequest('?mode=async'), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('MISSING_PROMPT')
    expect(mockCreateJob).not.toHaveBeenCalled()
    expect(mockCallGenAI).not.toHaveBeenCalled()
  })

  it('generates and saves as draft (sync), with the name, count and titles in the user prompt', async () => {
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { text: 'Parágrafo 1.\n\nParágrafo 2.' } })
    expect(mockSaveGeneratedTopicIntro).toHaveBeenCalledWith('pptnc', 'Inteligência Artificial', 'Parágrafo 1.\n\nParágrafo 2.')

    const [system, user, timeout, attachment, debug, model, provider, fallback, temperature] = mockCallGenAI.mock.calls[0]
    expect(system).toContain('Seu papel: Redator')
    expect(system).toContain('Introdução de Inteligência Artificial')
    expect(system).toContain('"text"')
    expect(user).toContain('**Tema:** Inteligência Artificial')
    expect(user).toContain('**Quantidade de episódios:** 2')
    expect(user).toContain('- Agentes em produção')
    expect(user).toContain('- IA no dia a dia')
    expect(timeout).toBe(60000)
    expect(attachment).toBeUndefined()
    expect(debug).toBeUndefined()
    expect(model).toBe('gemini-2.5-flash')
    expect(provider).toBe('gemini')
    expect(fallback).toBe('claude')
    expect(temperature).toBe(0.3)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('regerar um Revisado avisa o site com o nome do tema', async () => {
    mockSaveGeneratedTopicIntro.mockResolvedValue({ previousStatus: 'reviewed' })
    const failure = { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' }
    mockNotifySite.mockResolvedValue(failure)

    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(200)
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'topic', name: 'Inteligência Artificial' })
    expect((await res.json()).data.siteNotify).toEqual(failure)
  })

  it.each([
    ['empty text', { text: '   ' }],
    ['text above the limit', { text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1) }],
    ['wrong format', { intro: 'x' }],
  ])('returns 422 and saves nothing on invalid output (%s)', async (_label, data) => {
    mockCallGenAI.mockResolvedValue({ data, usage })
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(422)
    expect((await res.json()).error.code).toBe('INVALID_RESPONSE')
    expect(mockSaveGeneratedTopicIntro).not.toHaveBeenCalled()
  })

  it('does not pass debugContext (the LLM debug log is per video)', async () => {
    mockGetPodcastAdmin.mockResolvedValue({ ...podcast, features: { llmDebugMode: true } })
    await POST(createRequest(), createContext())
    expect(mockCallGenAI.mock.calls[0][4]).toBeUndefined()
  })

  it('returns 404 when the topic disappears before saving', async () => {
    mockSaveGeneratedTopicIntro.mockRejectedValue(new SiteTopicIntroStateError('TOPIC_NOT_FOUND', 'Tema não encontrado'))
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(404)
  })

  it('returns 500 when saving fails (sync)', async () => {
    mockSaveGeneratedTopicIntro.mockRejectedValue(new Error('firestore down'))
    const res = await POST(createRequest(), createContext())
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
  })

  it('returns 429 on rate limit', async () => {
    mockCallGenAI.mockRejectedValue(new LLMError('RATE_LIMIT', 'Limite', true))
    expect((await POST(createRequest(), createContext())).status).toBe(429)
  })

  describe('onlyIfAbsent (geração automática, revisão de 30/11/2026)', () => {
    it.each([
      ['introdução legível', { siteIntro: { status: 'draft', text: 'x' }, siteIntroStatus: 'draft' }],
      ['introdução ilegível (só o estado cru)', { siteIntro: null, siteIntroStatus: 'reviewed' }],
    ])('tema com %s: não chama o LLM e devolve alreadyExists', async (_label, intro) => {
      mockGetSiteTopicWithEpisodes.mockResolvedValue({ ...topic, ...intro })
      const res = await POST(createRequest('', { onlyIfAbsent: true }), createContext())
      expect((await res.json()).data).toEqual({ alreadyExists: true })
      expect(mockCallGenAI).not.toHaveBeenCalled()
      expect(mockSaveGeneratedTopicIntro).not.toHaveBeenCalled()
      expect(mockSaveGeneratedTopicIntroIfAbsent).not.toHaveBeenCalled()
    })

    it('async com introdução existente: job termina na hora com alreadyExists', async () => {
      mockGetSiteTopicWithEpisodes.mockResolvedValue({ ...topic, siteIntroStatus: 'draft' })
      expect((await POST(createRequest('?mode=async', { onlyIfAbsent: true }), createContext())).status).toBe(202)
      await flush()
      const complete = mockUpdateJob.mock.calls.find((c) => c[2].status === 'complete')
      expect(complete![2].result).toEqual({ alreadyExists: true })
    })

    it('sem introdução: grava "só se não existir"; corrida devolve alreadyExists', async () => {
      mockSaveGeneratedTopicIntroIfAbsent.mockResolvedValue({ saved: true })
      const res = await POST(createRequest('', { onlyIfAbsent: true }), createContext())
      expect((await res.json()).data).toEqual({ text: 'Parágrafo 1.\n\nParágrafo 2.' })
      expect(mockSaveGeneratedTopicIntroIfAbsent).toHaveBeenCalledWith('pptnc', 'Inteligência Artificial', 'Parágrafo 1.\n\nParágrafo 2.')
      expect(mockSaveGeneratedTopicIntro).not.toHaveBeenCalled()

      mockSaveGeneratedTopicIntroIfAbsent.mockResolvedValue({ saved: false })
      const again = await POST(createRequest('', { onlyIfAbsent: true }), createContext())
      expect((await again.json()).data).toEqual({ alreadyExists: true })
      expect(mockSaveGeneratedTopicIntro).not.toHaveBeenCalled()
    })
  })

  describe('async mode', () => {
    it('returns 202 with jobId and completes the job with the payload', async () => {
      const res = await POST(createRequest('?mode=async'), createContext())
      expect(res.status).toBe(202)
      expect(await res.json()).toEqual({ jobId: 'job-1', podcastId: 'pptnc', status: 'pending' })
      expect(mockCreateJob).toHaveBeenCalledWith('pptnc', {
        type: 'site-topic-intro',
        context: { topicId: 'Inteligência Artificial' },
      })

      await flush()

      expect(mockSaveGeneratedTopicIntro).toHaveBeenCalledTimes(1)
      const complete = mockUpdateJob.mock.calls.find((c) => c[2].status === 'complete')
      expect(complete![2].result).toEqual({ text: 'Parágrafo 1.\n\nParágrafo 2.' })
      expect(complete![2].usage).toEqual(usage)
    })

    it('regerar um Revisado: o resultado do aviso vai no result do job', async () => {
      mockSaveGeneratedTopicIntro.mockResolvedValue({ previousStatus: 'reviewed' })
      const failure = { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' }
      mockNotifySite.mockResolvedValue(failure)

      await POST(createRequest('?mode=async'), createContext())
      await flush()

      expect(mockNotifySite).toHaveBeenCalledWith({ type: 'topic', name: 'Inteligência Artificial' })
      const complete = mockUpdateJob.mock.calls.find((c) => c[2].status === 'complete')
      expect(complete![2].result).toEqual({ text: 'Parágrafo 1.\n\nParágrafo 2.', siteNotify: failure })
    })

    it('marks the job failed on invalid output and saves nothing', async () => {
      mockCallGenAI.mockResolvedValue({ data: { text: '' }, usage })
      await POST(createRequest('?mode=async'), createContext())
      await flush()

      expect(mockSaveGeneratedTopicIntro).not.toHaveBeenCalled()
      const failed = mockUpdateJob.mock.calls.find((c) => c[2].status === 'failed')
      expect(failed![2].error.code).toBe('INVALID_RESPONSE')
    })
  })
})
