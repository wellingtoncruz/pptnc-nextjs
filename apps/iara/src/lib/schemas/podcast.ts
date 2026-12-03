import { z } from 'zod'

import {
  ALL_TEXT_MODEL_IDS,
  IMAGE_MODEL_IDS,
  resolveImageModelId,
  resolveTextModelId,
} from '@/lib/llm/models'

import { VideoTypeConfigSchema } from './video-type-config'

/**
 * Default video type configurations by duration.
 *
 * - episode: >= 20 min (1200s), no max
 * - cut: 3-20 min (180s - 1199s)
 * - reel: < 3 min (0s - 179s)
 *
 * @see architecture-iara.md#Data Architecture
 */
export const DEFAULT_VIDEO_TYPES: {
  episode: { minDuration: number; maxDuration: null }
  cut: { minDuration: number; maxDuration: number }
  reel: { minDuration: number; maxDuration: number }
} = {
  episode: { minDuration: 1200, maxDuration: null },
  cut: { minDuration: 180, maxDuration: 1199 },
  reel: { minDuration: 0, maxDuration: 179 },
}

/**
 * Generic Firestore Timestamp type that works with both Admin and Client SDKs.
 * Both have toDate() method which is the common interface.
 */
interface FirestoreTimestamp {
  toDate(): Date
  toMillis(): number
  seconds: number
  nanoseconds: number
}

/**
 * Firestore Timestamp schema - validates Timestamp objects from Firestore.
 * Works with both Admin SDK and Client SDK Timestamps.
 * Exported for reuse in other schemas (Video, User, etc).
 */
export const TimestampSchema = z.custom<FirestoreTimestamp>(
  (val) => val !== null && typeof val === 'object' && 'toDate' in val,
  'Invalid Firestore Timestamp'
)

/**
 * Maximum length for prompt strings.
 */
export const MAX_PROMPT_LENGTH = 10000

/**
 * Maximum lengths for persona fields.
 */
export const MAX_ROLE_LENGTH = 1000
export const MAX_OBJECTIVE_LENGTH = 2000
export const MAX_RESUME_LENGTH = 5000

/**
 * Maximum length for YouTube footer field.
 * This text is appended to video descriptions.
 */
export const MAX_YOUTUBE_FOOTER_LENGTH = 5000

/**
 * Máximo de convidados por episódio (out/2026) — TOTAL, co-host incluído
 * (o co-host ocupa uma vaga só quando existe). PPTNC = 4 (co-host + 3, o
 * comportamento de antes); TrenDs = 6. Configurável em Informações do Podcast.
 */
export const MIN_MAX_GUESTS = 2
export const MAX_MAX_GUESTS = 10
export const DEFAULT_MAX_GUESTS = 4

export function getMaxGuests(podcast: { maxGuests?: number } | null | undefined): number {
  return podcast?.maxGuests ?? DEFAULT_MAX_GUESTS
}

/** Vagas de convidado no formulário: o co-host, quando existe, ocupa uma. */
export function guestSlots(maxGuests: number, hasCoHost: boolean): number {
  return Math.max(1, maxGuests - (hasCoHost ? 1 : 0))
}

/**
 * PromptField schema - individual prompt with description and expected output.
 *
 * Each prompt has:
 * - description: What the prompt should do
 * - expectedOutput: What the LLM should return
 */
export const PromptFieldSchema = z.object({
  description: z.string().max(MAX_PROMPT_LENGTH, 'Descrição deve ter no máximo 10000 caracteres'),
  expectedOutput: z.string().max(MAX_PROMPT_LENGTH, 'Retorno esperado deve ter no máximo 10000 caracteres'),
})

/**
 * ThumbnailPromptField schema — extension of PromptFieldSchema with two reference images
 * for the image generation flow added in Epic 22.
 *
 * - description/expectedOutput: same semantics as PromptFieldSchema
 * - baseImageUrl/baseImageMimeType: image that defines the composition / art style starting point
 * - referenceImageUrl/referenceImageMimeType: image whose visual characteristics the model adapts
 *
 * Coexists with `cut.thumbs` (PromptFieldSchema, legacy — used by Phase 5B to generate textual brief).
 */
