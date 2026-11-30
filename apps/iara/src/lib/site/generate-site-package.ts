/**
 * Geração do pacote do site de um episódio (Epic 33, stories 33.3 e 33.7).
 *
 * Função única usada pela rota de geração (`/api/videos/[videoId]/site-package/generate`)
 * e pelo lote do passivo (story 33.7) — um script local, fora do git, rodado à
 * mão; roteiro em `bmad/_bmad-output/implementation-artifacts/epic-33-runbook-lote.md`:
 * mesmo prompt, mesma persona, mesmo anexo, mesma temperatura, mesma validação.
 *
 * Duas etapas:
 * 1. `prepareSitePackageGeneration()` confere os pré-requisitos (episódio,
 *    transcrição, duração, prompt configurado) sem chamar o LLM. A rota responde
 *    400 com o código; o lote registra e pula.
 * 2. `generate()` chama o LLM (pela fila), valida a saída e grava conforme o
 *    modo:
 *    - `overwrite` (rota): sobrescreve, volta para Rascunho (story 33.3);
 *    - `if-absent` (lote): grava Rascunho só se o episódio ainda não tem pacote;
 *    - `none` (modo de teste do lote): não grava nada.
 *
 * Saída fora das regras vira `LLMError('INVALID_RESPONSE')` e nada é gravado.
 * O aviso ao site (story 33.5) não é feito aqui: é da rota.
 *
 * Lote assíncrono (story 33.7, 30/11): o preparo também expõe `request` (o
 * pedido que o `callGenAI` faria: sistema, usuário, transcrição como anexo,
 * provider, modelo e temperatura) e `finalize()` (a mesma validação e gravação
 * do `generate()`), para o lote mandar o pedido pela Message Batches API e
 * tratar a resposta exatamente como a geração síncrona.
 *
 * Transcrição compactada (30/11, decisão do Wellington: "Compacte a cada
 * 30 s."): o texto do site deixa de receber o SRT cru e passa a receber a
 * transcrição em blocos de 30 s (`compactTranscript`), na rota e no lote. O
 * anexo continua `text/plain` (rótulo neutro, sem citar SRT). Os demais usos do
 * SRT (capítulos etc.) não mudam.
 */

import { z } from 'zod'

import { saveGeneratedSitePackage, saveGeneratedSitePackageIfAbsent } from '@/lib/firebase/site-package-admin'
import { callGenAI, cleanupTranscriptionFile, createTranscriptionFile } from '@/lib/llm/client'
import { LLMError } from '@/lib/llm/errors'
import { getDefaultTextModelForProvider } from '@/lib/llm/models'
import { parseJSONFromLLM } from '@/lib/llm/parse-json'
import { resolveProviderName } from '@/lib/llm/providers/factory'
import type { ProviderAttachment } from '@/lib/llm/providers/types'
import { calculateCallCostUsd } from '@/lib/llm/pricing'
import { llmQueue } from '@/lib/llm/queue'
import {
  buildSitePackageSystemPrompt,
  buildSitePackageUserPrompt,
  resolveSitePackagePrompt,
  SITE_PACKAGE_TEMPERATURE,
} from '@/lib/llm/site-package-prompts'
import { log } from '@/lib/logger'
import { parseSitePackageLLMResponse } from '@/lib/schemas/site-package'
import { siteTranscriptInput } from '@/lib/site/compact-transcript'
import type { Podcast } from '@/types/podcast'
import type { SitePackageContent, SitePackageStatus } from '@/types/site-package'
import type { Video } from '@/types/video'

/** Prazo passado ao cliente do LLM (mesmo valor da rota da 33.3). */
const SITE_PACKAGE_LLM_TIMEOUT_MS = 60000

export type SitePackagePrecheckCode =
  | 'INVALID_VIDEO_TYPE'
  | 'MISSING_TRANSCRIPTION'
  | 'MISSING_DURATION'
  | 'MISSING_PROMPT'

export type SitePackageSaveMode = 'overwrite' | 'if-absent' | 'none'

export interface SitePackageUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export type SitePackageGenerationResult =
  | {
      /** Pacote gravado como Rascunho. */
      saved: true
      content: SitePackageContent
      usage: SitePackageUsage
      /** Estado anterior (`null` = não havia pacote). Só no modo `overwrite`. */
      previousStatus: SitePackageStatus | null
    }
  | {
      /** Nada gravado: modo `none`, ou `if-absent` com pacote já existente. */
      saved: false
      reason: 'NOT_PERSISTED' | 'ALREADY_HAS_PACKAGE'
      content: SitePackageContent
      usage: SitePackageUsage
    }

/**
 * O pedido que a geração síncrona faria ao LLM, para reproduzi-lo fora da fila
 * (lote assíncrono). Mesma resolução de provider e modelo do `callGenAI`
 * (sem o fallback de provider, que é do transporte síncrono).
 */
