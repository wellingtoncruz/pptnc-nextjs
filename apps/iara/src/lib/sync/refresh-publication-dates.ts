/**
 * Data efetiva de publicação, atualizada no sync (out/2026).
 *
 * O sync delta só CRIA vídeos: `publishedAt` e `youtubePrivacyStatus` ficam
 * congelados no dia em que o vídeo entrou. Um vídeo agendado depois disso — ou
 * publicado dias depois do upload — seguia ordenado pela data do upload.
 * Medido em PROD (10/10/2026): 4 agendados fora de posição e 333 vídeos com a
 * data gravada de 1 a 30 dias mais antiga que a real.
 *
 * Decisão do Wellington (2026-10-10): exceção restrita à regra "sync nunca
 * modifica vídeo existente". A cada sync, os vídeos que o banco ainda dá como
 * não públicos são relidos pelo ID e têm atualizados SÓ `effectivePublishedAt`
 * e `youtubePrivacyStatus`. O `status` da IAra e o `publishedAt` (lido pelo
 * site público) não são tocados. Vídeo que vira público sai do conjunto.
 *
 * Vídeo que o YouTube não devolve fica como está: ausência não é mudança (a
 * conta de quem sincroniza pode não enxergar os privados do canal).
 *
 * Story 33.31 (nov/2026): o site marca o vídeo como público na abertura para
 * membros e grava `scheduledPublishAt`; dali em diante ele sai do conjunto acima
 * e a data de publicação ficava sendo a do envio. Por isso, também são relidos
 * os vídeos com agendamento no passado e data de publicação
 * (`effectivePublishedAt`, senão `publishedAt`) ANTERIOR a ele. Deles só se
 * grava `effectivePublishedAt` = `snippet.publishedAt` da API, e só quando
 * difere da gravada. Publicação igual ou posterior ao agendamento = já
 * atualizado, não é relido de novo.
 */
import { FieldValue, Timestamp } from 'firebase-admin/firestore'

import { getAdminDb } from '@/lib/firebase/admin'
import { log } from '@/lib/logger'
import type { YouTubeVideoDataFromAPI } from '@/lib/youtube/client'

const BATCH_SIZE = 400

export interface DatesRefreshResult {
  /**
   * Vídeos relidos do YouTube: os não públicos no banco e os com agendamento no
   * passado e data de publicação anterior a ele (33.31).
   */
  checked: number
  updated: number
  /**
   * Dos atualizados, quantos mudaram de posição na lista: a data de ordenação
   * (`effectivePublishedAt`, senão `publishedAt`) era outra. Mudança só de
   * privacidade não conta. É o número que a janela do sync mostra.
   */
  datesChanged: number
  /**
   * Algo falhou; o resto do sync seguiu. Se falhou a releitura, as datas ficaram
   * como estavam. Também marca falha parcial: se só a consulta por agendamento
   * (33.31) falhou, os não públicos podem ter sido atualizados normalmente.
   */
  failed?: boolean
}

/** Agendamento do YouTube, se houver; senão, a data real de publicação. */
export function effectivePublishedAt(video: Pick<YouTubeVideoDataFromAPI, 'publishedAt' | 'publishAt'>): Date {
  const scheduled = video.publishAt ? new Date(video.publishAt) : null
  if (scheduled && !Number.isNaN(scheduled.getTime())) return scheduled
  return new Date(video.publishedAt)
}

/** Agendamento no passado e data de publicação gravada anterior a ele (33.31). */
function isPendingScheduled(data: Record<string, unknown>): boolean {
  const scheduled = toMillis(data.scheduledPublishAt)
  const published = toMillis(data.effectivePublishedAt) ?? toMillis(data.publishedAt)
  return scheduled !== null && published !== null && published < scheduled
}

function toMillis(value: unknown): number | null {
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as Timestamp).toMillis === 'function') {
    return (value as Timestamp).toMillis()
  }
  return null
}

