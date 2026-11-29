/**
 * PUT /api/youtube/videos/[videoId]
 *
 * Updates video metadata on YouTube.
 * Used in Phase 8 of the wizard to publish final metadata.
 *
 * Request Body:
 * - title: Video title (required)
 * - description: Video description with chapters (required)
 * - tags: Array of tags (required)
 *
 * Returns:
 * - Success: { data: { videoId, updated: true } }
 * - Error: { error: { code: ErrorCode, message: string } }
 *
 * Also updates:
 * - Video status to 'sent' on success
 * - Video status to 'ready' on error (no change)
 * - Episode `slug` (Story 33.25), best-effort after 'sent'
 *
 * @see Story 4.10 - Fase 8 - Atualizar YouTube
 */

import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { auth } from '@/lib/auth'
import {
  getUserTokensWithExpiry,
  refreshUserToken,
  TokenRefreshError,
} from '@/lib/firebase/tokens'
import { getVideoAdmin, updateVideoAdmin } from '@/lib/firebase/videos-admin'
import { PODCAST_ID } from '@/lib/firebase/config'
import { log } from '@/lib/logger'
import { assignEpisodeSlug } from '@/lib/site/assign-episode-slug'
import { YouTubeAPIError, YouTubeClient } from '@/lib/youtube'
import { getYoutubePublishGate } from '@/lib/youtube/publish-gate'
import { transition, canTransition } from '@/lib/video-state-machine/transitions'

export const runtime = 'nodejs'

/**
 * Schema for validating video update request body.
 */
const VideoUpdateSchema = z.object({
  title: z.string().min(1, 'Titulo obrigatorio').max(100, 'Titulo muito longo'),
  description: z.string().min(1, 'Descricao obrigatoria').max(5000, 'Descricao muito longa'),
  tags: z.array(z.string()).min(1, 'Pelo menos uma tag obrigatoria'),
})

interface RouteContext {
  params: Promise<{ videoId: string }>
}