export interface SitePackageLLMRequest {
  systemPrompt: string
  /** Prompt de usuário SEM a transcrição: ela vai em `attachment`. */
  userPrompt: string
  /** Transcrição compactada (blocos de 30 s), com o mesmo mimeType que o `callGenAI` usa. */
  attachment: ProviderAttachment
  provider: 'gemini' | 'claude'
  model: string
  temperature: number
}

/** Resposta do LLM a finalizar: texto cru (lote) ou JSON já extraído (fila). */
export type SitePackageLLMOutput = { text: string } | { data: unknown }

export interface SitePackageFinalizeOptions {
  save: SitePackageSaveMode
  /**
   * Fator do custo registrado no erro de resposta inválida. Padrão 1; o lote
   * assíncrono passa 0,5 (a Message Batches API cobra metade).
   */
  costFactor?: number
}

export type SitePackagePreparation =
  | { ok: false; code: SitePackagePrecheckCode; message: string }
  | {
      ok: true
      generate: (options: { save: SitePackageSaveMode }) => Promise<SitePackageGenerationResult>
      request: SitePackageLLMRequest
      finalize: (
        output: SitePackageLLMOutput,
        usage: SitePackageUsage,
        options: SitePackageFinalizeOptions
      ) => Promise<SitePackageGenerationResult>
    }

export interface PrepareSitePackageOptions {
  podcastId: string
  /** Componente registrado no contexto de depuração do LLM. */
  debugComponent?: string
}

/** Modelo padrão do Gemini no `callGenAI` (quando `VERTEX_AI_MODEL` não está definido). */
const GEMINI_CALL_DEFAULT_MODEL = 'gemini-2.5-flash'

/**
 * Provider e modelo efetivos da chamada, com a mesma regra do `callGenAI`:
 * provider = `LLM_PROVIDER_OVERRIDE` › `llmConfig.provider` › gemini; modelo =
 * `llmConfig.textModel` › (gemini: `VERTEX_AI_MODEL` › gemini-2.5-flash;
 * claude: modelo padrão do provider).
 */
function resolveCallTarget(podcast: Podcast): { provider: 'gemini' | 'claude'; model: string } {
  const configured = podcast.llmConfig?.provider
  const provider = resolveProviderName(configured ? { llmConfig: { provider: configured } } : undefined)
  const model =
    podcast.llmConfig?.textModel ||
    (provider === 'gemini'
      ? process.env.VERTEX_AI_MODEL || GEMINI_CALL_DEFAULT_MODEL
      : getDefaultTextModelForProvider('claude'))
  return { provider, model }
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ')
}

export interface SitePackageFinalizeTarget {
  videoId: string
  /** Duração do episódio, em segundos: os minutos dos pontos precisam caber nela. */
  duration: number
  /** Modelo usado no custo registrado nos erros com resposta paga. */
  costModel: string
}

/**
 * Valida a resposta do LLM e grava conforme o modo. É o passo final do
 * `generate()` e o que o lote assíncrono usa na coleta: depende só do id, da
 * duração e do modelo do custo — não reconstrói prompt nem transcrição, então
 * uma resposta já paga é aproveitada mesmo que o prompt tenha mudado depois.
 *
 * - Texto cru: mesmo parse do `callGenAI` (sem nova tentativa automática: no
 *   lote, repetir é reenviar o episódio). JSON inválido → `PARSE_ERROR`.
 * - Fora das regras → `INVALID_RESPONSE`. Os dois erros levam o custo
 *   (`calculateCallCostUsd(costModel) × costFactor`).
 */
export async function finalizeSitePackageResponse(
  target: SitePackageFinalizeTarget,
  output: SitePackageLLMOutput,
  usage: SitePackageUsage,
  { save, costFactor = 1 }: SitePackageFinalizeOptions
): Promise<SitePackageGenerationResult> {
  const { videoId, duration, costModel } = target
  const failedCall = (response: string) => ({
    response,
    usage,
    estimatedCostUsd: calculateCallCostUsd(costModel, usage) * costFactor,
  })

  let data: unknown
  if ('text' in output) {
    data = parseJSONFromLLM<unknown>(output.text)
    if (data === null) {
      throw new LLMError(
        'PARSE_ERROR',
        'Erro ao parsear resposta. O LLM retornou dados em formato inválido.',
        false,
        undefined,
        failedCall(output.text)
      )
    }
  } else {
    data = output.data
  }

  let content: SitePackageContent
  try {
    content = parseSitePackageLLMResponse(data, duration)
  } catch (error) {
    if (error instanceof z.ZodError) {
      log('WARN', 'Invalid LLM response for site package', { videoId, issues: error.issues })
      // A chamada foi feita e paga: o custo vai junto (como nos demais erros com resposta).
      throw new LLMError(
        'INVALID_RESPONSE',
        `Resposta da IA fora das regras do texto do site: ${describeIssues(error)}`,
        true,
        error,
        failedCall(JSON.stringify(data) ?? '')
      )
    }
    throw error
  }

  if (save === 'none') {
    return { saved: false, reason: 'NOT_PERSISTED', content, usage }
  }

  if (save === 'if-absent') {
    const { saved } = await saveGeneratedSitePackageIfAbsent(videoId, content)
    return saved
      ? { saved: true, content, usage, previousStatus: null }
      : { saved: false, reason: 'ALREADY_HAS_PACKAGE', content, usage }
  }

  const { previousStatus } = await saveGeneratedSitePackage(videoId, content)
  return { saved: true, content, usage, previousStatus }
}

