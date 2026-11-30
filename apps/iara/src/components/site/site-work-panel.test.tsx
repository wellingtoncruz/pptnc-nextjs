import { beforeEach, describe, expect, it, vi } from 'vitest'

import { act, render, screen, waitFor, within } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { SitePackageView } from '@/hooks/use-site-package'
import { resetSiteGenerationRegistry } from '@/lib/site/site-generation-registry'
import type { VideoSummary } from '@/types/video'

const mockGenerate = vi.fn()
const mockRetry = vi.fn()
const mockSaveDraft = vi.fn()
const mockSaveReview = vi.fn()
const mockRetryNotify = vi.fn()
const hookState: {
  sitePackage: SitePackageView | null
  isLoading: boolean
  isGenerating: boolean
  error: string | null
  failedAction: 'load' | 'generate' | null
  isReviewing: boolean
} = { sitePackage: null, isLoading: false, isGenerating: false, error: null, failedAction: null, isReviewing: false }
const mockUseSitePackage = vi.fn()

vi.mock('@/hooks/use-site-package', () => ({
  useSitePackage: (...args: unknown[]) => {
    mockUseSitePackage(...args)
    return {
      ...hookState,
      generate: mockGenerate,
      retry: mockRetry,
      saveDraft: mockSaveDraft,
      saveReview: mockSaveReview,
      notify: { status: 'idle' },
      retryNotify: mockRetryNotify,
    }
  },
}))

import { SiteWorkPanel } from './site-work-panel'

const keyPoints = [1, 2, 3, 4, 5].map((i) => `Ponto ${i}`)
const pkg = (overrides: Partial<SitePackageView> = {}): SitePackageView => ({
  status: 'draft',
  summary: 'O resumo do episódio.',
  keyPoints,
  guestsText: 'Sobre a convidada.',
  generatedAt: '2026-11-20T17:02:00.000Z',
  ...overrides,
})

const video = (overrides: Partial<VideoSummary> = {}): VideoSummary => ({
  id: 'ep-1',
  title: 'Soberania de dados',
  duration: 3900,
  status: 'sent',
  videoType: 'episode',
  transcriptionSRT: '1\n00:00:01,000 --> 00:00:02,000\nOi',
  ...overrides,
})

