'use client'

import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Globe } from 'lucide-react'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { VideoListPanel } from '@/components/videos/video-list-panel'
import { useVideos } from '@/hooks/use-videos'
import type { VideoSummary } from '@/types/video'

import { SiteTopicsPanel } from './site-topics-panel'
import { SiteWorkPanel } from './site-work-panel'

/** Confirmação ao trocar de episódio com alteração não gravada (story 33.5). */
export const UNSAVED_CHANGES_CONFIRM =
  'Há alterações no texto do site que ainda não foram salvas. Sair deste episódio e descartá-las?'

/** Parâmetro da URL que guarda a chave "Mostrar revisados" (decisão 3 do wireframe). */
export const SHOW_REVIEWED_PARAM = 'showReviewed'

/** Parâmetro da URL da seção da aba (story 33.10): ausente = Episódios. */
export const SECTION_PARAM = 'section'
export const TOPICS_SECTION = 'temas'
/** Parâmetro da URL do tema selecionado (story 33.10). */
export const TOPIC_PARAM = 'topic'

/** Confirmação ao sair de um tema com a introdução editada e não salva (story 33.10). */
export const UNSAVED_TOPIC_CONFIRM =
  'Há alterações na introdução do tema que ainda não foram salvas. Sair e descartá-las?'

type SiteSection = 'episodes' | 'topics'

interface SiteUrlState {
  section: SiteSection
  selected: string | null
  topic: string | null
  showReviewed: boolean
}

/** Alternância "Episódios | Temas" da aba Site (wireframe, telas 1 e 5). */
export function SiteSectionTabs({
  value,
  onChange,
}: {
  value: SiteSection
  onChange: (section: SiteSection) => void
}) {
  return (
    <div data-testid="site-section-tabs" className="shrink-0 overflow-hidden border-b border-border px-2 py-2">
      {/* Manual: a troca só no clique (o foco não troca), para a confirmação de saída aparecer uma vez. */}
      <Tabs value={value} onValueChange={(next) => onChange(next as SiteSection)} activationMode="manual">
        <TabsList className="w-full">
          <TabsTrigger value="episodes" className="flex-1 text-xs">
            Episódios
          </TabsTrigger>
          <TabsTrigger value="topics" className="flex-1 text-xs">
            Temas
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  )
}

/**
 * Aba Site (Epic 33, story 33.4): a fila do texto do site.
 *
 * Só episódios, do mais novo para o mais antigo (ordem da API). Com a chave
 * "Mostrar revisados" desligada (padrão), a lista traz só Novo e Rascunho,
 * filtrados no servidor antes da paginação. Seleção e chave ficam na URL.
 *
 * Story 33.10: seção "Temas" (`?section=temas`, tema em `?topic=`), com a
 * mesma chave "Mostrar revisados".
 */
