/**
 * Introdução de um tema (Epic 33, story 33.10).
 *
 * GET: relê o tema (`siteIntro` com datas em ISO, ou null; `siteIntroStatus` =
 * estado cru gravado). Usado pela tela antes da geração automática (revisão de
 * 30/11/2026): só gera se o tema continuar sem introdução.
 *
 * Guarda automática do Rascunho (decisão do Wellington de 29/11: "igual aos
 * episódios"):
 * PATCH `{ text }`: grava só `siteIntro.text` (não vazio, até o limite), sem
 * mudar o estado. Introdução Revisada responde 409: a alteração do Revisado só
 * entra pelo "Salvar revisão" (`./review`). Tema inexistente ou sem introdução
 * responde 404.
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
import { getSiteTopic, patchTopicIntroText, SiteTopicIntroStateError } from '@/lib/firebase/topics-admin'
import { log } from '@/lib/logger'
import { SiteTopicIntroEditSchema } from '@/lib/schemas/site-package'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ topicId: string }>
}

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const topicId = decodeTopicId((await context.params).topicId)

  try {
    const topic = await getSiteTopic(PODCAST_ID, topicId)
    if (!topic) {
      return notFoundResponse('Tema')
    }
    return NextResponse.json({
      data: {
        id: topic.id,
        name: topic.name,
        siteIntro: topic.siteIntro ? serializeSiteTopicIntro(topic.siteIntro) : null,
        siteIntroStatus: topic.siteIntroStatus,
      },
    })
  } catch (error) {
    log('ERROR', 'Failed to read site topic', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao carregar o tema', 500)
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const topicId = decodeTopicId((await context.params).topicId)

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createErrorResponse('INVALID_BODY', 'Corpo inválido', 400)
  }

  const parsed = SiteTopicIntroEditSchema.strict().safeParse(body)
  if (!parsed.success) {
    return sitePackageValidationResponse(parsed.error)
  }

  try {
    await patchTopicIntroText(PODCAST_ID, topicId, parsed.data.text)
    return NextResponse.json({ data: { updatedAt: new Date().toISOString() } })
  } catch (error) {
    if (error instanceof SiteTopicIntroStateError) {
      return error.code === 'NOT_DRAFT'
        ? createErrorResponse('INTRO_REVIEWED', error.message, 409)
        : createErrorResponse('NOT_FOUND', error.message, 404)
    }
    log('ERROR', 'Failed to patch topic intro', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao guardar a introdução do tema', 500)
  }
}
