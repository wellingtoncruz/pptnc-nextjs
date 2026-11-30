/**
 * Site Package Admin — pacote do site por episódio (Epic 33, story 33.3).
 *
 * - `getSitePackage()`: lê o campo `sitePackage` do documento do vídeo.
 * - `saveGeneratedSitePackage()`: grava a geração (sobrescreve o pacote inteiro,
 *   volta para `draft`, nova `generatedAt`, remove `reviewedAt`) e devolve o
 *   estado anterior (story 33.5: regerar um Revisado avisa o site).
 * - `saveGeneratedSitePackageIfAbsent()`: grava a geração só se o episódio não
 *   tem pacote (story 33.7, lote do passivo).
 * - `patchSitePackageFields()`: guarda edições de um Rascunho, por caminho com
 *   ponto. Recusa pacote Revisado (story 33.5: alteração do Revisado só chega
 *   ao banco pelo "Salvar revisão").
 * - `markSitePackageReviewed()`: grava o conteúdo editado e passa a Revisado,
 *   com `reviewedAt`, numa escrita só.
 *
 * Nenhuma das funções toca `status` nem `updatedAt` do vídeo.
 *
 * Path: `podcasts/{podcastId}/videos/{videoId}` → campo `sitePackage`
 *
 * @see SitePackageSchema
 */
import { FieldValue } from 'firebase-admin/firestore'

import { log } from '@/lib/logger'
import {
  SitePackageContentSchema,
  SitePackageReviewedContentSchema,
  SitePackageSchema,
} from '@/lib/schemas/site-package'
import type { SitePackage, SitePackageContent, SitePackageStatus } from '@/types/site-package'

import { getVideoDocRef } from './video-doc-ref'

/**
 * Lê o pacote do site de um episódio.
 *
 * Retorna null se o documento não existe, se não há pacote (estado Novo) ou se
 * o dado gravado é inválido.
 */
export async function getSitePackage(videoId: string): Promise<SitePackage | null> {
  const snapshot = await getVideoDocRef(videoId).get()

  if (!snapshot.exists) {
    log('INFO', 'Site package fetched', { videoId, found: false })
    return null
  }

  const raw = snapshot.data()?.sitePackage
  if (!raw) {
    log('INFO', 'Site package fetched', { videoId, found: false })
    return null
  }

  const parsed = SitePackageSchema.safeParse(raw)
  if (!parsed.success) {
    log('WARN', 'Invalid site package skipped', { videoId, issues: parsed.error.issues })
    return null
  }

  log('INFO', 'Site package fetched', { videoId, found: true })
  return parsed.data
}

/** Estado do pacote que impede a operação pedida. */
export class SitePackageStateError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'NOT_DRAFT',
    message: string
  ) {
    super(message)
    this.name = 'SitePackageStateError'
  }
}

function readStatus(raw: unknown): SitePackageStatus | null {
  if (!raw || typeof raw !== 'object') return null
  const status = (raw as { status?: unknown }).status
  return status === 'draft' || status === 'reviewed' ? status : null
}

/**
 * Grava o resultado de uma geração.
 *
 * Substitui o campo `sitePackage` inteiro (gerar de novo sobrescreve): o pacote
 * fica `draft`, com `generatedAt` do servidor, e o `reviewedAt` anterior some.
 *
 * @returns o estado do pacote antes da gravação (`null` = não havia pacote).
 */
export async function saveGeneratedSitePackage(
  videoId: string,
  content: SitePackageContent
): Promise<{ previousStatus: SitePackageStatus | null }> {
  const validated = SitePackageContentSchema.parse(content)
  const ref = getVideoDocRef(videoId)

  const previousStatus = await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    const previous = readStatus(snapshot.data()?.sitePackage)
    tx.update(ref, {
      sitePackage: {
        status: 'draft',
        summary: validated.summary,
        keyPoints: validated.keyPoints,
        guestsText: validated.guestsText,
        generatedAt: FieldValue.serverTimestamp(),
      },
    })
    return previous
  })

  log('INFO', 'Site package generated and saved', {
    videoId,
    keyPoints: validated.keyPoints.length,
    previousStatus,
  })

  return { previousStatus }
}

