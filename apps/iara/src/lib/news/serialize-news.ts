import type { News } from '@/types/news'

/**
 * Converte as datas (Timestamp do Firestore) em texto ISO para a resposta da API.
 * Sem isso, o navegador receberia `{ _seconds, _nanoseconds }`.
 */
export function serializeNews(news: News) {
  return {
    ...news,
    importedAt: news.importedAt.toDate().toISOString(),
    contentUpdatedAt: news.contentUpdatedAt?.toDate().toISOString(),
    socialUpdatedAt: news.socialUpdatedAt?.toDate().toISOString(),
  }
}
