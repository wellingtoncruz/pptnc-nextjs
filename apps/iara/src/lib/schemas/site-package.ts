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
 * Limite de tamanho do resumo e do texto sobre os convidados editados pelo
 * produtor. Vale só para a edição (PATCH e revisão), como o limite da rota da
 * newsletter; leitura do pacote gravado e saída do LLM não têm limite. Os
 * pontos principais têm o seu próprio limite (`SITE_PACKAGE_KEY_POINT_MAX_LENGTH`).
 */
export const SITE_PACKAGE_MAX_TEXT_LENGTH = 50_000

const NonEmptyTextSchema = z.string().trim().min(1, 'Campo vazio')

/**
 * Tamanho máximo de cada ponto principal (contrato com o site, 30/11/2026).
 *
 * Decisão do Wellington de 30/11/2026 ("Siga a recomendação"): o limite vale
 * só para o Revisado ("Salvar revisão"), que é o que o site publica. A resposta
 * do LLM com ponto mais longo é aceita e gravada como Rascunho, e a guarda
 * automática do Rascunho também aceita (não perde edição em andamento); no
 * editor, o contador do ponto fica vermelho e o produtor encurta.
 */
export const SITE_PACKAGE_KEY_POINT_MAX_LENGTH = 160

const KEY_POINTS_COUNT_MESSAGE = `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`

/** Mensagem do ponto acima do limite no "Salvar revisão". */
export const KEY_POINT_TOO_LONG_MESSAGE = `Ponto acima de ${SITE_PACKAGE_KEY_POINT_MAX_LENGTH} caracteres: encurte para salvar a revisão`

/**
 * Ponto principal do Revisado: uma frase, não vazia, com até 160 caracteres.
 *
 * Decisão do Wellington de 30/11/2026 ("Vamos trabalhar com o texto puro de
 * payload para o modelo, não é necessário marcações de tempo [...] Os pontos
 * principais podem ser bullets."): o ponto deixou de ter instante (`time`).
 */
export const SitePackageKeyPointSchema = NonEmptyTextSchema.max(
  SITE_PACKAGE_KEY_POINT_MAX_LENGTH,
  KEY_POINT_TOO_LONG_MESSAGE
)

/** De 5 a 7 frases, na ordem em que aparecem no episódio (cronológica). */
function keyPointsSchema(point: z.ZodType<string, string>) {
  return z
    .array(point)
    .min(SITE_PACKAGE_MIN_KEY_POINTS, KEY_POINTS_COUNT_MESSAGE)
    .max(SITE_PACKAGE_MAX_KEY_POINTS, KEY_POINTS_COUNT_MESSAGE)
}

/**
 * Conteúdo do Rascunho (resposta do LLM e gravação da geração): de 5 a 7 frases
 * não vazias, em ordem cronológica. Sem o limite de 160 por ponto (30/11/2026).
 */
export const SitePackageContentSchema = z.object({
  summary: NonEmptyTextSchema,
  keyPoints: keyPointsSchema(NonEmptyTextSchema),
  guestsText: NonEmptyTextSchema,
})

/**
 * Contrato de dados com o site (story 33.6), que só publica o Revisado:
 * `keyPoints: string[]`, de 5 a 7 frases não vazias, cada uma com até 160
 * caracteres, em ordem cronológica.
 */
export const SitePackageReviewedContentSchema = SitePackageContentSchema.extend({
  keyPoints: keyPointsSchema(SitePackageKeyPointSchema),
})

const EditTextSchema = NonEmptyTextSchema.max(
  SITE_PACKAGE_MAX_TEXT_LENGTH,
  `Texto acima de ${SITE_PACKAGE_MAX_TEXT_LENGTH} caracteres`
)

/**
 * Conteúdo completo editado pelo produtor (story 33.5, "Salvar revisão"): as
 * regras do Revisado (pontos com até 160 caracteres) mais o limite de tamanho
 * do resumo e dos convidados. Os pontos ficam na ordem em que o produtor os deixou.
 */
export const SitePackageEditSchema = z.object({
  summary: EditTextSchema,
  keyPoints: keyPointsSchema(SitePackageKeyPointSchema),
  guestsText: EditTextSchema,
})

/**
 * Edição parcial (guarda automática do Rascunho): qualquer subconjunto das três
 * partes. Os pontos não têm o limite de 160 aqui (30/11/2026): passar dele não
 * pode descartar a edição em andamento; só o "Salvar revisão" exige. Cada ponto
 * fica sob o mesmo teto técnico do resumo.
 */
