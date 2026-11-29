/**
 * API route de leitura do pacote do site de um episódio (Epic 33, story 33.3).
 *
 * GET: devolve o pacote (`null` quando o episódio ainda não tem pacote: Novo),
 * com as datas em ISO 8601.
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import { authExpiredResponse, createErrorResponse } from '@/lib/api/video-field-handler'
import { getSitePackage } from '@/lib/firebase/site-package-admin'
import { log } from '@/lib/logger'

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

    const { generatedAt, reviewedAt, ...rest } = pkg
    return NextResponse.json({
      data: {
        ...rest,
        generatedAt: generatedAt.toDate().toISOString(),
        ...(reviewedAt ? { reviewedAt: reviewedAt.toDate().toISOString() } : {}),
      },
    })
  } catch (error) {
    log('ERROR', 'Failed to fetch site package', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao buscar o texto do site', 500)
  }
}
