/**
 * Video Firestore operations using Admin SDK.
 *
 * Use these functions in Route Handlers and Server Components.
 * For client-side reads, use videos.ts instead.
 *
 * CRITICAL: Never expose admin SDK to the client.
 * CRITICAL: All queries include podcastId (enforcement rule #8).
 *
 * REGRA IMUTÁVEL: O schema de videos NUNCA pode ser incompatível com
 * EpisodeEntity do portal-web (packages/types/src/episode.ts).
 *
 * @see architecture-iara.md#Data Architecture
 */

import { FieldValue } from 'firebase-admin/firestore'
import type { DocumentData, Query } from 'firebase-admin/firestore'
import { ZodError } from 'zod'

import { SitePackageStatusSchema } from '@/lib/schemas/site-package'
import { VideoSchema, VideoCreateSchema, VideoUpdateSchema, VideoSummarySchema } from '@/lib/schemas/video'
import { log } from '@/lib/logger'
import { needsIaraFields } from '@/lib/video-utils'
import type { Video, VideoCreate, VideoUpdate, VideoSummary } from '@/types/video'

import { embedVideo } from '@/lib/embedding/video-embedding'
import { getAdminDb } from './admin'

/**
 * Maximum operations per Firestore batch.
 */
// Reduced from 500 to 20 to handle large documents with base64 thumbnails
const MAX_BATCH_SIZE = 20

/**
 * Parses a date value that can be either a Firestore Timestamp or ISO 8601 string.
 *
 * @param value - The date value to parse (Timestamp, string, or undefined)
 * @returns A valid Date object, or Date(0) if parsing fails
 */
function parsePublishedAt(value: unknown): Date {
  // Handle Firestore Timestamp
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate()
  }

  // Handle ISO 8601 string
  if (typeof value === 'string') {
    const date = new Date(value)
    // Check for Invalid Date
    if (!Number.isNaN(date.getTime())) {
      return date
    }
  }

  // Fallback for missing or invalid dates
  return new Date(0)
}

/**
 * Data que ordena as listas de vídeos (out/2026): `effectivePublishedAt`
 * (agendamento do YouTube, senão a publicação real) quando o sync já gravou;
 * `publishedAt` nos demais.
 */
export function videoSortDate(raw: { effectivePublishedAt?: unknown; publishedAt?: unknown }): Date {
  if (raw.effectivePublishedAt != null) {
    const effective = parsePublishedAt(raw.effectivePublishedAt)
    if (effective.getTime() > 0) return effective
  }
  return parsePublishedAt(raw.publishedAt)
}

/**
 * Options for listing videos.
 */
export interface GetVideosByPodcastAdminOptions {
  // Reserved for future options
}

/**
 * Options for paginated video listing.
 */
export interface GetVideosForDisplayOptions {
  /** Page number (1-indexed, default: 1) */
  page?: number
  /** Number of videos per page (default: 20) */
  limit?: number
  /** Filter by video type (undefined means all) */
  videoType?: 'episode' | 'cut' | 'reel'
  /** Filter by video status (undefined means all, 'not_sent' means all except 'sent', 'ready_sent' means only 'ready'+'sent') */
  status?: 'new' | 'draft' | 'sent' | 'not_sent' | 'ready_sent'
  /**
   * Filter to only Vídeo Avulso (standalone=true, Epic 25). Orthogonal to
   * videoType — when set, videoType is ignored and status is applied in-memory
   * (avoids a composite index on (standalone, status); the standalone set is small).
   */
  standalone?: boolean
  /**
   * Aba Site (Epic 33, story 33.4): só os pendentes do site, ou seja, exclui
   * os episódios com pacote Revisado (`sitePackage.status === 'reviewed'`).
   * Aplicado em memória, antes da paginação: a contagem de páginas conta só
   * os que ficam.
   */
  sitePending?: boolean
}

/**
 * Result of paginated video listing.
 */
export interface PaginatedVideosResult {
  /** Videos for the current page */
  data: VideoSummary[]
  /** Pagination metadata */
  pagination: {
    page: number
    limit: number
    totalCount: number
    totalPages: number
  }
}

/**
 * Batch operation types for batchWriteVideos.
 */
export interface BatchWriteOperations {
  /** Videos to create */
  creates: VideoCreate[]
  /** Videos to update (id + partial data) */
  updates: Array<{ id: string; data: VideoUpdate }>
  /** Video IDs to soft delete */
  deletes: string[]
}

