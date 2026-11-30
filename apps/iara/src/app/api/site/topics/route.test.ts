import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({ auth: () => mockAuthFn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))

const mockListSiteTopics = vi.fn()
vi.mock('@/lib/firebase/topics-admin', () => ({
  listSiteTopics: (...args: unknown[]) => mockListSiteTopics(...args),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { GET } from './route'

const session = { user: { id: 'u1' }, expires: new Date(Date.now() + 86400000).toISOString() } as Session
const ts = (iso: string) => ({ toDate: () => new Date(iso) })

describe('GET /api/site/topics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(session)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await GET()
    expect(res.status).toBe(401)
  })

  it('lista os temas na ordem recebida, com a introdução em ISO (null = Novo)', async () => {
    mockListSiteTopics.mockResolvedValue([
      {
        id: 'Tecnologia',
        name: 'Tecnologia',
        episodeCount: 103,
        siteIntro: {
          status: 'reviewed',
          text: 'Intro',
          generatedAt: ts('2026-11-20T14:10:00Z'),
          reviewedAt: ts('2026-11-21T16:45:00Z'),
        },
        siteIntroStatus: 'reviewed',
      },
      { id: 'IA', name: 'IA', episodeCount: 101, siteIntro: null, siteIntroStatus: null },
      // Introdução gravada mas ilegível: o estado cru vai junto (não é Novo).
      { id: 'Gestão', name: 'Gestão', episodeCount: 5, siteIntro: null, siteIntroStatus: 'draft' },
    ])

    const res = await GET()
    expect(res.status).toBe(200)
    expect(mockListSiteTopics).toHaveBeenCalledWith('pptnc')
    expect(await res.json()).toEqual({
      data: {
        topics: [
          {
            id: 'Tecnologia',
            name: 'Tecnologia',
            episodeCount: 103,
            siteIntro: {
              status: 'reviewed',
              text: 'Intro',
              generatedAt: '2026-11-20T14:10:00.000Z',
              reviewedAt: '2026-11-21T16:45:00.000Z',
            },
            siteIntroStatus: 'reviewed',
          },
          { id: 'IA', name: 'IA', episodeCount: 101, siteIntro: null, siteIntroStatus: null },
          { id: 'Gestão', name: 'Gestão', episodeCount: 5, siteIntro: null, siteIntroStatus: 'draft' },
        ],
      },
    })
  })

  it('returns 500 on read failure', async () => {
    mockListSiteTopics.mockRejectedValue(new Error('boom'))
    const res = await GET()
    expect(res.status).toBe(500)
    expect((await res.json()).error.code).toBe('INTERNAL_ERROR')
  })
})
