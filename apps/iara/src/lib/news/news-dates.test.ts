import { describe, expect, it } from 'vitest'

import { isPostOutdated } from './news-dates'

const iso = (value: string) => value as never
const timestamp = (value: string) => ({ toDate: () => new Date(value) }) as never

const BEFORE = '2026-12-01T10:00:00.000Z'
const AFTER = '2026-12-02T10:00:00.000Z'

describe('isPostOutdated', () => {
  it.each([
    ['texto ISO (navegador)', iso],
    ['Timestamp (servidor)', timestamp],
  ])('avisa quando a notícia mudou depois do post — %s', (_name, date) => {
    expect(isPostOutdated({ social: 'Post', contentUpdatedAt: date(AFTER), socialUpdatedAt: date(BEFORE) })).toBe(true)
  })

  it('avisa no post antigo, sem data gravada', () => {
    expect(isPostOutdated({ social: 'Post', contentUpdatedAt: iso(AFTER) })).toBe(true)
  })

  it('não avisa quando o post é mais novo', () => {
    expect(isPostOutdated({ social: 'Post', contentUpdatedAt: iso(BEFORE), socialUpdatedAt: iso(AFTER) })).toBe(false)
  })

  it('não avisa sem post ou sem mudança na notícia', () => {
    expect(isPostOutdated({ social: null, contentUpdatedAt: iso(AFTER) })).toBe(false)
    expect(isPostOutdated({ social: '', contentUpdatedAt: iso(AFTER) })).toBe(false)
    expect(isPostOutdated({ social: 'Post' })).toBe(false)
    expect(isPostOutdated({ social: 'Post', contentUpdatedAt: iso('data ruim') })).toBe(false)
  })
})