/**
 * Gets all videos for a podcast (admin context).
 *
 * Uses FLAT schema structure compatible with portal-web/EpisodeEntity.
 * Does NOT use orderBy('createdAt') to support documents without this field.
 * Sorts in memory using publishedAt.
 *
 * Path: podcasts/{podcastId}/videos
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param _options - Reserved for future options
 * @returns Array of validated video documents
 */
export async function getVideosByPodcastAdmin(
  podcastId: string,
  _options: GetVideosByPodcastAdminOptions = {}
): Promise<Video[]> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  try {
    // Fetch all documents and sort in memory
    const snapshot = await videosRef.get()

    if (snapshot.empty) {
      log('INFO', 'No videos found for podcast (admin)', { podcastId })
      return []
    }

    const videos: Video[] = []
    let skippedCount = 0

    for (const docSnap of snapshot.docs) {
      const rawData = docSnap.data()
      const data = { id: docSnap.id, ...rawData } as Record<string, unknown>

      // Validate with flat schema
      const parsed = VideoSchema.safeParse(data)
      if (parsed.success) {
        videos.push(parsed.data)
      } else {
        skippedCount++
        log('WARN', 'Video validation failed, skipping', {
          podcastId,
          videoId: docSnap.id,
          issues: parsed.error.issues,
        })
      }
    }

    // Sort by publishedAt descending using helper for consistent parsing
    videos.sort((a, b) => {
      const aDate = parsePublishedAt(a.publishedAt)
      const bDate = parsePublishedAt(b.publishedAt)
      return bDate.getTime() - aDate.getTime()
    })

    log('INFO', 'Videos fetched for podcast (admin)', {
      podcastId,
      count: videos.length,
      skipped: skippedCount,
    })
    return videos
  } catch (error) {
    log('ERROR', 'Failed to get videos for podcast (admin)', { podcastId, error })
    throw error
  }
}

/**
 * Gets videos for display with pagination and filtering.
 *
 * Returns VideoSummary objects suitable for list display.
 * Documents without IAra fields get default values.
 * Supports pagination and filtering by video type.
 *
 * @param podcastId - The podcast document ID
 * @param options - Optional query options including pagination and filtering
 * @returns Paginated result with videos and metadata
 */