export const ThumbnailPromptFieldSchema = z.object({
  description: z.string().max(MAX_PROMPT_LENGTH, 'Descrição deve ter no máximo 10000 caracteres'),
  expectedOutput: z.string().max(MAX_PROMPT_LENGTH, 'Retorno esperado deve ter no máximo 10000 caracteres'),
  /**
   * URL of the Base image (path through authenticated proxy or full URL).
   * Relative paths are accepted because the bucket is private and served via
   * the app's GET proxy at /api/settings/thumbnail-config.
   */
  baseImageUrl: z.string().min(1).max(2000).optional(),
  baseImageMimeType: z.string().max(50).optional(),
  /** URL of the Reference image (same proxy convention as baseImageUrl). */
  referenceImageUrl: z.string().min(1).max(2000).optional(),
  referenceImageMimeType: z.string().max(50).optional(),
})

/**
 * Imagens extras do episódio (Epic 28) — Story, Vitrine e Feed.
 *
 * Cada uma tem a MESMA forma do Thumbnail (prompt + Base + Referência próprias),
 * então reusam `ThumbnailPromptFieldSchema` sem alteração. São exclusivas de
 * `episode`: cortes e reels não têm imagens extras.
 *
 * A proporção de cada imagem NÃO é modelada aqui — igual ao Thumbnail, é
 * assunto do prompt (`expectedOutput`) e das imagens de referência.
 */
export const EXTRA_IMAGE_KINDS = ['story', 'vitrine', 'feed'] as const

export type ExtraImageKind = (typeof EXTRA_IMAGE_KINDS)[number]

/** Rótulos PT-BR exibidos em Settings e no wizard. */
export const EXTRA_IMAGE_LABELS: Record<ExtraImageKind, string> = {
  story: 'Story',
  vitrine: 'Vitrine',
  feed: 'Feed',
}

export const ExtraImagesPromptsSchema = z.object({
  story: ThumbnailPromptFieldSchema.optional(),
  vitrine: ThumbnailPromptFieldSchema.optional(),
  feed: ThumbnailPromptFieldSchema.optional(),
})

/**
 * Episode prompts - prompts specific to full episodes.
 *
 * Includes: critique, editing, compliance, chapters, titles, description, tags, social (optional), adwords (optional), newsletter (optional), thumbnail (optional, Epic 22), extraImages (optional, Epic 28)
 */
export const EpisodePromptsSchema = z.object({
  critique: PromptFieldSchema,
  editing: PromptFieldSchema,
  compliance: PromptFieldSchema,
  chapters: PromptFieldSchema,
  titles: PromptFieldSchema,
  description: PromptFieldSchema,
  tags: PromptFieldSchema,
  /** Topic categorization prompt — classifies video into podcast topics via LLM. */
  topics: PromptFieldSchema.optional(),
  /** Social media prompts keyed by networkId (e.g., 'instagram', 'linkedin'). */
  social: z.record(z.string(), PromptFieldSchema).optional(),
  /** AdWords/paid traffic optimization prompt. Episode-only (not available for cuts/reels). */
  adwords: PromptFieldSchema.optional(),
  /** Newsletter prompts with 4 sections: draft, news, image, format. Episode-only. */
  newsletter: z.object({
    draft: PromptFieldSchema,
    news: PromptFieldSchema,
    image: PromptFieldSchema,
    format: PromptFieldSchema,
  }).optional(),
  /** Thumbnail generation config (Epic 22). Optional for backward-compat with existing podcasts. */
  thumbnail: ThumbnailPromptFieldSchema.optional(),
  /** Imagens extras do episódio (Epic 28): Story, Vitrine, Feed. Episode-only. */
  extraImages: ExtraImagesPromptsSchema.optional(),
})

/**
 * Cut prompts - prompts specific to video cuts.
 *
 * Includes: titles, thumbs (legacy textual brief), description, tags, social (optional), thumbnail (optional, Epic 22 — image generation)
 *
 * Note: `thumbs` (PromptFieldSchema) generates textual brief for Phase 5B (kept for backward compat).
 *       `thumbnail` (ThumbnailPromptFieldSchema, Epic 22) is the new image-generation config.
 *       Both coexist intentionally — Phase 5B output can feed Phase Thumbnail as additional context.
 */
export const CutPromptsSchema = z.object({
  titles: PromptFieldSchema,
  thumbs: PromptFieldSchema,
  description: PromptFieldSchema,
  tags: PromptFieldSchema,
  /** Topic categorization prompt — classifies video into podcast topics via LLM. */
  topics: PromptFieldSchema.optional(),
  /** Social media prompts keyed by networkId (e.g., 'instagram', 'linkedin'). */
  social: z.record(z.string(), PromptFieldSchema).optional(),
  /** Thumbnail generation config (Epic 22). Optional for backward-compat with existing podcasts. */
  thumbnail: ThumbnailPromptFieldSchema.optional(),
})

