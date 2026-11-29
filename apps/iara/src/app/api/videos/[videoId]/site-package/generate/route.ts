/**
 * API route para gerar o pacote do site de um episódio via LLM
 * (Epic 33, story 33.3).
 *
 * POST: gera resumo, 5 a 7 pontos principais (com o minuto) e o texto sobre os
 * convidados, com a persona writer, o prompt `prompts.site.site_package` de
 * Configurações e a transcrição SRT como anexo. Temperatura 0,3.
 *
 * Grava como Rascunho (`draft`), com `generatedAt`. Gerar de novo sobrescreve,
 * volta para Rascunho e remove `reviewedAt`.
 *
 * Story 33.5: quando o pacote anterior estava Revisado, o site é avisado logo
 * depois de gravar o Rascunho (o texto sai do site), e o resultado do aviso vai
 * no resultado (`siteNotify`). Aviso que falha não desfaz a geração.
 *
 * `?mode=async` → 202 + jobId (padrão de jobs do Epic 27); sem o parâmetro,
 * responde de forma síncrona.
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { auth } from '@/lib/auth'
import {
  authExpiredResponse,
  createErrorResponse,
  notFoundResponse,
} from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { createJob } from '@/lib/firebase/jobs-admin'
import { getPodcastAdmin } from '@/lib/firebase/podcasts-admin'
import { saveGeneratedSitePackage } from '@/lib/firebase/site-package-admin'
import { getVideoAdmin } from '@/lib/firebase/videos-admin'
import { runJobInBackground } from '@/lib/jobs/run-job-in-background'
import { callGenAI, cleanupTranscriptionFile, createTranscriptionFile } from '@/lib/llm/client'
import { LLMError } from '@/lib/llm/errors'
import {
  buildSitePackageSystemPrompt,
  buildSitePackageUserPrompt,
  resolveSitePackagePrompt,
  SITE_PACKAGE_TEMPERATURE,
} from '@/lib/llm/site-package-prompts'
import { llmQueue } from '@/lib/llm/queue'
import { log } from '@/lib/logger'
import { parseSitePackageLLMResponse } from '@/lib/schemas/site-package'
import { notifySite, type NotifySiteResult } from '@/lib/site/notify-site'
import type { Podcast } from '@/types/podcast'
import type { SitePackageContent } from '@/types/site-package'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ')
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params
  const isAsync = new URL(request.url).searchParams.get('mode') === 'async'

  try {
    const [video, podcast] = await Promise.all([
      getVideoAdmin(PODCAST_ID, videoId),
      getPodcastAdmin(PODCAST_ID) as Promise<Podcast | null>,
    ])

    if (!video) {
      return notFoundResponse('Video')
    }

    if (!podcast) {
      return notFoundResponse('Podcast')
    }

    if (video.videoType !== 'episode') {
      return createErrorResponse(
        'INVALID_VIDEO_TYPE',
        'O texto do site só está disponível para episódios',
        400
      )
    }

    if (!video.transcriptionSRT || video.transcriptionSRT.trim() === '') {
      return createErrorResponse('MISSING_TRANSCRIPTION', 'Episódio sem transcrição', 400)
    }

    if (!video.duration || video.duration <= 0) {
      return createErrorResponse('MISSING_DURATION', 'Episódio sem duração', 400)
    }

    // Prompt interpolado e validado antes de ir ao LLM
    const promptConfig = resolveSitePackagePrompt(podcast.prompts?.site?.site_package, video)
    if (!promptConfig) {
      return createErrorResponse(
        'MISSING_PROMPT',
        'Prompt "Texto do episódio" (Site) não configurado em Configurações',
        400
      )
    }

    const persona = podcast.personas?.writer
    if (!persona?.role) {
      log('WARN', 'writer persona not configured, using empty fallback', { videoId })
    }

    const systemPrompt = buildSitePackageSystemPrompt(persona, promptConfig)
    const userPrompt = buildSitePackageUserPrompt(video)
    const transcriptionSRT = video.transcriptionSRT
    const duration = video.duration

    const debugContext = podcast.features?.llmDebugMode
      ? { component: 'site-package/generate', videoId, videoType: 'episode' as const, podcastId: PODCAST_ID }
      : undefined

    // Trabalho LLM + validação + gravação, compartilhado entre sync e async.
    // Lança em falha; nada é gravado se a saída for inválida.
    const runGeneration = async (): Promise<{
      payload: SitePackageContent & { siteNotify?: NotifySiteResult }
      usage: { promptTokens: number; completionTokens: number; totalTokens: number }
    }> => {
      let attachmentPath: string | undefined
      try {
        attachmentPath = await createTranscriptionFile(transcriptionSRT, 'site-package')

        const { data, usage } = await llmQueue.enqueue(() =>
          callGenAI<unknown>(
            systemPrompt,
            userPrompt,
            60000,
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
            throw new LLMError(
              'INVALID_RESPONSE',
              `Resposta da IA fora das regras do texto do site: ${describeIssues(error)}`,
              true,
              error
            )
          }
          throw error
        }

        const { previousStatus } = await saveGeneratedSitePackage(videoId, content)

        log('INFO', 'Site package generated via LLM', { videoId, mode: isAsync ? 'async' : 'sync', previousStatus })

        // Era Revisado: o texto sai do site agora, não na regeneração seguinte.
        if (previousStatus === 'reviewed') {
          const siteNotify = await notifySite({ type: 'episode', videoId })
          return { payload: { ...content, siteNotify }, usage }
        }

        return { payload: content, usage }
      } finally {
        if (attachmentPath) {
          await cleanupTranscriptionFile(attachmentPath)
        }
      }
    }

    if (isAsync) {
      const jobId = await createJob(PODCAST_ID, { type: 'site-package', context: { videoId } })
      void runJobInBackground(PODCAST_ID, jobId, async () => {
        const { payload, usage } = await runGeneration()
        return { result: payload, usage }
      })
      return NextResponse.json({ jobId, podcastId: PODCAST_ID, status: 'pending' }, { status: 202 })
    }

    const { payload } = await runGeneration()
    return NextResponse.json({ data: payload })
  } catch (error) {
    if (error instanceof LLMError) {
      const status = error.code === 'RATE_LIMIT' ? 429 : error.code === 'INVALID_RESPONSE' ? 422 : 500
      log('WARN', 'LLM error during site package generation', {
        videoId,
        code: error.code,
        message: error.message,
      })
      return createErrorResponse(error.code, error.message, status)
    }

    log('ERROR', 'Failed to generate site package', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao gerar o texto do site', 500)
  }
}