export async function PUT(
  request: NextRequest,
  context: RouteContext
): Promise<NextResponse> {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: { code: 'AUTH_EXPIRED', message: 'Sessao expirada. Faca login novamente.' } },
      { status: 401 }
    )
  }

  const userId = session.user.id
  const { videoId } = await context.params

  // TRAVA DE SEGURANÇA: publicação final no YouTube exige ENVIRONMENT=PRD (Epic
  // 27 append) E `features.youtubePublish` ligada pelo admin (set/2026). É o lock
  // real (o botão desabilitado é só UX; isto não pode ser burlado).
  const gate = await getYoutubePublishGate()
  if (!gate.allowed) {
    log('WARN', 'Blocked YouTube publish', { videoId, code: gate.code })
    return NextResponse.json(
      { error: { code: gate.code, message: gate.message } },
      { status: 403 }
    )
  }

  try {
    // Parse and validate request body
    const body = await request.json()
    const { title, description, tags } = VideoUpdateSchema.parse(body)

    // Get video to verify it exists and check status
    const video = await getVideoAdmin(PODCAST_ID, videoId)
    if (!video) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'Video nao encontrado' } },
        { status: 404 }
      )
    }

    // Verify video has a status
    const currentStatus = video.status ?? 'new'

    // Verify video is in correct status to send
    if (!canTransition(currentStatus, 'send')) {
      log('WARN', 'Cannot send video - invalid status transition', {
        videoId,
        currentStatus,
      })
      return NextResponse.json(
        { error: { code: 'INVALID_STATUS', message: `Video com status "${currentStatus}" nao pode ser enviado` } },
        { status: 400 }
      )
    }

    // Update status to 'sending'
    const sendingStatus = transition(currentStatus, 'send')
    await updateVideoAdmin(PODCAST_ID, videoId, { status: sendingStatus })

    // Get user tokens from Firestore
    let tokens = await getUserTokensWithExpiry(userId)

    if (!tokens) {
      // Revert status on token error
      await updateVideoAdmin(PODCAST_ID, videoId, { status: currentStatus })
      log('WARN', 'No tokens found for user in YouTube update', { userId, videoId })
      return NextResponse.json(
        { error: { code: 'NO_TOKENS', message: 'Tokens OAuth nao encontrados. Faca login novamente.' } },
        { status: 401 }
      )
    }

    // Refresh token if expired
    if (tokens.needsRefresh) {
      if (!tokens.refreshToken) {
        await updateVideoAdmin(PODCAST_ID, videoId, { status: currentStatus })
        log('ERROR', 'Token expired and no refresh token available', { userId, videoId })
        return NextResponse.json(
          { error: { code: 'AUTH_EXPIRED', message: 'Token expirado. Faca login novamente.' } },
          { status: 401 }
        )
      }

      try {
        tokens = await refreshUserToken(userId, tokens.refreshToken)
        log('INFO', 'Token refreshed before YouTube update', { userId, videoId })
      } catch (error) {
        await updateVideoAdmin(PODCAST_ID, videoId, { status: currentStatus })
        if (error instanceof TokenRefreshError) {
          log('ERROR', 'Token refresh failed in YouTube update', {
            userId,
            videoId,
            status: error.status,
            message: error.message,
          })
          return NextResponse.json(
            { error: { code: 'TOKEN_REFRESH_FAILED', message: 'Falha ao renovar token. Faca login novamente.' } },
            { status: 401 }
          )
        }
        throw error
      }
    }

    // Call YouTube API to update video
    const client = new YouTubeClient(tokens.accessToken)

    try {
      await client.updateVideo({
        videoId,
        title,
        description,
        tags,
      })

      // Update status to 'sent' on success
      const sentStatus = transition(sendingStatus, 'success')
      await updateVideoAdmin(PODCAST_ID, videoId, { status: sentStatus })

      // Story 33.25: grava o slug do episódio a partir do título do DOCUMENTO
      // (o `title` do corpo traz o sufixo "| nome do podcast"). Falha aqui não
      // desfaz o envio: o vídeo fica "enviado" e o erro vai para o log.
      let slugResult: Awaited<ReturnType<typeof assignEpisodeSlug>> | { written: false; reason: 'error' }
      try {
        slugResult = await assignEpisodeSlug(PODCAST_ID, video)
      } catch (slugError) {
        slugResult = { written: false, reason: 'error' }
        log('ERROR', 'Failed to assign episode slug after YouTube update', {
          podcastId: PODCAST_ID,
          videoId,
          error: slugError instanceof Error ? slugError.message : String(slugError),
        })
      }

      log('INFO', 'YouTube video updated successfully', {
        userId,
        videoId,
        titleLength: title.length,
        descriptionLength: description.length,
        tagCount: tags.length,
        newStatus: sentStatus,
        slugWritten: slugResult.written,
        slugReason: 'reason' in slugResult ? slugResult.reason : null,
        slug: 'slug' in slugResult ? slugResult.slug : null,
      })

      return NextResponse.json({
        data: {
          videoId,
          updated: true,
        },
      })
    } catch (error) {
      // Revert status on YouTube API error
      const errorStatus = transition(sendingStatus, 'error')
      await updateVideoAdmin(PODCAST_ID, videoId, { status: errorStatus })

      if (error instanceof YouTubeAPIError) {
        log('WARN', 'YouTube API error in video update', {
          userId,
          videoId,
          code: error.code,
          message: error.message,
          status: error.status,
        })

        const statusCode = error.status || 500
        return NextResponse.json(
          { error: { code: error.code, message: error.message } },
          { status: statusCode }
        )
      }

      throw error
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      log('WARN', 'Invalid video update data', { videoId, error })
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: 'Dados invalidos' } },
        { status: 400 }
      )
    }

    log('ERROR', 'Unexpected error updating YouTube video', {
      userId,
      videoId,
      error: error instanceof Error ? error.message : String(error),
    })

    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Erro interno ao atualizar video no YouTube.' } },
      { status: 500 }
    )
  }
}
