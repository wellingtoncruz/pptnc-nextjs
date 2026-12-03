'use client'

import { Fragment } from 'react'
import { ExternalLink, Search } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { News } from '@/types/news'

interface NewsViewPhaseProps {
  news: News
  onFindEpisodes: () => void
}

/** Todas as fontes; notícia antiga, sem `fontes`, usa a `fonte` única. */
function getSources(news: News) {
  const sources = (news.fontes ?? []).filter((s) => s.nome || s.url)
  return sources.length > 0 ? sources : [news.fonte]
}

export function NewsViewPhase({ news, onFindEpisodes }: NewsViewPhaseProps) {
  const displayDate = news.data
    ? new Date(news.data + 'T00:00:00').toLocaleDateString('pt-BR')
    : ''
  const sources = getSources(news)

  return (
    <div className="flex h-full flex-col" data-testid="news-view-phase">
      <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-6">
        {/* Title and metadata */}
        <div>
          <h2 className="text-xl font-semibold leading-tight">{news.titulo}</h2>
          <div
            className={cn(
              'mt-2 flex items-center gap-3 text-sm text-muted-foreground',
              sources.length > 1 && 'flex-wrap'
            )}
          >
            {displayDate && <span>{displayDate}</span>}
            {sources.map((source, index) => (
              <Fragment key={`${index}-${source.url}`}>
                {(index > 0 || (displayDate && source.nome)) && <span>&middot;</span>}
                {source.url ? (
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:text-foreground transition-colors"
                  >
                    {source.nome || 'Fonte'}
                    <ExternalLink className="size-3" />
                  </a>
                ) : source.nome ? (
                  <span>{source.nome}</span>
                ) : null}
              </Fragment>
            ))}
          </div>
        </div>

        {news.descricao && (
          <div>
            <h3 className="mb-2 text-sm font-medium text-muted-foreground">Descrição</h3>
            <p className="text-sm leading-relaxed whitespace-pre-line">{news.descricao}</p>
          </div>
        )}

        {news.resumo && (
          <div>
            <h3 className="mb-2 text-sm font-medium text-muted-foreground">Resumo</h3>
            <p className="text-sm leading-relaxed whitespace-pre-line">{news.resumo}</p>
          </div>
        )}

        {news.comentarios && (
          <div>
            <h3 className="mb-2 text-sm font-medium text-muted-foreground">Comentários</h3>
            <p className="text-sm leading-relaxed whitespace-pre-line">{news.comentarios}</p>
          </div>
        )}
      </div>

      {/* Action button */}
      <div className="shrink-0 border-t border-border px-6 py-4">
        <Button onClick={onFindEpisodes} className="w-full" data-testid="find-episodes-button">
          <Search className="mr-2 size-4" />
          Procurar episódios que falem do tema
        </Button>
      </div>
    </div>
  )
}
