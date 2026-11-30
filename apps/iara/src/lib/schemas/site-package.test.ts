import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'

import {
  parseSitePackageLLMResponse,
  SITE_PACKAGE_KEY_POINT_MAX_LENGTH,
  SITE_PACKAGE_MAX_TEXT_LENGTH,
  SitePackageContentSchema,
  SitePackageEditSchema,
  SitePackagePatchSchema,
  SitePackageReviewedContentSchema,
  KEY_POINT_TOO_LONG_MESSAGE,
  SitePackageSchema,
  parseSiteTopicIntroLLMResponse,
  SITE_TOPIC_INTRO_MAX_LENGTH,
  SiteTopicIntroEditSchema,
  SiteTopicIntroSchema,
} from './site-package'

const timestamp = { toDate: () => new Date('2026-11-28T10:00:00Z') }

function points(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `Ponto ${i + 1}`)
}

function llmResponse(overrides: Record<string, unknown> = {}) {
  return {
    summary: 'Resumo do episódio.',
    keyPoints: points(5),
    guestsText: 'Texto sobre os convidados.',
    ...overrides,
  }
}

describe('parseSitePackageLLMResponse (pontos sem tempo, 30/11/2026)', () => {
  it('mantém as três partes e os pontos como frases, na ordem recebida', () => {
    const result = parseSitePackageLLMResponse(llmResponse({ keyPoints: ['  C  ', 'A', 'B', 'E', 'D'] }))
    expect(result.summary).toBe('Resumo do episódio.')
    expect(result.guestsText).toBe('Texto sobre os convidados.')
    expect(result.keyPoints).toEqual(['C', 'A', 'B', 'E', 'D'])
  })

  it('aceita 7 pontos', () => {
    expect(parseSitePackageLLMResponse(llmResponse({ keyPoints: points(7) })).keyPoints).toHaveLength(7)
  })

  it('rejeita menos de 5 e mais de 7 pontos', () => {
    expect(() => parseSitePackageLLMResponse(llmResponse({ keyPoints: points(4) }))).toThrow(ZodError)
    expect(() => parseSitePackageLLMResponse(llmResponse({ keyPoints: points(8) }))).toThrow(ZodError)
  })

  it('aceita ponto acima de 160 caracteres (vira Rascunho; decisão de 30/11/2026)', () => {
    const long = 'x'.repeat(200)
    const result = parseSitePackageLLMResponse(llmResponse({ keyPoints: [...points(4), long] }))
    expect(result.keyPoints[4]).toBe(long)
  })

  it('rejeita o formato antigo com tempo', () => {
    const old = points(5).map((text, i) => ({ time: `00:0${i}:00`, text }))
    expect(() => parseSitePackageLLMResponse(llmResponse({ keyPoints: old }))).toThrow(ZodError)
  })

  it.each(['summary', 'guestsText'])('rejeita %s vazio', (field) => {
    expect(() => parseSitePackageLLMResponse(llmResponse({ [field]: '   ' }))).toThrow(ZodError)
  })

  it('rejeita ponto vazio', () => {
    const kp = points(5)
    kp[2] = '  '
    expect(() => parseSitePackageLLMResponse(llmResponse({ keyPoints: kp }))).toThrow(ZodError)
  })

  it('rejeita campo ausente', () => {
    expect(() => parseSitePackageLLMResponse({ summary: 'x', keyPoints: points(5) })).toThrow(ZodError)
  })
})

describe('SitePackageContentSchema (gravação)', () => {
  it('Rascunho: 5 a 7 frases, aceitando ponto acima de 160 caracteres', () => {
    const base = { summary: 'Resumo', guestsText: 'Conv' }
    expect(SitePackageContentSchema.safeParse({ ...base, keyPoints: points(5) }).success).toBe(true)
    expect(
      SitePackageContentSchema.safeParse({ ...base, keyPoints: [...points(4), 'x'.repeat(161)] }).success
    ).toBe(true)
    expect(SitePackageContentSchema.safeParse({ ...base, keyPoints: points(4) }).success).toBe(false)
  })
})

describe('SitePackageReviewedContentSchema (Revisado, contrato com o site)', () => {
  it('aceita ponto com 160 caracteres e rejeita com 161', () => {
    const base = { summary: 'Resumo', guestsText: 'Conv' }
    const at = 'x'.repeat(SITE_PACKAGE_KEY_POINT_MAX_LENGTH)
    expect(SitePackageReviewedContentSchema.safeParse({ ...base, keyPoints: [...points(4), at] }).success).toBe(true)
    const result = SitePackageReviewedContentSchema.safeParse({ ...base, keyPoints: [...points(4), `${at}x`] })
    expect(result.success).toBe(false)
    expect(result.error?.issues[0].message).toBe(KEY_POINT_TOO_LONG_MESSAGE)
  })
})

