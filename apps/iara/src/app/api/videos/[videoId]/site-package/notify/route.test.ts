import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => mockNotifySite(...args),
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { POST } from './route'

const validSession = {
  user: { id: 'user-1', name: 'Test', email: 'test@test.com', role: 'admin' },
  expires: new Date(Date.now() + 86400000).toISOString(),
} as Session

const ctx = { params: Promise.resolve({ videoId: 'video-1' }) }
const req = () => new Request('http://localhost/api/videos/video-1/site-package/notify', { method: 'POST' })

describe('POST /api/videos/[videoId]/site-package/notify', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(validSession)
  })

  it('returns 401 when not authenticated, without notifying', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await POST(req(), ctx)
    expect(res.status).toBe(401)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('refaz só o aviso do episódio e devolve o sucesso', async () => {
    mockNotifySite.mockResolvedValue({ ok: true })
    const res = await POST(req(), ctx)
    expect(res.status).toBe(200)
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'episode', videoId: 'video-1' })
    expect(await res.json()).toEqual({ data: { notify: { ok: true } } })
  })

  it('devolve o motivo da falha', async () => {
    const failure = { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' }
    mockNotifySite.mockResolvedValue(failure)
    const body = await (await POST(req(), ctx)).json()
    expect(body).toEqual({ data: { notify: failure } })
  })
})
