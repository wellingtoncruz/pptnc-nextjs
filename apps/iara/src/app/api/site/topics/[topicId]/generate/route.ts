/**
 * Gera a introdução de um tema via LLM (Epic 33, story 33.10).
 *
 * POST: persona writer, prompt `prompts.site.site_topic_intro` de
 * Configurações e, no prompt do usuário, o nome do tema, a quantidade e os
 * títulos dos episódios do tema (sem transcrição). Temperatura 0,3.
 *
 * Grava como Rascunho (`draft`), com `generatedAt`. Gerar de novo sobrescreve,
 * volta para Rascunho e remove `reviewedAt`. Saída inválida (texto vazio ou
 * acima do limite): nada é gravado e o job termina como falha.
 *
 * Quando a introdução anterior estava Revisada, o site é avisado logo depois de
 * gravar o Rascunho (o texto sai do site); o resultado vai em `siteNotify`.
 *
 * `?mode=async` → 202 + jobId; sem o parâmetro, responde de forma síncrona.
 *
 * Corpo `{ onlyIfAbsent: true }` (geração automática da tela, revisão de
 * 30/11/2026): nunca sobrescreve. Se o tema já tem introdução (em qualquer
 * estado, mesmo inválida), não chama o LLM e devolve `{ alreadyExists: true }`;
 * a gravação também é "só se não existir", na transação
 * (`saveGeneratedTopicIntroIfAbsent`). Sem o corpo (Regerar), sobrescreve.
 */

import { NextResponse } from 'next/server'
import { z } from 'zod'

