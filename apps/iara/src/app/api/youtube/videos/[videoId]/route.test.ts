import { beforeEach, describe, expect, it, vi } from 'vitest'

// Trava de segurança (Epic 27 append): publicação final só em produção.
// IS_PRODUCTION=false → a rota deve retornar 403 ANTES de tocar vídeo/YouTube.
// A trava (`lib/youtube/publish-gate.ts`) roda de verdade aqui — em DEV ela
// responde sem ler o podcast; a chave do admin é testada em publish-gate.test.ts.
vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
vi.mock('@/lib/firebase/config', () => ({ IS_PRODUCTION: false, PODCAST_ID: 'pptnc' }))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))
vi.mock('@/lib/firebase/videos-admin', () => ({ getVideoAdmin: vi.fn(), updateVideoAdmin: vi.fn() }))
vi.mock('@/lib/firebase/tokens', () => ({
  getUserTokensWithExpiry: vi.fn(),
  refreshUserToken: vi.fn(),
  TokenRefreshError: class extends Error {},
}))
const h = vi.hoisted(() => ({ gateOpen: false, updateVideo: vi.fn() }))
vi.mock('@/lib/youtube', () => ({
  YouTubeClient: class {
    updateVideo = h.updateVideo
  },
  YouTubeAPIError: class extends Error {
    constructor(
      public readonly code: string,
      message: string,
      public readonly status?: number
    ) {
      super(message)
    }
  },
}))
// Por padrão a trava real roda (bloqueia em DEV); `h.gateOpen` abre só para os
// testes do caminho de sucesso (story 33.25).
vi.mock('@/lib/youtube/publish-gate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/youtube/publish-gate')>()
  return {
    ...actual,
    getYoutubePublishGate: () =>
      h.gateOpen ? Promise.resolve({ allowed: true }) : actual.getYoutubePublishGate(),
  }
})
vi.mock('@/lib/site/assign-episode-slug', () => ({ assignEpisodeSlug: vi.fn() }))

import { auth } from '@/lib/auth'
import { getUserTokensWithExpiry } from '@/lib/firebase/tokens'
import { getVideoAdmin, updateVideoAdmin } from '@/lib/firebase/videos-admin'
import { log } from '@/lib/logger'
import { assignEpisodeSlug } from '@/lib/site/assign-episode-slug'
import { YouTubeAPIError } from '@/lib/youtube'

import { PUT } from './route'

const mockAuth = vi.mocked(auth)
const mockGetVideo = vi.mocked(getVideoAdmin)

const req = (body: unknown) => ({ json: async () => body }) as Parameters<typeof PUT>[0]
const ctx = (videoId: string) => ({ params: Promise.resolve({ videoId }) })

describe('PUT /api/youtube/videos/[videoId] — trava de ambiente', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.gateOpen = false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
  })

  it('returns 403 with the lock message when not in production', async () => {
    const res = await PUT(req({ title: 't', description: 'd', tags: ['x'] }), ctx('video-1'))

    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.error.code).toBe('ENV_NOT_AUTHORIZED')
    expect(json.error.message).toBe('Ambiente de testes, publicação final não autorizada')
    // Bloqueou ANTES de tocar o vídeo (não houve leitura/escrita).
    expect(mockGetVideo).not.toHaveBeenCalled()
  })

  it('still requires auth before the env check', async () => {
    mockAuth.mockResolvedValue(null)
    const res = await PUT(req({ title: 't', description: 'd', tags: ['x'] }), ctx('video-1'))
    expect(res.status).toBe(401)
  })
})

describe('PUT /api/youtube/videos/[videoId] — slug do episódio (story 33.25)', () => {
  const video = {
    id: 'video-1',
    title: 'Gestão de Produto',
    status: 'ready',
    videoType: 'episode',
    youtubePrivacyStatus: 'private',
  }
  const body = { title: 'Gestão de Produto | PPT Não Compila', description: 'd', tags: ['x'] }

  beforeEach(() => {
    vi.clearAllMocks()
    h.gateOpen = true
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockAuth.mockResolvedValue({ user: { id: 'u1' } } as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockGetVideo.mockResolvedValue(video as any)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vi.mocked(getUserTokensWithExpiry).mockResolvedValue({ accessToken: 'tok', needsRefresh: false } as any)
    h.updateVideo.mockResolvedValue(undefined)
    vi.mocked(assignEpisodeSlug).mockResolvedValue({ written: true, slug: 'gestao-de-produto' })
  })

  it('depois de marcar sent, grava o slug com o vídeo do documento', async () => {
    const res = await PUT(req(body), ctx('video-1'))

    expect(res.status).toBe(200)
    expect(assignEpisodeSlug).toHaveBeenCalledWith('pptnc', video)
    expect(vi.mocked(log)).toHaveBeenCalledWith(
      'INFO',
      'YouTube video updated successfully',
      expect.objectContaining({ slugWritten: true, slugReason: null, slug: 'gestao-de-produto' })
    )
    const sentCallOrder = vi
      .mocked(updateVideoAdmin)
      .mock.calls.findIndex(([, , data]) => (data as { status?: string }).status === 'sent')
    expect(sentCallOrder).toBeGreaterThanOrEqual(0)
    expect(vi.mocked(updateVideoAdmin).mock.invocationCallOrder[sentCallOrder]).toBeLessThan(
      vi.mocked(assignEpisodeSlug).mock.invocationCallOrder[0]
    )
  })

  it('falha ao gravar o slug não desfaz o envio: 200, status sent, log de erro', async () => {
    vi.mocked(assignEpisodeSlug).mockRejectedValue(new Error('firestore down'))

    const res = await PUT(req(body), ctx('video-1'))

    expect(res.status).toBe(200)
    const statuses = vi.mocked(updateVideoAdmin).mock.calls.map(([, , data]) => (data as { status?: string }).status)
    expect(statuses).toEqual(['sending', 'sent'])
    expect(vi.mocked(log)).toHaveBeenCalledWith(
      'ERROR',
      expect.stringContaining('slug'),
      expect.objectContaining({ podcastId: 'pptnc', videoId: 'video-1', error: 'firestore down' })
    )
    expect(vi.mocked(log)).toHaveBeenCalledWith(
      'INFO',
      'YouTube video updated successfully',
      expect.objectContaining({ slugWritten: false, slugReason: 'error', slug: null })
    )
  })

  it('envio que falha no YouTube não grava slug', async () => {
    h.updateVideo.mockRejectedValue(new YouTubeAPIError('YOUTUBE_QUOTA', 'quota', 403))

    const res = await PUT(req(body), ctx('video-1'))

    expect(res.status).toBe(403)
    expect(assignEpisodeSlug).not.toHaveBeenCalled()
  })
})