export async function getVideosForDisplayAdmin(
  podcastId: string,
  options: GetVideosForDisplayOptions = {}
): Promise<PaginatedVideosResult> {
  const { page = 1, limit = 20, videoType, status, standalone, sitePending } = options
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  // Build query with Firestore-level filters
  // Note: Requires index on videoType field for efficient queries
  let query: Query<DocumentData> = videosRef

  if (standalone) {
    // Vídeo Avulso filter (Epic 25): single equality on the flag. videoType is
    // ignored (orthogonal) and status is applied in-memory below, so we never
    // need a composite index on (standalone, status).
    query = query.where('standalone', '==', true)
  } else {
    // Filter by videoType at Firestore level if specified
    if (videoType) {
      query = query.where('videoType', '==', videoType)
    }

    // Filter by status at Firestore level if specified
    if (status === 'not_sent') {
      // Show all videos except 'sent' - for "Só novos" switch
      query = query.where('status', '!=', 'sent')
    } else if (status === 'ready_sent') {
      // Only 'ready' + 'sent' — used by the Social tab (Epic 26 / TD-11) to scope
      // to videos with finalized metadata, ready to prepare/publish posts.
      query = query.where('status', 'in', ['ready', 'sent'])
    } else if (status) {
      query = query.where('status', '==', status)
    }
  }

  try {
    // Memória proporcional à PÁGINA, não ao acervo (out/2026, TrenDs: 1820
    // vídeos com transcrição, thumbnail base64 e embedding derrubavam o
    // contêiner de 1 GiB quando a lista vinha sem filtro). 1ª leitura: só os
    // campos que filtram e ordenam; os documentos inteiros, só da página.
    const lightFields = ['publishedAt', 'effectivePublishedAt', 'videoType', 'status']
    if (sitePending) lightFields.push('sitePackage.status')
    const snapshot = await query.select(...lightFields).get()

    if (snapshot.empty) {
      log('INFO', 'No videos found for display (admin)', { podcastId, videoType })
      return {
        data: [],
        pagination: { page, limit, totalCount: 0, totalPages: 0 },
      }
    }

    const candidates: Array<{ id: string; publishedAt: Date }> = []
    for (const docSnap of snapshot.docs) {
      const light = docSnap.data()
      const docVideoType = light.videoType ?? 'cut'

      // Double-check videoType for documents without the field
      if (videoType && docVideoType !== videoType) {
        continue
      }

      // In-memory status filter for the standalone view (the Firestore status
      // filter was skipped to avoid a composite index — see options.standalone).
      if (standalone && status) {
        const docStatus = light.status ?? 'new'
        let excluded: boolean
        if (status === 'not_sent') {
          excluded = docStatus === 'sent'
        } else if (status === 'ready_sent') {
          excluded = docStatus !== 'ready' && docStatus !== 'sent'
        } else {
          excluded = docStatus !== status
        }
        if (excluded) {
          continue
        }
      }

      // Aba Site: Revisado sai da fila (antes da paginação).
      if (sitePending && light.sitePackage?.status === 'reviewed') {
        continue
      }

      candidates.push({ id: docSnap.id, publishedAt: videoSortDate(light) })
    }

    // Mais recentes primeiro; agendados para o futuro ficam no topo (videoSortDate)
    candidates.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())

    // Calculate pagination
    const totalCount = candidates.length
    const totalPages = Math.ceil(totalCount / limit)
    const startIndex = (page - 1) * limit
    const pageIds = candidates.slice(startIndex, startIndex + limit).map((c) => c.id)

    const pageSnaps = pageIds.length > 0 ? await db.getAll(...pageIds.map((id) => videosRef.doc(id))) : []
    const pageDocs = pageSnaps.filter((snap) => snap.exists)

    // Story 24.5 — Batch-load parent episodes for cuts/reels with parentEpisodeId,
    // to resolve their `guests` view dynamically without N+1 reads.
    const parentEpisodeIds = new Set<string>()
    for (const docSnap of pageDocs) {
      const raw = docSnap.data() as { videoType?: string; parentEpisodeId?: string }
      if (raw.videoType && raw.videoType !== 'episode' && raw.parentEpisodeId) {
        parentEpisodeIds.add(raw.parentEpisodeId)
      }
    }

    const parentGuestsById = new Map<string, unknown>()
    if (parentEpisodeIds.size > 0) {
      const refs = Array.from(parentEpisodeIds).map((id) => videosRef.doc(id))
      try {
        const parentSnaps = await db.getAll(...refs)
        for (const snap of parentSnaps) {
          if (snap.exists) {
            const data = snap.data() as { guests?: unknown }
            if (data?.guests) parentGuestsById.set(snap.id, data.guests)
          }
        }
      } catch (parentErr) {
        log('WARN', 'Batch load of parent episodes failed; falling back to cut-owned guests', {
          podcastId,
          error: parentErr instanceof Error ? parentErr.message : 'Unknown error',
        })
      }
    }

    const paginatedVideos: VideoSummary[] = pageDocs.map((docSnap) => {
      const rawData = docSnap.data() as DocumentData
      const docVideoType = rawData.videoType ?? 'cut'

      // Story 24.5 — Resolve guests view for cuts/reels with parentEpisodeId.
      let resolvedGuests = rawData.guests
      if (docVideoType !== 'episode' && rawData.parentEpisodeId) {
        const parentGuests = parentGuestsById.get(rawData.parentEpisodeId)
        if (parentGuests) {
          resolvedGuests = parentGuests
        }
      }

      // Estado do pacote do site: só valor válido; qualquer outro vira Novo (undefined).
      const sitePackageStatus = SitePackageStatusSchema.safeParse(rawData.sitePackage?.status)

      // Create summary with default values for missing fields
      return {
        id: docSnap.id,
        title: rawData.title ?? 'Sem título',
        thumbnails: rawData.thumbnails,
        duration: rawData.duration ?? 0,
        status: rawData.status ?? 'new',
        videoType: docVideoType,
        standalone: rawData.standalone ?? false, // Vídeo Avulso flag (Epic 25)
        transcriptionSRT: rawData.transcriptionSRT,
        transcriptionTXT: rawData.transcriptionTXT,
        // Context fields (flat, not nested)
        theme: rawData.theme,
        guests: resolvedGuests,
        spotifyUrl: rawData.spotifyUrl,
        // Story 24.5 — parentEpisodeId now reaches the frontend (fix partial of TD-6).
        parentEpisodeId: rawData.parentEpisodeId,
        // AI-generated fields - needed for wizard phase detection
        critique: rawData.critique,
        editingIssues: rawData.editingIssues, // Epic 26 Bloco D v2 — category 'link' alimenta o badge da fase Links
        riskAndCompliance: rawData.riskAndCompliance,
        chapters: rawData.chapters,
        links: rawData.links, // Epic 26 — fase Links (TD-10: builder manual precisa listar o campo)
        suggestedTitles: rawData.suggestedTitles,
        description: rawData.description,
        tags: rawData.tags,
        reviewedPhases: rawData.reviewedPhases,
        // Timestamp fields for VideoMetadata display (fix.md item 1.b)
        publishedAt: rawData.publishedAt,
        createdAt: rawData.createdAt,
        updatedAt: rawData.updatedAt,
        // Thumbnail stored in Firebase Storage (works for draft/private videos)
        storageThumbnailUrl: rawData.storageThumbnailUrl,
        // Estado do pacote do site (Epic 33, story 33.4); ausente = Novo.
        sitePackageStatus: sitePackageStatus.success ? sitePackageStatus.data : undefined,
      }
    })

    log('INFO', 'Videos fetched for display (admin)', {
      podcastId,
      page,
      limit,
      videoType: videoType ?? 'all',
      status: status ?? 'all',
      totalCount,
      returnedCount: paginatedVideos.length,
    })

    return {
      data: paginatedVideos,
      pagination: { page, limit, totalCount, totalPages },
    }
  } catch (error) {
    log('ERROR', 'Failed to get videos for display (admin)', { podcastId, error })
    throw error
  }
}

