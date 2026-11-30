import { describe, expect, it, vi, beforeEach } from 'vitest'

import { act, render, screen, waitFor } from '@/test-utils'

const mockFetch = vi.fn()
global.fetch = mockFetch

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

import { FeaturesSettingsForm } from './features-settings-form'

const defaultFeatures = { editorial: true, news: true, includeLivestreams: false, socialMedia: false, adwords: false, newsletter: false, site: false, llmDebugMode: false, socialPublish: false, thumbnailGeneration: false, extraImagesGeneration: false, youtubePublish: true, syncRemovesDeletedVideos: false }

/**
 * Body PATCH esperado, derivado de `defaultFeatures` + o toggle sob teste.
 *
 * Antes cada caso repetia o objeto inteiro em string literal, então **toda**
 * flag nova quebrava os oito testes de toggle de uma vez (aconteceu no Epic 28).
 * Derivar preserva a asserção — o body continua sendo comparado por igualdade
 * exata, incluindo a ordem das chaves — sem o custo de manutenção.
 *
 * A ordem bate porque o componente monta `{ ...todas as flags, [key]: value }`
 * na mesma sequência: reatribuir uma chave existente não muda sua posição.
 */
function expectedFeaturesBody(overrides: Partial<typeof defaultFeatures>): string {
  return JSON.stringify({ features: { ...defaultFeatures, ...overrides } })
}

