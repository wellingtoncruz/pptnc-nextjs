/**
 * Resultado da última rodada dos jobs de coleta, para o dashboard.
 *
 * - `podcasts/{id}/ingestion_status/inbox`: job de notícias (inbox-processor,
 *   outro repositório). A IAra só lê.
 * - `podcasts/{id}/ingestion_status/mediakit`: coletor do mediakit, que fica
 *   neste app (`jobs/mediakit/collect.ts`) e grava aqui.
 *
 * Um podcast sem o job não tem o documento.
 */

import { FieldValue } from 'firebase-admin/firestore'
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

const MediakitRunStatusSchema = z.object({
  lastRunAt: TimestampLike.optional().catch(undefined),
  lastRunOk: z.boolean().optional().catch(undefined),
  lastRunError: z.string().nullable().optional().catch(undefined),
})

/** Datas em texto ISO, prontas para ir ao navegador. */
export type MediakitRunStatus = z.infer<typeof MediakitRunStatusSchema>

function statusDoc(id: 'inbox' | 'mediakit') {
  return getAdminDb().collection('podcasts').doc(PODCAST_ID).collection('ingestion_status').doc(id)
}

async function readStatus<T>(id: 'inbox' | 'mediakit', schema: z.ZodType<T>): Promise<T | null> {
  try {
    const snapshot = await statusDoc(id).get()
    if (!snapshot.exists) return null
    return schema.parse(snapshot.data() ?? {})
  } catch (error) {
    log('WARN', 'Ingestion status unreadable', {
      id,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return null
  }
}

/** `null` quando o documento não existe ou não pôde ser lido. */
export function readInboxStatus(): Promise<InboxStatus | null> {
  return readStatus('inbox', InboxStatusSchema)
}

/** `null` quando o documento não existe ou não pôde ser lido. */
export function readMediakitRunStatus(): Promise<MediakitRunStatus | null> {
  return readStatus('mediakit', MediakitRunStatusSchema)
}

/** Grava o resultado da rodada do coletor. `error` vazio quando deu certo. */
export async function writeMediakitRunStatus(ok: boolean, error: string | null): Promise<void> {
  await statusDoc('mediakit').set(
    { lastRunAt: FieldValue.serverTimestamp(), lastRunOk: ok, lastRunError: error },
    { merge: true }
  )
}
