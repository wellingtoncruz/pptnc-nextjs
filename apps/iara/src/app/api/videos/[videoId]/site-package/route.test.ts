import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

const mockGetSitePackage = vi.fn()
vi.mock('@/lib/firebase/site-package-admin', () => ({
  getSitePackage: (...args: unknown[]) => mockGetSitePackage(...args),
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { GET } from './route'

const validSession = {
  user: { id: 'user-1', name: 'Test', email: 'test@test.com', role: 'admin' },
  expires: new Date(Date.now() + 86400000).toISOString(),
} as Session

const ctx = { params: Promise.resolve({ videoId: 'video-1' }) }
const req = () => new Request('http://localhost/api/videos/video-1/site-package')
const ts = (iso: string) => ({ toDate: () => new Date(iso) })
const keyPoints = [60, 120, 180, 240, 300].map((time) => ({ time, text: 'Ponto' }))

describe('GET /api/videos/[videoId]/site-package', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(validSession)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await GET(req(), ctx)
    expect(res.status).toBe(401)
  })

  it('returns null when there is no package (Novo)', async () => {
    mockGetSitePackage.mockResolvedValue(null)
    const res = await GET(req(), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: null })
  })

  it('returns the package with ISO dates', async () => {
    mockGetSitePackage.mockResolvedValue({
      status: 'reviewed',
      summary: 'Resumo',
      keyPoints,
      guestsText: 'Convidados',
      generatedAt: ts('2026-11-28T10:00:00.000Z'),
      reviewedAt: ts('2026-11-29T10:00:00.000Z'),
    })
    const res = await GET(req(), ctx)
    expect(await res.json()).toEqual({
      data: {
        status: 'reviewed',
        summary: 'Resumo',
        keyPoints,
        guestsText: 'Convidados',
        generatedAt: '2026-11-28T10:00:00.000Z',
        reviewedAt: '2026-11-29T10:00:00.000Z',
      },
    })
  })

  it('omits reviewedAt for draft', async () => {
    mockGetSitePackage.mockResolvedValue({
      status: 'draft',
      summary: 'Resumo',
      keyPoints,
      guestsText: 'Convidados',
      generatedAt: ts('2026-11-28T10:00:00.000Z'),
    })
    const body = await (await GET(req(), ctx)).json()
    expect(body.data).not.toHaveProperty('reviewedAt')
    expect(body.data.status).toBe('draft')
  })

  it('returns 500 on read failure', async () => {
    mockGetSitePackage.mockRejectedValue(new Error('boom'))
    const res = await GET(req(), ctx)
    expect(res.status).toBe(500)
  })
})
