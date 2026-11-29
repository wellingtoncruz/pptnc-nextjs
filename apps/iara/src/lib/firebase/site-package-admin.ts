/**
 * Site Package Admin — pacote do site por episódio (Epic 33, story 33.3).
 *
 * - `getSitePackage()`: lê o campo `sitePackage` do documento do vídeo.
 * - `saveGeneratedSitePackage()`: grava a geração (sobrescreve o pacote inteiro,
 *   volta para `draft`, nova `generatedAt`, remove `reviewedAt`).
 * - `patchSitePackageFields()`: edita campos do conteúdo por caminho com ponto.
 *
 * Nenhuma das funções toca `status` nem `updatedAt` do vídeo.
 *
 * Path: `podcasts/{podcastId}/videos/{videoId}` → campo `sitePackage`
 *
 * @see SitePackageSchema
 */
import { FieldValue } from 'firebase-admin/firestore'

import { log } from '@/lib/logger'
import { SitePackageContentSchema, SitePackageSchema } from '@/lib/schemas/site-package'
import type { SitePackage, SitePackageContent } from '@/types/site-package'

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

/**
 * Grava o resultado de uma geração.
 *
 * Substitui o campo `sitePackage` inteiro (gerar de novo sobrescreve): o pacote
 * fica `draft`, com `generatedAt` do servidor, e o `reviewedAt` anterior some.
 */
export async function saveGeneratedSitePackage(
  videoId: string,
  content: SitePackageContent
): Promise<void> {
  const validated = SitePackageContentSchema.parse(content)

  await getVideoDocRef(videoId).update({
    sitePackage: {
      status: 'draft',
      summary: validated.summary,
      keyPoints: validated.keyPoints,
      guestsText: validated.guestsText,
      generatedAt: FieldValue.serverTimestamp(),
    },
  })

  log('INFO', 'Site package generated and saved', {
    videoId,
    keyPoints: validated.keyPoints.length,
  })
}

/**
 * Edita campos do conteúdo do pacote, por caminho com ponto.
 *
 * Não altera `status`, `generatedAt` nem `reviewedAt` do pacote.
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

  await getVideoDocRef(videoId).update(update)
  log('INFO', 'Site package fields patched', { videoId, fields: Object.keys(update) })
}
