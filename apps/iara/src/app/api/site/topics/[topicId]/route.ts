/**
 * Guarda automática do Rascunho da introdução do tema (Epic 33, story 33.10;
 * decisão do Wellington de 29/11: "igual aos episódios").
 *
 * PATCH `{ text }`: grava só `siteIntro.text` (não vazio, até o limite), sem
 * mudar o estado. Introdução Revisada responde 409: a alteração do Revisado só
 * entra pelo "Salvar revisão" (`./review`). Tema inexistente ou sem introdução
 * responde 404.
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { decodeTopicId, sitePackageValidationResponse } from '@/lib/api/site-package-response'
import { authExpiredResponse, createErrorResponse } from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { patchTopicIntroText, SiteTopicIntroStateError } from '@/lib/firebase/topics-admin'
import { log } from '@/lib/logger'
import { SiteTopicIntroEditSchema } from '@/lib/schemas/site-package'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ topicId: string }>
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
