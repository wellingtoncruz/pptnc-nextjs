import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({ auth: () => mockAuthFn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))

const mockGetSiteTopic = vi.fn()
const mockMarkTopicIntroReviewed = vi.fn()
vi.mock('@/lib/firebase/topics-admin', async () => {
  const actual = await vi.importActual<typeof import('@/lib/firebase/topics-admin')>('@/lib/firebase/topics-admin')
  return {
    SiteTopicIntroStateError: actual.SiteTopicIntroStateError,
    getSiteTopic: (...args: unknown[]) => mockGetSiteTopic(...args),
    markTopicIntroReviewed: (...args: unknown[]) => mockMarkTopicIntroReviewed(...args),
  }
})

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => mockNotifySite(...args),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { SiteTopicIntroStateError } from '@/lib/firebase/topics-admin'
import { SITE_TOPIC_INTRO_MAX_LENGTH } from '@/lib/schemas/site-package'

import { POST } from './route'

const session = { user: { id: 'u1' }, expires: new Date(Date.now() + 86400000).toISOString() } as Session
const ts = (iso: string) => ({ toDate: () => new Date(iso) })

function createContext(topicId = 'IA') {
  return { params: Promise.resolve({ topicId }) }
}

function createRequest(body: unknown) {
  return new Request('http://localhost/api/site/topics/IA/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

const reviewed = {
  status: 'reviewed',
  text: 'Texto revisado',
  generatedAt: ts('2026-11-20T14:10:00Z'),
  reviewedAt: ts('2026-11-21T16:45:00Z'),
}

describe('POST /api/site/topics/[topicId]/review', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
    mockGetSiteTopic.mockReset()
    mockGetSiteTopic.mockResolvedValueOnce({ id: 'IA', name: 'Inteligência Artificial', siteIntro: { status: 'draft' } })
    mockGetSiteTopic.mockResolvedValue({ id: 'IA', name: 'Inteligência Artificial', siteIntro: reviewed })
    mockMarkTopicIntroReviewed.mockResolvedValue(undefined)
    mockNotifySite.mockResolvedValue({ ok: true })
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    expect((await POST(createRequest({ text: 'x' }), createContext())).status).toBe(401)
  })

  it.each([
    ['invalid JSON', 'not json'],
    ['array', []],
  ])('returns 400 INVALID_BODY for %s', async (_label, body) => {
    const res = await POST(createRequest(body), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('INVALID_BODY')
  })

  it.each([
    ['empty', { text: '  ' }],
    ['above the limit', { text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1) }],
    ['missing', {}],
  ])('returns 400 VALIDATION_ERROR when text is %s, saves nothing and does not notify', async (_label, body) => {
    const res = await POST(createRequest(body), createContext())
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR')
    expect(mockMarkTopicIntroReviewed).not.toHaveBeenCalled()
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('grava como Revisado e só então avisa o site com o nome do tema', async () => {
    const order: string[] = []
    mockMarkTopicIntroReviewed.mockImplementation(async () => {
      order.push('save')
    })
    mockNotifySite.mockImplementation(async () => {
      order.push('notify')
      return { ok: true }
    })

    const res = await POST(createRequest({ text: '  Texto revisado ' }), createContext())
    expect(res.status).toBe(200)
    expect(order).toEqual(['save', 'notify'])
    expect(mockMarkTopicIntroReviewed).toHaveBeenCalledWith('pptnc', 'IA', 'Texto revisado')
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'topic', name: 'Inteligência Artificial' })
    expect(await res.json()).toEqual({
      data: {
        intro: {
          status: 'reviewed',
          text: 'Texto revisado',
          generatedAt: '2026-11-20T14:10:00.000Z',
          reviewedAt: '2026-11-21T16:45:00.000Z',
        },
        notify: { ok: true },
      },
    })
  })

  it('falha no aviso não desfaz a revisão: 200 com o erro do aviso', async () => {
    const failure = { ok: false, code: 'TIMEOUT', message: 'o site não respondeu em 15 s' }
    mockNotifySite.mockResolvedValue(failure)
    const res = await POST(createRequest({ text: 'Texto' }), createContext())
    expect(res.status).toBe(200)
    expect((await res.json()).data.notify).toEqual(failure)
  })

  it('returns 404 for an unknown topic', async () => {
    mockGetSiteTopic.mockReset()
    mockGetSiteTopic.mockResolvedValue(null)
    const res = await POST(createRequest({ text: 'Texto' }), createContext())
    expect(res.status).toBe(404)
    expect(mockMarkTopicIntroReviewed).not.toHaveBeenCalled()
  })

  it('returns 404 when the topic has no intro', async () => {
    mockMarkTopicIntroReviewed.mockRejectedValue(new SiteTopicIntroStateError('NOT_FOUND', 'Tema sem introdução'))
    const res = await POST(createRequest({ text: 'Texto' }), createContext())
    expect(res.status).toBe(404)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('returns 500 when saving fails and does not notify', async () => {
    mockMarkTopicIntroReviewed.mockRejectedValue(new Error('down'))
    const res = await POST(createRequest({ text: 'Texto' }), createContext())
    expect(res.status).toBe(500)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('intro null when the re-read fails', async () => {
    mockGetSiteTopic.mockReset()
    mockGetSiteTopic.mockResolvedValueOnce({ id: 'IA', name: 'IA', siteIntro: null })
    mockGetSiteTopic.mockRejectedValueOnce(new Error('read failed'))
    const res = await POST(createRequest({ text: 'Texto' }), createContext())
    expect(res.status).toBe(200)
    expect((await res.json()).data.intro).toBeNull()
  })
})
