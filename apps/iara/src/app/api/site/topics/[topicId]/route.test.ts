import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({ auth: () => mockAuthFn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))

const mockPatchTopicIntroText = vi.fn()
const mockGetSiteTopic = vi.fn()
vi.mock('@/lib/firebase/topics-admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/topics-admin')>('@/lib/firebase/topics-admin')
  return {
    SiteTopicIntroStateError: actual.SiteTopicIntroStateError,
    patchTopicIntroText: (...args: unknown[]) => mockPatchTopicIntroText(...args),
    getSiteTopic: (...args: unknown[]) => mockGetSiteTopic(...args),
  }
})
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { SiteTopicIntroStateError } from '@/lib/firebase/topics-admin'
import { SITE_TOPIC_INTRO_MAX_LENGTH } from '@/lib/schemas/site-package'

import { GET, PATCH } from './route'

const session = { user: { id: 'u1' }, expires: new Date(Date.now() + 86400000).toISOString() } as Session

function createContext(topicId = 'Intelig%C3%AAncia%20Artificial') {
  return { params: Promise.resolve({ topicId }) }
}

function createRequest(body: unknown) {
  return new Request('http://localhost/api/site/topics/x', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('GET /api/site/topics/[topicId] (releitura antes da geração automática)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
  })

  it('devolve a introdução em ISO e o estado cru, com o id decodificado', async () => {
    mockGetSiteTopic.mockResolvedValue({
      id: 'Inteligência Artificial',
      name: 'Inteligência Artificial',
      siteIntro: { status: 'draft', text: 'Intro', generatedAt: { toDate: () => new Date('2026-11-30T10:00:00Z') } },
      siteIntroStatus: 'draft',
    })
    const res = await GET(new Request('http://localhost/api/site/topics/x'), createContext())
    expect(res.status).toBe(200)
    expect(mockGetSiteTopic).toHaveBeenCalledWith('pptnc', 'Inteligência Artificial')
    expect((await res.json()).data).toEqual({
      id: 'Inteligência Artificial',
      name: 'Inteligência Artificial',
      siteIntro: { status: 'draft', text: 'Intro', generatedAt: '2026-11-30T10:00:00.000Z' },
      siteIntroStatus: 'draft',
    })
  })

  it('404 para tema inexistente, 401 sem sessão', async () => {
    mockGetSiteTopic.mockResolvedValue(null)
    expect((await GET(new Request('http://localhost/api/site/topics/x'), createContext())).status).toBe(404)
    mockAuthFn.mockResolvedValue(null)
    expect((await GET(new Request('http://localhost/api/site/topics/x'), createContext())).status).toBe(401)
  })
})

describe('PATCH /api/site/topics/[topicId]', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
    mockPatchTopicIntroText.mockResolvedValue(undefined)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    expect((await PATCH(createRequest({ text: 'x' }), createContext())).status).toBe(401)
  })

  it('grava o texto do Rascunho com o id decodificado', async () => {
    const res = await PATCH(createRequest({ text: ' Editado ' }), createContext())
    expect(res.status).toBe(200)
    expect(mockPatchTopicIntroText).toHaveBeenCalledWith('pptnc', 'Inteligência Artificial', 'Editado')
  })

  it.each([
    ['invalid JSON', 'not json', 'INVALID_BODY'],
    ['array', [], 'INVALID_BODY'],
    ['empty text', { text: '  ' }, 'VALIDATION_ERROR'],
    ['text above the limit', { text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1) }, 'VALIDATION_ERROR'],
    ['unknown field', { text: 'ok', status: 'reviewed' }, 'VALIDATION_ERROR'],
  ])('returns 400 for %s and saves nothing', async (_label, body, code) => {
    const res = await PATCH(createRequest(body), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe(code)
    expect(mockPatchTopicIntroText).not.toHaveBeenCalled()
  })

  it('returns 409 when the intro is reviewed', async () => {
    mockPatchTopicIntroText.mockRejectedValue(new SiteTopicIntroStateError('NOT_DRAFT', 'Revisada'))
    const res = await PATCH(createRequest({ text: 'x' }), createContext())
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('INTRO_REVIEWED')
  })

  it.each(['TOPIC_NOT_FOUND', 'NOT_FOUND'] as const)('returns 404 on %s', async (code) => {
    mockPatchTopicIntroText.mockRejectedValue(new SiteTopicIntroStateError(code, 'msg'))
    expect((await PATCH(createRequest({ text: 'x' }), createContext())).status).toBe(404)
  })

  it('returns 500 when saving fails', async () => {
    mockPatchTopicIntroText.mockRejectedValue(new Error('down'))
    expect((await PATCH(createRequest({ text: 'x' }), createContext())).status).toBe(500)
  })
})
