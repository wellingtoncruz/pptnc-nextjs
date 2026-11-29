import { z } from 'zod'

import { TimestampSchema } from './podcast'

/**
 * Pacote do site (Epic 33, story 33.3) — texto próprio do episódio na página
 * do site público.
 *
 * Path: `podcasts/{podcastId}/videos/{videoId}` → campo `sitePackage`.
 * Guardado à parte do `VideoSchema` (que é `.passthrough()`), como a newsletter.
 *
 * Estados: ausência do campo = Novo; `draft` = Rascunho; `reviewed` = Revisado.
 * Só a IAra escreve. O site (story 33.6) só lê, e só publica o Revisado.
 */

/** Quantidade mínima e máxima de pontos principais. */
export const SITE_PACKAGE_MIN_KEY_POINTS = 5
export const SITE_PACKAGE_MAX_KEY_POINTS = 7

export const SitePackageStatusSchema = z.enum(['draft', 'reviewed'])

/**
 * Limite de tamanho de cada texto editado pelo produtor (resumo, convidados,
 * cada ponto). Vale só para a edição (PATCH e revisão), como o limite da rota
 * da newsletter; leitura do pacote gravado e saída do LLM não têm limite.
 */
export const SITE_PACKAGE_MAX_TEXT_LENGTH = 50_000

const NonEmptyTextSchema = z.string().trim().min(1, 'Campo vazio')

/** Ponto principal: instante (em segundos) e a frase. */
export const SitePackageKeyPointSchema = z.object({
  time: z.number().int().nonnegative(),
  text: NonEmptyTextSchema,
})

const KeyPointsSchema = z
  .array(SitePackageKeyPointSchema)
  .min(SITE_PACKAGE_MIN_KEY_POINTS, `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`)
  .max(SITE_PACKAGE_MAX_KEY_POINTS, `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`)

/** Conteúdo do pacote (as três partes), sem estado nem datas. */
export const SitePackageContentSchema = z.object({
  summary: NonEmptyTextSchema,
  keyPoints: KeyPointsSchema,
  guestsText: NonEmptyTextSchema,
})

const EditTextSchema = NonEmptyTextSchema.max(
  SITE_PACKAGE_MAX_TEXT_LENGTH,
  `Texto acima de ${SITE_PACKAGE_MAX_TEXT_LENGTH} caracteres`
)

/** Conteúdo editado pelo produtor: as regras do conteúdo mais o limite de tamanho. */
const SitePackageEditContentSchema = z.object({
  summary: EditTextSchema,
  keyPoints: z
    .array(SitePackageKeyPointSchema.extend({ text: EditTextSchema }))
    .min(SITE_PACKAGE_MIN_KEY_POINTS, `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`)
    .max(SITE_PACKAGE_MAX_KEY_POINTS, `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`),
  guestsText: EditTextSchema,
})

/** Aponta os pontos com minuto além da duração do episódio. */
function refineKeyPointsWithinDuration(
  keyPoints: { time: number }[] | undefined,
  durationSeconds: number,
  ctx: z.RefinementCtx
): void {
  keyPoints?.forEach((point, index) => {
    if (point.time > durationSeconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['keyPoints', index, 'time'],
        message: 'Minuto fora da duração do episódio',
      })
    }
  })
}

/**
 * Conteúdo completo editado pelo produtor (story 33.5): as regras do schema e
 * o minuto de cada ponto dentro da duração. Os pontos saem ordenados pelo minuto.
 */
export function sitePackageEditSchema(durationSeconds: number) {
  return SitePackageEditContentSchema.superRefine((data, ctx) =>
    refineKeyPointsWithinDuration(data.keyPoints, durationSeconds, ctx)
  ).transform((data) => ({
    ...data,
    keyPoints: [...data.keyPoints].sort((a, b) => a.time - b.time),
  }))
}

/**
 * Edição parcial (guarda automática do Rascunho): qualquer subconjunto das três
 * partes, cada uma com as regras do schema e a duração. Os pontos saem ordenados.
 */
export function sitePackagePatchSchema(durationSeconds: number) {
  return SitePackageEditContentSchema.partial()
    .strict()
    .superRefine((data, ctx) => refineKeyPointsWithinDuration(data.keyPoints, durationSeconds, ctx))
    .transform((data) =>
      data.keyPoints ? { ...data, keyPoints: [...data.keyPoints].sort((a, b) => a.time - b.time) } : data
    )
}

/** Pacote como gravado no documento do episódio. */
export const SitePackageSchema = SitePackageContentSchema.extend({
  status: SitePackageStatusSchema,
  generatedAt: TimestampSchema,
  reviewedAt: TimestampSchema.optional(),
})

/**
 * Converte `HH:MM:SS` (aceita hora com 1 dígito e milissegundos do SRT,
 * `,mmm` ou `.mmm`, que são descartados) em segundos. Retorna null se o
 * formato for inválido.
 */
export function parseKeyPointTime(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):([0-5]\d):([0-5]\d)(?:[.,]\d{1,3})?$/)
  if (!match) return null
  const [, h, m, s] = match
  return Number(h) * 3600 + Number(m) * 60 + Number(s)
}

/**
 * Resposta crua do LLM: o `time` de cada ponto vem como texto `HH:MM:SS`,
 * copiado do SRT.
 */
export const SitePackageLLMResponseSchema = z.object({
  summary: z.string(),
  keyPoints: z.array(
    z.object({
      time: z.string(),
      text: z.string(),
    })
  ),
  guestsText: z.string(),
})

/**
 * Valida a resposta do LLM e devolve o conteúdo pronto para gravar, com o
 * `time` convertido em segundos.
 *
 * Regras: campos não vazios; de 5 a 7 pontos; tempo em `HH:MM:SS` e dentro da
 * duração do episódio (0 ≤ time ≤ duração).
 *
 * @throws ZodError quando a resposta não cumpre as regras.
 */
export function parseSitePackageLLMResponse(
  raw: unknown,
  durationSeconds: number
): z.infer<typeof SitePackageContentSchema> {
  const schema = SitePackageLLMResponseSchema.transform((data, ctx) => {
    const keyPoints = data.keyPoints.map((point, index) => {
      const seconds = parseKeyPointTime(point.time)
      if (seconds === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['keyPoints', index, 'time'],
          message: `Tempo "${point.time}" fora do formato HH:MM:SS`,
        })
        return { time: -1, text: point.text }
      }
      if (seconds > durationSeconds) {
        ctx.addIssue({
          code: 'custom',
          path: ['keyPoints', index, 'time'],
          message: `Tempo "${point.time}" fora da duração do episódio`,
        })
      }
      return { time: seconds, text: point.text }
    })
    return { summary: data.summary, keyPoints, guestsText: data.guestsText }
  }).pipe(SitePackageContentSchema)

  return schema.parse(raw)
}
