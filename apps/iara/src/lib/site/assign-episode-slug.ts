/**
 * Gravação do slug do episódio no envio ao YouTube (Story 33.25, parte da IAra).
 *
 * Decisões do Wellington de 28/11: a IAra é a dona dos dados do vídeo e grava o
 * `slug`; o site só lê. Enquanto o episódio não está público, cada envio regrava
 * o slug com o título atual; depois de público (e com slug gravado), nunca muda.
 *
 * Escreve SÓ o campo `slug` (sem `updatedAt` nem qualquer outro campo).
 */
import { getAdminDb } from '@/lib/firebase/admin'
import { log } from '@/lib/logger'
import type { Video } from '@/types/video'

import { episodeSlugFromTitle } from './episode-slug'

export type EpisodeSlugVideo = Pick<Video, 'id' | 'title' | 'videoType' | 'youtubePrivacyStatus' | 'slug'>

export type AssignEpisodeSlugResult =
  | { written: true; slug: string }
  | { written: false; reason: 'not-episode' }
  | { written: false; reason: 'public-locked'; slug: string }
  | { written: false; reason: 'empty-slug' }

/** Teto de sufixos tentados em colisão; passar disso indica dado anômalo. */
const MAX_SUFFIX = 1000

export async function assignEpisodeSlug(
  podcastId: string,
  video: EpisodeSlugVideo
): Promise<AssignEpisodeSlugResult> {
  if (video.videoType !== 'episode') {
    return { written: false, reason: 'not-episode' }
  }

  if (video.youtubePrivacyStatus === 'public' && video.slug) {
    return { written: false, reason: 'public-locked', slug: video.slug }
  }

  const base = episodeSlugFromTitle(video.title ?? '')
  if (!base) {
    log('WARN', 'Episode slug is empty; not written', { podcastId, videoId: video.id, title: video.title })
    return { written: false, reason: 'empty-slug' }
  }

  const videosRef = getAdminDb().collection('podcasts').doc(podcastId).collection('videos')

  const takenByOther = async (candidate: string): Promise<boolean> => {
    const snap = await videosRef.where('slug', '==', candidate).select().get()
    return snap.docs.some((doc) => doc.id !== video.id)
  }

  let slug = base
  let suffix = 1
  while (await takenByOther(slug)) {
    suffix += 1
    if (suffix > MAX_SUFFIX) {
      throw new Error(`Episode slug collision limit reached for "${base}"`)
    }
    slug = `${base}-${suffix}`
  }

  await videosRef.doc(video.id).update({ slug })

  log('INFO', 'Episode slug written', {
    podcastId,
    videoId: video.id,
    slug,
    previousSlug: video.slug ?? null,
    collisionSuffix: suffix > 1 ? suffix : null,
  })

  return { written: true, slug }
}
