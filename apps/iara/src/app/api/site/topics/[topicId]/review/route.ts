/**
 * "Salvar revisão" da introdução do tema (Epic 33, story 33.10).
 *
 * POST `{ text }`:
 *   1. valida (não vazio, até o limite);
 *   2. grava o texto, `status: 'reviewed'` e `reviewedAt` numa escrita só;
 *   3. só então avisa o site (`notifySite`, `{type:'topic', name}`).
 *
 * A resposta separa a gravação do aviso: `data.intro` é a introdução gravada e
 * `data.notify` o resultado do aviso. Aviso que falha não desfaz a revisão: a
 * tela mostra o erro com "Tentar de novo" (`../notify`).
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import {
  decodeTopicId,
  serializeSiteTopicIntro,
  sitePackageValidationResponse,
} from '@/lib/api/site-package-response'
import { authExpiredResponse, createErrorResponse, notFoundResponse } from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import {
  getSiteTopic,
  markTopicIntroReviewed,
  SiteTopicIntroStateError,
} from '@/lib/firebase/topics-admin'
import { log } from '@/lib/logger'
import { SiteTopicIntroEditSchema } from '@/lib/schemas/site-package'
import { notifySite } from '@/lib/site/notify-site'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ topicId: string }>
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const topicId = decodeTopicId((await context.params).topicId)

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createErrorResponse('INVALID_BODY', 'Corpo inválido', 400)
  }

  const parsed = SiteTopicIntroEditSchema.safeParse(body)
  if (!parsed.success) {
    return sitePackageValidationResponse(parsed.error)
  }

  let topicName: string
  try {
    const topic = await getSiteTopic(PODCAST_ID, topicId)
    if (!topic) {
      return notFoundResponse('Tema')
    }
    topicName = topic.name
    await markTopicIntroReviewed(PODCAST_ID, topicId, parsed.data.text)
  } catch (error) {
    if (error instanceof SiteTopicIntroStateError) {
      return createErrorResponse('NOT_FOUND', error.message, 404)
    }
    log('ERROR', 'Failed to save topic intro review', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao salvar a revisão da introdução do tema', 500)
  }

  // Gravado como Revisado: daqui em diante nada desfaz a revisão.
  const notify = await notifySite({ type: 'topic', name: topicName })

  let intro = null
  try {
    const saved = await getSiteTopic(PODCAST_ID, topicId)
    intro = saved?.siteIntro ? serializeSiteTopicIntro(saved.siteIntro) : null
  } catch (error) {
    // A tela relê a lista quando `intro` vem nulo.
    log('WARN', 'Failed to re-read topic intro after review', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
  }

  return NextResponse.json({ data: { intro, notify } })
}