/**
 * Reel prompts - prompts specific to short reels.
 *
 * Includes: titles, description, tags, social (optional)
 */
export const ReelPromptsSchema = z.object({
  titles: PromptFieldSchema,
  description: PromptFieldSchema,
  tags: PromptFieldSchema,
  /** Topic categorization prompt — classifies video into podcast topics via LLM. */
  topics: PromptFieldSchema.optional(),
  /** Social media prompts keyed by networkId (e.g., 'instagram', 'linkedin'). */
  social: z.record(z.string(), PromptFieldSchema).optional(),
})

/**
 * News prompts - prompts for news-related features.
 *
 * Includes: news_social (social media copy generation from news + episode),
 * news_image, e os 4 prompts de ingestão lidos pelo job `inbox-processor`:
 * news_classify, news_extract, news_compare e news_merge. A IAra só os edita.
 */
export const NewsPromptsSchema = z.object({
  news_social: PromptFieldSchema.optional(),
  news_image: PromptFieldSchema.optional(),
  news_classify: PromptFieldSchema.optional(),
  news_extract: PromptFieldSchema.optional(),
  news_compare: PromptFieldSchema.optional(),
  news_merge: PromptFieldSchema.optional(),
})

/**
 * Site prompts - prompts do site público (Epic 33).
 *
 * Includes: site_package (texto do episódio: resumo, pontos principais e convidados)
 * e site_topic_intro (introdução da página de tema, story 33.10)
 */
export const SitePromptsSchema = z.object({
  site_package: PromptFieldSchema.optional(),
  site_topic_intro: PromptFieldSchema.optional(),
})

/**
 * Prompts schema - AI prompts organized by video type + resource type.
 * Each video type has multiple specific prompts.
 * News prompts are optional (backward-compatible).
 */
/**
 * Standalone prompts - prompts for Vídeo Avulso (Epic 25 Bloco B).
 *
 * Same shape as cut prompts (a standalone video is a cut/reel by duration), so
 * the producer can frame avulso content (notícia, recado) independently of the
 * podcast cut/reel prompts. Optional + the resolver falls back to cut/reel →
 * episode, so existing podcasts keep working until this bucket is filled in
 * the Settings tab.
 */
export const StandalonePromptsSchema = CutPromptsSchema

export const PromptsSchema = z.object({
  episode: EpisodePromptsSchema,
  cut: CutPromptsSchema,
  reel: ReelPromptsSchema,
  standalone: StandalonePromptsSchema.optional(),
  news: NewsPromptsSchema.optional(),
  site: SitePromptsSchema.optional(),
})

/**
 * Persona schema - LLM persona configuration.
 *
 * Each persona has:
 * - role: The role/character the LLM should assume
 * - objective: What the persona aims to achieve
 * - resume: Background/credentials of the persona
 */
export const PersonaSchema = z.object({
  role: z.string().max(MAX_ROLE_LENGTH, `Papel deve ter no máximo ${MAX_ROLE_LENGTH} caracteres`),
  objective: z.string().max(MAX_OBJECTIVE_LENGTH, `Objetivo deve ter no máximo ${MAX_OBJECTIVE_LENGTH} caracteres`),
  resume: z.string().max(MAX_RESUME_LENGTH, `Currículo deve ter no máximo ${MAX_RESUME_LENGTH} caracteres`),
})

/**
 * Personas schema - LLM personas at podcast level.
 *
 * Includes:
 * - critic: Persona for critique/review tasks
 * - writer: Persona for content writing tasks
 * - socialmedia: Persona for social media post generation (optional, backward-compatible)
 * - adwords: Persona for AdWords/paid traffic guide generation (optional, backward-compatible)
 */
export const PersonasSchema = z.object({
  critic: PersonaSchema,
  writer: PersonaSchema,
  socialmedia: PersonaSchema.optional(),
  adwords: PersonaSchema.optional(),
})

/**
 * Video type enum for prompt updates.
 */
export const VideoTypeEnum = z.enum(['episode', 'cut', 'reel'])

/**
 * VideoTypesConfig schema - duration thresholds for video classification.
 */
