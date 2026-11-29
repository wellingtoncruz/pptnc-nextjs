import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { episodeSlugFromTitle } from './episode-slug'

/**
 * Story 33.25: tabela de casos compartilhada com o site (`generateSlugFromTitle`).
 * Lida do disco por caminho relativo a este arquivo.
 */
const FIXTURE = resolve(__dirname, '../../../../../packages/types/fixtures/slug-cases.json')

const cases = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { title: string; slug: string }[]

describe('episodeSlugFromTitle × slug-cases.json', () => {
  it('a tabela não está vazia', () => {
    expect(cases.length).toBeGreaterThan(0)
  })

  it.each(cases)('$title → $slug', ({ title, slug }) => {
    expect(episodeSlugFromTitle(title)).toBe(slug)
  })
})
