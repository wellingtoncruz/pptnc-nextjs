'use client'

import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { useCallback, useMemo } from 'react'
import { Globe } from 'lucide-react'

import { VideoListPanel } from '@/components/videos/video-list-panel'
import { useVideos } from '@/hooks/use-videos'

import { SiteWorkPanel } from './site-work-panel'

/** Parâmetro da URL que guarda a chave "Mostrar revisados" (decisão 3 do wireframe). */
export const SHOW_REVIEWED_PARAM = 'showReviewed'

/**
 * Aba Site (Epic 33, story 33.4): a fila do texto do site.
 *
 * Só episódios, do mais novo para o mais antigo (ordem da API). Com a chave
 * "Mostrar revisados" desligada (padrão), a lista traz só Novo e Rascunho,
 * filtrados no servidor antes da paginação. Seleção e chave ficam na URL.
 */
export function SiteLayout() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()

  const selectedVideoId = searchParams.get('selected')
  const showReviewed = searchParams.get(SHOW_REVIEWED_PARAM) === '1'

  const { videos, isLoading, error, refresh, page, totalPages, setPage } = useVideos({
    statusFilter: 'all',
    typeFilter: 'episode',
    sitePending: !showReviewed,
  })

  const selectedVideo = useMemo(() => {
    if (!selectedVideoId) return null
    return videos.find(v => v.id === selectedVideoId) ?? null
  }, [selectedVideoId, videos])

  const buildUrl = useCallback((selected: string | null, reviewed: boolean) => {
    const params = new URLSearchParams({ view: 'site' })
    if (selected) params.set('selected', selected)
    if (reviewed) params.set(SHOW_REVIEWED_PARAM, '1')
    return `${pathname}?${params}`
  }, [pathname])

  const handleVideoSelect = useCallback((videoId: string) => {
    router.push(buildUrl(videoId, showReviewed))
  }, [router, buildUrl, showReviewed])

  const handleShowReviewedChange = useCallback((show: boolean) => {
    router.push(buildUrl(selectedVideoId, show))
  }, [router, buildUrl, selectedVideoId])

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
        />
      </div>

      {/* Área de trabalho */}
      <div className="flex-1 overflow-hidden">
        {selectedVideoId && selectedVideo ? (
          <SiteWorkPanel key={selectedVideoId} videoId={selectedVideoId} video={selectedVideo} onGenerated={refresh} />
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
