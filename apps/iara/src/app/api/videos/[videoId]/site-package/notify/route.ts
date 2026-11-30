/**
 * "Tentar de novo" do aviso ao site (Epic 33, story 33.5).
 *
 * POST: refaz só o aviso do episódio (`notifySite`); não grava nada no pacote.
 * Usado depois de um "Salvar revisão" ou de uma regeração cujo aviso falhou.
 * A resposta é 200 com `data.notify` (sucesso ou o motivo da falha).
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { authExpiredResponse } from '@/lib/api/video-field-handler'
import { notifySite } from '@/lib/site/notify-site'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

export async function POST(_request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params
  const notify = await notifySite({ type: 'episode', videoId })
  return NextResponse.json({ data: { notify } })
}
