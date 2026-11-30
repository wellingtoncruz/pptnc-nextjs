/**
 * Lista de temas da aba Site (Epic 33, story 33.10).
 *
 * GET: os temas que têm ao menos um episódio, numa lista só, sem paginação, em
 * ordem de número de episódios (do maior para o menor). Cada um com a
 * quantidade de episódios e a introdução (`null` = Novo), datas em ISO 8601.
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { serializeSiteTopicIntro } from '@/lib/api/site-package-response'
import { authExpiredResponse, createErrorResponse } from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { listSiteTopics } from '@/lib/firebase/topics-admin'
import { log } from '@/lib/logger'

export const runtime = 'nodejs'

export async function GET(): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  try {
    const topics = await listSiteTopics(PODCAST_ID)
    return NextResponse.json({
      data: {
        topics: topics.map((topic) => ({
          id: topic.id,
          name: topic.name,
          episodeCount: topic.episodeCount,
          siteIntro: topic.siteIntro ? serializeSiteTopicIntro(topic.siteIntro) : null,
          // Estado cru: introdução gravada mas inválida não aparece como Nova.
          siteIntroStatus: topic.siteIntroStatus,
        })),
      },
    })
  } catch (error) {
    log('ERROR', 'Failed to list site topics', {
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao carregar os temas', 500)
  }
}
