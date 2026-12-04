import type { News, NewsSource } from '@/types/news'

/** Todas as fontes; notícia antiga, sem `fontes`, usa a `fonte` única. */
export function getNewsSources(news: Pick<News, 'fonte' | 'fontes'>): NewsSource[] {
  const sources = (news.fontes ?? []).filter((s) => s.nome || s.url)
  return sources.length > 0 ? sources : [news.fonte]
}

/** Nomes das fontes, sem repetir e sem vazios. */
export function getNewsSourceNames(news: Pick<News, 'fonte' | 'fontes'>): string[] {
  return [...new Set(getNewsSources(news).map((s) => s.nome).filter(Boolean))]
}
