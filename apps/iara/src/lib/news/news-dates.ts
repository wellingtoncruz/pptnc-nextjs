import type { News } from '@/types/news'

/**
 * Milissegundos de uma data de notícia, ou `null` se ausente ou inválida.
 * Aceita Timestamp (servidor) e texto ISO (o que a API entrega ao navegador).
 */
export function newsDateToMillis(value: unknown): number | null {
  if (typeof value === 'string') {
    const millis = Date.parse(value)
    return Number.isNaN(millis) ? null : millis
  }
  if (value && typeof value === 'object' && 'toDate' in value) {
    return (value as { toDate(): Date }).toDate().getTime()
  }
  return null
}

/**
 * `true` quando a notícia mudou depois do post.
 * Post antigo, sem data gravada, conta como anterior à mudança.
 */
export function isPostOutdated(
  news: Pick<News, 'social' | 'contentUpdatedAt' | 'socialUpdatedAt'>
): boolean {
  if (!news.social) return false
  const contentUpdatedAt = newsDateToMillis(news.contentUpdatedAt)
  if (contentUpdatedAt === null) return false
  const socialUpdatedAt = newsDateToMillis(news.socialUpdatedAt)
  return socialUpdatedAt === null || contentUpdatedAt > socialUpdatedAt
}