/**
 * Gets all videos for a podcast including legacy schema documents.
 *
 * Use this when you need to access ALL videos regardless of schema.
 * Returns raw document data - caller must handle both schemas.
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @returns Array of raw video documents with id
 */
export async function getAllVideosRaw(
  podcastId: string
): Promise<Array<{ id: string } & DocumentData>> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  const snapshot = await videosRef.get()

  if (snapshot.empty) {
    return []
  }

  return snapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    ...docSnap.data(),
  }))
}

/**
 * Checks if a video exists by ID.
 *
 * Use this for sync operations to detect existing videos
 * without depending on any specific schema fields.
 *
 * @param podcastId - The podcast document ID
 * @param videoId - The video document ID (YouTube video ID)
 * @returns true if document exists, false otherwise
 */
export async function videoExists(
  podcastId: string,
  videoId: string
): Promise<boolean> {
  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(podcastId).collection('videos').doc(videoId)

  const docSnap = await docRef.get()
  return docSnap.exists
}

/**
 * Gets a single video document by ID (admin context).
 *
 * Path: podcasts/{podcastId}/videos/{videoId}
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param videoId - The video document ID (YouTube video ID)
 * @returns The validated video document or null if not found
 * @throws ZodError if document data fails validation
 */
export async function getVideoAdmin(
  podcastId: string,
  videoId: string
): Promise<Video | null> {
  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(podcastId).collection('videos').doc(videoId)

  try {
    const docSnap = await docRef.get()

    if (!docSnap.exists) {
      log('INFO', 'Video not found (admin)', { podcastId, videoId })
      return null
    }

    const data = { id: docSnap.id, ...docSnap.data() }
    const video = VideoSchema.parse(data)

    // Story 24.5 — VIEW dinâmica: cuts/reels com parentEpisodeId herdam
    // `guests` do episódio pai em runtime. Sem cópia, sem drift.
    if (video.videoType && video.videoType !== 'episode' && video.parentEpisodeId) {
      try {
        const parentRef = db
          .collection('podcasts')
          .doc(podcastId)
          .collection('videos')
          .doc(video.parentEpisodeId)
        const parentSnap = await parentRef.get()
        if (parentSnap.exists) {
          const parentData = parentSnap.data() as { guests?: Video['guests'] } | undefined
          const parentGuests = parentData?.guests
          if (parentGuests && parentGuests.length > 0) {
            return { ...video, guests: parentGuests }
          }
        } else {
          log('WARN', 'Parent episode not found when resolving guests view', {
            podcastId,
            videoId,
            parentEpisodeId: video.parentEpisodeId,
          })
        }
      } catch (parentError) {
        // Don't fail the whole read if parent lookup fails — return cut as-is.
        log('WARN', 'Parent episode lookup failed; serving cut guests as-is', {
          podcastId,
          videoId,
          parentEpisodeId: video.parentEpisodeId,
          error: parentError instanceof Error ? parentError.message : 'Unknown error',
        })
      }
    }

    return video
  } catch (error) {
    if (error instanceof ZodError) {
      log('ERROR', 'Video data validation failed (admin)', { podcastId, videoId, issues: error.issues })
    } else {
      log('ERROR', 'Failed to get video (admin)', { podcastId, videoId, error })
    }
    throw error
  }
}

