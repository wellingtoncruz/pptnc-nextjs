import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@/test-utils'

import { NewsPublishPhase } from './news-publish-phase'
import type { News } from '@/types/news'

const baseNews: News = {
  id: 'news-1',
  titulo: 'Título',
  descricao: 'Descrição',
  resumo: 'Resumo',
  comentarios: '',
  data: '2026-12-01',
  fonte: { nome: 'Fonte', url: 'https://fonte.com' },
  social: 'Texto do post',
  importedAt: '2026-12-01T10:00:00.000Z' as unknown as News['importedAt'],
}

function asDate(iso: string) {
  return iso as unknown as News['contentUpdatedAt']
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { connected: false } }) })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('NewsPublishPhase — aviso de notícia atualizada', () => {
  it('avisa quando a notícia mudou depois do post', async () => {
    render(
      <NewsPublishPhase
        news={{
          ...baseNews,
          contentUpdatedAt: asDate('2026-12-03T10:00:00.000Z'),
          socialUpdatedAt: asDate('2026-12-02T10:00:00.000Z'),
        }}
      />
    )

    expect(await screen.findByTestId('publish-outdated-warning')).toHaveTextContent(
      'Esta notícia foi atualizada depois deste post'
    )
  })

  it('não avisa quando o post é mais novo que a notícia', async () => {
    render(
      <NewsPublishPhase
        news={{
          ...baseNews,
          contentUpdatedAt: asDate('2026-12-02T10:00:00.000Z'),
          socialUpdatedAt: asDate('2026-12-03T10:00:00.000Z'),
        }}
      />
    )

    expect(await screen.findByTestId('news-publish-phase')).toBeInTheDocument()
    expect(screen.queryByTestId('publish-outdated-warning')).not.toBeInTheDocument()
  })
})
