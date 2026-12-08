import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth', () => ({ auth: vi.fn() }))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'pptnc' }))
vi.mock('@/lib/firebase/videos-admin', () => ({ getVideoAdmin: vi.fn(), updateVideoAdmin: vi.fn() }))
vi.mock('@/lib/firebase/tokens', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/firebase/tokens')>()
  return { ...actual, getUserTokensWithExpiry: vi.fn(), refreshUserToken: vi.fn() }
})
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

const mockDownloadPortugueseCaptions = vi.fn()
vi.mock('@/lib/youtube', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/youtube')>()
  return {
    ...actual,
    YouTubeClient: vi.fn().mockImplementation(function () {
      return { downloadPortugueseCaptions: mockDownloadPortugueseCaptions }
    }),
  }
})

import { auth } from '@/lib/auth'
import { getUserTokensWithExpiry, refreshUserToken, TokenRefreshError } from '@/lib/firebase/tokens'
import { getVideoAdmin, updateVideoAdmin } from '@/lib/firebase/videos-admin'
import { parseSrtToText } from '@/lib/srt-parser'
import { YouTubeAPIError, YouTubeClient } from '@/lib/youtube'

import { POST } from './route'

const SRT = '1\n00:00:00,000 --> 00:00:02,000\nOlá mundo\n\n2\n00:00:02,000 --> 00:00:04,000\nSegunda linha\n'
const req = () => new NextRequest('http://localhost/api/videos/v1/transcription', { method: 'POST' })
const ctx = { params: Promise.resolve({ videoId: 'v1' }) }