export const VideoTypesConfigSchema = z.object({
  episode: VideoTypeConfigSchema,
  cut: VideoTypeConfigSchema,
  reel: VideoTypeConfigSchema,
})

/**
 * Default PromptField value.
 */
export const DEFAULT_PROMPT_FIELD = {
  description: '',
  expectedOutput: '',
}

/**
 * Default ThumbnailPromptField value (Epic 22).
 */
export const DEFAULT_THUMBNAIL_PROMPT_FIELD = {
  description: '',
  expectedOutput: '',
}

/**
 * Default Episode prompts.
 */
export const DEFAULT_EPISODE_PROMPTS = {
  critique: { ...DEFAULT_PROMPT_FIELD },
  editing: { ...DEFAULT_PROMPT_FIELD },
  compliance: { ...DEFAULT_PROMPT_FIELD },
  chapters: { ...DEFAULT_PROMPT_FIELD },
  titles: { ...DEFAULT_PROMPT_FIELD },
  description: { ...DEFAULT_PROMPT_FIELD },
  tags: { ...DEFAULT_PROMPT_FIELD },
  adwords: { ...DEFAULT_PROMPT_FIELD },
  newsletter: {
    draft: { ...DEFAULT_PROMPT_FIELD },
    news: { ...DEFAULT_PROMPT_FIELD },
    image: { ...DEFAULT_PROMPT_FIELD },
    format: { ...DEFAULT_PROMPT_FIELD },
  },
  thumbnail: { ...DEFAULT_THUMBNAIL_PROMPT_FIELD },
  extraImages: {
    story: { ...DEFAULT_THUMBNAIL_PROMPT_FIELD },
    vitrine: { ...DEFAULT_THUMBNAIL_PROMPT_FIELD },
    feed: { ...DEFAULT_THUMBNAIL_PROMPT_FIELD },
  },
}

/**
 * Default Cut prompts.
 */
export const DEFAULT_CUT_PROMPTS = {
  titles: { ...DEFAULT_PROMPT_FIELD },
  thumbs: { ...DEFAULT_PROMPT_FIELD },
  description: { ...DEFAULT_PROMPT_FIELD },
  tags: { ...DEFAULT_PROMPT_FIELD },
  thumbnail: { ...DEFAULT_THUMBNAIL_PROMPT_FIELD },
}

/**
 * Default Reel prompts.
 */
export const DEFAULT_REEL_PROMPTS = {
  titles: { ...DEFAULT_PROMPT_FIELD },
  description: { ...DEFAULT_PROMPT_FIELD },
  tags: { ...DEFAULT_PROMPT_FIELD },
}

/**
 * Default News prompts.
 */
export const DEFAULT_NEWS_PROMPTS = {
  news_social: { ...DEFAULT_PROMPT_FIELD },
  news_image: { ...DEFAULT_PROMPT_FIELD },
  news_classify: { ...DEFAULT_PROMPT_FIELD },
  news_extract: { ...DEFAULT_PROMPT_FIELD },
  news_compare: { ...DEFAULT_PROMPT_FIELD },
  news_merge: { ...DEFAULT_PROMPT_FIELD },
}

/**
 * Default Site prompts (Epic 33).
 */
export const DEFAULT_SITE_PROMPTS = {
  site_package: { ...DEFAULT_PROMPT_FIELD },
  site_topic_intro: { ...DEFAULT_PROMPT_FIELD },
}

/**
 * Default prompts for all video types + resources.
 */
export const DEFAULT_PROMPTS = {
  episode: DEFAULT_EPISODE_PROMPTS,
  cut: DEFAULT_CUT_PROMPTS,
  reel: DEFAULT_REEL_PROMPTS,
  news: DEFAULT_NEWS_PROMPTS,
  site: DEFAULT_SITE_PROMPTS,
}

/**
 * Default Persona value.
 */
export const DEFAULT_PERSONA = {
  role: '',
  objective: '',
  resume: '',
}

/**
 * Default personas.
 */
export const DEFAULT_PERSONAS = {
  critic: { ...DEFAULT_PERSONA },
  writer: { ...DEFAULT_PERSONA },
  socialmedia: { ...DEFAULT_PERSONA },
  adwords: { ...DEFAULT_PERSONA },
}