import { auth } from '@/lib/auth'
import { decodeTopicId } from '@/lib/api/site-package-response'
import {
  authExpiredResponse,
  createErrorResponse,
  notFoundResponse,
} from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { createJob } from '@/lib/firebase/jobs-admin'
import { getPodcastAdmin } from '@/lib/firebase/podcasts-admin'
import {
  getSiteTopicWithEpisodes,
  saveGeneratedTopicIntro,
  saveGeneratedTopicIntroIfAbsent,
  SiteTopicIntroStateError,
} from '@/lib/firebase/topics-admin'
import { runJobInBackground } from '@/lib/jobs/run-job-in-background'
import { callGenAI } from '@/lib/llm/client'
import { LLMError } from '@/lib/llm/errors'
import { llmQueue } from '@/lib/llm/queue'
import {
  buildSiteTopicIntroSystemPrompt,
  buildSiteTopicIntroUserPrompt,
  resolveSiteTopicIntroPrompt,
  SITE_TOPIC_INTRO_TEMPERATURE,
} from '@/lib/llm/site-package-prompts'
import { log } from '@/lib/logger'
import { parseSiteTopicIntroLLMResponse } from '@/lib/schemas/site-package'
import { notifySite, type NotifySiteResult } from '@/lib/site/notify-site'
import type { Podcast } from '@/types/podcast'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ topicId: string }>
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

  const topicId = decodeTopicId((await context.params).topicId)
  const isAsync = new URL(request.url).searchParams.get('mode') === 'async'
  const body = await request.json().catch(() => null)
  const onlyIfAbsent = !!body && typeof body === 'object' && (body as { onlyIfAbsent?: unknown }).onlyIfAbsent === true

  try {
    const [topic, podcast] = await Promise.all([
      getSiteTopicWithEpisodes(PODCAST_ID, topicId),
      getPodcastAdmin(PODCAST_ID) as Promise<Podcast | null>,
    ])

    if (!topic) {
      return notFoundResponse('Tema')
    }

    if (!podcast) {
      return notFoundResponse('Podcast')
    }

    // Geração automática com introdução já gravada: nada a gerar (sem LLM).
    if (onlyIfAbsent && (topic.siteIntro !== null || topic.siteIntroStatus !== null)) {
      log('INFO', 'Topic intro generation skipped: already has one', { topicId })
      return alreadyExistsResponse(isAsync, topicId)
    }

    if (topic.episodeTitles.length === 0) {
      return createErrorResponse('NO_EPISODES', 'Tema sem episódios', 400)
    }

    // Prompt interpolado e validado antes de ir ao LLM
    const promptConfig = resolveSiteTopicIntroPrompt(podcast.prompts?.site?.site_topic_intro, topic)
    if (!promptConfig) {
      return createErrorResponse(
        'MISSING_PROMPT',
        'Prompt "Introdução do tema" (Site) não configurado em Configurações',
        400
      )
    }

    const persona = podcast.personas?.writer
    if (!persona?.role) {
      log('WARN', 'writer persona not configured, using empty fallback', { topicId })
    }

    const systemPrompt = buildSiteTopicIntroSystemPrompt(persona, promptConfig)
    const userPrompt = buildSiteTopicIntroUserPrompt(topic)
    const topicName = topic.name

    // Trabalho LLM + validação + gravação, compartilhado entre sync e async.
    // Lança em falha; nada é gravado se a saída for inválida.
    const runGeneration = async (): Promise<{
      payload: { text: string; siteNotify?: NotifySiteResult } | { alreadyExists: true }
      usage: { promptTokens: number; completionTokens: number; totalTokens: number }
    }> => {
      const { data, usage } = await llmQueue.enqueue(() =>
        callGenAI<unknown>(
          systemPrompt,
          userPrompt,
          60000,
          undefined,
          // Sem debugContext: o log de depuração do LLM é por vídeo, e o tema não é vídeo.
          undefined,
          podcast.llmConfig?.textModel,
          podcast.llmConfig?.provider,
          podcast.llmConfig?.fallbackProvider,
          SITE_TOPIC_INTRO_TEMPERATURE
        )
      )

      let text: string
      try {
        text = parseSiteTopicIntroLLMResponse(data)
      } catch (error) {
        if (error instanceof z.ZodError) {
          log('WARN', 'Invalid LLM response for topic intro', { topicId, issues: error.issues })
          throw new LLMError(
            'INVALID_RESPONSE',
            `Resposta da IA fora das regras da introdução do tema: ${describeIssues(error)}`,
            true,
            error
          )
        }
        throw error
      }

      if (onlyIfAbsent) {
        const { saved } = await saveGeneratedTopicIntroIfAbsent(PODCAST_ID, topicId, text)
        log('INFO', 'Topic intro generated via LLM (only if absent)', { topicId, saved })
        return { payload: saved ? { text } : { alreadyExists: true }, usage }
      }

      const { previousStatus } = await saveGeneratedTopicIntro(PODCAST_ID, topicId, text)

      log('INFO', 'Topic intro generated via LLM', { topicId, mode: isAsync ? 'async' : 'sync', previousStatus })

      // Era Revisado: o texto sai do site agora, não na regeneração seguinte.
      if (previousStatus === 'reviewed') {
        const siteNotify = await notifySite({ type: 'topic', name: topicName })
        return { payload: { text, siteNotify }, usage }
      }

      return { payload: { text }, usage }
    }

    if (isAsync) {
      const jobId = await createJob(PODCAST_ID, { type: 'site-topic-intro', context: { topicId } })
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
      log('WARN', 'LLM error during topic intro generation', {
        topicId,
        code: error.code,
        message: error.message,
      })
      return createErrorResponse(error.code, error.message, status)
    }

    if (error instanceof SiteTopicIntroStateError) {
      return notFoundResponse('Tema')
    }

    log('ERROR', 'Failed to generate topic intro', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao gerar a introdução do tema', 500)
  }
}

/**
 * Resposta de "já existe" da geração automática, no mesmo formato do modo
 * pedido: síncrono devolve direto; assíncrono cria um job que termina na hora
 * (a tela segue o mesmo caminho de polling).
 */
async function alreadyExistsResponse(isAsync: boolean, topicId: string): Promise<NextResponse> {
  const payload = { alreadyExists: true as const }
  if (!isAsync) return NextResponse.json({ data: payload })
  const jobId = await createJob(PODCAST_ID, { type: 'site-topic-intro', context: { topicId } })
  void runJobInBackground(PODCAST_ID, jobId, async () => ({ result: payload }))
  return NextResponse.json({ jobId, podcastId: PODCAST_ID, status: 'pending' }, { status: 202 })
}
