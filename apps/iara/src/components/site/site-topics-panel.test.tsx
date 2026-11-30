import { beforeEach, describe, expect, it, vi } from 'vitest'

import { render, screen, within } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { SiteTopicIntroView, SiteTopicView } from '@/hooks/use-site-topics'

const mockRefresh = vi.fn()
const mockSetTopicIntro = vi.fn()
const hookState: { topics: SiteTopicView[]; isLoading: boolean; error: string | null } = {
  topics: [],
  isLoading: false,
  error: null,
}
vi.mock('@/hooks/use-site-topics', () => ({
  useSiteTopics: () => ({ ...hookState, refresh: mockRefresh, setTopicIntro: mockSetTopicIntro }),
}))

vi.mock('./site-topic-editor', () => ({
  SiteTopicEditor: ({
    topic,
    onIntroSaved,
  }: {
    topic: SiteTopicView
    onIntroSaved: (intro: SiteTopicIntroView) => void
  }) => (
    <div data-testid="site-topic-editor">
      Editor {topic.name}
      <button
        onClick={() =>
          onIntroSaved({ status: 'reviewed', text: 'Nova', generatedAt: '2026-11-20T00:00:00.000Z' })
        }
      >
        salvou
      </button>
    </div>
  ),
}))

import { SiteTopicsPanel } from './site-topics-panel'

const intro = (status: 'draft' | 'reviewed'): SiteTopicIntroView => ({
  status,
  text: 'Intro',
  generatedAt: '2026-11-20T14:10:00.000Z',
})

const TOPICS: SiteTopicView[] = [
  { id: 'Tecnologia', name: 'Tecnologia', episodeCount: 103, siteIntro: intro('draft') },
  { id: 'IA', name: 'Inteligência Artificial', episodeCount: 101, siteIntro: null },
  { id: 'Negócios', name: 'Negócios', episodeCount: 40, siteIntro: intro('reviewed') },
  { id: 'Carreira', name: 'Carreira', episodeCount: 1, siteIntro: null },
]

function renderPanel(props: Partial<React.ComponentProps<typeof SiteTopicsPanel>> = {}) {
  const defaults = {
    selectedTopicId: null,
    onTopicSelect: vi.fn(),
    showReviewed: false,
    onShowReviewedChange: vi.fn(),
  }
  return render(<SiteTopicsPanel {...defaults} {...props} />)
}