/**
 * LLM configuration schema — model selection for Vertex AI.
 *
 * All fields are optional. When undefined, the system uses the
 * fallback chain: env var → hardcoded default.
 *
 * `imageModel` controls the Newsletter cover image generation.
 * `thumbnailImageModel` (Epic 22) controls the Thumbnail wizard phase, isolated
 * because the two flows have different model-status trade-offs (Newsletter must
 * stay on GA; Thumbnail accepts preview for the feature/quality win).
 *
 * @see Story 18.11 — Parametrização do Modelo LLM
 * @see Epic 22 / Story 22.2-bis — separação Newsletter vs Thumbnail
 */
/**
 * **Tolerant on read, strict on write**: `.catch(undefined)` faz com que IDs
 * stale (modelos renomeados, descontinuados ou IDs salvos com typo antes de
 * um fix posterior) virem `undefined` em vez de quebrar o parse — a aplicação
 * cai pra `DEFAULT_*_MODEL` em runtime, e o produtor pode reselecionar no
 * Settings sem ver erro 500. O PATCH endpoint continua exigindo enum válido
 * via `PodcastUpdateSchema` (Zod erra normalmente em escrita inválida).
 *
 * Caso de regressão original: bug em 2026-05-14 onde modelos Gemini 3.x foram
 * adicionados com IDs sem sufixo `-preview` (`gemini-3-flash` em vez de
 * `gemini-3-flash-preview`). Wellington selecionou e salvou; após corrigir
 * a allowlist, o doc legacy quebrava o GET /api/podcast.
 */
export const LlmConfigSchema = z.object({
  /**
   * Provider de texto. Quando ausente, app default é 'gemini'. Image
   * generation sempre usa Gemini (Claude não gera imagem) — campo abaixo
   * mantém-se Gemini-only. Epic 23 / Story 23.4.
   */
  provider: z.enum(['gemini', 'claude']).optional().catch(undefined),
  /**
   * Modelo de texto. Aceita IDs de Gemini OU Claude (enum unificado).
   * Validação de consistência provider × textModel fica na camada de
   * factory (Story 23.5), não no schema — permite trocas independentes
   * via UI sem deadlock.
   *
   * O `preprocess` traduz IDs preview aposentados (`LEGACY_TEXT_MODEL_ALIASES`)
   * antes do enum, pelo mesmo motivo dos campos de imagem abaixo: sem ele o
   * `.catch(undefined)` engoliria o valor legado em silêncio e a geração cairia
   * no `DEFAULT_TEXT_MODEL`, trocando o modelo do produtor sem avisar.
   */
  textModel: z
    .preprocess(
      (v) => (typeof v === 'string' ? resolveTextModelId(v) : v),
      z.enum(ALL_TEXT_MODEL_IDS as [string, ...string[]]).optional()
    )
    .catch(undefined),
  /**
   * Modelos de imagem. O `preprocess` roda ANTES do enum e traduz IDs preview
   * aposentados para o sucessor GA (`LEGACY_IMAGE_MODEL_ALIASES`). Sem ele o
   * `.catch(undefined)` engoliria o valor legado em silêncio e a geração cairia
   * no `DEFAULT_IMAGE_MODEL` — troca invisível de modelo, que para o Thumbnail
   * significa perder a qualidade de reference image que motivou o Epic 22.
   */
  imageModel: z
    .preprocess(
      (v) => (typeof v === 'string' ? resolveImageModelId(v) : v),
      z.enum(IMAGE_MODEL_IDS as [string, ...string[]]).optional()
    )
    .catch(undefined),
  thumbnailImageModel: z
    .preprocess(
      (v) => (typeof v === 'string' ? resolveImageModelId(v) : v),
      z.enum(IMAGE_MODEL_IDS as [string, ...string[]]).optional()
    )
    .catch(undefined),
  /**
   * Fallback automático quando o provider primário falhar persistentemente.
   * Atualmente só faz sentido `'gemini'` (fallback do Claude). Epic 23 / Story 23.7.
   */
  fallbackProvider: z.enum(['gemini']).optional().catch(undefined),
})

/**
 * PodcastSchema - Full podcast document schema for reading from Firestore.
 *
 * @see architecture-iara.md#Data Architecture
 */
