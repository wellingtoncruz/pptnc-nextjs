import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { act, renderHook, waitFor } from '@/test-utils'

// A geração usa runAsyncJob (job + polling); a leitura segue em fetch.
vi.mock('@/lib/jobs/run-async-job', () => ({ runAsyncJob: vi.fn() }))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { runAsyncJob } from '@/lib/jobs/run-async-job'
import { resetSiteGenerationRegistry } from '@/lib/site/site-generation-registry'
import { useSitePackage } from './use-site-package'

const mockRunAsyncJob = vi.mocked(runAsyncJob)
const mockFetch = vi.fn()

const keyPoints = [60, 120, 180, 240, 300].map((n) => `Ponto ${n}`)
const draftPackage = {
  status: 'draft',
  summary: 'Resumo',
  keyPoints,
  guestsText: 'Convidados',
  generatedAt: '2026-11-28T10:00:00.000Z',
}

const okJson = (data: unknown) => ({ ok: true, json: () => Promise.resolve({ data }) })

describe('useSitePackage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSiteGenerationRegistry()
    global.fetch = mockFetch
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('não busca nada sem videoId', () => {
    const { result } = renderHook(() => useSitePackage(null))

    expect(result.current.sitePackage).toBeNull()
    expect(result.current.isLoading).toBe(false)
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('lê o pacote existente', async () => {
    mockFetch.mockResolvedValueOnce(okJson(draftPackage))

    const { result } = renderHook(() => useSitePackage('video-1'))

    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(mockFetch).toHaveBeenCalledWith('/api/videos/video-1/site-package', expect.anything())
    expect(result.current.sitePackage).toEqual(draftPackage)
    expect(result.current.error).toBeNull()
  })

  it('episódio sem pacote (Novo) fica com sitePackage null', async () => {
    mockFetch.mockResolvedValueOnce(okJson(null))

    const { result } = renderHook(() => useSitePackage('video-1'))

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.sitePackage).toBeNull()
  })

  it('gera pelo job, relê o pacote e avisa o chamador', async () => {
    mockFetch.mockResolvedValueOnce(okJson(null)).mockResolvedValueOnce(okJson(draftPackage))
    mockRunAsyncJob.mockResolvedValueOnce({ summary: 'Resumo' })
    const onGenerated = vi.fn()

    const { result } = renderHook(() => useSitePackage('video-1', { onGenerated }))
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    await act(async () => {
      await result.current.generate()
    })

    expect(mockRunAsyncJob).toHaveBeenCalledWith(expect.objectContaining({
      url: '/api/videos/video-1/site-package/generate',
    }))
    expect(result.current.sitePackage).toEqual(draftPackage)
    expect(result.current.isGenerating).toBe(false)
    expect(onGenerated).toHaveBeenCalledTimes(1)
  })

  it('mostra isGenerating durante a geração', async () => {
    mockFetch.mockResolvedValueOnce(okJson(null))
    let resolveJob: (value: unknown) => void = () => {}
    mockRunAsyncJob.mockReturnValueOnce(new Promise((resolve) => { resolveJob = resolve }))

    const { result } = renderHook(() => useSitePackage('video-1'))
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    act(() => {
      void result.current.generate()
    })

    await waitFor(() => expect(result.current.isGenerating).toBe(true))

    mockFetch.mockResolvedValueOnce(okJson(draftPackage))
    await act(async () => {
      resolveJob({})
    })
    await waitFor(() => expect(result.current.isGenerating).toBe(false))
  })

  it('erro na geração: guarda a mensagem, não avisa o chamador, e retry gera de novo', async () => {
    mockFetch.mockResolvedValueOnce(okJson(null))
    mockRunAsyncJob.mockRejectedValueOnce(new Error('Episódio sem transcrição'))
    const onGenerated = vi.fn()

    const { result } = renderHook(() => useSitePackage('video-1', { onGenerated }))
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    await act(async () => {
      await result.current.generate()
    })

    expect(result.current.error).toBe('Episódio sem transcrição')
    expect(onGenerated).not.toHaveBeenCalled()

    mockRunAsyncJob.mockResolvedValueOnce({})
    mockFetch.mockResolvedValueOnce(okJson(draftPackage))
    await act(async () => {
      result.current.retry()
    })

    await waitFor(() => expect(result.current.sitePackage).toEqual(draftPackage))
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)
    expect(result.current.error).toBeNull()
  })

  it('erro na leitura: retry relê (não gera)', async () => {
    mockFetch.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: { message: 'Falhou' } }) })

    const { result } = renderHook(() => useSitePackage('video-1'))
    await waitFor(() => expect(result.current.error).toBe('Falhou'))

    mockFetch.mockResolvedValueOnce(okJson(draftPackage))
    await act(async () => {
      result.current.retry()
    })

    await waitFor(() => expect(result.current.sitePackage).toEqual(draftPackage))
    expect(mockRunAsyncJob).not.toHaveBeenCalled()
  })

  it('job concluído mas releitura falhou: a falha é de leitura e retry só relê', async () => {
    mockFetch
      .mockResolvedValueOnce(okJson(null))
      .mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: { message: 'Falha ao reler' } }) })
    mockRunAsyncJob.mockResolvedValueOnce({})
    const onGenerated = vi.fn()

    const { result } = renderHook(() => useSitePackage('video-1', { onGenerated }))
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    await act(async () => {
      await result.current.generate()
    })

    expect(result.current.error).toBe('Falha ao reler')
    expect(result.current.failedAction).toBe('load')
    expect(onGenerated).toHaveBeenCalledTimes(1)

    mockFetch.mockResolvedValueOnce(okJson(draftPackage))
    await act(async () => {
      result.current.retry()
    })

    await waitFor(() => expect(result.current.sitePackage).toEqual(draftPackage))
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  describe('story 33.5: revisão e aviso ao site', () => {
    const content = { summary: 'Resumo editado', keyPoints, guestsText: 'Convidados' }
    const reviewedPackage = { ...draftPackage, ...content, status: 'reviewed', reviewedAt: '2026-11-29T10:00:00.000Z' }

    async function loaded(onGenerated?: () => void) {
      mockFetch.mockResolvedValueOnce(okJson(draftPackage))
      const hook = renderHook(() => useSitePackage('video-1', { onGenerated }))
      await waitFor(() => expect(hook.result.current.isLoading).toBe(false))
      return hook
    }

    it('saveDraft faz PATCH das três partes', async () => {
      const { result } = await loaded()
      mockFetch.mockResolvedValueOnce(okJson({ updatedAt: 'x' }))
      await act(async () => {
        await result.current.saveDraft(content)
      })
      expect(mockFetch).toHaveBeenLastCalledWith('/api/videos/video-1/site-package', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify(content),
      }))
    })

    it('saveDraft lança a mensagem do servidor na falha', async () => {
      const { result } = await loaded()
      mockFetch.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: { message: 'já revisado' } }) })
      await expect(result.current.saveDraft(content)).rejects.toThrow('já revisado')
    })

    it('saveReview grava, atualiza o pacote, mostra "Site atualizado" e recarrega a lista', async () => {
      const onGenerated = vi.fn()
      const { result } = await loaded(onGenerated)
      mockFetch.mockResolvedValueOnce(okJson({ package: reviewedPackage, notify: { ok: true } }))

      let outcome
      await act(async () => {
        outcome = await result.current.saveReview(content)
      })

      expect(outcome).toEqual({ ok: true })
      expect(mockFetch).toHaveBeenLastCalledWith('/api/videos/video-1/site-package/review', expect.objectContaining({ method: 'POST' }))
      expect(result.current.sitePackage).toEqual(reviewedPackage)
      expect(result.current.notify).toEqual({ status: 'ok', source: 'review' })
      expect(onGenerated).toHaveBeenCalledTimes(1)
    })

    it('aviso que falha: pacote Revisado, erro à vista e "Tentar de novo" refaz só o aviso', async () => {
      const { result } = await loaded()
      mockFetch.mockResolvedValueOnce(okJson({
        package: reviewedPackage,
        notify: { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' },
      }))
      await act(async () => {
        await result.current.saveReview(content)
      })
      expect(result.current.sitePackage?.status).toBe('reviewed')
      expect(result.current.notify).toEqual({ status: 'error', source: 'review', message: 'o site respondeu 500' })

      mockFetch.mockResolvedValueOnce(okJson({ notify: { ok: true } }))
      await act(async () => {
        await result.current.retryNotify()
      })
      expect(mockFetch).toHaveBeenLastCalledWith('/api/videos/video-1/site-package/notify', { method: 'POST' })
      expect(result.current.notify).toEqual({ status: 'ok', source: 'review' })
    })

    it('resposta com package nulo: relê o pacote pelo GET', async () => {
      const { result } = await loaded()
      mockFetch
        .mockResolvedValueOnce(okJson({ package: null, notify: { ok: true } }))
        .mockResolvedValueOnce(okJson(reviewedPackage))
      await act(async () => {
        await result.current.saveReview(content)
      })
      expect(mockFetch).toHaveBeenLastCalledWith('/api/videos/video-1/site-package', expect.anything())
      expect(result.current.sitePackage).toEqual(reviewedPackage)
      expect(result.current.notify).toEqual({ status: 'ok', source: 'review' })
    })

    it('gravação recusada: devolve a mensagem e não muda o pacote', async () => {
      const { result } = await loaded()
      mockFetch.mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: { message: 'Texto do site inválido' } }) })
      let outcome
      await act(async () => {
        outcome = await result.current.saveReview(content)
      })
      expect(outcome).toEqual({ ok: false, message: 'Texto do site inválido' })
      expect(result.current.sitePackage).toEqual(draftPackage)
      expect(result.current.notify).toEqual({ status: 'idle' })
    })

    it('regerar um Revisado: o resultado do aviso vem do job', async () => {
      const { result } = await loaded()
      mockRunAsyncJob.mockResolvedValueOnce({
        summary: 'x',
        siteNotify: { ok: false, code: 'NOT_CONFIGURED', message: 'aviso ao site não configurado' },
      })
      mockFetch.mockResolvedValueOnce(okJson(draftPackage))
      await act(async () => {
        await result.current.generate()
      })
      expect(result.current.notify).toEqual({
        status: 'error',
        source: 'regenerate',
        message: 'aviso ao site não configurado',
      })
    })
  })
})