describe('SitePackageSchema (leitura)', () => {
  const base = {
    status: 'draft',
    summary: 'Resumo',
    keyPoints: points(5),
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

  it('converte o formato antigo { time, text } para o texto', () => {
    const keyPoints = [60, 120, 180, 240, 300].map((time, i) => ({ time, text: `Ponto ${i + 1}` }))
    const parsed = SitePackageSchema.parse({ ...base, keyPoints })
    expect(parsed.keyPoints).toEqual(points(5))
  })

  it('lê ponto gravado acima de 160 caracteres (o editor aponta)', () => {
    const keyPoints = [...points(4), 'x'.repeat(200)]
    expect(SitePackageSchema.safeParse({ ...base, keyPoints }).success).toBe(true)
  })

  it('rejeita ponto vazio ou fora de 5 a 7', () => {
    expect(SitePackageSchema.safeParse({ ...base, keyPoints: [...points(4), ''] }).success).toBe(false)
    expect(SitePackageSchema.safeParse({ ...base, keyPoints: points(4) }).success).toBe(false)
  })
})

describe('SitePackageEditSchema (story 33.5)', () => {
  const content = (keyPoints: string[], overrides: Record<string, unknown> = {}) => ({
    summary: 'Resumo',
    keyPoints,
    guestsText: 'Convidados',
    ...overrides,
  })

  it('aceita o pacote válido e mantém a ordem dos pontos', () => {
    const parsed = SitePackageEditSchema.parse(content(['E', 'D', 'C', 'B', ' A ']))
    expect(parsed.keyPoints).toEqual(['E', 'D', 'C', 'B', 'A'])
  })

  it('aponta o ponto acima de 160 caracteres', () => {
    const result = SitePackageEditSchema.safeParse(content([...points(4), 'x'.repeat(161)]))
    expect(result.success).toBe(false)
    expect(result.error?.issues[0].path).toEqual(['keyPoints', 4])
  })

  it('rejeita 4 pontos e parte vazia', () => {
    expect(SitePackageEditSchema.safeParse(content(points(4))).success).toBe(false)
    expect(SitePackageEditSchema.safeParse(content(points(5), { summary: '  ' })).success).toBe(false)
  })

  it('rejeita texto acima do limite', () => {
    const huge = 'x'.repeat(SITE_PACKAGE_MAX_TEXT_LENGTH + 1)
    expect(SitePackageEditSchema.safeParse(content(points(5), { guestsText: huge })).success).toBe(false)
  })
})

describe('limite de tamanho do resumo e dos convidados só na edição', () => {
  const huge = 'x'.repeat(SITE_PACKAGE_MAX_TEXT_LENGTH + 1)

  it('a leitura do pacote gravado aceita texto acima do limite', () => {
    const parsed = SitePackageSchema.safeParse({
      status: 'draft',
      summary: huge,
      keyPoints: points(5),
      guestsText: 'Conv',
      generatedAt: timestamp,
    })
    expect(parsed.success).toBe(true)
  })

  it('a saída do LLM aceita texto acima do limite', () => {
    expect(() => parseSitePackageLLMResponse(llmResponse({ summary: huge }))).not.toThrow()
  })

  it('o PATCH rejeita texto acima do limite', () => {
    expect(SitePackagePatchSchema.safeParse({ summary: huge }).success).toBe(false)
  })
})

describe('SitePackagePatchSchema (story 33.5)', () => {
  it('aceita subconjunto das três partes', () => {
    expect(SitePackagePatchSchema.parse({ summary: 'Novo' })).toEqual({ summary: 'Novo' })
  })

  it('rejeita campo fora das três partes', () => {
    expect(SitePackagePatchSchema.safeParse({ summary: 'Novo', status: 'reviewed' }).success).toBe(false)
  })

  it('confere os pontos: frases sem tempo; acima de 160 caracteres é aceito no Rascunho', () => {
    expect(SitePackagePatchSchema.safeParse({ keyPoints: points(5) }).success).toBe(true)
    expect(SitePackagePatchSchema.safeParse({ keyPoints: [...points(4), 'x'.repeat(161)] }).success).toBe(true)
    const huge = 'x'.repeat(SITE_PACKAGE_MAX_TEXT_LENGTH + 1)
    expect(SitePackagePatchSchema.safeParse({ keyPoints: [...points(4), huge] }).success).toBe(false)
    const old = points(5).map((text, i) => ({ time: i, text }))
    expect(SitePackagePatchSchema.safeParse({ keyPoints: old }).success).toBe(false)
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