export const PodcastSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  channelId: z.string().min(1),
  ownerId: z.string().min(1),
  prompts: PromptsSchema,
  personas: PersonasSchema,
  videoTypes: VideoTypesConfigSchema,
  /** Name of the podcast host/presenter. Included in Phase 6 (description) prompts. */
  hostName: z.string().max(200, 'Nome do host deve ter no máximo 200 caracteres').optional(),
  /** Máximo de convidados por episódio, co-host incluído (ver DEFAULT_MAX_GUESTS). */
  maxGuests: z
    .number()
    .int('Deve ser um número inteiro')
    .min(MIN_MAX_GUESTS, `Mínimo de ${MIN_MAX_GUESTS} convidados`)
    .max(MAX_MAX_GUESTS, `Máximo de ${MAX_MAX_GUESTS} convidados`)
    .optional(),
  /** YouTube footer text appended to video descriptions. */
  youtubeFooter: z.string().max(MAX_YOUTUBE_FOOTER_LENGTH, `Rodapé deve ter no máximo ${MAX_YOUTUBE_FOOTER_LENGTH} caracteres`).optional(),
  /** IDs of social networks enabled for this podcast. Undefined/absent = none enabled. */
  enabledSocialNetworks: z.array(z.string()).optional(),
  /** LLM model configuration. When absent, uses env var → hardcoded defaults. */
  llmConfig: LlmConfigSchema.optional(),
  /** Feature toggles for optional sections and sync behavior. */
  features: z.object({
    editorial: z.boolean().default(true),
    news: z.boolean().default(true),
    /** Include videos generated from livestreams in sync. Default: false (skip lives). */
    includeLivestreams: z.boolean().default(false),
    /** Enable social media posts section. Default: false (hidden until explicitly enabled). */
    socialMedia: z.boolean().default(false),
    /** Enable AdWords/paid traffic guide section. Default: false (hidden until explicitly enabled). */
    adwords: z.boolean().default(false),
    /** Enable newsletter generation section. Default: false (hidden until explicitly enabled). */
    newsletter: z.boolean().default(false),
    /**
     * Habilita a aba Site (Epic 33, story 33.4): geração do texto dos episódios
     * para o site público. Default: false (oculta até ser ligada).
     */
    site: z.boolean().default(false),
    /** Enable LLM debug mode: logs prompts and responses to Firestore. Default: false. */
    llmDebugMode: z.boolean().default(false),
    /** Enable scheduled publishing to social networks. Default: false. */
    socialPublish: z.boolean().default(false),
    /**
     * Enable LLM-assisted thumbnail generation (Epic 22). Default: false — a
     * justificativa original era o risco de preview do modelo, que deixou de
     * valer quando a família de imagem 3.x virou GA (2026-07). O default segue
     * `false` por ser opt-in explícito; rever se virar padrão do produto.
     */
    thumbnailGeneration: z.boolean().default(false),
    /**
     * Habilita a fase Imagens Extras (Epic 28) — Story, Vitrine e Feed, só para
     * episódios. **Independente** de `thumbnailGeneration`: pode ser ligada
     * sozinha, e nesse caso o step ancora antes de `links` do mesmo jeito.
     */
    extraImagesGeneration: z.boolean().default(false),
    /**
     * Libera a publicação final no YouTube (metadados + thumbnail). É a chave
     * do ADMIN; a de infra (`ENVIRONMENT=PRD`) continua valendo — as duas
     * precisam estar abertas (`lib/youtube/publish-gate.ts`). Default `true`
     * para o PPTNC seguir publicando sem migração; tenant novo nasce `false`.
     */
    youtubePublish: z.boolean().default(true),
    /**
     * O sync remove da IAra os vídeos que não existem mais no YouTube (out/2026,
     * TrenDs News). Default `false`: o PPTNC segue nunca apagando nada no sync.
     * Só remove quando a conta que sincroniza é a do canal (senão vídeo privado
     * pareceria apagado) e nunca remove vídeo com vínculo pai/filho ou ocupado
     * — esses entram no resultado do sync como aviso (`lib/sync/remove-deleted-videos.ts`).
     */
    syncRemovesDeletedVideos: z.boolean().default(false),
  }).optional(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})

/**
 * PodcastCreateSchema - Schema for creating a new podcast (without auto-generated fields).
 */
export const PodcastCreateSchema = PodcastSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
})

/**
 * PodcastUpdateSchema - Partial schema for updating podcast fields.
 * Excludes id, createdAt, updatedAt (managed by system).
 */
export const PodcastUpdateSchema = PodcastSchema.omit({
  id: true,
  createdAt: true,
  updatedAt: true,
}).partial()
