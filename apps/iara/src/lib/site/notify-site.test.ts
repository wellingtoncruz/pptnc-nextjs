import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockLog = vi.fn()
vi.mock('@/lib/logger', () => ({
  log: (...args: unknown[]) => mockLog(...args),
}))

import { NOT_CONFIGURED_MESSAGE, NOTIFY_SITE_TIMEOUT_MS, notifySite } from './notify-site'

const URL_ = 'http://localhost:3001/api/revalidate'
const KEY = 'segredo-de-teste-123'

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('notifySite', () => {
  const mockFetch = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', mockFetch)
    vi.stubEnv('SITE_REVALIDATE_URL', URL_)
    vi.stubEnv('SITE_REVALIDATE_KEY', KEY)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('POST com a chave no cabeçalho e o corpo do episódio; sucesso só com 200', async () => {
    mockFetch.mockResolvedValue(jsonResponse(200, { revalidated: ['/'] }))

    await expect(notifySite({ type: 'episode', videoId: 'v1' })).resolves.toEqual({ ok: true })

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe(URL_)
    expect(init.method).toBe('POST')
    expect(init.headers['X-Revalidate-Key']).toBe(KEY)
    expect(JSON.parse(init.body)).toEqual({ type: 'episode', videoId: 'v1' })
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('corpo do tema', async () => {
    mockFetch.mockResolvedValue(jsonResponse(200, {}))
    await notifySite({ type: 'topic', name: 'Tecnologia' })
    expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ type: 'topic', name: 'Tecnologia' })
  })

  it('outro 2xx não conta como sucesso', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 204 }))
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toEqual({ ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 204' })
  })

  it('env ausente: falha com motivo próprio, sem chamar o site', async () => {
    vi.stubEnv('SITE_REVALIDATE_KEY', '')
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toEqual({ ok: false, code: 'NOT_CONFIGURED', message: NOT_CONFIGURED_MESSAGE })
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('URL ausente também é "não configurado"', async () => {
    vi.stubEnv('SITE_REVALIDATE_URL', '')
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toMatchObject({ ok: false, code: 'NOT_CONFIGURED' })
  })

  it('chave errada (401): mensagem própria', async () => {
    mockFetch.mockResolvedValue(new Response(null, { status: 401 }))
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toEqual({ ok: false, code: 'HTTP_ERROR', message: 'o site recusou a chave do aviso (401)' })
  })

  it('erro do site: devolve o status e a mensagem do site', async () => {
    mockFetch.mockResolvedValue(jsonResponse(500, { error: { code: 'READ_FAILED', message: 'timeout lendo o banco' } }))
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toEqual({ ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500: timeout lendo o banco' })
  })

  it('site fora do ar: erro de rede', async () => {
    mockFetch.mockRejectedValue(new TypeError('fetch failed'))
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(result).toEqual({ ok: false, code: 'NETWORK_ERROR', message: 'não foi possível falar com o site (fetch failed)' })
  })

  it('prazo de 15 s estourado', async () => {
    const timeout = new Error('The operation was aborted due to timeout')
    timeout.name = 'TimeoutError'
    mockFetch.mockRejectedValue(timeout)
    const result = await notifySite({ type: 'episode', videoId: 'v1' })
    expect(NOTIFY_SITE_TIMEOUT_MS).toBe(15_000)
    expect(result).toEqual({ ok: false, code: 'TIMEOUT', message: 'o site não respondeu em 15 s' })
  })

  it('a chave nunca vai para o log', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse(200, {}))
    await notifySite({ type: 'episode', videoId: 'v1' })
    mockFetch.mockResolvedValueOnce(jsonResponse(500, { error: { message: 'x' } }))
    await notifySite({ type: 'episode', videoId: 'v1' })
    mockFetch.mockRejectedValueOnce(new TypeError('fetch failed'))
    await notifySite({ type: 'episode', videoId: 'v1' })

    expect(mockLog).toHaveBeenCalled()
    expect(JSON.stringify(mockLog.mock.calls)).not.toContain(KEY)
  })
})
