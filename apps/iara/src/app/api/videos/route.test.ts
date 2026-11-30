import type { Session } from 'next-auth'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

vi.mock('@/lib/firebase/config', () => ({
  PODCAST_ID: 'pptnc',
}))

const mockGetVideosForDisplay = vi.fn()
vi.mock('@/lib/firebase/videos-admin', () => ({
  getVideosForDisplayAdmin: (...args: unknown[]) => mockGetVideosForDisplay(...args),
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { GET } from './route'

const validSession = {
  user: { id: 'user-1', name: 'Test', email: 'test@test.com', role: 'admin' },
  expires: new Date(Date.now() + 86400000).toISOString(),
} as Session

const req = (query: string) => new NextRequest(`http://localhost/api/videos?${query}`)
const emptyResult = { data: [], pagination: { page: 1, limit: 20, totalCount: 0, totalPages: 0 } }

describe('GET /api/videos', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(validSession)
    mockGetVideosForDisplay.mockResolvedValue(emptyResult)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await GET(req('page=1'))
    expect(res.status).toBe(401)
  })

  // Epic 33, story 33.4 — aba Site: só os pendentes do site.
  it('passa sitePending=true quando o parâmetro vem na URL', async () => {
    await GET(req('page=2&limit=20&type=episode&sitePending=true'))
    expect(mockGetVideosForDisplay).toHaveBeenCalledWith('pptnc', expect.objectContaining({
      page: 2,
      limit: 20,
      videoType: 'episode',
      sitePending: true,
    }))
  })

  it('não filtra pelo site sem o parâmetro', async () => {
    await GET(req('page=1&type=episode'))
    expect(mockGetVideosForDisplay).toHaveBeenCalledWith('pptnc', expect.objectContaining({
      sitePending: undefined,
    }))
  })
})
