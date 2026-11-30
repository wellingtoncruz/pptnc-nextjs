/**
 * Geração automática na aba Site (decisão do Wellington de 30/11/2026), com o
 * hook real (`useSitePackage`) e o registro real: só o job (`runAsyncJob`) e a
 * leitura (`fetch`) são simulados. Cobre o StrictMode, a troca de episódio no
 * meio do job e o erro que não re-dispara.
 */
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { act, render, screen, waitFor } from '@/test-utils'
import userEvent from '@testing-library/user-event'

const mockRunAsyncJob = vi.fn()
vi.mock('@/lib/jobs/run-async-job', () => ({
  runAsyncJob: (...args: unknown[]) => mockRunAsyncJob(...args),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { resetSiteGenerationRegistry, SITE_GENERATION_TIMEOUT_MS } from '@/lib/site/site-generation-registry'
import type { VideoSummary } from '@/types/video'

import { SiteWorkPanel } from './site-work-panel'

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOi'

const VIDEOS: Record<string, VideoSummary> = {
  'ep-1': { id: 'ep-1', title: 'Episódio 1', duration: 3600, status: 'sent', videoType: 'episode', transcriptionSRT: SRT },
  'ep-2': { id: 'ep-2', title: 'Episódio 2', duration: 3600, status: 'sent', videoType: 'episode', transcriptionSRT: SRT },
  'ep-3': { id: 'ep-3', title: 'Episódio 3', duration: 3600, status: 'sent', videoType: 'episode' },
}

const pkg = (n: number) => ({
  status: 'draft',
  summary: `Resumo ${n}`,
  keyPoints: [1, 2, 3, 4, 5].map((i) => `Ponto ${i}`),
  guestsText: 'Convidados',
  generatedAt: '2026-11-30T10:00:00.000Z',
})

/** Pacote gravado por episódio (o que o GET devolve). */
let stored: Record<string, unknown>
/** GETs que ficam pendentes até serem liberados (troca rápida de seleção). */
let holdReads = false
const heldReads: Array<() => void> = []

const fetchMock = vi.fn(async (url: string) => {
  const videoId = url.split('/')[3]
  if (holdReads) await new Promise<void>((resolve) => heldReads.push(resolve))
  return { ok: true, json: async () => ({ data: stored[videoId] ?? null }) } as Response
})

/** Como o layout: a área de trabalho é remontada a cada troca (`key`). */
function Panel({ id }: { id: string }) {
  return <SiteWorkPanel key={id} videoId={id} video={VIDEOS[id]} />
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('SiteWorkPanel — geração automática', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSiteGenerationRegistry()
    stored = {}
    holdReads = false
    heldReads.length = 0
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('episódio Novo em StrictMode: gera uma vez só, mostra o andamento e depois o texto', async () => {
    const job = deferred<null>()
    mockRunAsyncJob.mockReturnValue(job.promise)

    render(
      <StrictMode>
        <Panel id="ep-1" />
      </StrictMode>
    )

    expect(await screen.findByText('Gerando o texto do site…')).toBeInTheDocument()
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
    // Geração automática: "só se não existir" no servidor.
    expect(mockRunAsyncJob).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/api/videos/ep-1/site-package/generate', body: { onlyIfAbsent: true } })
    )
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()

    stored['ep-1'] = pkg(1)
    await act(async () => job.resolve(null))

    expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  it('episódio com pacote não gera', async () => {
    stored['ep-1'] = pkg(1)
    render(<Panel id="ep-1" />)

    expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()
    expect(mockRunAsyncJob).not.toHaveBeenCalled()
  })

  it('sem transcrição: mostra o motivo e não gera', async () => {
    render(<Panel id="ep-3" />)

    expect(await screen.findByTestId('site-work-no-transcription')).toBeInTheDocument()
    expect(mockRunAsyncJob).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
  })

  it('erro: mostra o erro, não regera sozinho (nem ao voltar ao episódio); "Tentar novamente" gera', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockRejectedValueOnce(new Error('Resposta da IA fora das regras'))

    const { rerender } = render(<Panel id="ep-1" />)
    expect(await screen.findByText('Resposta da IA fora das regras')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    // Sai para outro episódio (com pacote) e volta.
    stored['ep-2'] = pkg(2)
    rerender(<Panel id="ep-2" />)
    expect(await screen.findByDisplayValue('Resumo 2')).toBeInTheDocument()
    rerender(<Panel id="ep-1" />)
    expect(await screen.findByText('Resposta da IA fora das regras')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    stored['ep-1'] = pkg(1)
    mockRunAsyncJob.mockResolvedValueOnce(null)
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)
  })

  it('trocar de episódio no meio do job: o outro gera o seu; voltar mostra o andamento, sem gerar de novo', async () => {
    const job1 = deferred<null>()
    const job2 = deferred<null>()
    mockRunAsyncJob.mockImplementation(({ url }: { url: string }) =>
      url.includes('ep-1') ? job1.promise : job2.promise
    )

    const { rerender } = render(<Panel id="ep-1" />)
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))

    rerender(<Panel id="ep-2" />)
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(2))
    expect(mockRunAsyncJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: '/api/videos/ep-2/site-package/generate' })
    )

    rerender(<Panel id="ep-1" />)
    expect(await screen.findByText('Gerando o texto do site…')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)

    stored['ep-1'] = pkg(1)
    await act(async () => job1.resolve(null))
    expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)

    stored['ep-2'] = pkg(2)
    await act(async () => job2.resolve(null))
  })

  it('troca rápida antes de o pacote carregar: o episódio deixado não gera', async () => {
    mockRunAsyncJob.mockReturnValue(new Promise(() => {}))
    holdReads = true

    const { rerender } = render(<Panel id="ep-1" />)
    rerender(<Panel id="ep-2" />)
    holdReads = false
    await act(async () => {
      heldReads.forEach((release) => release())
    })

    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
    expect(mockRunAsyncJob).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/api/videos/ep-2/site-package/generate' })
    )
  })

  it('servidor responde que o pacote já existe: a tela mostra o pacote gravado, sem sobrescrever', async () => {
    mockRunAsyncJob.mockImplementation(async () => {
      // Outro caminho (ex.: o lote) gravou entre a leitura e a geração.
      stored['ep-1'] = pkg(9)
      return { alreadyExists: true }
    })
    render(<Panel id="ep-1" />)

    expect(await screen.findByDisplayValue('Resumo 9')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  it('job travado: depois de 10 min encerra o acompanhamento, libera o episódio e mostra o erro; "Tentar novamente" gera', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let jobSignal: AbortSignal | undefined
      mockRunAsyncJob.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => {
        jobSignal = signal
        return new Promise(() => {})
      })
      render(<Panel id="ep-1" />)
      await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
      expect(screen.getByText('Gerando o texto do site…')).toBeInTheDocument()

      await act(async () => {
        vi.advanceTimersByTime(SITE_GENERATION_TIMEOUT_MS + 1)
      })
      expect(await screen.findByText(/10 minutos/)).toBeInTheDocument()
      // O polling foi cancelado: nada fica rodando em segundo plano.
      expect(jobSignal?.aborted).toBe(true)

      stored['ep-1'] = pkg(1)
      mockRunAsyncJob.mockResolvedValueOnce(null)
      await act(async () => {
        screen.getByRole('button', { name: 'Tentar novamente' }).click()
      })
      expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()
      expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Regerar volta a funcionar depois do teto (com pacote na tela) e sobrescreve', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      stored['ep-1'] = pkg(1)
      mockRunAsyncJob.mockImplementationOnce(() => new Promise(() => {}))
      render(<Panel id="ep-1" />)
      expect(await screen.findByDisplayValue('Resumo 1')).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Regerar' }))
      await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)
      expect(mockRunAsyncJob.mock.calls[0][0]).not.toHaveProperty('body')

      await act(async () => {
        vi.advanceTimersByTime(SITE_GENERATION_TIMEOUT_MS + 1)
      })
      expect(await screen.findByText(/10 minutos/)).toBeInTheDocument()
      expect(screen.getAllByRole('button', { name: 'Regerar' })[0]).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })
})
