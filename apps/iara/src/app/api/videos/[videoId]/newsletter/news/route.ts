/**
 * API routes for newsletter news selection.
 *
 * POST: Fetches candidate news from D-2, optionally filtered by LLM.
 * PATCH: Confirms the producer's news selection (3-5 items).
 *
 * @see epic-16-newsletter.md#Story 16.6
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
import { listNewsByDate, syncNewsletterUsage } from '@/lib/firebase/news-admin'
import { getNewsletterData, saveNewsletterData } from '@/lib/firebase/newsletter-admin'
import { getPodcastAdmin } from '@/lib/firebase/podcasts-admin'
import { getVideoAdmin } from '@/lib/firebase/videos-admin'
import { runJobInBackground } from '@/lib/jobs/run-job-in-background'
import { callGenAI } from '@/lib/llm/client'
import { LLMError } from '@/lib/llm/errors'
import { buildNewsletterNewsSystemPrompt, buildNewsletterNewsUserPrompt } from '@/lib/llm/newsletter-prompts'
import { llmQueue } from '@/lib/llm/queue'
import { log } from '@/lib/logger'
import { InvalidNewsletterTransitionError, transition } from '@/lib/newsletter'
import { NewsletterNewsItemSchema, NewsletterNewsLLMResponseSchema } from '@/lib/schemas'
import { getNewsSourceNames } from '@/lib/news/news-sources'
import type { News } from '@/types/news'
import type { NewsletterNewsCandidate } from '@/types/newsletter'
import type { Podcast } from '@/types/podcast'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

/** Maps a PT-BR News document to an EN NewsletterNewsItem. */
function mapNewsToNewsletterItem(news: News) {
  return {
    id: news.id,
    title: news.titulo,
    description: news.descricao,
    source: news.fonte.nome,
    sources: getNewsSourceNames(news),
    url: news.fonte.url,
    publishedAt: news.data,
  }
}