/**
 * Confere os pré-requisitos e monta a geração. Não chama o LLM nem grava.
 */
export function prepareSitePackageGeneration(
  video: Video,
  podcast: Podcast,
  options: PrepareSitePackageOptions
): SitePackagePreparation {
  const videoId = video.id
  const { podcastId, debugComponent = 'site-package/generate' } = options

  if (video.videoType !== 'episode') {
    return { ok: false, code: 'INVALID_VIDEO_TYPE', message: 'O texto do site só está disponível para episódios' }
  }

  // Entrada do LLM: transcrição compactada em blocos de 30 s. Se o formato não
  // for reconhecido (compactada vazia com SRT não vazio), vai o SRT cru, como
  // antes de 30/11, com aviso no log.
  const input = siteTranscriptInput(video.transcriptionSRT)
  if (input.mode === 'empty') {
    return { ok: false, code: 'MISSING_TRANSCRIPTION', message: 'Episódio sem transcrição' }
  }
  if (input.mode === 'raw') {
    log('WARN', 'Site package: transcription format not recognized, sending raw SRT', {
      videoId,
      srtLength: input.text.length,
    })
  }
  const transcript = input.text

  if (!video.duration || video.duration <= 0) {
    return { ok: false, code: 'MISSING_DURATION', message: 'Episódio sem duração' }
  }

  // Prompt interpolado e validado antes de ir ao LLM
  const promptConfig = resolveSitePackagePrompt(podcast.prompts?.site?.site_package, video)
  if (!promptConfig) {
    return {
      ok: false,
      code: 'MISSING_PROMPT',
      message: 'Prompt "Texto do episódio" (Site) não configurado em Configurações',
    }
  }

  const persona = podcast.personas?.writer
  if (!persona?.role) {
    log('WARN', 'writer persona not configured, using empty fallback', { videoId })
  }

  const systemPrompt = buildSitePackageSystemPrompt(persona, promptConfig)
  const userPrompt = buildSitePackageUserPrompt(video)
  const duration = video.duration

  // Modelo para o custo da resposta inválida (mesma resolução do lote).
  const costModel =
    podcast.llmConfig?.textModel ?? getDefaultTextModelForProvider(podcast.llmConfig?.provider ?? 'gemini')

  const debugContext = podcast.features?.llmDebugMode
    ? { component: debugComponent, videoId, videoType: 'episode' as const, podcastId }
    : undefined

  const finalize = (
    output: SitePackageLLMOutput,
    usage: SitePackageUsage,
    options: SitePackageFinalizeOptions
  ): Promise<SitePackageGenerationResult> =>
    finalizeSitePackageResponse({ videoId, duration, costModel }, output, usage, options)

  const generate = async ({ save }: { save: SitePackageSaveMode }): Promise<SitePackageGenerationResult> => {
    let attachmentPath: string | undefined
    try {
      attachmentPath = await createTranscriptionFile(transcript, 'site-package')

      const { data, usage } = await llmQueue.enqueue(() =>
        callGenAI<unknown>(
          systemPrompt,
          userPrompt,
          SITE_PACKAGE_LLM_TIMEOUT_MS,
          attachmentPath,
          debugContext,
          podcast.llmConfig?.textModel,
          podcast.llmConfig?.provider,
          podcast.llmConfig?.fallbackProvider,
          SITE_PACKAGE_TEMPERATURE
        )
      )

      return await finalize({ data }, usage, { save })
    } finally {
      if (attachmentPath) {
        await cleanupTranscriptionFile(attachmentPath)
      }
    }
  }

  const target = resolveCallTarget(podcast)
  const request: SitePackageLLMRequest = {
    systemPrompt,
    userPrompt,
    // O `callGenAI` grava a transcrição num arquivo temporário (UTF-8) e a relê
    // como `text/plain`: o conteúdo que chega ao provider é a própria transcrição.
    attachment: { mimeType: 'text/plain', content: transcript },
    provider: target.provider,
    model: target.model,
    temperature: SITE_PACKAGE_TEMPERATURE,
  }

  return { ok: true, generate, request, finalize }
}
