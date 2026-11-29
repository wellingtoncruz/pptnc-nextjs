import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'

import {
  parseKeyPointTime,
  parseSitePackageLLMResponse,
  SitePackageSchema,
} from './site-package'

const timestamp = { toDate: () => new Date('2026-11-28T10:00:00Z') }

function points(times: string[]) {
  return times.map((time, i) => ({ time, text: `Ponto ${i + 1}` }))
}

const FIVE = ['00:01:00', '00:10:00', '00:20:00', '00:30:00', '00:40:00']

function llmResponse(overrides: Record<string, unknown> = {}) {
  return {
    summary: 'Resumo do episódio.',
    keyPoints: points(FIVE),
    guestsText: 'Texto sobre os convidados.',
    ...overrides,
  }
}

describe('parseKeyPointTime', () => {
  it('converte HH:MM:SS em segundos', () => {
    expect(parseKeyPointTime('01:02:03')).toBe(3723)
    expect(parseKeyPointTime('00:00:00')).toBe(0)
  })

  it('aceita hora com 1 dígito e descarta milissegundos do SRT', () => {
    expect(parseKeyPointTime('1:00:05')).toBe(3605)
    expect(parseKeyPointTime('00:12:34,567')).toBe(754)
    expect(parseKeyPointTime('00:12:34.5')).toBe(754)
  })

  it('rejeita formatos inválidos', () => {
    expect(parseKeyPointTime('12:34')).toBeNull()
    expect(parseKeyPointTime('00:61:00')).toBeNull()
    expect(parseKeyPointTime('abc')).toBeNull()
    expect(parseKeyPointTime('')).toBeNull()
  })
})

describe('parseSitePackageLLMResponse', () => {
  const duration = 3600

  it('converte os tempos para segundos e mantém as três partes', () => {
    const result = parseSitePackageLLMResponse(llmResponse(), duration)
    expect(result.summary).toBe('Resumo do episódio.')
    expect(result.guestsText).toBe('Texto sobre os convidados.')
    expect(result.keyPoints.map((p) => p.time)).toEqual([60, 600, 1200, 1800, 2400])
    expect(result.keyPoints[0].text).toBe('Ponto 1')
  })

  it('aceita 7 pontos', () => {
    const result = parseSitePackageLLMResponse(
      llmResponse({ keyPoints: points([...FIVE, '00:50:00', '00:55:00']) }),
      duration
    )
    expect(result.keyPoints).toHaveLength(7)
  })

  it('rejeita menos de 5 pontos', () => {
    expect(() =>
      parseSitePackageLLMResponse(llmResponse({ keyPoints: points(FIVE.slice(0, 4)) }), duration)
    ).toThrow(ZodError)
  })

  it('rejeita mais de 7 pontos', () => {
    expect(() =>
      parseSitePackageLLMResponse(
        llmResponse({ keyPoints: points([...FIVE, '00:50:00', '00:55:00', '00:58:00']) }),
        duration
      )
    ).toThrow(ZodError)
  })

  it('rejeita tempo fora da duração', () => {
    expect(() =>
      parseSitePackageLLMResponse(
        llmResponse({ keyPoints: points([...FIVE.slice(0, 4), '01:00:01']) }),
        duration
      )
    ).toThrow(/fora da duração/)
  })

  it('aceita tempo igual à duração', () => {
    const result = parseSitePackageLLMResponse(
      llmResponse({ keyPoints: points([...FIVE.slice(0, 4), '01:00:00']) }),
      duration
    )
    expect(result.keyPoints[4].time).toBe(3600)
  })

  it('rejeita tempo em formato inválido', () => {
    expect(() =>
      parseSitePackageLLMResponse(
        llmResponse({ keyPoints: points([...FIVE.slice(0, 4), '40 min']) }),
        duration
      )
    ).toThrow(/HH:MM:SS/)
  })

  it.each(['summary', 'guestsText'])('rejeita %s vazio', (field) => {
    expect(() => parseSitePackageLLMResponse(llmResponse({ [field]: '   ' }), duration)).toThrow(ZodError)
  })

  it('rejeita texto de ponto vazio', () => {
    const kp = points(FIVE)
    kp[2].text = ''
    expect(() => parseSitePackageLLMResponse(llmResponse({ keyPoints: kp }), duration)).toThrow(ZodError)
  })

  it('rejeita campo ausente', () => {
    expect(() =>
      parseSitePackageLLMResponse({ summary: 'x', keyPoints: points(FIVE) }, duration)
    ).toThrow(ZodError)
  })
})

describe('SitePackageSchema', () => {
  const base = {
    status: 'draft',
    summary: 'Resumo',
    keyPoints: [60, 120, 180, 240, 300].map((time) => ({ time, text: 'Ponto' })),
    guestsText: 'Convidados',
    generatedAt: timestamp,
  }

  it('aceita pacote draft sem reviewedAt', () => {
    expect(SitePackageSchema.safeParse(base).success).toBe(true)
  })

  it('aceita pacote reviewed com reviewedAt', () => {
    expect(SitePackageSchema.safeParse({ ...base, status: 'reviewed', reviewedAt: timestamp }).success).toBe(true)
  })

  it('rejeita status desconhecido', () => {
    expect(SitePackageSchema.safeParse({ ...base, status: 'new' }).success).toBe(false)
  })

  it('rejeita sem generatedAt', () => {
    const rest: Partial<typeof base> = { ...base }
    delete rest.generatedAt
    expect(SitePackageSchema.safeParse(rest).success).toBe(false)
  })

  it('rejeita tempo negativo', () => {
    const keyPoints = [...base.keyPoints]
    keyPoints[0] = { time: -1, text: 'Ponto' }
    expect(SitePackageSchema.safeParse({ ...base, keyPoints }).success).toBe(false)
  })
})
