import { describe, expect, it } from 'vitest'

import { getNewsSourceNames, getNewsSources } from './news-sources'

const fonte = { nome: 'A', url: 'https://a.com' }

describe('getNewsSources', () => {
  it('usa todas as fontes quando existem', () => {
    const fontes = [fonte, { nome: 'B', url: 'https://b.com' }]
    expect(getNewsSources({ fonte, fontes })).toEqual(fontes)
  })

  it('notícia antiga, sem fontes, usa a fonte única', () => {
    expect(getNewsSources({ fonte })).toEqual([fonte])
    expect(getNewsSources({ fonte, fontes: [{ nome: '', url: '' }] })).toEqual([fonte])
  })
})

describe('getNewsSourceNames', () => {
  it('não repete nomes nem mostra vazios', () => {
    const fontes = [fonte, { nome: 'A', url: 'https://a.com/2' }, { nome: '', url: 'https://c.com' }, { nome: 'B', url: '' }]
    expect(getNewsSourceNames({ fonte, fontes })).toEqual(['A', 'B'])
  })
})