export async function refreshPublicationDates(params: {
  podcastId: string
  youtube: { getVideoDetailsBatch(videoIds: string[]): Promise<YouTubeVideoDataFromAPI[]> }
}): Promise<DatesRefreshResult> {
  const { podcastId, youtube } = params
  const db = getAdminDb()
  const videosRef = db.collection('podcasts').doc(podcastId).collection('videos')

  let checked = 0
  let updated = 0
  let datesChanged = 0
  let failed = false
  try {
    const snapshot = await videosRef
      .where('youtubePrivacyStatus', 'in', ['private', 'unlisted'])
      .select('youtubePrivacyStatus', 'effectivePublishedAt', 'publishedAt')
      .get()
    const stored = new Map(snapshot.docs.map((doc) => [doc.id, doc.data()]))

    // 33.31: a consulta devolve todos os vídeos que já tiveram agendamento
    // gravado; o filtro em memória restringe aos pendentes (em geral um).
    // Campo único em desigualdade: não exige índice composto.
    const scheduled = new Map<string, Record<string, unknown>>()
    try {
      const scheduledSnapshot = await videosRef
        .where('scheduledPublishAt', '<', Timestamp.now())
        .select('scheduledPublishAt', 'effectivePublishedAt', 'publishedAt')
        .get()
      for (const doc of scheduledSnapshot.docs) {
        const data = doc.data()
        if (!stored.has(doc.id) && isPendingScheduled(data)) scheduled.set(doc.id, data)
      }
    } catch (error) {
      // Sem a consulta nova, o conjunto antigo segue como sempre.
      failed = true
      log('ERROR', 'Failed to query scheduled videos for publication dates', {
        podcastId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
    checked = stored.size + scheduled.size

    // videos.list: 50 IDs por chamada, 1 unidade de quota cada.
    const live = await youtube.getVideoDetailsBatch([...stored.keys(), ...scheduled.keys()])

    let batch = db.batch()
    let batchCount = 0
    const enqueue = async (videoId: string, fields: Record<string, unknown>) => {
      batch.update(videosRef.doc(videoId), fields)
      updated++
      if (++batchCount >= BATCH_SIZE) {
        await batch.commit()
        batch = db.batch()
        batchCount = 0
      }
    }
    for (const ytVideo of live) {
      const pending = scheduled.get(ytVideo.id)
      if (pending) {
        // Só a data de publicação; privacidade, status e agendamento intactos.
        const real = new Date(ytVideo.publishedAt)
        if (Number.isNaN(real.getTime())) continue
        const storedPublished = toMillis(pending.effectivePublishedAt) ?? toMillis(pending.publishedAt)
        // A API ainda informa a data do envio: fica pendente para o sync seguinte.
        if (storedPublished === real.getTime()) continue
        datesChanged++
        await enqueue(ytVideo.id, { effectivePublishedAt: Timestamp.fromDate(real) })
        continue
      }
      const current = stored.get(ytVideo.id)
      if (!current) continue
      const effective = effectivePublishedAt(ytVideo)
      if (Number.isNaN(effective.getTime())) continue
      const storedEffective = toMillis(current.effectivePublishedAt)
      if (current.youtubePrivacyStatus === ytVideo.privacyStatus && storedEffective === effective.getTime()) {
        continue
      }
      // Sem data efetiva gravada, a lista ordenava pelo publishedAt.
      if ((storedEffective ?? toMillis(current.publishedAt)) !== effective.getTime()) datesChanged++
      await enqueue(ytVideo.id, {
        effectivePublishedAt: Timestamp.fromDate(effective),
        youtubePrivacyStatus: ytVideo.privacyStatus,
        visibilityUpdatedAt: FieldValue.serverTimestamp(),
      })
    }
    if (batchCount > 0) await batch.commit()

    log('INFO', 'Publication dates refreshed', {
      podcastId,
      checked,
      scheduledChecked: scheduled.size,
      updated,
      datesChanged,
    })
    return failed ? { checked, updated, datesChanged, failed } : { checked, updated, datesChanged }
  } catch (error) {
    // O que o sync tinha de criar já foi criado; a ordem da lista não justifica derrubá-lo.
    log('ERROR', 'Failed to refresh publication dates', {
      podcastId,
      checked,
      updated,
      datesChanged,
      error: error instanceof Error ? error.message : String(error),
    })
    return { checked, updated, datesChanged, failed: true }
  }
}