// Hotfix 07/12/2026 — a legenda é baixada do YouTube e gravada no Firestore uma única vez.
describe('POST /api/videos/[videoId]/transcription', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(auth).mockResolvedValue({ user: { id: 'u1' } } as never)
    vi.mocked(updateVideoAdmin).mockResolvedValue(undefined as never)
    vi.mocked(getUserTokensWithExpiry).mockResolvedValue({
      accessToken: 'access',
      refreshToken: 'refresh',
      needsRefresh: false,
    } as never)
  })

  it('já transcrito: devolve o salvo sem chamar o YouTube, sem tokens e sem gravar', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({
      id: 'v1',
      transcriptionSRT: 'SRT salvo',
      transcriptionTXT: 'TXT salvo',
    } as never)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      data: { transcriptionSRT: 'SRT salvo', transcriptionTXT: 'TXT salvo' },
    })
    expect(getUserTokensWithExpiry).not.toHaveBeenCalled()
    expect(refreshUserToken).not.toHaveBeenCalled()
    expect(YouTubeClient).not.toHaveBeenCalled()
    expect(mockDownloadPortugueseCaptions).not.toHaveBeenCalled()
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })

  it('só SRT salvo: gera o TXT do SRT, grava só o TXT e não chama o YouTube', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1', transcriptionSRT: SRT } as never)
    const expectedTxt = parseSrtToText(SRT)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      data: { transcriptionSRT: SRT, transcriptionTXT: expectedTxt },
    })
    expect(updateVideoAdmin).toHaveBeenCalledTimes(1)
    expect(updateVideoAdmin).toHaveBeenCalledWith('pptnc', 'v1', { transcriptionTXT: expectedTxt })
    expect(getUserTokensWithExpiry).not.toHaveBeenCalled()
    expect(YouTubeClient).not.toHaveBeenCalled()
    expect(mockDownloadPortugueseCaptions).not.toHaveBeenCalled()
  })

  it('sem SRT: baixa do YouTube 1 vez e grava 1 vez', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    mockDownloadPortugueseCaptions.mockResolvedValue(SRT)
    const expectedTxt = parseSrtToText(SRT)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      data: { transcriptionSRT: SRT, transcriptionTXT: expectedTxt },
    })
    expect(YouTubeClient).toHaveBeenCalledWith('access')
    expect(mockDownloadPortugueseCaptions).toHaveBeenCalledTimes(1)
    expect(mockDownloadPortugueseCaptions).toHaveBeenCalledWith('v1')
    expect(updateVideoAdmin).toHaveBeenCalledTimes(1)
    expect(updateVideoAdmin).toHaveBeenCalledWith('pptnc', 'v1', {
      transcriptionSRT: SRT,
      transcriptionTXT: expectedTxt,
    })
  })

  it('sem legenda no YouTube: 404 TRANSCRIPTION_UNAVAILABLE e não grava', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    mockDownloadPortugueseCaptions.mockResolvedValue(null)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(404)
    expect((await res.json()).error.code).toBe('TRANSCRIPTION_UNAVAILABLE')
    expect(mockDownloadPortugueseCaptions).toHaveBeenCalledTimes(1)
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })

  it('sem sessão: 401 AUTH_EXPIRED antes de qualquer leitura', async () => {
    vi.mocked(auth).mockResolvedValue(null as never)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('AUTH_EXPIRED')
    expect(getVideoAdmin).not.toHaveBeenCalled()
    expect(getUserTokensWithExpiry).not.toHaveBeenCalled()
    expect(YouTubeClient).not.toHaveBeenCalled()
  })

  it('vídeo inexistente: 404 NOT_FOUND sem chamar o YouTube', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue(null)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(404)
    expect((await res.json()).error.code).toBe('NOT_FOUND')
    expect(YouTubeClient).not.toHaveBeenCalled()
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })

  it('cota do YouTube esgotada: 429 QUOTA_EXCEEDED e não grava', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    mockDownloadPortugueseCaptions.mockRejectedValue(
      new YouTubeAPIError('YOUTUBE_QUOTA', 'quota exceeded', 403)
    )

    const res = await POST(req(), ctx)

    expect(res.status).toBe(429)
    expect((await res.json()).error.code).toBe('QUOTA_EXCEEDED')
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })

  it('sem SRT e token vencido: renova e baixa com o token renovado', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(getUserTokensWithExpiry).mockResolvedValue({
      accessToken: 'old-access',
      refreshToken: 'refresh',
      needsRefresh: true,
    } as never)
    vi.mocked(refreshUserToken).mockResolvedValue({
      accessToken: 'new-access',
      refreshToken: 'refresh',
      needsRefresh: false,
    } as never)
    mockDownloadPortugueseCaptions.mockResolvedValue(SRT)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(200)
    expect(refreshUserToken).toHaveBeenCalledWith('u1', 'refresh')
    expect(YouTubeClient).toHaveBeenCalledWith('new-access')
    expect(mockDownloadPortugueseCaptions).toHaveBeenCalledTimes(1)
  })

  it('sem SRT e falha ao renovar o token: 401 TOKEN_REFRESH_FAILED sem YouTube', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(getUserTokensWithExpiry).mockResolvedValue({
      accessToken: 'old-access',
      refreshToken: 'refresh',
      needsRefresh: true,
    } as never)
    vi.mocked(refreshUserToken).mockRejectedValue(new TokenRefreshError('invalid_grant', 400))

    const res = await POST(req(), ctx)

    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('TOKEN_REFRESH_FAILED')
    expect(YouTubeClient).not.toHaveBeenCalled()
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })

  it('sem SRT e sem tokens salvos: 401 NO_TOKENS sem YouTube', async () => {
    vi.mocked(getVideoAdmin).mockResolvedValue({ id: 'v1' } as never)
    vi.mocked(getUserTokensWithExpiry).mockResolvedValue(null)

    const res = await POST(req(), ctx)

    expect(res.status).toBe(401)
    expect((await res.json()).error.code).toBe('NO_TOKENS')
    expect(YouTubeClient).not.toHaveBeenCalled()
    expect(updateVideoAdmin).not.toHaveBeenCalled()
  })
})
