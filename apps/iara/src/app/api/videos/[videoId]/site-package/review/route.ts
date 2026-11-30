/**
 * "Salvar revisão" do pacote do site (Epic 33, story 33.5).
 *
 * POST com as três partes (`summary`, `keyPoints`, `guestsText`):
 *   1. valida (regras do schema; pontos: frases de até 160 caracteres, sem
 *      tempo desde 30/11/2026);
 *   2. grava o conteúdo, `status: 'reviewed'` e `reviewedAt` numa escrita só
 *      (os pontos na ordem enviada);
 *   3. só então avisa o site (`notifySite`).
 *
 * A resposta separa a gravação do aviso: `data.package` é o pacote gravado e
 * `data.notify` o resultado do aviso. Aviso que falha não desfaz a revisão: o
 * texto continua Revisado e a tela mostra o erro com "Tentar de novo" (`../notify`).
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { serializeSitePackage, sitePackageValidationResponse } from '@/lib/api/site-package-response'
import {
  authExpiredResponse,
  createErrorResponse,
  notFoundResponse,
} from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import {
  getSitePackage,
  markSitePackageReviewed,
  SitePackageStateError,
} from '@/lib/firebase/site-package-admin'
import { getVideoAdmin } from '@/lib/firebase/videos-admin'
import { log } from '@/lib/logger'
import { SitePackageEditSchema } from '@/lib/schemas/site-package'
import { notifySite } from '@/lib/site/notify-site'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createErrorResponse('INVALID_BODY', 'Corpo inválido', 400)
  }

  try {
    const video = await getVideoAdmin(PODCAST_ID, videoId)
    if (!video) {
      return notFoundResponse('Video')
    }

    const parsed = SitePackageEditSchema.safeParse(body)
    if (!parsed.success) {
      return sitePackageValidationResponse(parsed.error)
    }

    await markSitePackageReviewed(videoId, parsed.data)
  } catch (error) {
    if (error instanceof SitePackageStateError) {
      return createErrorResponse('NOT_FOUND', error.message, 404)
    }
    log('ERROR', 'Failed to save site package review', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao salvar a revisão do texto do site', 500)
  }

  // Gravado como Revisado: daqui em diante nada desfaz a revisão.
  const notify = await notifySite({ type: 'episode', videoId })

  let pkg = null
  try {
    const saved = await getSitePackage(videoId)
    pkg = saved ? serializeSitePackage(saved) : null
  } catch (error) {
    // A tela relê o pacote quando `package` vem nulo.
    log('WARN', 'Failed to re-read site package after review', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
  }

  return NextResponse.json({ data: { package: pkg, notify } })
}
