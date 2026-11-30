/**
 * API route do pacote do site de um episódio (Epic 33, stories 33.3 e 33.5).
 *
 * GET: devolve o pacote (`null` quando o episódio ainda não tem pacote: Novo),
 * com as datas em ISO 8601.
 *
 * PATCH: guarda edições de um Rascunho (guarda automática da tela). Aceita
 * qualquer subconjunto de `summary`, `keyPoints` e `guestsText`, com as regras
 * do schema (pontos: frases na ordem enviada; sem tempo desde 30/11/2026; acima
 * de 160 caracteres são aceitos no Rascunho, o limite vale só no "Salvar
 * revisão"). Não muda o estado. Pacote Revisado responde 409: a alteração do
 * Revisado só entra pelo "Salvar revisão" (`./review`).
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
  patchSitePackageFields,
  SitePackageStateError,
} from '@/lib/firebase/site-package-admin'
import { getVideoAdmin } from '@/lib/firebase/videos-admin'
import { log } from '@/lib/logger'
import { SitePackagePatchSchema } from '@/lib/schemas/site-package'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params

  try {
    const pkg = await getSitePackage(videoId)
    if (!pkg) {
      return NextResponse.json({ data: null })
    }

    return NextResponse.json({ data: serializeSitePackage(pkg) })
  } catch (error) {
    log('ERROR', 'Failed to fetch site package', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao buscar o texto do site', 500)
  }
}

export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return createErrorResponse('INVALID_BODY', 'Corpo inválido', 400)
  }
  if (Object.keys(body).length === 0) {
    return createErrorResponse('INVALID_BODY', 'Nenhum campo válido para atualização', 400)
  }

  try {
    const video = await getVideoAdmin(PODCAST_ID, videoId)
    if (!video) {
      return notFoundResponse('Video')
    }

    const parsed = SitePackagePatchSchema.safeParse(body)
    if (!parsed.success) {
      return sitePackageValidationResponse(parsed.error)
    }

    await patchSitePackageFields(videoId, parsed.data)

    return NextResponse.json({ data: { updatedAt: new Date().toISOString() } })
  } catch (error) {
    if (error instanceof SitePackageStateError) {
      return createErrorResponse(
        error.code === 'NOT_FOUND' ? 'NOT_FOUND' : 'PACKAGE_REVIEWED',
        error.message,
        error.code === 'NOT_FOUND' ? 404 : 409
      )
    }
    log('ERROR', 'Failed to patch site package', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao guardar o texto do site', 500)
  }
}
