import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { act, render, screen, waitFor } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { SiteTopicIntroView, SiteTopicView } from '@/hooks/use-site-topics'

const mockRunAsyncJob = vi.fn()
vi.mock('@/lib/jobs/run-async-job', () => ({
  runAsyncJob: (...args: unknown[]) => mockRunAsyncJob(...args),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { SITE_TOPIC_INTRO_MAX_LENGTH } from '@/lib/schemas/site-package'
import { resetSiteGenerationRegistry, SITE_GENERATION_TIMEOUT_MS } from '@/lib/site/site-generation-registry'

import { SITE_TOPIC_AUTOSAVE_DELAY_MS, SiteTopicEditor, validateTopicIntroText } from './site-topic-editor'

const draft: SiteTopicIntroView = {
  status: 'draft',
  text: 'Introdução gerada.',
  generatedAt: '2026-11-20T17:10:00.000Z',
}

const topic = (siteIntro: SiteTopicIntroView | null = null): SiteTopicView => ({
  id: 'Inteligência Artificial',
  name: 'Inteligência Artificial',
  episodeCount: 101,
  siteIntro,
})

function jsonResponse(body: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

const fetchMock = vi.fn()

function renderEditor(props: Partial<React.ComponentProps<typeof SiteTopicEditor>> = {}) {
  const defaults = {
    topic: topic(),
    onRefresh: vi.fn().mockResolvedValue(undefined),
    onIntroSaved: vi.fn(),
  }
  const merged = { ...defaults, ...props }
  return { ...render(<SiteTopicEditor {...merged} />), props: merged }
}

describe('SiteTopicEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSiteGenerationRegistry()
    global.fetch = fetchMock as unknown as typeof fetch
    // Releitura do tema antes da geração automática: por padrão, continua sem introdução.
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      !init?.method || init.method === 'GET'
        ? jsonResponse({ data: { siteIntro: null, siteIntroStatus: null } })
        : jsonResponse({ data: {} })
    )
  })

  afterEach(() => {
    fetchMock.mockReset()
  })

  it('tema Novo: gera sozinho uma vez, com o andamento; sem "Gerar", "Regerar" nem "Salvar revisão"', async () => {
    let resolveJob: (value: unknown) => void = () => {}
    mockRunAsyncJob.mockReturnValue(new Promise((resolve) => { resolveJob = resolve }))
    const { props } = renderEditor()

    expect(screen.getByText('Inteligência Artificial')).toBeInTheDocument()
    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('novo')
    expect(screen.getByText('Gerando a introdução do tema…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Regerar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Salvar revisão' })).not.toBeInTheDocument()
    // Relê o tema antes de gerar; a geração vai como "só se não existir".
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
    expect(fetchMock).toHaveBeenCalledWith('/api/site/topics/Intelig%C3%AAncia%20Artificial', expect.anything())
    expect(mockRunAsyncJob).toHaveBeenCalledWith(
      expect.objectContaining({
        url: '/api/site/topics/Intelig%C3%AAncia%20Artificial/generate',
        body: { onlyIfAbsent: true },
      })
    )

    resolveJob({ text: 'Nova' })
    await waitFor(() => expect(props.onRefresh).toHaveBeenCalledTimes(1))
  })

  it('StrictMode (efeito duplo): uma geração só', async () => {
    mockRunAsyncJob.mockReturnValue(new Promise(() => {}))
    render(
      <StrictMode>
        <SiteTopicEditor topic={topic()} onRefresh={vi.fn().mockResolvedValue(undefined)} onIntroSaved={vi.fn()} />
      </StrictMode>
    )
    expect(await screen.findByText('Gerando a introdução do tema…')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  it('falha na geração: erro à vista, sem gerar de novo sozinho; "Tentar novamente" gera', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockRejectedValueOnce(new Error('Prompt "Introdução do tema" (Site) não configurado em Configurações'))
    const { unmount } = renderEditor()

    expect(await screen.findByTestId('site-topic-error')).toHaveTextContent('não configurado em Configurações')
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    // Voltar ao tema depois do erro: mostra o erro, não regera.
    unmount()
    renderEditor()
    expect(screen.getByTestId('site-topic-error')).toHaveTextContent('não configurado em Configurações')
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    mockRunAsyncJob.mockResolvedValueOnce({ text: 'ok' })
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(2)
  })

  it('trocar de tema com o job rodando: o job segue; voltar mostra o andamento, sem gerar de novo', async () => {
    let resolveJob: (value: unknown) => void = () => {}
    mockRunAsyncJob.mockReturnValueOnce(new Promise((resolve) => { resolveJob = resolve }))
    const onRefresh = vi.fn().mockResolvedValue(undefined)
    const first = renderEditor({ onRefresh })
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))

    first.unmount()
    renderEditor({ onRefresh })
    expect(screen.getByText('Gerando a introdução do tema…')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveJob({ text: 'Nova' })
    })
    // A lista é relida uma vez (pelo job), mesmo com o editor remontado.
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  it('releitura antes de gerar acha introdução já gravada: não gera e relê a lista', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ data: { siteIntro: draft, siteIntroStatus: 'draft' } })
    )
    const onRefresh = vi.fn().mockResolvedValue(undefined)
    renderEditor({ onRefresh })

    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1))
    expect(mockRunAsyncJob).not.toHaveBeenCalled()
  })

  it('introdução gravada mas ilegível (estado cru sem siteIntro): não é Nova, não gera; "Regerar" sobrescreve com confirmação', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockResolvedValue({ text: 'Nova' })
    renderEditor({ topic: { ...topic(), siteIntroStatus: 'reviewed' } })

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('revisado')
    expect(screen.getByTestId('site-topic-unreadable')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockRunAsyncJob).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
    expect(mockRunAsyncJob.mock.calls[0][0]).not.toHaveProperty('body')
  })

  it('job travado: depois de 10 min encerra o acompanhamento, libera o tema e mostra o erro com "Tentar novamente"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let jobSignal: AbortSignal | undefined
      mockRunAsyncJob.mockImplementationOnce(({ signal }: { signal: AbortSignal }) => {
        jobSignal = signal
        return new Promise(() => {})
      })
      renderEditor()
      await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))

      await act(async () => {
        vi.advanceTimersByTime(SITE_GENERATION_TIMEOUT_MS + 1)
      })
      expect(await screen.findByTestId('site-topic-error')).toHaveTextContent('10 minutos')
      expect(jobSignal?.aborted).toBe(true)

      mockRunAsyncJob.mockResolvedValueOnce({ text: 'ok' })
      await act(async () => {
        screen.getByRole('button', { name: 'Tentar novamente' }).click()
      })
      await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(2))
    } finally {
      vi.useRealTimers()
    }
  })

  it('job concluído mas a releitura falha: "Tentar novamente" só relê, sem gerar de novo', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockResolvedValue({ text: 'Nova' })
    const onRefresh = vi.fn().mockRejectedValueOnce(new Error('Falha ao carregar os temas')).mockResolvedValue(undefined)
    renderEditor({ onRefresh })

    expect(await screen.findByTestId('site-topic-error')).toHaveTextContent('Falha ao carregar os temas')

    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(2))
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)
  })

  it('geração falha com introdução existente: "Tentar novamente" abre a confirmação e não gera até confirmar', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockRejectedValueOnce(new Error('Limite de requisições atingido.'))
    renderEditor({ topic: topic(draft) })

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)
    expect(await screen.findByTestId('site-topic-error')).toHaveTextContent('Limite de requisições atingido.')
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(screen.getByText('Regerar a introdução deste tema?')).toBeInTheDocument()
    expect(mockRunAsyncJob).toHaveBeenCalledTimes(1)

    mockRunAsyncJob.mockResolvedValueOnce({ text: 'Nova' })
    await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(2))
  })

  it('Rascunho: data de geração, texto editável, "Regerar" e "Salvar revisão"', () => {
    renderEditor({ topic: topic(draft) })

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('rascunho')
    expect(screen.getByTestId('site-topic-dates')).toHaveTextContent('Gerado em 20/11/2026')
    expect(screen.getByLabelText(/Introdução do tema/)).toHaveValue('Introdução gerada.')
    expect(screen.getByRole('button', { name: 'Regerar' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Salvar revisão' })).toBeInTheDocument()
  })

  it('"Regerar" pede confirmação; cancelar não gera', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockResolvedValue({ text: 'Nova' })
    renderEditor({ topic: topic({ ...draft, status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' }) })

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    expect(screen.getByText('Regerar a introdução deste tema?')).toBeInTheDocument()
    expect(screen.getByText(/o tema volta para Rascunho/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(mockRunAsyncJob).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)
    await waitFor(() => expect(mockRunAsyncJob).toHaveBeenCalledTimes(1))
  })

  it('regerar um Revisado com falha no aviso: mostra o erro e "Tentar de novo"', async () => {
    const user = userEvent.setup()
    mockRunAsyncJob.mockResolvedValue({
      text: 'Nova',
      siteNotify: { ok: false, code: 'HTTP_ERROR', message: 'o site respondeu 500' },
    })
    renderEditor({ topic: topic({ ...draft, status: 'reviewed' }) })

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    await user.click(screen.getAllByRole('button', { name: 'Regerar' }).at(-1)!)

    expect(await screen.findByTestId('site-topic-notify-error')).toHaveTextContent(
      'O texto voltou para Rascunho, mas o site não foi avisado para retirá-lo: o site respondeu 500.'
    )
  })

  it('"Salvar revisão" no Rascunho: guarda a edição pendente, depois envia a revisão e mostra "Site atualizado"', async () => {
    const user = userEvent.setup()
    const saved = { ...draft, status: 'reviewed' as const, text: 'Texto revisado', reviewedAt: '2026-11-21T19:45:00.000Z' }
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === 'PATCH'
        ? jsonResponse({ data: { updatedAt: 'x' } })
        : jsonResponse({ data: { intro: saved, notify: { ok: true } } })
    )
    const { props, rerender } = renderEditor({ topic: topic(draft) })

    const textarea = screen.getByLabelText(/Introdução do tema/)
    await user.clear(textarea)
    await user.type(textarea, 'Texto revisado')
    await user.click(screen.getByRole('button', { name: 'Salvar revisão' }))

    await waitFor(() => expect(props.onIntroSaved).toHaveBeenCalledWith(saved))
    const calls = fetchMock.mock.calls.map(([url, init]) => [url, init?.method, init?.body])
    expect(calls).toEqual([
      ['/api/site/topics/Intelig%C3%AAncia%20Artificial', 'PATCH', JSON.stringify({ text: 'Texto revisado' })],
      ['/api/site/topics/Intelig%C3%AAncia%20Artificial/review', 'POST', JSON.stringify({ text: 'Texto revisado' })],
    ])

    rerender(<SiteTopicEditor {...props} topic={topic(saved)} />)
    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('revisado')
    expect(screen.getByTestId('site-topic-dates')).toHaveTextContent('Revisado em 21/11/2026')
    expect(screen.getByTestId('site-topic-dates')).toHaveTextContent('Site atualizado')
    expect(screen.queryByTestId('site-topic-unsaved')).not.toBeInTheDocument()
  })

  it('"Salvar revisão" com a guarda falhando: não muda o estado', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: 'rede' } }, 500))
    renderEditor({ topic: topic(draft) })

    await user.type(screen.getByLabelText(/Introdução do tema/), ' Mais.')
    await user.click(screen.getByRole('button', { name: 'Salvar revisão' }))

    expect(await screen.findByTestId('site-topic-review-error')).toHaveTextContent('o texto continua Rascunho')
    expect(fetchMock.mock.calls.every(([, init]) => init?.method === 'PATCH')).toBe(true)
  })

  it('Revisado: nada é guardado sozinho; a edição só entra pelo "Salvar revisão"', async () => {
    const user = userEvent.setup()
    renderEditor({ topic: topic({ ...draft, status: 'reviewed' }) })

    await user.type(screen.getByLabelText(/Introdução do tema/), '!')
    expect(screen.getByTestId('site-topic-unsaved')).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, SITE_TOPIC_AUTOSAVE_DELAY_MS + 200))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('aviso que falha no "Salvar revisão": erro à vista e "Tentar de novo" refaz só o aviso', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ data: { intro: { ...draft, status: 'reviewed' }, notify: { ok: false, code: 'TIMEOUT', message: 'o site não respondeu em 15 s' } } })
    )
    renderEditor({ topic: topic(draft) })

    await user.click(screen.getByRole('button', { name: 'Salvar revisão' }))
    expect(await screen.findByTestId('site-topic-notify-error')).toHaveTextContent(
      'O texto foi salvo como Revisado, mas o site não foi atualizado: o site não respondeu em 15 s.'
    )

    fetchMock.mockResolvedValueOnce(jsonResponse({ data: { notify: { ok: true } } }))
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))

    expect(fetchMock).toHaveBeenLastCalledWith('/api/site/topics/Intelig%C3%AAncia%20Artificial/notify', { method: 'POST' })
    await waitFor(() => expect(screen.queryByTestId('site-topic-notify-error')).not.toBeInTheDocument())
    expect(screen.getByTestId('site-topic-dates')).toHaveTextContent('Site atualizado')
  })

  it('texto vazio: não salva e aponta o erro', async () => {
    const user = userEvent.setup()
    renderEditor({ topic: topic(draft) })

    await user.clear(screen.getByLabelText(/Introdução do tema/))
    expect(screen.getByText('Campo vazio')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Salvar revisão' }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('site-topic-review-error')).toHaveTextContent('Corrija o texto')
  })

  it('erro do servidor no "Salvar revisão" fica à vista', async () => {
    const user = userEvent.setup()
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: 'Erro ao salvar a revisão da introdução do tema' } }, 500))
    renderEditor({ topic: topic(draft) })

    await user.click(screen.getByRole('button', { name: 'Salvar revisão' }))
    expect(await screen.findByTestId('site-topic-review-error')).toHaveTextContent('Erro ao salvar a revisão')
  })

  describe('guarda automática do Rascunho (decisão de 29/11)', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
    })
    afterEach(() => {
      vi.useRealTimers()
    })

    it('grava o texto válido depois do debounce, atualiza a lista e bloqueia "Regerar" enquanto pendente', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      fetchMock.mockResolvedValue(jsonResponse({ data: { updatedAt: 'x' } }))
      const { props } = renderEditor({ topic: topic(draft) })

      await user.type(screen.getByLabelText(/Introdução do tema/), ' Mais.')
      expect(screen.getByRole('button', { name: 'Regerar' })).toBeDisabled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(SITE_TOPIC_AUTOSAVE_DELAY_MS)
      })

      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/site/topics/Intelig%C3%AAncia%20Artificial',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ text: 'Introdução gerada. Mais.' }) })
      )
      await waitFor(() =>
        expect(props.onIntroSaved).toHaveBeenCalledWith({ ...draft, text: 'Introdução gerada. Mais.' })
      )
      await waitFor(() => expect(screen.getByRole('button', { name: 'Regerar' })).toBeEnabled())
    })

    it('texto inválido não é guardado', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderEditor({ topic: topic(draft) })

      await user.clear(screen.getByLabelText(/Introdução do tema/))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(SITE_TOPIC_AUTOSAVE_DELAY_MS + 100)
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    it('avisa a edição não gravada: com flush no Rascunho válido, sem flush quando inválido', async () => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      fetchMock.mockResolvedValue(jsonResponse({ data: { updatedAt: 'x' } }))
      const onDirtyChange = vi.fn()
      renderEditor({ topic: topic(draft), onDirtyChange })

      const textarea = screen.getByLabelText(/Introdução do tema/)
      await user.type(textarea, '!')
      const [dirty, flush] = onDirtyChange.mock.calls.at(-1)!
      expect(dirty).toBe(true)
      expect(typeof flush).toBe('function')

      await act(async () => {
        await flush()
      })
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/site/topics/Intelig%C3%AAncia%20Artificial',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ text: 'Introdução gerada.!' }) })
      )
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false, undefined))

      await user.clear(textarea)
      expect(onDirtyChange).toHaveBeenLastCalledWith(true, undefined)
    })
  })
})

describe('validateTopicIntroText', () => {
  it('vazio e acima do limite', () => {
    expect(validateTopicIntroText('  ')).toBe('Campo vazio')
    expect(validateTopicIntroText('a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1))).toContain('acima')
    expect(validateTopicIntroText('ok')).toBeUndefined()
  })
})
