import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({ auth: () => mockAuthFn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))

const mockGetSiteTopic = vi.fn()
vi.mock('@/lib/firebase/topics-admin', () => ({
  getSiteTopic: (...args: unknown[]) => mockGetSiteTopic(...args),
}))

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => mockNotifySite(...args),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { POST } from './route'

const session = { user: { id: 'u1' }, expires: new Date(Date.now() + 86400000).toISOString() } as Session

function createContext(topicId = 'IA') {
  return { params: Promise.resolve({ topicId }) }
}

const request = () => new Request('http://localhost/api/site/topics/IA/notify', { method: 'POST' })

describe('POST /api/site/topics/[topicId]/notify', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
    mockGetSiteTopic.mockResolvedValue({ id: 'IA', name: 'Inteligência Artificial', siteIntro: null })
    mockNotifySite.mockResolvedValue({ ok: true })
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    expect((await POST(request(), createContext())).status).toBe(401)
  })

  it('refaz só o aviso, com o nome do tema', async () => {
    const res = await POST(request(), createContext())
    expect(res.status).toBe(200)
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'topic', name: 'Inteligência Artificial' })
    expect(await res.json()).toEqual({ data: { notify: { ok: true } } })
  })

  it('devolve 200 com a falha do aviso', async () => {
    const failure = { ok: false, code: 'NOT_CONFIGURED', message: 'aviso ao site não configurado' }
    mockNotifySite.mockResolvedValue(failure)
    const res = await POST(request(), createContext())
    expect((await res.json()).data.notify).toEqual(failure)
  })

  it('returns 404 for an unknown topic', async () => {
    mockGetSiteTopic.mockResolvedValue(null)
    const res = await POST(request(), createContext())
    expect(res.status).toBe(404)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('returns 500 when the read fails', async () => {
    mockGetSiteTopic.mockRejectedValue(new Error('down'))
    expect((await POST(request(), createContext())).status).toBe(500)
  })
})