export const SitePackagePatchSchema = z
  .object({
    summary: EditTextSchema,
    keyPoints: keyPointsSchema(EditTextSchema),
    guestsText: EditTextSchema,
  })
  .partial()
  .strict()

/**
 * Leitura defensiva dos pontos gravados: o formato anterior a 30/11/2026
 * (`{ time, text }`) vira só o texto. Não há pacote gravado em PROD nem no DEV
 * nesse formato; a conversão evita que um pacote antigo suma da tela (e seja
 * tratado como Novo). Outros valores passam sem mudança e o schema decide.
 */
function legacyKeyPointsToText(value: unknown): unknown {
  if (!Array.isArray(value)) return value
  return value.map((point) =>
    point && typeof point === 'object' && typeof (point as { text?: unknown }).text === 'string'
      ? (point as { text: string }).text
      : point
  )
}

/**
 * Pacote como gravado no documento do episódio. Na leitura, aceita o formato
 * antigo dos pontos e não aplica o limite de 160 caracteres (um pacote antigo
 * acima do limite continua legível; o editor aponta o ponto a encurtar).
 */
export const SitePackageSchema = z.object({
  summary: NonEmptyTextSchema,
  keyPoints: z.preprocess(
    legacyKeyPointsToText,
    keyPointsSchema(NonEmptyTextSchema)
  ),
  guestsText: NonEmptyTextSchema,
  status: SitePackageStatusSchema,
  generatedAt: TimestampSchema,
  reviewedAt: TimestampSchema.optional(),
})

/** Resposta crua do LLM: os pontos vêm como lista de frases, sem tempo. */
export const SitePackageLLMResponseSchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()),
  guestsText: z.string(),
})

/**
 * Valida a resposta do LLM e devolve o conteúdo pronto para gravar.
 *
 * Regras: campos não vazios; de 5 a 7 pontos. Ponto com mais de 160 caracteres
 * é aceito (vira Rascunho; o limite vale no "Salvar revisão"), desde 30/11/2026.
 *
 * @throws ZodError quando a resposta não cumpre as regras.
 */
export function parseSitePackageLLMResponse(raw: unknown): z.infer<typeof SitePackageContentSchema> {
  return SitePackageLLMResponseSchema.pipe(SitePackageContentSchema).parse(raw)
}

// ---------------------------------------------------------------------------
// Introdução do tema (Epic 33, story 33.10)
//
// Path: `podcasts/{podcastId}/topics/{topicId}` → campo `siteIntro`.
// Mesmos estados do pacote do episódio: ausência = Novo; `draft`; `reviewed`.
// Só a IAra escreve; o site (story 33.6) só publica o Revisado.
// ---------------------------------------------------------------------------

/**
 * Limite de tamanho da introdução do tema, na saída do LLM e na edição.
 * O prompt pede de 80 a 130 palavras; o limite só barra saída descontrolada.
 */
export const SITE_TOPIC_INTRO_MAX_LENGTH = 2_000

/** Texto da introdução: não vazio e até o limite. */
export const SiteTopicIntroTextSchema = z
  .string()
  .trim()
  .min(1, 'Campo vazio')
  .max(SITE_TOPIC_INTRO_MAX_LENGTH, `Texto acima de ${SITE_TOPIC_INTRO_MAX_LENGTH} caracteres`)

/** Introdução como gravada no documento do tema. */
export const SiteTopicIntroSchema = z.object({
  status: SitePackageStatusSchema,
  text: z.string().trim().min(1, 'Campo vazio'),
  generatedAt: TimestampSchema,
  reviewedAt: TimestampSchema.optional(),
})

/** Edição do produtor ("Salvar revisão"). */
export const SiteTopicIntroEditSchema = z.object({
  text: SiteTopicIntroTextSchema,
})

/** Resposta crua do LLM. */
export const SiteTopicIntroLLMResponseSchema = z.object({
  text: z.string(),
})

/**
 * Valida a resposta do LLM e devolve o texto pronto para gravar.
 *
 * @throws ZodError com texto vazio, acima do limite ou fora do formato.
 */
export function parseSiteTopicIntroLLMResponse(raw: unknown): string {
  return SiteTopicIntroLLMResponseSchema.pipe(SiteTopicIntroEditSchema).parse(raw).text
}
