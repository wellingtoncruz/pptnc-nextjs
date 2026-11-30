import type { Session } from 'next-auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockAuthFn = vi.fn<() => Promise<Session | null>>()
vi.mock('@/lib/auth', () => ({
  auth: () => mockAuthFn(),
}))

const calls: string[] = []
const mockGetSitePackage = vi.fn()
const mockMarkSitePackageReviewed = vi.fn()
vi.mock('@/lib/firebase/site-package-admin', () => {
  class SitePackageStateError extends Error {
    constructor(public readonly code: 'NOT_FOUND' | 'NOT_DRAFT', message: string) {
      super(message)
    }
  }
  return {
    getSitePackage: (...args: unknown[]) => mockGetSitePackage(...args),
    markSitePackageReviewed: (...args: unknown[]) => {
      calls.push('save')
      return mockMarkSitePackageReviewed(...args)
    },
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

const mockNotifySite = vi.fn()
vi.mock('@/lib/site/notify-site', () => ({
  notifySite: (...args: unknown[]) => {
    calls.push('notify')
    return mockNotifySite(...args)
  },
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { SitePackageStateError } from '@/lib/firebase/site-package-admin'

import { POST } from './route'

const validSession = {
  user: { id: 'user-1', name: 'Test', email: 'test@test.com', role: 'admin' },
  expires: new Date(Date.now() + 86400000).toISOString(),
} as Session

const ctx = { params: Promise.resolve({ videoId: 'video-1' }) }
const req = (body: unknown) =>
  new Request('http://localhost/api/videos/video-1/site-package/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
const ts = (iso: string) => ({ toDate: () => new Date(iso) })
const points = (ids: number[]) => ids.map((id) => `Ponto ${id}`)
const content = (overrides: Record<string, unknown> = {}) => ({
  summary: 'Resumo',
  keyPoints: points([300, 60, 240, 120, 180]),
  guestsText: 'Convidados',
  ...overrides,
})

describe('POST /api/videos/[videoId]/site-package/review', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    calls.length = 0
    mockAuthFn.mockResolvedValue(validSession)
    mockGetVideoAdmin.mockResolvedValue({ id: 'video-1', duration: 3600 })
    mockMarkSitePackageReviewed.mockResolvedValue(undefined)
    mockNotifySite.mockResolvedValue({ ok: true })
    mockGetSitePackage.mockResolvedValue({
      status: 'reviewed',
      summary: 'Resumo',
      keyPoints: points([60, 120, 180, 240, 300]),
      guestsText: 'Convidados',
      generatedAt: ts('2026-11-28T10:00:00.000Z'),
      reviewedAt: ts('2026-11-29T10:00:00.000Z'),
    })
  })

  it('returns 401 when not authenticated', async () => {
    mockAuthFn.mockResolvedValue(null)
    const res = await POST(req(content()), ctx)
    expect(res.status).toBe(401)
    expect(mockMarkSitePackageReviewed).not.toHaveBeenCalled()
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('grava como Revisado (pontos na ordem enviada) e só então avisa o site', async () => {
    const res = await POST(req(content()), ctx)
    expect(res.status).toBe(200)

    expect(calls).toEqual(['save', 'notify'])
    const [videoId, saved] = mockMarkSitePackageReviewed.mock.calls[0]
    expect(videoId).toBe('video-1')
    expect(saved.keyPoints).toEqual(points([300, 60, 240, 120, 180]))
    expect(mockNotifySite).toHaveBeenCalledWith({ type: 'episode', videoId: 'video-1' })

    const body = await res.json()
    expect(body.data.notify).toEqual({ ok: true })
    expect(body.data.package).toMatchObject({
      status: 'reviewed',
      generatedAt: '2026-11-28T10:00:00.000Z',
      reviewedAt: '2026-11-29T10:00:00.000Z',
    })
  })

  it('aviso que falha não desfaz a revisão: 200 com o motivo separado', async () => {
    const failure = { ok: false, code: 'HTTP_ERROR', message: 'o site recusou a chave do aviso (401)' }
    mockNotifySite.mockResolvedValue(failure)
    const res = await POST(req(content()), ctx)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.notify).toEqual(failure)
    expect(body.data.package.status).toBe('reviewed')
  })

  it('env ausente: Revisado, com "aviso ao site não configurado"', async () => {
    mockNotifySite.mockResolvedValue({ ok: false, code: 'NOT_CONFIGURED', message: 'aviso ao site não configurado' })
    const body = await (await POST(req(content()), ctx)).json()
    expect(mockMarkSitePackageReviewed).toHaveBeenCalled()
    expect(body.data.notify.message).toBe('aviso ao site não configurado')
  })

  it('pacote inválido: não grava, não avisa e aponta o campo', async () => {
    const res = await POST(req(content({ keyPoints: points([60, 120, 180, 240]) })), ctx)
    expect(res.status).toBe(400)
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR')

    const out = await POST(req(content({ keyPoints: [...points([60, 120, 180, 240]), 'x'.repeat(161)] })), ctx)
    expect(out.status).toBe(400)
    const outBody = await out.json()
    expect(outBody.error.issues[0]).toEqual({
      path: 'keyPoints.4',
      message: 'Ponto acima de 160 caracteres: encurte para salvar a revisão',
    })
    expect(outBody.error.message).toContain('Ponto acima de 160 caracteres: encurte para salvar a revisão')

    expect((await POST(req(content({ guestsText: '' })), ctx)).status).toBe(400)
    expect((await POST(req('x'), ctx)).status).toBe(400)
    expect(mockMarkSitePackageReviewed).not.toHaveBeenCalled()
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('falha na gravação: 500 e o site não é avisado', async () => {
    mockMarkSitePackageReviewed.mockRejectedValue(new Error('boom'))
    const res = await POST(req(content()), ctx)
    expect(res.status).toBe(500)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('sem pacote: 404 e o site não é avisado', async () => {
    mockMarkSitePackageReviewed.mockRejectedValue(new SitePackageStateError('NOT_FOUND', 'sem pacote'))
    expect((await POST(req(content()), ctx)).status).toBe(404)
    expect(mockNotifySite).not.toHaveBeenCalled()
  })

  it('vídeo inexistente: 404', async () => {
    mockGetVideoAdmin.mockResolvedValue(null)
    expect((await POST(req(content()), ctx)).status).toBe(404)
  })

  it('releitura que falha devolve package nulo, mantendo o aviso', async () => {
    mockGetSitePackage.mockRejectedValue(new Error('read'))
    const body = await (await POST(req(content()), ctx)).json()
    expect(body.data).toEqual({ package: null, notify: { ok: true } })
  })
})
