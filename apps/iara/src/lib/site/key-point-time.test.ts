import { describe, expect, it } from 'vitest'

import { formatKeyPointTime, parseEditorKeyPointTime } from './key-point-time'

describe('formatKeyPointTime', () => {
  it('MM:SS abaixo de uma hora e H:MM:SS acima', () => {
    expect(formatKeyPointTime(65)).toBe('01:05')
    expect(formatKeyPointTime(3738)).toBe('1:02:18')
  })
})

describe('parseEditorKeyPointTime', () => {
  it('aceita MM:SS, H:MM:SS e HH:MM:SS', () => {
    expect(parseEditorKeyPointTime('03:12')).toBe(192)
    expect(parseEditorKeyPointTime('75:00')).toBe(4500)
    expect(parseEditorKeyPointTime('1:02:18')).toBe(3738)
    expect(parseEditorKeyPointTime(' 01:02:18 ')).toBe(3738)
  })

  it('volta a exibição ao mesmo valor', () => {
    for (const s of [0, 59, 192, 3599, 3600, 3738]) {
      expect(parseEditorKeyPointTime(formatKeyPointTime(s))).toBe(s)
    }
  })

  it('rejeita formato inválido', () => {
    for (const v of ['', '3', '3:7', '03:60', '1:60:00', 'ab:cd', '-1:00']) {
      expect(parseEditorKeyPointTime(v)).toBeNull()
    }
  })
})