describe('FeaturesSettingsForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: { success: true } }),
    })
  })

  it('renders all toggles with correct initial state', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByLabelText('Editorial')).toBeInTheDocument()
    expect(screen.getByLabelText('Notícias')).toBeInTheDocument()
    expect(screen.getByLabelText('Incluir vídeos de lives')).toBeInTheDocument()
    expect(screen.getByLabelText('Redes Sociais')).toBeInTheDocument()
    expect(screen.getByLabelText('Tráfego Pago')).toBeInTheDocument()
    expect(screen.getByLabelText('Newsletter')).toBeInTheDocument()
  })

  it('renders editorial toggle as unchecked when disabled', () => {
    render(<FeaturesSettingsForm features={{ ...defaultFeatures, editorial: false }} />)

    const editorialSwitch = screen.getByLabelText('Editorial')
    expect(editorialSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders news toggle as checked when enabled', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const newsSwitch = screen.getByLabelText('Notícias')
    expect(newsSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('renders socialMedia toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const socialSwitch = screen.getByLabelText('Redes Sociais')
    expect(socialSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('calls API when editorial toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const editorialSwitch = screen.getByLabelText('Editorial')
    await act(async () => {
      editorialSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ editorial: false }),
      }))
    })
  })

  it('calls API when news toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const newsSwitch = screen.getByLabelText('Notícias')
    await act(async () => {
      newsSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ news: false }),
      }))
    })
  })

  it('calls API when includeLivestreams toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const livestreamsSwitch = screen.getByLabelText('Incluir vídeos de lives')
    await act(async () => {
      livestreamsSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ includeLivestreams: true }),
      }))
    })
  })

  it('calls API when socialMedia toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const socialSwitch = screen.getByLabelText('Redes Sociais')
    await act(async () => {
      socialSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ socialMedia: true }),
      }))
    })
  })

  it('reverts toggle on API error', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: { message: 'Server error' } }),
    })

    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const editorialSwitch = screen.getByLabelText('Editorial')
    await act(async () => {
      editorialSwitch.click()
    })

    await waitFor(() => {
      expect(screen.getByText('Server error')).toBeInTheDocument()
    })

    // Should revert to checked state
    expect(editorialSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('reverts socialMedia toggle on API error', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: { message: 'Server error' } }),
    })

    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const socialSwitch = screen.getByLabelText('Redes Sociais')
    await act(async () => {
      socialSwitch.click()
    })

    await waitFor(() => {
      expect(screen.getByText('Server error')).toBeInTheDocument()
    })

    // Should revert to unchecked state
    expect(socialSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('reverts adwords toggle on API error', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: { message: 'Server error' } }),
    })

    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const adwordsSwitch = screen.getByLabelText('Tráfego Pago')
    await act(async () => {
      adwordsSwitch.click()
    })

    await waitFor(() => {
      expect(screen.getByText('Server error')).toBeInTheDocument()
    })

    // Should revert to unchecked state
    expect(adwordsSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('shows description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Habilite ou desabilite seções opcionais do menu lateral.')).toBeInTheDocument()
  })

  it('shows socialMedia description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Habilita a seção de posts para redes sociais no menu lateral.')).toBeInTheDocument()
  })

  it('renders adwords toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const adwordsSwitch = screen.getByLabelText('Tráfego Pago')
    expect(adwordsSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders adwords toggle as checked when enabled', () => {
    render(<FeaturesSettingsForm features={{ ...defaultFeatures, adwords: true }} />)

    const adwordsSwitch = screen.getByLabelText('Tráfego Pago')
    expect(adwordsSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('calls API when adwords toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const adwordsSwitch = screen.getByLabelText('Tráfego Pago')
    await act(async () => {
      adwordsSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ adwords: true }),
      }))
    })
  })

  it('shows adwords description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Habilita a aba Tráfego Pago para geração de guias de otimização AdWords')).toBeInTheDocument()
  })

  it('renders newsletter toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const newsletterSwitch = screen.getByLabelText('Newsletter')
    expect(newsletterSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders newsletter toggle as checked when enabled', () => {
    render(<FeaturesSettingsForm features={{ ...defaultFeatures, newsletter: true }} />)

    const newsletterSwitch = screen.getByLabelText('Newsletter')
    expect(newsletterSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('calls API when newsletter toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const newsletterSwitch = screen.getByLabelText('Newsletter')
    await act(async () => {
      newsletterSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ newsletter: true }),
      }))
    })
  })

  // Epic 33 / Story 33.4 — aba Site
  it('renders site toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByLabelText('Site')).toHaveAttribute('data-state', 'unchecked')
  })

  it('calls API when site toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const siteSwitch = screen.getByLabelText('Site')
    await act(async () => {
      siteSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ site: true }),
      }))
    })
  })

  it('shows newsletter description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Geração de newsletter a partir dos episódios')).toBeInTheDocument()
  })

  it('reverts newsletter toggle on API error', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      json: () => Promise.resolve({ error: { message: 'Server error' } }),
    })

    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const newsletterSwitch = screen.getByLabelText('Newsletter')
    await act(async () => {
      newsletterSwitch.click()
    })

    await waitFor(() => {
      expect(screen.getByText('Server error')).toBeInTheDocument()
    })

    // Should revert to unchecked state
    expect(newsletterSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders llmDebugMode toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const debugSwitch = screen.getByLabelText('Modo de Depuração LLM')
    expect(debugSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders llmDebugMode toggle as checked when enabled', () => {
    render(<FeaturesSettingsForm features={{ ...defaultFeatures, llmDebugMode: true }} />)

    const debugSwitch = screen.getByLabelText('Modo de Depuração LLM')
    expect(debugSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('calls API when llmDebugMode toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const debugSwitch = screen.getByLabelText('Modo de Depuração LLM')
    await act(async () => {
      debugSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ llmDebugMode: true }),
      }))
    })
  })

  it('shows llmDebugMode description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Registra prompts e respostas do LLM para análise e otimização')).toBeInTheDocument()
  })

  it('renders socialPublish toggle as unchecked by default', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const publishSwitch = screen.getByLabelText('Publicação em Redes Sociais')
    expect(publishSwitch).toHaveAttribute('data-state', 'unchecked')
  })

  it('renders socialPublish toggle as checked when enabled', () => {
    render(<FeaturesSettingsForm features={{ ...defaultFeatures, socialPublish: true }} />)

    const publishSwitch = screen.getByLabelText('Publicação em Redes Sociais')
    expect(publishSwitch).toHaveAttribute('data-state', 'checked')
  })

  it('calls API when socialPublish toggle is changed', async () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    const publishSwitch = screen.getByLabelText('Publicação em Redes Sociais')
    await act(async () => {
      publishSwitch.click()
    })

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
        method: 'PATCH',
        body: expectedFeaturesBody({ socialPublish: true }),
      }))
    })
  })

  it('shows socialPublish description text', () => {
    render(<FeaturesSettingsForm features={defaultFeatures} />)

    expect(screen.getByText('Habilita agendamento de publicações em redes sociais')).toBeInTheDocument()
  })

  // ===========================================================================
  // Epic 22 / Story 22.2-bis — thumbnailGeneration feature flag
  // ===========================================================================

  describe('thumbnailGeneration (Epic 22)', () => {
    it('renders the thumbnailGeneration toggle as unchecked by default', () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)
      const thumbSwitch = screen.getByLabelText('Geração de Thumbnails (preview)')
      expect(thumbSwitch).toHaveAttribute('data-state', 'unchecked')
    })

    it('renders the toggle as checked when feature is enabled', () => {
      render(<FeaturesSettingsForm features={{ ...defaultFeatures, thumbnailGeneration: true }} />)
      const thumbSwitch = screen.getByLabelText('Geração de Thumbnails (preview)')
      expect(thumbSwitch).toHaveAttribute('data-state', 'checked')
    })

    it('calls API with thumbnailGeneration:true when toggled on', async () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)

      const thumbSwitch = screen.getByLabelText('Geração de Thumbnails (preview)')
      await act(async () => {
        thumbSwitch.click()
      })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
          method: 'PATCH',
          body: expectedFeaturesBody({ thumbnailGeneration: true }),
        }))
      })
    })

    it('shows description warning about preview model risks', () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)
      expect(screen.getByText(/preview na Vertex AI/)).toBeInTheDocument()
    })
  })

  /**
   * Epic 28 — o toggle de Imagens Extras é INDEPENDENTE do de Thumbnail.
   * Ligar um não pode mexer no outro: são fases distintas do wizard e o
   * produtor precisa poder usar uma sem a outra.
   */
  describe('extraImagesGeneration toggle', () => {
    it('renders the toggle as unchecked by default', () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)
      const extraSwitch = screen.getByLabelText('Imagens Extras do Episódio')
      expect(extraSwitch).toHaveAttribute('data-state', 'unchecked')
    })

    it('renders the toggle as checked when feature is enabled', () => {
      render(<FeaturesSettingsForm features={{ ...defaultFeatures, extraImagesGeneration: true }} />)
      const extraSwitch = screen.getByLabelText('Imagens Extras do Episódio')
      expect(extraSwitch).toHaveAttribute('data-state', 'checked')
    })

    it('calls API with extraImagesGeneration:true without touching thumbnailGeneration', async () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)

      const extraSwitch = screen.getByLabelText('Imagens Extras do Episódio')
      await act(async () => {
        extraSwitch.click()
      })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
          method: 'PATCH',
          body: expectedFeaturesBody({ extraImagesGeneration: true }),
        }))
      })
    })

    it('keeps extraImagesGeneration on when thumbnailGeneration is toggled', async () => {
      render(<FeaturesSettingsForm features={{ ...defaultFeatures, extraImagesGeneration: true }} />)

      const thumbSwitch = screen.getByLabelText('Geração de Thumbnails (preview)')
      await act(async () => {
        thumbSwitch.click()
      })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
          body: expect.stringContaining('"extraImagesGeneration":true'),
        }))
      })
    })
  })

  // ===========================================================================
  // youtubePublish — chave do admin sobre a publicação no YouTube (set/2026)
  // ===========================================================================

  describe('youtubePublish', () => {
    it('reflete o estado recebido (ligada por padrão, desligada no tenant novo)', () => {
      const { unmount } = render(<FeaturesSettingsForm features={defaultFeatures} />)
      expect(screen.getByLabelText('Publicação no YouTube')).toHaveAttribute('data-state', 'checked')
      unmount()

      render(<FeaturesSettingsForm features={{ ...defaultFeatures, youtubePublish: false }} />)
      expect(screen.getByLabelText('Publicação no YouTube')).toHaveAttribute('data-state', 'unchecked')
    })

    it('desligar grava youtubePublish:false sem tocar nas outras flags', async () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)

      await act(async () => {
        screen.getByLabelText('Publicação no YouTube').click()
      })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
          method: 'PATCH',
          body: expectedFeaturesBody({ youtubePublish: false }),
        }))
      })
    })

    it('avisa que fora de produção a publicação segue bloqueada', () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)
      expect(screen.getByText(/Fora do ambiente de produção a publicação segue bloqueada/)).toBeInTheDocument()
    })
  })

  // ===========================================================================
  // syncRemovesDeletedVideos — sync remove vídeos apagados do YouTube (out/2026)
  // ===========================================================================

  describe('syncRemovesDeletedVideos', () => {
    it('nasce desligada (o PPTNC segue sem remover)', () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)
      expect(screen.getByLabelText('Remover vídeos apagados do YouTube')).toHaveAttribute('data-state', 'unchecked')
    })

    it('ligar grava syncRemovesDeletedVideos:true sem tocar nas outras flags', async () => {
      render(<FeaturesSettingsForm features={defaultFeatures} />)

      await act(async () => {
        screen.getByLabelText('Remover vídeos apagados do YouTube').click()
      })

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/podcast', expect.objectContaining({
          method: 'PATCH',
          body: expectedFeaturesBody({ syncRemovesDeletedVideos: true }),
        }))
      })
    })
  })
})