describe('SiteWorkPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetSiteGenerationRegistry()
    Object.assign(hookState, { sitePackage: null, isLoading: false, isGenerating: false, error: null, failedAction: null, isReviewing: false })
  })

  it('passa o videoId e o onGenerated para o hook', () => {
    const onGenerated = vi.fn()
    render(<SiteWorkPanel videoId="ep-1" video={video()} onGenerated={onGenerated} />)

    expect(mockUseSitePackage).toHaveBeenCalledWith('ep-1', { onGenerated })
  })

  it('episódio Novo com transcrição: gera sozinho uma vez, com o andamento e sem botão "Gerar"', () => {
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByText('Soberania de dados')).toBeInTheDocument()
    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('novo')
    expect(mockGenerate).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Gerando o texto do site…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Regerar' })).not.toBeInTheDocument()
  })

  it('episódio Novo só com o TXT (sem SRT) também gera sozinho', () => {
    render(<SiteWorkPanel videoId="ep-1" video={video({ transcriptionSRT: undefined, transcriptionTXT: 'texto' })} />)
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('não gera enquanto o pacote carrega', () => {
    hookState.isLoading = true
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('sem transcrição: não gera e mostra o motivo, sem botão', () => {
    render(<SiteWorkPanel videoId="ep-1" video={video({ transcriptionSRT: undefined, transcriptionTXT: '  ' })} />)

    expect(mockGenerate).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
    expect(screen.getByTestId('site-work-no-transcription')).toHaveTextContent('Indisponível: este episódio ainda não tem transcrição.')
  })

  it('lista aponta pacote gravado que não pôde ser lido: não gera sozinho; "Regerar" com confirmação sobrescreve', async () => {
    const user = userEvent.setup()
    render(<SiteWorkPanel videoId="ep-1" video={video({ sitePackageStatus: 'draft' })} />)

    expect(mockGenerate).not.toHaveBeenCalled()
    expect(screen.getByTestId('site-work-unreadable')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Regerar' }))
    expect(mockGenerate).toHaveBeenCalledWith({ overwrite: true })
  })

  it('gerando: mostra o andamento', () => {
    hookState.isGenerating = true
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByText('Gerando o texto do site…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
  })

  it('erro: mostra a mensagem e "Tentar novamente", sem gerar sozinho', async () => {
    const user = userEvent.setup()
    hookState.error = 'Resposta da IA fora das regras'
    hookState.failedAction = 'generate'
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(mockGenerate).not.toHaveBeenCalled()
    expect(screen.getByText('Resposta da IA fora das regras')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })

  it('Rascunho: selo rascunho, data de geração e as três partes (pontos sem minuto)', () => {
    hookState.sitePackage = pkg()
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('rascunho')
    expect(screen.getByText(/^Gerado em /)).toBeInTheDocument()
    expect(screen.getByDisplayValue('O resumo do episódio.')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Sobre a convidada.')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Ponto 1')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Ponto 5')).toBeInTheDocument()
    expect(screen.queryByLabelText(/^Minuto do ponto/)).not.toBeInTheDocument()
  })

  it('story 33.5: Rascunho abre no editor, com "Salvar revisão" no cabeçalho', () => {
    hookState.sitePackage = pkg()
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByTestId('site-package-editor')).toBeInTheDocument()
    expect(within(screen.getByTestId('site-work-actions')).getByRole('button', { name: 'Salvar revisão' })).toBeInTheDocument()
  })

  it('story 33.5: Revisado também abre no editor', () => {
    hookState.sitePackage = pkg({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByTestId('site-package-editor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Salvar revisão' })).toBeInTheDocument()
  })

  it('story 33.5: "Regerar" desabilitado durante a revisão', () => {
    hookState.sitePackage = pkg()
    hookState.isReviewing = true
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)
    expect(screen.getByRole('button', { name: 'Regerar' })).toBeDisabled()
  })

  it('story 33.5: editar um Revisado avisa onDirtyChange(true), pelo editor real', async () => {
    const user = userEvent.setup()
    const onDirtyChange = vi.fn()
    hookState.sitePackage = pkg({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
    render(<SiteWorkPanel videoId="ep-1" video={video()} onDirtyChange={onDirtyChange} />)

    expect(onDirtyChange).toHaveBeenLastCalledWith(false, undefined)
    await user.type(screen.getByLabelText(/^Resumo/), ' editado')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true, undefined)
  })

  it('story 33.5: "Regerar" desabilitado com guarda automática pendente ou em andamento no Rascunho', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      let finishSave: () => void = () => {}
      mockSaveDraft.mockImplementation(() => new Promise<void>((resolve) => { finishSave = resolve }))
      hookState.sitePackage = pkg()
      render(<SiteWorkPanel videoId="ep-1" video={video()} />)

      const regenerate = screen.getByRole('button', { name: 'Regerar' })
      expect(regenerate).toBeEnabled()

      await user.type(screen.getByLabelText(/^Resumo/), ' x')
      expect(regenerate).toBeDisabled() // pendente (debounce)

      await act(async () => {
        vi.advanceTimersByTime(1600)
      })
      expect(mockSaveDraft).toHaveBeenCalledTimes(1)
      expect(regenerate).toBeDisabled() // em andamento

      await act(async () => {
        finishSave()
      })
      await waitFor(() => expect(regenerate).toBeEnabled())
    } finally {
      vi.useRealTimers()
    }
  })

  it('story 33.5: episódio Novo não mostra "Salvar revisão"', () => {
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)
    expect(screen.queryByRole('button', { name: 'Salvar revisão' })).not.toBeInTheDocument()
  })

  it('Regerar em Rascunho pede confirmação com o texto do Rascunho e gera ao confirmar', async () => {
    const user = userEvent.setup()
    hookState.sitePackage = pkg()
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    expect(
      screen.getByText('O texto atual será substituído por um novo. As suas edições serão perdidas.')
    ).toBeInTheDocument()
    expect(mockGenerate).not.toHaveBeenCalled()

    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Regerar' }))
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('Regerar em Revisado mostra o aviso de que o texto sai do site; Cancelar não gera', async () => {
    const user = userEvent.setup()
    hookState.sitePackage = pkg({ status: 'reviewed', reviewedAt: '2026-11-21T19:45:00.000Z' })
    render(<SiteWorkPanel videoId="ep-1" video={video({ sitePackageStatus: 'reviewed' })} />)

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('revisado')
    expect(screen.getByText(/Revisado em /)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Regerar' }))
    expect(screen.getByText(/O texto sai do site até você revisar de novo\./)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(mockGenerate).not.toHaveBeenCalled()
  })

  it('enquanto carrega, o selo usa o estado que veio da lista', () => {
    hookState.isLoading = true
    render(<SiteWorkPanel videoId="ep-1" video={video({ sitePackageStatus: 'draft' })} />)

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('rascunho')
  })

  it('Regerar que falhou: o pacote gravado continua na tela, com o erro como aviso', () => {
    hookState.sitePackage = pkg()
    hookState.error = 'Limite do provedor'
    hookState.failedAction = 'generate'
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByTestId('site-work-error')).toHaveTextContent('Limite do provedor')
    expect(screen.getByDisplayValue('O resumo do episódio.')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Sobre a convidada.')).toBeInTheDocument()
  })

  it('Regerar que falhou: "Tentar novamente" passa pela confirmação antes de gerar', async () => {
    const user = userEvent.setup()
    hookState.sitePackage = pkg({ status: 'reviewed' })
    hookState.error = 'Limite do provedor'
    hookState.failedAction = 'generate'
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))

    expect(mockRetry).not.toHaveBeenCalled()
    expect(mockGenerate).not.toHaveBeenCalled()
    expect(screen.getByText(/O texto sai do site até você revisar de novo\./)).toBeInTheDocument()

    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Regerar' }))
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('falha de leitura com pacote: "Tentar novamente" relê direto, sem confirmação', async () => {
    const user = userEvent.setup()
    hookState.sitePackage = pkg()
    hookState.error = 'Falha ao reler'
    hookState.failedAction = 'load'
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))

    expect(mockRetry).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })
})
