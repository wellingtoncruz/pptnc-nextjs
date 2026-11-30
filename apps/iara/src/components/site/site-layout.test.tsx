import { beforeEach, describe, expect, it, vi } from 'vitest'

import { render, screen } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { VideoSummary } from '@/types/video'

const mockPush = vi.fn()
const mockFlush = vi.fn()
let mockSearchParams = new URLSearchParams()
vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams,
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/videos',
}))

let mockVideos: VideoSummary[] = []
const mockRefresh = vi.fn()
const mockUseVideos = vi.fn()
vi.mock('@/hooks/use-videos', () => ({
  useVideos: (...args: unknown[]) => {
    mockUseVideos(...args)
    return {
      videos: mockVideos,
      isLoading: false,
      error: null,
      refresh: mockRefresh,
      page: 1,
      totalPages: 1,
      setPage: vi.fn(),
    }
  },
}))

vi.mock('@/contexts', () => ({
  useLLMProcessing: () => ({ isProcessing: false, startProcessing: vi.fn(), stopProcessing: vi.fn() }),
}))

vi.mock('./site-work-panel', () => ({
  SiteWorkPanel: ({
    videoId,
    onGenerated,
    onDirtyChange,
  }: {
    videoId: string
    onGenerated?: () => void
    onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
  }) => (
    <div data-testid="site-work-panel">
      SiteWorkPanel {videoId}
      <button onClick={onGenerated}>gerou</button>
      <button onClick={() => onDirtyChange?.(true)}>editou</button>
      <button onClick={() => onDirtyChange?.(true, mockFlush)}>editou-rascunho-valido</button>
    </div>
  ),
}))

vi.mock('./site-topics-panel', () => ({
  SiteTopicsPanel: ({
    selectedTopicId,
    onTopicSelect,
    showReviewed,
    onShowReviewedChange,
    sectionTabs,
    onDirtyChange,
  }: {
    selectedTopicId: string | null
    onTopicSelect: (id: string) => void
    showReviewed: boolean
    onShowReviewedChange: (show: boolean) => void
    sectionTabs?: React.ReactNode
    onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
  }) => (
    <div data-testid="site-topics-panel">
      {sectionTabs}
      <span>tema selecionado: {selectedTopicId ?? 'nenhum'}</span>
      <span>revisados: {showReviewed ? 'sim' : 'não'}</span>
      <button onClick={() => onTopicSelect('Inteligência Artificial')}>escolher tema</button>
      <button onClick={() => onShowReviewedChange(true)}>mostrar revisados</button>
      <button onClick={() => onDirtyChange?.(true)}>editou tema</button>
      <button onClick={() => onDirtyChange?.(true, mockFlush)}>editou tema rascunho valido</button>
    </div>
  ),
}))

import { SiteLayout, UNSAVED_CHANGES_CONFIRM, UNSAVED_TOPIC_CONFIRM } from './site-layout'

const episode = (id: string, overrides: Partial<VideoSummary> = {}): VideoSummary => ({
  id,
  title: `Episódio ${id}`,
  duration: 3600,
  status: 'sent',
  videoType: 'episode',
  transcriptionSRT: 'srt',
  ...overrides,
})