/** Candidata da seleção, com a marca de já usada em OUTRA edição. */
function mapNewsToCandidate(news: News, videoId: string): NewsletterNewsCandidate {
  return {
    ...mapNewsToNewsletterItem(news),
    alreadyUsed: (news.usedInNewsletters ?? []).some((id) => id !== videoId),
  }
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params
  const isAsync = new URL(request.url).searchParams.get('mode') === 'async'

  try {
    const video = await getVideoAdmin(PODCAST_ID, videoId)

    if (!video) {
      return notFoundResponse('Video')
    }

    if (video.videoType !== 'episode') {
      return createErrorResponse(
        'INVALID_VIDEO_TYPE',
        'Seleção de notícias só está disponível para episódios',
        400
      )
    }

    // Seleção (fetch D-2 + filtro LLM quando >=10). Compartilhada entre sync e
    // async (Epic 27). O LLM (parte lenta) só roda com >=10 candidatos.
    const runSelection = async (): Promise<{
      payload: { items: NewsletterNewsCandidate[]; totalFound: number; llmFiltered: boolean }
    }> => {
    // Fetch news from the last 48 hours (D-2 range from current time)
    const now = new Date()
    const rangeStart = new Date(now.getTime() - 48 * 60 * 60 * 1000)

    log('INFO', 'Newsletter news 48h range', {
      videoId,
      rangeStart: rangeStart.toISOString(),
      rangeEnd: now.toISOString(),
    })

    const allNews = await listNewsByDate(PODCAST_ID, rangeStart, now)

    // Map to EN format
    let candidates = allNews.map((news) => mapNewsToCandidate(news, videoId))
    const totalFound = candidates.length
    let llmFiltered = false

    // If >= 10, use LLM to select the most relevant
    if (totalFound >= 10) {
      const [podcast, newsletterData] = await Promise.all([
        getPodcastAdmin(PODCAST_ID) as Promise<Podcast | null>,
        getNewsletterData(videoId),
      ])

      const promptConfig = podcast?.prompts?.episode?.newsletter?.news
      const persona = podcast?.personas?.writer
      const draft = newsletterData?.draft ?? ''

      if (!promptConfig?.description || !promptConfig?.expectedOutput) {
        log('ERROR', 'Newsletter news prompt config missing', {
          videoId,
          totalFound,
          hasDescription: !!promptConfig?.description,
          hasExpectedOutput: !!promptConfig?.expectedOutput,
        })
        throw new LLMError(
          'MISSING_CONTEXT',
          'Configuração de prompt para seleção de notícias não encontrada. Configure prompts.episode.newsletter.news no painel de settings.',
          false
        )
      }

      const systemPrompt = buildNewsletterNewsSystemPrompt(persona, promptConfig)
      const userPrompt = buildNewsletterNewsUserPrompt(
        draft,
        allNews.map((n) => ({ id: n.id, titulo: n.titulo, descricao: n.descricao }))
      )

      // Build debug context only when llmDebugMode is enabled
      const debugContext = podcast?.features?.llmDebugMode
        ? { component: 'newsletter/news', videoId, videoType: 'episode' as const, podcastId: PODCAST_ID }
        : undefined

      const { data } = await llmQueue.enqueue(() =>
        callGenAI<{ selectedIds: string[] }>(
          systemPrompt,
          userPrompt,
          60000,
          undefined,
          debugContext,
          podcast?.llmConfig?.textModel,
          podcast?.llmConfig?.provider,
          podcast?.llmConfig?.fallbackProvider
        )
      )

      const validated = NewsletterNewsLLMResponseSchema.parse(data)

      // Filter candidates preserving LLM order
      const filteredCandidates = validated.selectedIds
        .map((id) => candidates.find((c) => c.id === id))
        .filter(Boolean) as typeof candidates

      // Fallback: if LLM returned no valid IDs (hallucinated), use unfiltered list
      if (filteredCandidates.length === 0) {
        log('WARN', 'LLM returned no valid news IDs, falling back to unfiltered', {
          videoId,
          selectedIds: validated.selectedIds,
          totalCandidates: candidates.length,
        })
        llmFiltered = false
      } else {
        candidates = filteredCandidates
        llmFiltered = true
      }
    }

    log('INFO', 'Newsletter news candidates fetched', {
      videoId,
      totalFound,
      returned: candidates.length,
      llmFiltered,
      mode: isAsync ? 'async' : 'sync',
    })

      return { payload: { items: candidates, totalFound, llmFiltered } }
    }

    if (isAsync) {
      const jobId = await createJob(PODCAST_ID, { type: 'newsletter-news', context: { videoId } })
      void runJobInBackground(PODCAST_ID, jobId, async () => {
        const { payload } = await runSelection()
        return { result: payload }
      })
      return NextResponse.json({ jobId, podcastId: PODCAST_ID, status: 'pending' }, { status: 202 })
    }

    const { payload } = await runSelection()
    return NextResponse.json({ data: payload })
  } catch (error) {
    if (error instanceof LLMError) {
      // MISSING_CONTEXT = config de prompt ausente (era 422 CONFIG_MISSING antes
      // do Epic 27; preserva o status para o caminho sync).
      const status = error.code === 'RATE_LIMIT' ? 429 : error.code === 'MISSING_CONTEXT' ? 422 : 500
      log('WARN', 'LLM error during newsletter news selection', {
        videoId,
        code: error.code,
        message: error.message,
      })
      return createErrorResponse(error.code, error.message, status)
    }

    if (error instanceof z.ZodError) {
      log('WARN', 'Invalid LLM response for newsletter news', {
        videoId,
        issues: error.issues,
      })
      return createErrorResponse('INVALID_RESPONSE', 'Resposta do LLM em formato inválido', 422)
    }

    log('ERROR', 'Failed to fetch newsletter news candidates', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao buscar notícias para a newsletter', 500)
  }
}

/**
 * Validation schema for PATCH body.
 *
 * Dois caminhos mutuamente exclusivos:
 *   - seleção: `{ news: [3..5 itens] }`
 *   - skip:    `{ skipNews: true }` — a edição segue sem seção de notícias.
 */
const PatchBodySchema = z.union([
  z.object({ news: z.array(NewsletterNewsItemSchema).min(3).max(5) }),
  z.object({ skipNews: z.literal(true) }),
])

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params

  try {
    const body = await request.json().catch(() => ({}))
    const bodyResult = PatchBodySchema.safeParse(body)

    if (!bodyResult.success) {
      return createErrorResponse(
        'VALIDATION_ERROR',
        'Selecione entre 3 e 5 notícias',
        400
      )
    }

    const selectedNews = 'news' in bodyResult.data ? bodyResult.data.news : []
    const isSkip = 'skipNews' in bodyResult.data

    // Fetch existing newsletter data
    const existingData = await getNewsletterData(videoId)
    if (!existingData) {
      return notFoundResponse('Newsletter')
    }

    // Validate state transition: draft → news_selected (por selectNews ou skipNews)
    const newStatus = transition(existingData.status, isSkip ? 'skipNews' : 'selectNews')

    // Save with updated news and status. `newsSkipped` é sempre escrito: selecionar
    // notícias depois de um skip desfaz a decisão.
    await saveNewsletterData(videoId, {
      ...existingData,
      status: newStatus,
      news: selectedNews,
      newsSkipped: isSkip,
    })

    // A marca "já usada" é secundária: se falhar, a seleção salva continua valendo.
    try {
      await syncNewsletterUsage(PODCAST_ID, videoId, selectedNews.map((item) => item.id))
    } catch (error) {
      log('ERROR', 'Failed to sync newsletter usage marks', {
        videoId,
        newsIds: selectedNews.map((item) => item.id),
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    }

    log('INFO', isSkip ? 'Newsletter news skipped' : 'Newsletter news selection confirmed', {
      videoId,
      count: selectedNews.length,
    })

    return NextResponse.json({
      data: { status: newStatus, newsSkipped: isSkip },
    })
  } catch (error) {
    if (error instanceof InvalidNewsletterTransitionError) {
      log('WARN', 'Invalid newsletter transition for news selection', {
        videoId,
        currentStatus: error.currentStatus,
        action: error.action,
      })
      return createErrorResponse('INVALID_TRANSITION', error.message, 409)
    }

    log('ERROR', 'Failed to confirm newsletter news selection', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao confirmar seleção de notícias', 500)
  }
}
