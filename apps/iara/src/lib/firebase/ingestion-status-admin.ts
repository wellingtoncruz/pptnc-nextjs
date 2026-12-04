/**
 * Resultado da última rodada do job de notícias (inbox-processor).
 *
 * O job grava em `podcasts/{id}/ingestion_status/inbox` no fim de cada rodada.
 * A IAra só lê. Um podcast sem o job não tem o documento.
 */

import { z } from 'zod'

import { log } from '@/lib/logger'

import { getAdminDb } from './admin'
import { PODCAST_ID } from './config'

const TimestampLike = z
  .custom<{ toDate(): Date }>((v) => !!v && typeof v === 'object' && 'toDate' in v)
  .transform((v) => v.toDate().toISOString())

const InboxStatusSchema = z.object({
  lastRunAt: TimestampLike.optional().catch(undefined),
  lastRunOk: z.boolean().optional().catch(undefined),
  lastRunError: z.string().nullable().optional().catch(undefined),
  newsletterMissing: z.boolean().optional().catch(undefined),
  lastNewsletterAt: TimestampLike.optional().catch(undefined),
})

/** Datas em texto ISO, prontas para ir ao navegador. */
export type InboxStatus = z.infer<typeof InboxStatusSchema>

/** `null` quando o documento não existe ou não pôde ser lido. */
export async function readInboxStatus(): Promise<InboxStatus | null> {
  try {
    const snapshot = await getAdminDb()
      .collection('podcasts')
      .doc(PODCAST_ID)
      .collection('ingestion_status')
      .doc('inbox')
      .get()
    if (!snapshot.exists) return null
    return InboxStatusSchema.parse(snapshot.data() ?? {})
  } catch (error) {
    log('WARN', 'Inbox status unreadable', {
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return null
  }
}