describe('SiteTopicsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.assign(hookState, { topics: TOPICS, isLoading: false, error: null })
  })

  it('lista os temas na ordem da API, com nome, quantidade de episódios e selo; sem os Revisados por padrão', () => {
    renderPanel()

    const rows = screen.getAllByRole('option')
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['Tecnologia', 'Inteligência Artificial', 'Carreira'])
    expect(within(rows[0]).getByText('103 episódios')).toBeInTheDocument()
    expect(within(rows[2]).getByText('1 episódio')).toBeInTheDocument()
    expect(rows.map((row) => within(row).getByTestId('site-package-badge').textContent)).toEqual([
      'rascunho',
      'novo',
      'novo',
    ])
    expect(screen.getByTestId('site-topics-footer')).toHaveTextContent('3 temas')
    expect(screen.getByLabelText('Mostrar revisados')).toHaveAttribute('data-state', 'unchecked')
  })

  it('introdução gravada mas ilegível: selo do estado cru, não "novo"; Revisado ilegível sai com a chave desligada', () => {
    Object.assign(hookState, {
      topics: [
        { id: 'A', name: 'A', episodeCount: 3, siteIntro: null, siteIntroStatus: 'draft' },
        { id: 'B', name: 'B', episodeCount: 2, siteIntro: null, siteIntroStatus: 'reviewed' },
      ],
    })
    renderPanel()
    expect(within(screen.getByRole('option', { name: 'A' })).getByTestId('site-package-badge')).toHaveTextContent('rascunho')
    expect(screen.queryByRole('option', { name: 'B' })).not.toBeInTheDocument()
  })

  it('com "Mostrar revisados" ligado, a lista traz os Revisados', () => {
    renderPanel({ showReviewed: true })

    expect(screen.getAllByRole('option')).toHaveLength(4)
    expect(screen.getByRole('option', { name: 'Negócios' })).toHaveTextContent('revisado')
    expect(screen.getByTestId('site-topics-footer')).toHaveTextContent('4 temas')
  })

  it('a chave avisa a mudança', async () => {
    const user = userEvent.setup()
    const onShowReviewedChange = vi.fn()
    renderPanel({ onShowReviewedChange })

    await user.click(screen.getByLabelText('Mostrar revisados'))
    expect(onShowReviewedChange).toHaveBeenCalledWith(true)
  })

  it('clicar na linha seleciona o tema; nenhuma ação dentro da linha', async () => {
    const user = userEvent.setup()
    const onTopicSelect = vi.fn()
    renderPanel({ onTopicSelect })

    const row = screen.getByRole('option', { name: 'Inteligência Artificial' })
    expect(within(row).queryByRole('button')).not.toBeInTheDocument()
    await user.click(row)
    expect(onTopicSelect).toHaveBeenCalledWith('IA')
  })

  it('mostra a alternância de seções recebida', () => {
    renderPanel({ sectionTabs: <div>abas</div> })
    expect(screen.getByText('abas')).toBeInTheDocument()
  })

  it('sem seleção: convite para selecionar', () => {
    renderPanel()
    expect(screen.getByText('Selecione um tema para gerar a introdução')).toBeInTheDocument()
    expect(screen.queryByTestId('site-topic-editor')).not.toBeInTheDocument()
  })

  it('com seleção: abre o editor; o tema Revisado oculto da lista continua na área de trabalho', () => {
    renderPanel({ selectedTopicId: 'Negócios' })

    expect(screen.getByRole('option', { name: 'Tecnologia' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Negócios' })).not.toBeInTheDocument()
    expect(screen.getByTestId('site-topic-editor')).toHaveTextContent('Editor Negócios')
  })

  it('revisão salva atualiza a lista sem reler', async () => {
    const user = userEvent.setup()
    renderPanel({ selectedTopicId: 'IA' })

    await user.click(screen.getByRole('button', { name: 'salvou' }))
    expect(mockSetTopicIntro).toHaveBeenCalledWith('IA', expect.objectContaining({ status: 'reviewed' }))
  })

  it('carregando, erro e vazio', async () => {
    const user = userEvent.setup()
    Object.assign(hookState, { topics: [], isLoading: true })
    const { rerender } = renderPanel()
    expect(screen.getByTestId('site-topics-loading')).toBeInTheDocument()

    Object.assign(hookState, { isLoading: false, error: 'Falha ao carregar os temas' })
    mockRefresh.mockResolvedValue(undefined)
    rerender(<SiteTopicsPanel selectedTopicId={null} onTopicSelect={vi.fn()} showReviewed={false} onShowReviewedChange={vi.fn()} />)
    expect(screen.getByTestId('site-topics-error')).toHaveTextContent('Falha ao carregar os temas')
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mockRefresh).toHaveBeenCalledTimes(1)

    Object.assign(hookState, { error: null })
    rerender(<SiteTopicsPanel selectedTopicId={null} onTopicSelect={vi.fn()} showReviewed={false} onShowReviewedChange={vi.fn()} />)
    expect(screen.getByTestId('site-topics-empty')).toHaveTextContent('Nenhum tema com episódios.')

    Object.assign(hookState, { topics: [TOPICS[2]] })
    rerender(<SiteTopicsPanel selectedTopicId={null} onTopicSelect={vi.fn()} showReviewed={false} onShowReviewedChange={vi.fn()} />)
    expect(screen.getByTestId('site-topics-empty')).toHaveTextContent('Todos os temas estão revisados.')
  })
})
