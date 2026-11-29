import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { act, render, screen, waitFor } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { SiteNotifyState, SitePackageView } from '@/hooks/use-site-package'

vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { SITE_PACKAGE_AUTOSAVE_DELAY_MS, SitePackageEditor, validateEditorState } from './site-package-editor'

const keyPoints = [65, 700, 1445, 2271, 3000].map((time, i) => ({ time, text: `Ponto ${i + 1}` }))
const pkg = (overrides: Partial<SitePackageView> = {}): SitePackageView => ({
  status: 'draft',
  summary: 'O resumo do episódio.',
  keyPoints,
  guestsText: 'Sobre a convidada.',
  generatedAt: '2026-11-20T17:02:00.000Z',
  ...overrides,
})

const DURATION = 3600

describe('SitePackageEditor', () => {
  let actions: HTMLDivElement
  const onSaveDraft = vi.fn()
  const onSaveReview = vi.fn()
  const onRetryNotify = vi.fn()
  const onDirtyChange = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    actions = document.createElement('div')
    document.body.appendChild(actions)
    onSaveDraft.mockResolvedValue(undefined)
    onSaveReview.mockResolvedValue({ ok: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    actions.remove()
  })

  function setup(overrides: Partial<SitePackageView> = {}, notify: SiteNotifyState = { status: 'idle' }) {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const utils = render(
      <SitePackageEditor
        sitePackage={pkg(overrides)}
        durationSeconds={DURATION}
        actionsContainer={actions}
        isReviewing={false}
        notify={notify}
        onSaveDraft={onSaveDraft}
        onSaveReview={onSaveReview}
        onRetryNotify={onRetryNotify}
        onDirtyChange={onDirtyChange}
      />
    )
    return { user, ...utils }
  }

  const summary = () => screen.getByLabelText(/^Resumo/)
  const saveReview = () => screen.getByRole('button', { name: 'Salvar revisão' })
  const lastReviewed = () => onSaveReview.mock.calls.at(-1)?.[0]

  it('mostra as três partes, os minutos e a data de geração; "Salvar revisão" vai para o cabeçalho', () => {
    setup()
    expect(summary()).toHaveValue('O resumo do episódio.')
    expect(screen.getByLabelText('Sobre os convidados')).toHaveValue('Sobre a convidada.')
    expect(screen.getByLabelText('Minuto do ponto 1')).toHaveValue('01:05')
    expect(screen.getByLabelText('Texto do ponto 5')).toHaveValue('Ponto 5')
    expect(screen.getByTestId('site-package-dates')).toHaveTextContent(/^Gerado em /)
    expect(actions).toContainElement(saveReview())
  })

  describe('Rascunho', () => {
    it('guarda a edição automaticamente, sem mudar o estado', async () => {
      const { user } = setup()
      await user.type(summary(), ' Mais.')
      expect(onSaveDraft).not.toHaveBeenCalled()

      await act(async () => {
        vi.advanceTimersByTime(SITE_PACKAGE_AUTOSAVE_DELAY_MS + 50)
      })

      await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1))
      expect(onSaveDraft.mock.calls[0][0].summary).toBe('O resumo do episódio. Mais.')
      expect(onSaveReview).not.toHaveBeenCalled()
    })

    it('onDirtyChange: true com flush durante o debounce; false depois da guarda automática', async () => {
      const { user } = setup()
      await user.type(summary(), ' Mais.')
      const [dirty, flush] = onDirtyChange.mock.calls.at(-1)!
      expect(dirty).toBe(true)
      expect(typeof flush).toBe('function')

      await act(async () => {
        vi.advanceTimersByTime(SITE_PACKAGE_AUTOSAVE_DELAY_MS + 50)
      })
      await waitFor(() => expect(onSaveDraft).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false, undefined))
    })

    it('conteúdo inválido: sujo, sem flush (a saída pede confirmação)', async () => {
      const { user } = setup()
      await user.clear(summary())
      expect(onDirtyChange).toHaveBeenLastCalledWith(true, undefined)
    })

    it('falha ao guardar: indicador de erro', async () => {
      onSaveDraft.mockRejectedValue(new Error('boom'))
      const { user } = setup()
      await user.type(summary(), 'x')
      await act(async () => {
        vi.advanceTimersByTime(SITE_PACKAGE_AUTOSAVE_DELAY_MS + 50)
      })
      await waitFor(() => expect(screen.getByText('Erro ao guardar a edição')).toBeInTheDocument())
    })

    it('conteúdo inválido não é guardado e o campo é apontado', async () => {
      const { user } = setup()
      await user.clear(summary())
      await act(async () => {
        vi.advanceTimersByTime(SITE_PACKAGE_AUTOSAVE_DELAY_MS + 50)
      })
      expect(onSaveDraft).not.toHaveBeenCalled()
      expect(summary()).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByText('Campo vazio')).toBeInTheDocument()
    })

    it('"Salvar revisão" logo depois de digitar: guarda a digitação antes e só então revisa', async () => {
      const order: string[] = []
      onSaveDraft.mockImplementation(async () => { order.push('draft') })
      onSaveReview.mockImplementation(async () => { order.push('review'); return { ok: true } })
      const { user } = setup()

      await user.type(summary(), ' Último.')
      // Meio segundo depois, antes da guarda automática.
      await act(async () => {
        vi.advanceTimersByTime(500)
      })
      expect(onSaveDraft).not.toHaveBeenCalled()

      await user.click(saveReview())

      await waitFor(() => expect(onSaveReview).toHaveBeenCalledTimes(1))
      expect(order).toEqual(['draft', 'review'])
      expect(onSaveDraft.mock.calls[0][0].summary).toBe('O resumo do episódio. Último.')
      expect(lastReviewed().summary).toBe('O resumo do episódio. Último.')
    })

    it('se guardar a edição falhar, não muda de estado', async () => {
      onSaveDraft.mockRejectedValue(new Error('rede'))
      const { user } = setup()
      await user.type(summary(), ' x')
      await user.click(saveReview())

      await waitFor(() => expect(screen.getByTestId('site-review-error')).toHaveTextContent('o texto continua Rascunho'))
      expect(onSaveReview).not.toHaveBeenCalled()
    })
  })

  describe('Revisado', () => {
    it('não guarda automaticamente; avisa que há alteração não salva', async () => {
      const { user } = setup({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
      expect(screen.getByTestId('site-package-dates')).toHaveTextContent('Revisado em')

      await user.type(summary(), ' editado')
      await act(async () => {
        vi.advanceTimersByTime(SITE_PACKAGE_AUTOSAVE_DELAY_MS * 3)
      })

      expect(onSaveDraft).not.toHaveBeenCalled()
      expect(screen.getByTestId('site-package-unsaved')).toBeInTheDocument()
      expect(onDirtyChange).toHaveBeenLastCalledWith(true, undefined)
    })

    it('"Salvar revisão" grava direto a edição, sem guarda automática', async () => {
      const { user } = setup({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
      await user.type(summary(), ' editado')
      await user.click(saveReview())

      await waitFor(() => expect(onSaveReview).toHaveBeenCalledTimes(1))
      expect(onSaveDraft).not.toHaveBeenCalled()
      expect(lastReviewed().summary).toBe('O resumo do episódio. editado')
    })
  })

  describe('beforeunload', () => {
    const fire = () => {
      const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent
      window.dispatchEvent(event)
      return event
    }

    it('editor sujo: o evento é cancelado', async () => {
      const { user } = setup({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
      await user.type(summary(), ' x')
      const event = fire()
      expect(event.defaultPrevented).toBe(true)
    })

    it('sem alteração: o evento não é cancelado', () => {
      setup()
      expect(fire().defaultPrevented).toBe(false)
    })
  })

  describe('pontos principais', () => {
    it('ordena pelo minuto ao salvar', async () => {
      const { user } = setup()
      const first = screen.getByLabelText('Minuto do ponto 1')
      await user.clear(first)
      await user.type(first, '55:00')
      await user.click(saveReview())

      await waitFor(() => expect(onSaveReview).toHaveBeenCalled())
      expect(lastReviewed().keyPoints.map((p: { time: number }) => p.time)).toEqual([700, 1445, 2271, 3000, 3300])
      expect(lastReviewed().keyPoints.at(-1).text).toBe('Ponto 1')
    })

    it('minuto fora do formato ou da duração é apontado e não salva', async () => {
      const { user } = setup()
      const first = screen.getByLabelText('Minuto do ponto 1')
      await user.clear(first)
      await user.type(first, '3:7')
      expect(screen.getByText(/Minuto: Use MM:SS ou H:MM:SS/)).toBeInTheDocument()

      await user.clear(first)
      await user.type(first, '1:00:01')
      expect(screen.getByText(/Minuto: Fora da duração do episódio/)).toBeInTheDocument()
      expect(first).toHaveAttribute('aria-invalid', 'true')

      await user.click(saveReview())
      expect(onSaveReview).not.toHaveBeenCalled()
      expect(onSaveDraft).not.toHaveBeenCalled()
      expect(screen.getByTestId('site-review-error')).toHaveTextContent('Corrija os campos marcados')
      expect(first).toHaveFocus()
    })

    it('com 4 pontos, "Salvar revisão" não grava', async () => {
      const { user } = setup()
      await user.click(screen.getByRole('button', { name: 'Remover o ponto 5' }))
      expect(screen.getAllByTestId('site-key-point')).toHaveLength(4)
      expect(screen.getByTestId('site-key-points-count-error')).toHaveTextContent('de 5 a 7')

      await user.click(saveReview())
      expect(onSaveReview).not.toHaveBeenCalled()
    })

    it('ponto novo com texto vazio é apontado; "Adicionar ponto" para em 7', async () => {
      const { user } = setup()
      const add = screen.getByRole('button', { name: 'Adicionar ponto' })
      await user.click(add)
      expect(screen.getAllByTestId('site-key-point')).toHaveLength(6)
      expect(screen.getByLabelText('Texto do ponto 6')).toHaveAttribute('aria-invalid', 'true')

      await user.click(add)
      expect(screen.getAllByTestId('site-key-point')).toHaveLength(7)
      expect(add).toBeDisabled()
    })
  })

  describe('aviso ao site', () => {
    it('sucesso: "Site atualizado"', () => {
      setup({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' }, { status: 'ok', source: 'review' })
      expect(screen.getByTestId('site-package-dates')).toHaveTextContent('Site atualizado')
    })

    it('falha após revisar: mensagem e "Tentar de novo"', async () => {
      const { user } = setup(
        { status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' },
        { status: 'error', source: 'review', message: 'o site respondeu 500' }
      )
      expect(screen.getByTestId('site-notify-error')).toHaveTextContent(
        'O texto foi salvo como Revisado, mas o site não foi atualizado: o site respondeu 500.'
      )
      expect(screen.getByTestId('site-package-dates')).not.toHaveTextContent('Site atualizado')

      await user.click(screen.getByRole('button', { name: 'Tentar de novo' }))
      expect(onRetryNotify).toHaveBeenCalledTimes(1)
      expect(onSaveReview).not.toHaveBeenCalled()
    })

    it('falha após regerar um Revisado: mensagem própria', () => {
      setup({}, { status: 'error', source: 'regenerate', message: 'aviso ao site não configurado' })
      expect(screen.getByTestId('site-notify-error')).toHaveTextContent(
        'O texto voltou para Rascunho, mas o site não foi avisado para retirá-lo: aviso ao site não configurado.'
      )
    })

    it('gravação recusada pelo servidor: mostra a mensagem', async () => {
      onSaveReview.mockResolvedValue({ ok: false, message: 'Erro ao salvar a revisão do texto do site' })
      const { user } = setup()
      await user.click(saveReview())
      await waitFor(() =>
        expect(screen.getByTestId('site-review-error')).toHaveTextContent('Erro ao salvar a revisão do texto do site')
      )
    })
  })
})

describe('validateEditorState', () => {
  const state = (times: string[], overrides = {}) => ({
    summary: 'Resumo',
    guestsText: 'Conv',
    points: times.map((time, i) => ({ id: `p${i}`, time, text: `T${i}` })),
    ...overrides,
  })

  it('válido: payload com segundos, ordenado, textos aparados', () => {
    const v = validateEditorState(state(['10:00', '01:00', '20:00', '30:00', '40:00'], { summary: ' Resumo ' }), 3600)
    expect(v.payload?.keyPoints.map((p) => p.time)).toEqual([60, 600, 1200, 1800, 2400])
    expect(v.payload?.summary).toBe('Resumo')
  })

  it('minuto igual à duração é aceito; acima, não', () => {
    expect(validateEditorState(state(['01:00', '02:00', '03:00', '04:00', '60:00']), 3600).payload).not.toBeNull()
    expect(validateEditorState(state(['01:00', '02:00', '03:00', '04:00', '60:01']), 3600).payload).toBeNull()
  })

  it('8 pontos é inválido', () => {
    const v = validateEditorState(state(['01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '07:00', '08:00']), 3600)
    expect(v.count).toBeDefined()
    expect(v.payload).toBeNull()
  })
})
