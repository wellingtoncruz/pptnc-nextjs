/**
 * "Tentar de novo" do aviso ao site para um tema (Epic 33, story 33.10).
 *
 * POST: refaz só o aviso (`notifySite`, `{type:'topic', name}`); não grava nada.
 * Usado depois de um "Salvar revisão" ou de uma regeração cujo aviso falhou.
 * A resposta é 200 com `data.notify` (sucesso ou o motivo da falha).
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { decodeTopicId } from '@/lib/api/site-package-response'
import { authExpiredResponse, createErrorResponse, notFoundResponse } from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { getSiteTopic } from '@/lib/firebase/topics-admin'
import { log } from '@/lib/logger'
import { notifySite } from '@/lib/site/notify-site'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ topicId: string }>
}

export async function POST(_request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const topicId = decodeTopicId((await context.params).topicId)

  let name: string
  try {
    const topic = await getSiteTopic(PODCAST_ID, topicId)
    if (!topic) {
      return notFoundResponse('Tema')
    }
    name = topic.name
  } catch (error) {
    log('ERROR', 'Failed to read topic for site notify', {
      topicId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao ler o tema', 500)
  }

  const notify = await notifySite({ type: 'topic', name })
  return NextResponse.json({ data: { notify } })
}
