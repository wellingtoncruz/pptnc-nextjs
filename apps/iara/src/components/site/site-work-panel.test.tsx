import { beforeEach, describe, expect, it, vi } from 'vitest'

import { render, screen, within } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import type { SitePackageView } from '@/hooks/use-site-package'
import type { VideoSummary } from '@/types/video'

const mockGenerate = vi.fn()
const mockRetry = vi.fn()
const hookState: {
  sitePackage: SitePackageView | null
  isLoading: boolean
  isGenerating: boolean
  error: string | null
  failedAction: 'load' | 'generate' | null
} = { sitePackage: null, isLoading: false, isGenerating: false, error: null, failedAction: null }
const mockUseSitePackage = vi.fn()

vi.mock('@/hooks/use-site-package', () => ({
  useSitePackage: (...args: unknown[]) => {
    mockUseSitePackage(...args)
    return { ...hookState, generate: mockGenerate, retry: mockRetry }
  },
}))

import { SiteWorkPanel } from './site-work-panel'

const keyPoints = [65, 700, 1445, 2271, 3738].map((time, i) => ({ time, text: `Ponto ${i + 1}` }))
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
    Object.assign(hookState, { sitePackage: null, isLoading: false, isGenerating: false, error: null, failedAction: null })
  })

  it('passa o videoId e o onGenerated para o hook', () => {
    const onGenerated = vi.fn()
    render(<SiteWorkPanel videoId="ep-1" video={video()} onGenerated={onGenerated} />)

    expect(mockUseSitePackage).toHaveBeenCalledWith('ep-1', { onGenerated })
  })

  it('episódio Novo: título, selo novo e "Gerar"; sem "Regerar"', async () => {
    const user = userEvent.setup()
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByText('Soberania de dados')).toBeInTheDocument()
    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('novo')
    expect(screen.getByText('Este episódio ainda não tem texto para o site.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Regerar' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Gerar' }))
    expect(mockGenerate).toHaveBeenCalledTimes(1)
  })

  it('sem transcrição: "Gerar" indisponível, com o motivo', () => {
    render(<SiteWorkPanel videoId="ep-1" video={video({ transcriptionSRT: undefined })} />)

    expect(screen.getByRole('button', { name: 'Gerar' })).toBeDisabled()
    expect(screen.getByTestId('site-work-no-transcription')).toHaveTextContent('Indisponível: este episódio ainda não tem transcrição.')
  })

  it('gerando: mostra o andamento', () => {
    hookState.isGenerating = true
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByText('Gerando o texto do site…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Gerar' })).not.toBeInTheDocument()
  })

  it('erro: mostra a mensagem e "Tentar novamente"', async () => {
    const user = userEvent.setup()
    hookState.error = 'Resposta da IA fora das regras'
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByText('Resposta da IA fora das regras')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tentar novamente' }))
    expect(mockRetry).toHaveBeenCalledTimes(1)
  })

  it('Rascunho: selo rascunho, data de geração, as três partes e os minutos', () => {
    hookState.sitePackage = pkg()
    render(<SiteWorkPanel videoId="ep-1" video={video()} />)

    expect(screen.getByTestId('site-package-badge')).toHaveTextContent('rascunho')
    expect(screen.getByText(/^Gerado em /)).toBeInTheDocument()
    expect(screen.getByText('O resumo do episódio.')).toBeInTheDocument()
    expect(screen.getByText('Sobre a convidada.')).toBeInTheDocument()
    expect(screen.getByText('01:05')).toBeInTheDocument()
    expect(screen.getByText('1:02:18')).toBeInTheDocument()
    expect(screen.getByText('Ponto 5')).toBeInTheDocument()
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
    expect(screen.getByText('O resumo do episódio.')).toBeInTheDocument()
    expect(screen.getByText('Sobre a convidada.')).toBeInTheDocument()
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
