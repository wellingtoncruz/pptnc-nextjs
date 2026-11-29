import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'

import {
  parseKeyPointTime,
  parseSitePackageLLMResponse,
  SITE_PACKAGE_MAX_TEXT_LENGTH,
  sitePackageEditSchema,
  sitePackagePatchSchema,
  SitePackageSchema,
  parseSiteTopicIntroLLMResponse,
  SITE_TOPIC_INTRO_MAX_LENGTH,
  SiteTopicIntroEditSchema,
  SiteTopicIntroSchema,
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

describe('sitePackageEditSchema (story 33.5)', () => {
  const content = (times: number[], overrides: Record<string, unknown> = {}) => ({
    summary: 'Resumo',
    keyPoints: times.map((time, i) => ({ time, text: `Ponto ${i + 1}` })),
    guestsText: 'Convidados',
    ...overrides,
  })

  it('aceita o pacote válido e ordena os pontos pelo minuto', () => {
    const parsed = sitePackageEditSchema(3600).parse(content([600, 60, 1800, 1200, 2400]))
    expect(parsed.keyPoints.map((p) => p.time)).toEqual([60, 600, 1200, 1800, 2400])
  })

  it('aponta o minuto fora da duração', () => {
    const result = sitePackageEditSchema(3600).safeParse(content([60, 600, 1200, 1800, 3601]))
    expect(result.success).toBe(false)
    expect(result.error?.issues[0].path).toEqual(['keyPoints', 4, 'time'])
  })

  it('rejeita 4 pontos e parte vazia', () => {
    expect(sitePackageEditSchema(3600).safeParse(content([60, 600, 1200, 1800])).success).toBe(false)
    expect(sitePackageEditSchema(3600).safeParse(content([60, 600, 1200, 1800, 2400], { summary: '  ' })).success).toBe(false)
  })

  it('rejeita texto acima do limite', () => {
    const huge = 'x'.repeat(SITE_PACKAGE_MAX_TEXT_LENGTH + 1)
    expect(sitePackageEditSchema(3600).safeParse(content([60, 600, 1200, 1800, 2400], { guestsText: huge })).success).toBe(false)
  })
})

describe('limite de tamanho só na edição', () => {
  const huge = 'x'.repeat(SITE_PACKAGE_MAX_TEXT_LENGTH + 1)
  const keyPoints = [60, 120, 180, 240, 300].map((time) => ({ time, text: 'P' }))

  it('a leitura do pacote gravado aceita texto acima do limite', () => {
    const parsed = SitePackageSchema.safeParse({
      status: 'draft',
      summary: huge,
      keyPoints,
      guestsText: 'Conv',
      generatedAt: timestamp,
    })
    expect(parsed.success).toBe(true)
  })

  it('a saída do LLM aceita texto acima do limite', () => {
    expect(() => parseSitePackageLLMResponse(llmResponse({ summary: huge }), 3600)).not.toThrow()
  })

  it('o PATCH rejeita texto acima do limite', () => {
    expect(sitePackagePatchSchema(3600).safeParse({ summary: huge }).success).toBe(false)
  })
})

describe('sitePackagePatchSchema (story 33.5)', () => {
  it('aceita subconjunto das três partes', () => {
    expect(sitePackagePatchSchema(3600).parse({ summary: 'Novo' })).toEqual({ summary: 'Novo' })
  })

  it('rejeita campo fora das três partes', () => {
    expect(sitePackagePatchSchema(3600).safeParse({ summary: 'Novo', status: 'reviewed' }).success).toBe(false)
  })

  it('confere a duração dos pontos', () => {
    const keyPoints = [60, 120, 180, 240, 4000].map((time) => ({ time, text: 'P' }))
    expect(sitePackagePatchSchema(3600).safeParse({ keyPoints }).success).toBe(false)
  })
})

describe('SiteTopicIntroSchema (story 33.10)', () => {
  it('aceita Rascunho e Revisado, com reviewedAt opcional', () => {
    expect(SiteTopicIntroSchema.safeParse({ status: 'draft', text: 'Intro', generatedAt: timestamp }).success).toBe(true)
    expect(
      SiteTopicIntroSchema.safeParse({ status: 'reviewed', text: 'Intro', generatedAt: timestamp, reviewedAt: timestamp })
        .success
    ).toBe(true)
  })

  it('recusa estado inválido, texto vazio ou sem generatedAt', () => {
    expect(SiteTopicIntroSchema.safeParse({ status: 'new', text: 'Intro', generatedAt: timestamp }).success).toBe(false)
    expect(SiteTopicIntroSchema.safeParse({ status: 'draft', text: '  ', generatedAt: timestamp }).success).toBe(false)
    expect(SiteTopicIntroSchema.safeParse({ status: 'draft', text: 'Intro' }).success).toBe(false)
  })
})

describe('SiteTopicIntroEditSchema (story 33.10)', () => {
  it('apara o texto e recusa vazio ou acima do limite', () => {
    expect(SiteTopicIntroEditSchema.parse({ text: '  Intro  ' })).toEqual({ text: 'Intro' })
    expect(SiteTopicIntroEditSchema.safeParse({ text: '' }).success).toBe(false)
    expect(SiteTopicIntroEditSchema.safeParse({ text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1) }).success).toBe(false)
    expect(SiteTopicIntroEditSchema.safeParse({ text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH) }).success).toBe(true)
  })
})

describe('parseSiteTopicIntroLLMResponse (story 33.10)', () => {
  it('devolve o texto aparado', () => {
    expect(parseSiteTopicIntroLLMResponse({ text: ' Parágrafo 1.\n\nParágrafo 2. ' })).toBe('Parágrafo 1.\n\nParágrafo 2.')
  })

  it('lança com texto vazio, acima do limite ou fora do formato', () => {
    expect(() => parseSiteTopicIntroLLMResponse({ text: '   ' })).toThrow(ZodError)
    expect(() => parseSiteTopicIntroLLMResponse({ text: 'a'.repeat(SITE_TOPIC_INTRO_MAX_LENGTH + 1) })).toThrow(ZodError)
    expect(() => parseSiteTopicIntroLLMResponse({ intro: 'x' })).toThrow(ZodError)
    expect(() => parseSiteTopicIntroLLMResponse(null)).toThrow(ZodError)
  })
})