/**
 * Grava o resultado de uma geração só quando o episódio ainda não tem pacote,
 * em qualquer estado (story 33.7, lote do passivo): nunca sobrescreve.
 *
 * A checagem e a gravação ficam na mesma transação, para que uma geração feita
 * pela tela enquanto o lote roda não seja substituída.
 *
 * @returns `saved: false` quando já havia pacote (nada é gravado).
 */
export async function saveGeneratedSitePackageIfAbsent(
  videoId: string,
  content: SitePackageContent
): Promise<{ saved: boolean }> {
  const validated = SitePackageContentSchema.parse(content)
  const ref = getVideoDocRef(videoId)

  const saved = await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) {
      throw new SitePackageStateError('NOT_FOUND', 'Episódio não encontrado')
    }
    const existing = snapshot.data()?.sitePackage
    if (existing !== undefined && existing !== null) {
      return false
    }
    tx.update(ref, {
      sitePackage: {
        status: 'draft',
        summary: validated.summary,
        keyPoints: validated.keyPoints,
        guestsText: validated.guestsText,
        generatedAt: FieldValue.serverTimestamp(),
      },
    })
    return true
  })

  log(
    'INFO',
    saved ? 'Site package generated and saved (was absent)' : 'Site package not saved: episode already has one',
    { videoId, saved, keyPoints: validated.keyPoints.length }
  )

  return { saved }
}

/**
 * Guarda edições do conteúdo de um Rascunho, por caminho com ponto.
 *
 * Não altera `status`, `generatedAt` nem `reviewedAt` do pacote.
 *
 * @throws SitePackageStateError `NOT_FOUND` sem pacote; `NOT_DRAFT` se o pacote
 *   já está Revisado (a alteração do Revisado só entra pelo "Salvar revisão").
 */
export async function patchSitePackageFields(
  videoId: string,
  fields: Partial<SitePackageContent>
): Promise<void> {
  const validated = SitePackageContentSchema.partial().parse(fields)

  const update: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(validated)) {
    if (value !== undefined) {
      update[`sitePackage.${key}`] = value
    }
  }

  if (Object.keys(update).length === 0) return

  const ref = getVideoDocRef(videoId)
  await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    const status = readStatus(snapshot.data()?.sitePackage)
    if (!status) {
      throw new SitePackageStateError('NOT_FOUND', 'Episódio sem texto do site')
    }
    if (status !== 'draft') {
      throw new SitePackageStateError('NOT_DRAFT', 'O texto já está Revisado: use "Salvar revisão"')
    }
    tx.update(ref, update)
  })

  log('INFO', 'Site package fields patched', { videoId, fields: Object.keys(update) })
}

/**
 * Grava o conteúdo editado e passa o pacote a Revisado, com `reviewedAt` do
 * servidor, numa escrita só: se a gravação falhar, o estado não muda.
 *
 * Mantém `generatedAt`. Vale para Rascunho e para Revisado (nova revisão).
 * Exige pontos com até 160 caracteres (o Rascunho aceita mais; 30/11/2026).
 *
 * @throws SitePackageStateError `NOT_FOUND` sem pacote.
 */
export async function markSitePackageReviewed(
  videoId: string,
  content: SitePackageContent
): Promise<void> {
  const validated = SitePackageReviewedContentSchema.parse(content)
  const ref = getVideoDocRef(videoId)

  await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!readStatus(snapshot.data()?.sitePackage)) {
      throw new SitePackageStateError('NOT_FOUND', 'Episódio sem texto do site')
    }
    tx.update(ref, {
      'sitePackage.summary': validated.summary,
      'sitePackage.keyPoints': validated.keyPoints,
      'sitePackage.guestsText': validated.guestsText,
      'sitePackage.status': 'reviewed',
      'sitePackage.reviewedAt': FieldValue.serverTimestamp(),
    })
  })

  log('INFO', 'Site package reviewed', { videoId, keyPoints: validated.keyPoints.length })
}
