import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

const mockGetSitePackage = vi.fn()
const mockPatchSitePackageFields = vi.fn()
vi.mock('@/lib/firebase/site-package-admin', () => {
  class SitePackageStateError extends Error {
    constructor(public readonly code: 'NOT_FOUND' | 'NOT_DRAFT', message: string) {
      super(message)
    }
  }
  return {
    getSitePackage: (...args: unknown[]) => mockGetSitePackage(...args),
    patchSitePackageFields: (...args: unknown[]) => mockPatchSitePackageFields(...args),
    SitePackageStateError,
  }
})

const mockGetVideoAdmin = vi.fn()
vi.mock('@/lib/firebase/videos-admin', () => ({
  getVideoAdmin: (...args: unknown[]) => mockGetVideoAdmin(...args),
}))

vi.mock('@/lib/firebase/config', () => ({
  PODCAST_ID: 'pptnc',
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { SitePackageStateError } from '@/lib/firebase/site-package-admin'

import { GET, PATCH } from './route'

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

describe('PATCH /api/videos/[videoId]/site-package (story 33.5)', () => {
  const patchReq = (body: unknown) =>
    new Request('http://localhost/api/videos/video-1/site-package', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })

  beforeEach(() => {
    vi.clearAllMocks()
    mockAuthFn.mockResolvedValue(validSession)
    mockGetVideoAdmin.mockResolvedValue({ id: 'video-1', duration: 3600 })
    mockPatchSitePackageFields.mockResolvedValue(undefined)
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await PATCH(patchReq({ summary: 'x' }), ctx)
    expect(res.status).toBe(401)
    expect(mockPatchSitePackageFields).not.toHaveBeenCalled()
  })

  it('guarda as três partes, com os pontos ordenados pelo minuto', async () => {
    const unordered = [300, 60, 240, 120, 180].map((time) => ({ time, text: `P${time}` }))
    const res = await PATCH(patchReq({ summary: 'Resumo novo', keyPoints: unordered, guestsText: 'Conv' }), ctx)
    expect(res.status).toBe(200)
    expect(mockGetVideoAdmin).toHaveBeenCalledWith('pptnc', 'video-1')
    const [videoId, fields] = mockPatchSitePackageFields.mock.calls[0]
    expect(videoId).toBe('video-1')
    expect(fields.summary).toBe('Resumo novo')
    expect(fields.guestsText).toBe('Conv')
    expect(fields.keyPoints.map((p: { time: number }) => p.time)).toEqual([60, 120, 180, 240, 300])
  })

  it('400 com o campo apontado quando o minuto passa da duração', async () => {
    const bad = [60, 120, 180, 240, 3601].map((time) => ({ time, text: 'P' }))
    const res = await PATCH(patchReq({ keyPoints: bad }), ctx)
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(body.error.issues).toEqual([{ path: 'keyPoints.4.time', message: 'Minuto fora da duração do episódio' }])
    expect(mockPatchSitePackageFields).not.toHaveBeenCalled()
  })

  it('400 para 4 pontos, parte vazia, campo desconhecido e corpo inválido', async () => {
    const four = [60, 120, 180, 240].map((time) => ({ time, text: 'P' }))
    expect((await PATCH(patchReq({ keyPoints: four }), ctx)).status).toBe(400)
    expect((await PATCH(patchReq({ summary: '   ' }), ctx)).status).toBe(400)
    expect((await PATCH(patchReq({ status: 'reviewed' }), ctx)).status).toBe(400)
    expect((await PATCH(patchReq({}), ctx)).status).toBe(400)
    expect((await PATCH(patchReq('não é json'), ctx)).status).toBe(400)
    expect(mockPatchSitePackageFields).not.toHaveBeenCalled()
  })

  it('400 para texto acima do limite', async () => {
    const res = await PATCH(patchReq({ summary: 'x'.repeat(50_001) }), ctx)
    expect(res.status).toBe(400)
  })

  it('404 para vídeo inexistente', async () => {
    mockGetVideoAdmin.mockResolvedValue(null)
    expect((await PATCH(patchReq({ summary: 'x' }), ctx)).status).toBe(404)
  })

  it('409 quando o pacote já está Revisado', async () => {
    mockPatchSitePackageFields.mockRejectedValue(new SitePackageStateError('NOT_DRAFT', 'já revisado'))
    const res = await PATCH(patchReq({ summary: 'x' }), ctx)
    expect(res.status).toBe(409)
    expect((await res.json()).error.code).toBe('PACKAGE_REVIEWED')
  })

  it('404 quando não há pacote', async () => {
    mockPatchSitePackageFields.mockRejectedValue(new SitePackageStateError('NOT_FOUND', 'sem pacote'))
    expect((await PATCH(patchReq({ summary: 'x' }), ctx)).status).toBe(404)
  })

  it('500 na falha de gravação', async () => {
    mockPatchSitePackageFields.mockRejectedValue(new Error('boom'))
    expect((await PATCH(patchReq({ summary: 'x' }), ctx)).status).toBe(500)
  })
})