/**
 * Creates a new video document (admin context).
 *
 * Validates input with Zod BEFORE persisting (enforcement rule #2).
 * Uses FieldValue.serverTimestamp() for timestamps (admin SDK).
 * Document ID is the YouTube videoId (natural key).
 *
 * @param data - Video data to create
 * @throws ZodError if input data fails validation
 */
export async function createVideoAdmin(data: VideoCreate): Promise<void> {
  // Validate BEFORE persisting (enforcement rule #2)
  const validated = VideoCreateSchema.parse(data)

  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(validated.podcastId).collection('videos').doc(validated.id)

  try {
    await docRef.set({
      ...validated,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    log('INFO', 'Video created (admin)', { podcastId: validated.podcastId, videoId: validated.id })
  } catch (error) {
    log('ERROR', 'Failed to create video (admin)', {
      podcastId: validated.podcastId,
      videoId: validated.id,
      error,
    })
    throw error
  }
}

/**
 * Updates a video document with field-level merge (admin context).
 *
 * Validates input with Zod BEFORE persisting (enforcement rule #2).
 * Uses update() for field-level updates (enforcement rule #4).
 * Uses FieldValue.serverTimestamp() for updatedAt (enforcement rule #12).
 *
 * AUTO-DRAFT: If the video status is 'new' and we're updating any field
 * (except explicitly setting status), the status is automatically changed
 * to 'draft'. This reflects that the video has been modified by the platform.
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param videoId - The video document ID
 * @param data - Partial video data to update
 * @throws ZodError if input data fails validation
 */
export async function updateVideoAdmin(
  podcastId: string,
  videoId: string,
  data: VideoUpdate
): Promise<void> {
  // Validate BEFORE persisting (enforcement rule #2)
  const validated = VideoUpdateSchema.parse(data)

  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(podcastId).collection('videos').doc(videoId)

  try {
    let updateData: Record<string, unknown> = { ...validated }
    const needsEmbeddingRegen = 'title' in validated || 'description' in validated

    // Read current doc if needed (for auto-draft check or embedding regeneration)
    let currentData: Record<string, unknown> | undefined
    if (!('status' in validated) || needsEmbeddingRegen) {
      const docSnap = await docRef.get()
      currentData = docSnap.data() as Record<string, unknown> | undefined
    }

    // AUTO-DRAFT: If not explicitly setting status, transition from 'new' to 'draft'
    if (!('status' in validated) && currentData?.status === 'new') {
      updateData.status = 'draft'
      log('INFO', 'Auto-transitioning video status from new to draft', { podcastId, videoId })
    }

    await docRef.update({
      ...updateData,
      updatedAt: FieldValue.serverTimestamp(),
    })

    log('INFO', 'Video updated (admin)', { podcastId, videoId, fields: Object.keys(validated) })

    // Re-embed if title/description changed (best-effort, Epic 17.5)
    if (needsEmbeddingRegen && currentData) {
      const title = (validated.title ?? currentData.title ?? '') as string
      const description = (validated.description ?? currentData.description ?? '') as string
      try {
        await embedVideo(podcastId, videoId, title, description)
      } catch (embedError) {
        log('WARN', 'Failed to regenerate embedding after update', {
          podcastId,
          videoId,
          error: embedError instanceof Error ? embedError.message : String(embedError),
        })
      }
    }
  } catch (error) {
    log('ERROR', 'Failed to update video (admin)', { podcastId, videoId, error })
    throw error
  }
}

/**
 * Soft deletes a video by setting deleted flag to true (admin context).
 *
 * Does NOT physically delete the document (soft delete pattern).
 * Uses update() for field-level updates (enforcement rule #4).
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param videoId - The video document ID
 */
export async function softDeleteVideoAdmin(
  podcastId: string,
  videoId: string
): Promise<void> {
  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(podcastId).collection('videos').doc(videoId)

  try {
    await docRef.update({
      deleted: true,
      updatedAt: FieldValue.serverTimestamp(),
    })

    log('INFO', 'Video soft deleted (admin)', { podcastId, videoId })
  } catch (error) {
    log('ERROR', 'Failed to soft delete video (admin)', { podcastId, videoId, error })
    throw error
  }
}

/**
 * Executes batch write operations for videos.
 *
 * Handles creates, updates, and soft deletes in batches.
 * Splits into multiple batches if total operations exceed 500 (Firestore limit).
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param operations - Batch operations to execute
 */
export async function batchWriteVideos(
  podcastId: string,
  operations: BatchWriteOperations
): Promise<void> {
  const { creates, updates, deletes } = operations
  const db = getAdminDb()

  // Calculate total operations
  const totalOps = creates.length + updates.length + deletes.length

  if (totalOps === 0) {
    log('INFO', 'Batch write with no operations, skipping', { podcastId })
    return
  }

  log('INFO', 'Starting batch write', {
    podcastId,
    creates: creates.length,
    updates: updates.length,
    deletes: deletes.length,
    totalOps,
  })

  // Collect all operations
  const allOperations: Array<{
    type: 'create' | 'update' | 'delete'
    videoId: string
    data?: VideoCreate | VideoUpdate
  }> = []

  // Add creates
  for (const createData of creates) {
    // Validate each create (enforcement rule #2)
    VideoCreateSchema.parse(createData)
    allOperations.push({ type: 'create', videoId: createData.id, data: createData })
  }

  // Add updates
  for (const { id, data } of updates) {
    // Validate each update (enforcement rule #2)
    VideoUpdateSchema.parse(data)
    allOperations.push({ type: 'update', videoId: id, data })
  }

  // Add deletes
  for (const videoId of deletes) {
    allOperations.push({ type: 'delete', videoId })
  }

  // Process in batches of MAX_BATCH_SIZE
  const batches: Array<typeof allOperations> = []
  for (let i = 0; i < allOperations.length; i += MAX_BATCH_SIZE) {
    batches.push(allOperations.slice(i, i + MAX_BATCH_SIZE))
  }

  log('INFO', 'Batch write split into batches', { podcastId, batchCount: batches.length })

  // Execute each batch
  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const batchOps = batches[batchIndex]
    const batch = db.batch()
    const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

    for (const op of batchOps) {
      const docRef = videosRef.doc(op.videoId)

      if (op.type === 'create' && op.data) {
        batch.set(docRef, {
          ...op.data,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        })
      } else if (op.type === 'update' && op.data) {
        batch.update(docRef, {
          ...op.data,
          updatedAt: FieldValue.serverTimestamp(),
        })
      } else if (op.type === 'delete') {
        batch.update(docRef, {
          deleted: true,
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
    }

    await batch.commit()
    log('INFO', 'Batch committed', { podcastId, batchIndex: batchIndex + 1, opsCount: batchOps.length })
  }

  log('INFO', 'Batch write completed', { podcastId, totalOps })
}

/**
 * Updates the embedding vector for a video document.
 *
 * Uses update() with explicit fields (enforcement rule #4).
 * Sets summaryVector as Firestore Vector nativo and hasEmbedding flag.
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param videoId - The video document ID
 * @param vector - The embedding vector (768 dimensions)
 */
export async function updateVideoEmbedding(
  podcastId: string,
  videoId: string,
  vector: number[]
): Promise<void> {
  const db = getAdminDb()
  const docRef = db.collection('podcasts').doc(podcastId).collection('videos').doc(videoId)

  try {
    await docRef.update({
      summaryVector: FieldValue.vector(vector),
      hasEmbedding: true,
      updatedAt: FieldValue.serverTimestamp(),
    })

    log('INFO', 'Video embedding updated', { podcastId, videoId, dimensions: vector.length })
  } catch (error) {
    log('ERROR', 'Failed to update video embedding', { podcastId, videoId, error })
    throw error
  }
}

/**
 * Finds episodes similar to a query vector using Firestore vector search.
 *
 * Uses findNearest with COSINE distance on the summaryVector field.
 * Filters by videoType == 'episode' and hasEmbedding == true.
 * Requires a composite vector index on the videos collection.
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param queryVector - The embedding vector to search against (768 dimensions)
 * @param limit - Maximum number of results (default: 5)
 * @returns Array of similar episodes as VideoSummary, ordered by relevance
 */
export async function findSimilarEpisodes(
  podcastId: string,
  queryVector: number[],
  limit: number = 5
): Promise<VideoSummary[]> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  try {
    const query = videosRef
      .where('videoType', '==', 'episode')
      .where('hasEmbedding', '==', true)

    const vectorQuery = query.findNearest(
      'summaryVector',
      FieldValue.vector(queryVector),
      { limit, distanceMeasure: 'COSINE' }
    )

    const snapshot = await vectorQuery.get()

    if (snapshot.empty) {
      log('INFO', 'No similar episodes found', { podcastId, queryVectorLength: queryVector.length })
      return []
    }

    const episodes: VideoSummary[] = []

    for (const docSnap of snapshot.docs) {
      const rawData = docSnap.data()
      const parsed = VideoSummarySchema.safeParse({
        ...rawData,
        id: docSnap.id,
        title: rawData.title ?? 'Sem título',
      })
      if (parsed.success) {
        episodes.push(parsed.data)
      } else {
        log('WARN', 'Skipping invalid video in similarity results', {
          videoId: docSnap.id,
          errors: parsed.error.issues,
        })
      }
    }

    log('INFO', 'Similar episodes found', {
      podcastId,
      queryVectorLength: queryVector.length,
      resultsCount: episodes.length,
    })

    return episodes
  } catch (error) {
    log('ERROR', 'Failed to find similar episodes', { podcastId, error })
    throw error
  }
}

/**
 * Searches episodes by title substring (case-insensitive).
 *
 * Fetches all episodes and filters in memory since the collection
 * is small enough (~hundreds of episodes). Returns VideoSummary
 * objects sorted by publishedAt descending.
 *
 * @param podcastId - The podcast document ID
 * @param query - Search term to match against episode titles
 * @param limit - Maximum results to return (default 10)
 * @returns Array of matching episode summaries
 */
export async function searchEpisodesByTitle(
  podcastId: string,
  query: string,
  limit: number = 10
): Promise<VideoSummary[]> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  try {
    // Select only fields needed for EpisodeCard display — avoids fetching
    // heavy fields like summaryVector (768 floats) and transcriptions
    const snapshot = await videosRef
      .where('videoType', '==', 'episode')
      .select(
        'title', 'description', 'duration', 'status', 'videoType',
        'guests', 'thumbnails', 'storageThumbnailUrl', 'publishedAt', 'effectivePublishedAt'
      )
      .get()

    if (snapshot.empty) {
      return []
    }

    const queryLower = query.toLowerCase()
    const matches: Array<VideoSummary & { _publishedAt: Date }> = []

    for (const docSnap of snapshot.docs) {
      const rawData = docSnap.data()
      const title = (rawData.title as string) ?? ''

      if (!title.toLowerCase().includes(queryLower)) continue

      matches.push({
        id: docSnap.id,
        title: title || 'Sem título',
        description: rawData.description as string | undefined,
        duration: (rawData.duration as number) ?? 0,
        status: rawData.status as VideoSummary['status'],
        videoType: rawData.videoType as VideoSummary['videoType'],
        guests: rawData.guests as VideoSummary['guests'],
        thumbnails: rawData.thumbnails as VideoSummary['thumbnails'],
        storageThumbnailUrl: rawData.storageThumbnailUrl as string | undefined,
        _publishedAt: videoSortDate(rawData),
      })
    }

    matches.sort((a, b) => b._publishedAt.getTime() - a._publishedAt.getTime())

    const result: VideoSummary[] = matches.slice(0, limit).map(({ _publishedAt, ...ep }) => ep)

    log('INFO', 'Episodes searched by title', {
      podcastId,
      query,
      matchCount: result.length,
    })

    return result
  } catch (error) {
    log('ERROR', 'Failed to search episodes by title', { podcastId, query, error })
    throw error
  }
}

/**
 * Gets all existing video IDs for a podcast (optimized query).
 *
 * Uses .select() to return only document IDs without fetching data.
 * Returns a Set for O(1) lookup performance in delta sync.
 *
 * @param podcastId - The podcast document ID
 * @returns Set of existing video IDs
 */
export async function getExistingVideoIds(podcastId: string): Promise<Set<string>> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  const snapshot = await videosRef.select().get() // Apenas IDs, sem dados

  const ids = new Set(snapshot.docs.map((doc) => doc.id))

  log('INFO', 'Existing video IDs loaded for delta sync', {
    podcastId,
    count: ids.size,
  })

  return ids
}

/**
 * Gets episodes for cut/reel parent selection.
 *
 * Returns ALL episodes (videoType = 'episode') sorted by publishedAt desc.
 * If an episode doesn't have theme/guests, the inheritance will fail silently.
 * Used in Phase 0 (Parent Selection) for cut/reel videos.
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param limit - Maximum number of episodes to return (default: no limit)
 * @returns Array of video summaries for episodes, sorted by publishedAt desc
 */
export async function getEpisodesWithContext(
  podcastId: string,
  limit?: number
): Promise<VideoSummary[]> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  try {
    // Query all episodes - no filter by theme
    // If episode doesn't have theme/guests, inheritance fails silently
    const snapshot = await videosRef
      .where('videoType', '==', 'episode')
      .get()

    if (snapshot.empty) {
      return []
    }

    const episodes: Array<VideoSummary & { _publishedAt: Date }> = []

    for (const docSnap of snapshot.docs) {
      const rawData = docSnap.data()

      // Avulso não tem pai NEM filhos (adendo do Epic 25): um avulso
      // reclassificado como episódio nunca aparece como pai possível.
      if (rawData.standalone === true) continue

      // Parse publishedAt safely for sorting
      const publishedAtDate = videoSortDate(rawData)

      episodes.push({
        id: docSnap.id,
        title: rawData.title ?? 'Sem título',
        thumbnails: rawData.thumbnails,
        storageThumbnailUrl: rawData.storageThumbnailUrl, // Base64 cached thumbnail
        duration: rawData.duration ?? 0,
        status: rawData.status ?? 'new',
        videoType: 'episode',
        transcriptionSRT: rawData.transcriptionSRT,
        transcriptionTXT: rawData.transcriptionTXT,
        // Include context fields for preview (may be undefined)
        theme: rawData.theme,
        guests: rawData.guests,
        // Include original publishedAt (preserving Firestore type)
        publishedAt: rawData.publishedAt,
        // Internal field for sorting
        _publishedAt: publishedAtDate,
      })
    }

    // Sort by publishedAt desc (most recent first)
    episodes.sort((a, b) => b._publishedAt.getTime() - a._publishedAt.getTime())

    // Apply limit if specified and remove internal _publishedAt field
    const sliced = limit ? episodes.slice(0, limit) : episodes
    const result: VideoSummary[] = sliced.map(({ _publishedAt, ...episode }) => episode)

    log('INFO', 'Episodes fetched for parent selection', {
      podcastId,
      count: result.length,
      limit,
    })

    return result
  } catch (error) {
    log('ERROR', 'Failed to get episodes for parent selection', { podcastId, error })
    throw error
  }
}

