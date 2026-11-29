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
 */

import { z } from 'zod'

import { saveGeneratedSitePackage, saveGeneratedSitePackageIfAbsent } from '@/lib/firebase/site-package-admin'
import { callGenAI, cleanupTranscriptionFile, createTranscriptionFile } from '@/lib/llm/client'
import { LLMError } from '@/lib/llm/errors'
import { getDefaultTextModelForProvider } from '@/lib/llm/models'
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

export type SitePackagePreparation =
  | { ok: false; code: SitePackagePrecheckCode; message: string }
  | {
      ok: true
      generate: (options: { save: SitePackageSaveMode }) => Promise<SitePackageGenerationResult>
    }

export interface PrepareSitePackageOptions {
  podcastId: string
  /** Componente registrado no contexto de depuração do LLM. */
  debugComponent?: string
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ')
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

  if (!video.transcriptionSRT || video.transcriptionSRT.trim() === '') {
    return { ok: false, code: 'MISSING_TRANSCRIPTION', message: 'Episódio sem transcrição' }
  }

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
  const transcriptionSRT = video.transcriptionSRT
  const duration = video.duration

  // Modelo para o custo da resposta inválida (mesma resolução do lote).
  const costModel =
    podcast.llmConfig?.textModel ?? getDefaultTextModelForProvider(podcast.llmConfig?.provider ?? 'gemini')

  const debugContext = podcast.features?.llmDebugMode
    ? { component: debugComponent, videoId, videoType: 'episode' as const, podcastId }
    : undefined

  const generate = async ({ save }: { save: SitePackageSaveMode }): Promise<SitePackageGenerationResult> => {
    let attachmentPath: string | undefined
    try {
      attachmentPath = await createTranscriptionFile(transcriptionSRT, 'site-package')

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
            {
              response: JSON.stringify(data) ?? '',
              usage,
              estimatedCostUsd: calculateCallCostUsd(costModel, usage),
            }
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
    } finally {
      if (attachmentPath) {
        await cleanupTranscriptionFile(attachmentPath)
      }
    }
  }

  return { ok: true, generate }
}