describe('SiteLayout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSearchParams = new URLSearchParams('view=site')
    mockVideos = [episode('ep-1'), episode('ep-2', { sitePackageStatus: 'draft' })]
  })

  it('pede só episódios, sem filtro de status, e só os pendentes do site por padrão', () => {
    render(<SiteLayout />)

    expect(mockUseVideos).toHaveBeenCalledWith({ statusFilter: 'all', typeFilter: 'episode', sitePending: true })
    expect(screen.getByLabelText('Mostrar revisados')).toHaveAttribute('data-state', 'unchecked')
  })

  it('com showReviewed=1 na URL, a chave aparece ligada e a lista traz os Revisados', () => {
    mockSearchParams = new URLSearchParams('view=site&showReviewed=1')
    render(<SiteLayout />)

    expect(mockUseVideos).toHaveBeenCalledWith({ statusFilter: 'all', typeFilter: 'episode', sitePending: false })
    expect(screen.getByLabelText('Mostrar revisados')).toHaveAttribute('data-state', 'checked')
  })

  it('ligar a chave grava na URL, mantendo a seleção', async () => {
    const user = userEvent.setup()
    mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
    render(<SiteLayout />)

    await user.click(screen.getByLabelText('Mostrar revisados'))

    expect(mockPush).toHaveBeenCalledWith('/videos?view=site&selected=ep-2&showReviewed=1')
  })

  it('clicar na linha seleciona pela URL, mantendo a chave', async () => {
    const user = userEvent.setup()
    mockSearchParams = new URLSearchParams('view=site&showReviewed=1')
    render(<SiteLayout />)

    await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))

    expect(mockPush).toHaveBeenCalledWith('/videos?view=site&selected=ep-1&showReviewed=1')
  })

  it('sem seleção: mostra o convite para selecionar', () => {
    render(<SiteLayout />)

    expect(screen.getByText('Selecione um episódio para gerar o texto do site')).toBeInTheDocument()
    expect(screen.queryByTestId('site-work-panel')).not.toBeInTheDocument()
  })

  it('com seleção: abre a área de trabalho e recarrega a lista ao fim da geração', async () => {
    const user = userEvent.setup()
    mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
    render(<SiteLayout />)

    expect(screen.getByTestId('site-work-panel')).toHaveTextContent('SiteWorkPanel ep-2')
    await user.click(screen.getByRole('button', { name: 'gerou' }))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('a lista mostra o selo do pacote', () => {
    render(<SiteLayout />)

    expect(screen.getAllByTestId('site-package-badge').map((b) => b.textContent)).toEqual(['novo', 'rascunho'])
  })

  describe('story 33.5', () => {
    it('trocar de episódio com alteração não gravada pede confirmação; cancelar fica', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'editou' }))
      await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))

      expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_CONFIRM)
      expect(mockPush).not.toHaveBeenCalled()

      confirm.mockReturnValue(true)
      await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))
      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&selected=ep-1')
      confirm.mockRestore()
    })

    it('Rascunho válido no debounce: grava (flush) e troca sem perguntar', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm')
      mockFlush.mockResolvedValue(undefined)
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'editou-rascunho-valido' }))
      await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))

      expect(mockFlush).toHaveBeenCalledTimes(1)
      expect(confirm).not.toHaveBeenCalled()
      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&selected=ep-1')
      confirm.mockRestore()
    })

    it('Rascunho válido cuja guarda falha: pede confirmação', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      mockFlush.mockRejectedValue(new Error('rede'))
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'editou-rascunho-valido' }))
      await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))

      expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_CONFIRM)
      expect(mockPush).not.toHaveBeenCalled()
      confirm.mockRestore()
    })

    it('sem alteração, troca sem perguntar', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm')
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
      render(<SiteLayout />)

      await user.click(screen.getByRole('option', { name: 'Episódio ep-1' }))
      expect(confirm).not.toHaveBeenCalled()
      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&selected=ep-1')
      confirm.mockRestore()
    })

    it('episódio que sai da lista ao virar Revisado continua na área de trabalho', () => {
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2')
      const { rerender } = render(<SiteLayout />)
      expect(screen.getByTestId('site-work-panel')).toHaveTextContent('SiteWorkPanel ep-2')

      mockVideos = [episode('ep-1')]
      rerender(<SiteLayout />)
      expect(screen.getByTestId('site-work-panel')).toHaveTextContent('SiteWorkPanel ep-2')
    })
  })

  describe('story 33.10: alternância Episódios | Temas', () => {
    it('abre em Episódios, com a alternância abaixo do cabeçalho', () => {
      render(<SiteLayout />)

      expect(screen.getByRole('tab', { name: 'Episódios' })).toHaveAttribute('data-state', 'active')
      expect(screen.getByRole('tab', { name: 'Temas' })).toHaveAttribute('data-state', 'inactive')
      expect(screen.queryByTestId('site-topics-panel')).not.toBeInTheDocument()
    })

    it('clicar em Temas grava a seção na URL, mantendo a chave e o episódio', async () => {
      const user = userEvent.setup()
      mockSearchParams = new URLSearchParams('view=site&selected=ep-2&showReviewed=1')
      render(<SiteLayout />)

      await user.click(screen.getByRole('tab', { name: 'Temas' }))

      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&section=temas&selected=ep-2&showReviewed=1')
    })

    it('com section=temas na URL, mostra a seção Temas com o tema e a chave da URL', () => {
      mockSearchParams = new URLSearchParams('view=site&section=temas&topic=Gest%C3%A3o&showReviewed=1')
      render(<SiteLayout />)

      expect(screen.getByTestId('site-topics-panel')).toBeInTheDocument()
      expect(screen.getByText('tema selecionado: Gestão')).toBeInTheDocument()
      expect(screen.getByText('revisados: sim')).toBeInTheDocument()
      expect(screen.getByRole('tab', { name: 'Temas' })).toHaveAttribute('data-state', 'active')
      expect(screen.queryByTestId('site-work-panel')).not.toBeInTheDocument()
    })

    it('escolher um tema grava na URL', async () => {
      const user = userEvent.setup()
      mockSearchParams = new URLSearchParams('view=site&section=temas')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'escolher tema' }))

      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&section=temas&topic=Intelig%C3%AAncia+Artificial')
    })

    it('a chave "Mostrar revisados" vale na seção Temas', async () => {
      const user = userEvent.setup()
      mockSearchParams = new URLSearchParams('view=site&section=temas&topic=IA')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'mostrar revisados' }))

      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&section=temas&topic=IA&showReviewed=1')
    })

    it('voltar para Episódios tira a seção da URL, mantendo o tema', async () => {
      const user = userEvent.setup()
      mockSearchParams = new URLSearchParams('view=site&section=temas&topic=IA')
      render(<SiteLayout />)

      await user.click(screen.getByRole('tab', { name: 'Episódios' }))

      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&topic=IA')
    })

    it('Rascunho válido do tema no debounce: grava (flush) e troca sem perguntar', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm')
      mockFlush.mockResolvedValue(undefined)
      mockSearchParams = new URLSearchParams('view=site&section=temas&topic=IA')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'editou tema rascunho valido' }))
      await user.click(screen.getByRole('tab', { name: 'Episódios' }))

      expect(mockFlush).toHaveBeenCalledTimes(1)
      expect(confirm).not.toHaveBeenCalled()
      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&topic=IA')
      confirm.mockRestore()
    })

    it('introdução editada e não salva: trocar de tema ou de seção pede confirmação', async () => {
      const user = userEvent.setup()
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
      mockSearchParams = new URLSearchParams('view=site&section=temas&topic=IA')
      render(<SiteLayout />)

      await user.click(screen.getByRole('button', { name: 'editou tema' }))
      await user.click(screen.getByRole('button', { name: 'escolher tema' }))
      expect(confirm).toHaveBeenCalledWith(UNSAVED_TOPIC_CONFIRM)

      await user.click(screen.getByRole('tab', { name: 'Episódios' }))
      expect(confirm).toHaveBeenCalledTimes(2)
      expect(mockPush).not.toHaveBeenCalled()

      confirm.mockReturnValue(true)
      await user.click(screen.getByRole('button', { name: 'escolher tema' }))
      expect(mockPush).toHaveBeenCalledWith('/videos?view=site&section=temas&topic=Intelig%C3%AAncia+Artificial')
      confirm.mockRestore()
    })
  })
})