/**
 * Gets all child videos (cuts and reels) for a given parent episode.
 *
 * Queries by parentEpisodeId field. Validates each document with VideoSchema,
 * skipping invalid documents.
 *
 * Path: podcasts/{podcastId}/videos where parentEpisodeId == parentEpisodeId
 *
 * @param podcastId - The podcast document ID (enforcement rule #8)
 * @param parentEpisodeId - The parent episode video ID
 * @returns Array of validated child video documents
 */
export async function getChildVideos(
  podcastId: string,
  parentEpisodeId: string
): Promise<Video[]> {
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  const snapshot = await videosRef.where('parentEpisodeId', '==', parentEpisodeId).get()

  if (snapshot.empty) {
    log('INFO', 'No child videos found for episode', { podcastId, parentEpisodeId })
    return []
  }

  const videos: Video[] = []

  for (const docSnap of snapshot.docs) {
    const rawData = docSnap.data()
    const data = { id: docSnap.id, ...rawData } as Record<string, unknown>

    const parsed = VideoSchema.safeParse(data)
    if (parsed.success) {
      videos.push(parsed.data)
    } else {
      log('WARN', 'Child video validation failed, skipping', {
        podcastId,
        parentEpisodeId,
        videoId: docSnap.id,
        issues: parsed.error.issues,
      })
    }
  }

  log('INFO', 'Child videos fetched', {
    podcastId,
    parentEpisodeId,
    count: videos.length,
  })

  return videos
}
