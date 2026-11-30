'use client'

import { useMemo, type ReactNode } from 'react'
import { AlertCircle, Loader2, Tags } from 'lucide-react'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useSiteTopics, type SiteTopicView } from '@/hooks/use-site-topics'
import { cn } from '@/lib/utils'

import { SitePackageBadge } from './site-package-badge'
import { SiteTopicEditor } from './site-topic-editor'

interface SiteTopicsPanelProps {
  selectedTopicId: string | null
  onTopicSelect: (topicId: string) => void
  /** Chave "Mostrar revisados" (a mesma dos episódios). */
  showReviewed: boolean
  onShowReviewedChange: (show: boolean) => void
  /** Alternância "Episódios | Temas", abaixo do cabeçalho da lista. */
  sectionTabs?: ReactNode
  /** Avisa se o editor tem edição ainda não gravada (com `flush` no Rascunho válido). */
  onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
}

/**
 * Estado do tema na lista: o da introdução lida ou, se ela é ilegível, o
 * estado cru gravado (introdução inválida não aparece como Nova).
 */
function topicStatus(topic: SiteTopicView) {
  return topic.siteIntro?.status ?? topic.siteIntroStatus ?? undefined
}

function episodesLabel(count: number): string {
  return count === 1 ? '1 episódio' : `${count} episódios`
}

/**
 * Seção "Temas" da aba Site (Epic 33, story 33.10; wireframe, tela 5).
 *
 * Lista à esquerda: os temas que têm ao menos um episódio, numa lista só, sem
 * paginação, em ordem de número de episódios (decisão 7); cada linha traz o
 * nome, a quantidade de episódios e o selo do estado. Com "Mostrar revisados"
 * desligado, os Revisados saem da lista. Área de trabalho à direita: a
 * introdução do tema selecionado (`SiteTopicEditor`).
 */
export function SiteTopicsPanel({
  selectedTopicId,
  onTopicSelect,
  showReviewed,
  onShowReviewedChange,
  sectionTabs,
  onDirtyChange,
}: SiteTopicsPanelProps) {
  const { topics, isLoading, error, refresh, setTopicIntro } = useSiteTopics()

  const visibleTopics = useMemo(
    () => (showReviewed ? topics : topics.filter((topic) => topicStatus(topic) !== 'reviewed')),
    [topics, showReviewed]
  )

  // O tema salvo como Revisado sai da lista (chave desligada), mas a área de
  // trabalho continua nele até o produtor escolher outro.
  const selectedTopic = topics.find((topic) => topic.id === selectedTopicId) ?? null

  return (
    <div data-testid="site-topics-panel" className="flex h-full">
      {/* Lista */}
      <div className="flex w-[380px] shrink-0 flex-col overflow-hidden border-r border-border bg-background">
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-4 overflow-hidden">
          <h2 className="min-w-0 truncate text-lg font-semibold">Site</h2>
          <div className="flex shrink-0 items-center gap-2">
            <Switch
              id="show-reviewed-topics"
              checked={showReviewed}
              onCheckedChange={(checked) => onShowReviewedChange(checked)}
              size="sm"
            />
            <Label
              htmlFor="show-reviewed-topics"
              className="cursor-pointer text-xs text-muted-foreground whitespace-nowrap"
            >
              Mostrar revisados
            </Label>
          </div>
        </div>

        {sectionTabs}

        <div className="min-h-0 flex-1 overflow-y-auto p-2 custom-scrollbar">
          {isLoading ? (
            <div data-testid="site-topics-loading" className="flex h-full items-center justify-center">
              <Loader2 className="size-6 animate-spin text-muted-foreground" />
            </div>
          ) : error && topics.length === 0 ? (
            <div data-testid="site-topics-error" className="flex flex-col items-center gap-3 px-4 py-8 text-center">
              <AlertCircle className="size-6 text-destructive" />
              <p className="text-sm text-destructive">{error}</p>
              <button
                type="button"
                className="text-xs text-muted-foreground underline"
                onClick={() => refresh().catch(() => undefined)}
              >
                Tentar novamente
              </button>
            </div>
          ) : visibleTopics.length === 0 ? (
            <p data-testid="site-topics-empty" className="px-4 py-8 text-center text-sm text-muted-foreground">
              {topics.length === 0 ? 'Nenhum tema com episódios.' : 'Todos os temas estão revisados.'}
            </p>
          ) : (
            <div role="listbox" aria-label="Lista de temas" className="flex flex-col gap-1">
              {visibleTopics.map((topic) => (
                <TopicRow
                  key={topic.id}
                  topic={topic}
                  isSelected={topic.id === selectedTopicId}
                  onSelect={onTopicSelect}
                />
              ))}
            </div>
          )}
        </div>

        {!isLoading && topics.length > 0 && (
          <div
            data-testid="site-topics-footer"
            className="shrink-0 border-t border-border px-4 py-2 text-xs text-muted-foreground"
          >
            {visibleTopics.length === 1 ? '1 tema' : `${visibleTopics.length} temas`}
          </div>
        )}
      </div>

      {/* Área de trabalho */}
      <div className="flex-1 overflow-hidden">
        {selectedTopic ? (
          <SiteTopicEditor
            key={selectedTopic.id}
            topic={selectedTopic}
            onRefresh={refresh}
            onIntroSaved={(intro) => setTopicIntro(selectedTopic.id, intro)}
            onDirtyChange={onDirtyChange}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
            <Tags className="h-12 w-12 opacity-30" />
            <p className="text-sm">Selecione um tema para gerar a introdução</p>
          </div>
        )}
      </div>
    </div>
  )
}

function TopicRow({
  topic,
  isSelected,
  onSelect,
}: {
  topic: SiteTopicView
  isSelected: boolean
  onSelect: (topicId: string) => void
}) {
  return (
    <div
      role="option"
      aria-selected={isSelected}
      aria-label={topic.name}
      tabIndex={0}
      onClick={() => onSelect(topic.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(topic.id)
        }
      }}
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-accent',
        'focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        isSelected && 'ring-2 ring-blue-400 bg-accent'
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{topic.name}</span>
        <span className="text-xs text-muted-foreground">{episodesLabel(topic.episodeCount)}</span>
      </div>
      <SitePackageBadge status={topicStatus(topic)} />
    </div>
  )
}