export function SiteLayout() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  const section: SiteSection = searchParams.get(SECTION_PARAM) === TOPICS_SECTION ? 'topics' : 'episodes'
  const selectedVideoId = searchParams.get('selected')
  const selectedTopicId = searchParams.get(TOPIC_PARAM)
  const showReviewed = searchParams.get(SHOW_REVIEWED_PARAM) === '1'
  const isTopics = section === 'topics'

  const { videos, isLoading, error, refresh, page, totalPages, setPage } = useVideos({
    statusFilter: 'all',
    typeFilter: 'episode',
    sitePending: !showReviewed,
  })

  const listedVideo = useMemo(() => {
    if (!selectedVideoId) return null
    return videos.find(v => v.id === selectedVideoId) ?? null
  }, [selectedVideoId, videos])

  // Story 33.5: com "Mostrar revisados" desligado, o episódio sai da lista ao
  // ser salvo como Revisado. A área de trabalho continua nele (com o "Site
  // atualizado" ou o erro do aviso à vista) até o produtor escolher outro.
  const [lastSelected, setLastSelected] = useState<VideoSummary | null>(null)
  if (listedVideo && listedVideo !== lastSelected) {
    setLastSelected(listedVideo)
  }
  const selectedVideo = listedVideo ?? (lastSelected?.id === selectedVideoId ? lastSelected : null)

  // Alteração não gravada no editor. Rascunho válido: grava (flush) e troca
  // sem perguntar. Rascunho inválido ou Revisado: pede confirmação.
  // Na seção Temas não há guarda automática: a saída sempre pede confirmação.
  const isDirtyRef = useRef(false)
  const flushRef = useRef<(() => Promise<void>) | undefined>(undefined)
  const handleDirtyChange = useCallback((dirty: boolean, flush?: () => Promise<void>) => {
    isDirtyRef.current = dirty
    flushRef.current = flush
  }, [])

  const confirmLeave = useCallback(async (): Promise<boolean> => {
    if (!isDirtyRef.current) return true
    const flush = flushRef.current
    let saved = false
    if (flush) {
      try {
        await flush()
        saved = true
      } catch {
        // Guarda falhou: cai na confirmação de descarte.
      }
    }
    if (!saved && !window.confirm(isTopics ? UNSAVED_TOPIC_CONFIRM : UNSAVED_CHANGES_CONFIRM)) return false
    isDirtyRef.current = false
    flushRef.current = undefined
    return true
  }, [isTopics])

  const current: SiteUrlState = useMemo(
    () => ({ section, selected: selectedVideoId, topic: selectedTopicId, showReviewed }),
    [section, selectedVideoId, selectedTopicId, showReviewed]
  )

  const buildUrl = useCallback((next: Partial<SiteUrlState>) => {
    const state = { ...current, ...next }
    const params = new URLSearchParams({ view: 'site' })
    if (state.section === 'topics') params.set(SECTION_PARAM, TOPICS_SECTION)
    if (state.selected) params.set('selected', state.selected)
    if (state.topic) params.set(TOPIC_PARAM, state.topic)
    if (state.showReviewed) params.set(SHOW_REVIEWED_PARAM, '1')
    return `${pathname}?${params}`
  }, [pathname, current])

  const handleVideoSelect = useCallback(async (videoId: string) => {
    if (videoId === selectedVideoId) return
    if (!(await confirmLeave())) return
    router.push(buildUrl({ selected: videoId }))
  }, [router, buildUrl, selectedVideoId, confirmLeave])

  const handleTopicSelect = useCallback(async (topicId: string) => {
    if (topicId === selectedTopicId) return
    if (!(await confirmLeave())) return
    router.push(buildUrl({ topic: topicId }))
  }, [router, buildUrl, selectedTopicId, confirmLeave])

  const handleSectionChange = useCallback(async (next: SiteSection) => {
    if (next === section) return
    if (!(await confirmLeave())) return
    router.push(buildUrl({ section: next }))
  }, [router, buildUrl, section, confirmLeave])

  const handleShowReviewedChange = useCallback((show: boolean) => {
    router.push(buildUrl({ showReviewed: show }))
  }, [router, buildUrl])

  const sectionTabs = <SiteSectionTabs value={section} onChange={handleSectionChange} />

  if (isTopics) {
    return (
      <div data-testid="site-layout" className="flex h-full">
        <div className="min-w-0 flex-1">
          <SiteTopicsPanel
            selectedTopicId={selectedTopicId}
            onTopicSelect={handleTopicSelect}
            showReviewed={showReviewed}
            onShowReviewedChange={handleShowReviewedChange}
            sectionTabs={sectionTabs}
            onDirtyChange={handleDirtyChange}
          />
        </div>
      </div>
    )
  }

  return (
    <div data-testid="site-layout" className="flex h-full">
      {/* Lista: a fila */}
      <div className="w-[380px] shrink-0 border-r border-border">
        <VideoListPanel
          videos={videos}
          selectedVideoId={selectedVideoId}
          onVideoSelect={handleVideoSelect}
          isLoading={isLoading}
          error={error}
          page={page}
          totalPages={totalPages}
          onPageChange={setPage}
          variant="site"
          showReviewed={showReviewed}
          onShowReviewedChange={handleShowReviewedChange}
          sectionTabs={sectionTabs}
        />
      </div>

      {/* Área de trabalho */}
      <div className="flex-1 overflow-hidden">
        {selectedVideoId && selectedVideo ? (
          <SiteWorkPanel
            key={selectedVideoId}
            videoId={selectedVideoId}
            video={selectedVideo}
            onGenerated={refresh}
            onDirtyChange={handleDirtyChange}
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
            <Globe className="h-12 w-12 opacity-30" />
            <p className="text-sm">Selecione um episódio para gerar o texto do site</p>
          </div>
        )}
      </div>
    </div>
  )
}
