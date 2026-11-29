'use client'

import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Globe } from 'lucide-react'

import { VideoListPanel } from '@/components/videos/video-list-panel'
import { useVideos } from '@/hooks/use-videos'
import type { VideoSummary } from '@/types/video'

import { SiteWorkPanel } from './site-work-panel'

/** Confirmação ao trocar de episódio com alteração não gravada (story 33.5). */
export const UNSAVED_CHANGES_CONFIRM =
  'Há alterações no texto do site que ainda não foram salvas. Sair deste episódio e descartá-las?'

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
  const isDirtyRef = useRef(false)
  const flushRef = useRef<(() => Promise<void>) | undefined>(undefined)
  const handleDirtyChange = useCallback((dirty: boolean, flush?: () => Promise<void>) => {
    isDirtyRef.current = dirty
    flushRef.current = flush
  }, [])

  const buildUrl = useCallback((selected: string | null, reviewed: boolean) => {
    const params = new URLSearchParams({ view: 'site' })
    if (selected) params.set('selected', selected)
    if (reviewed) params.set(SHOW_REVIEWED_PARAM, '1')
    return `${pathname}?${params}`
  }, [pathname])

  const handleVideoSelect = useCallback(async (videoId: string) => {
    if (videoId === selectedVideoId) return
    if (isDirtyRef.current) {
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
      if (!saved && !window.confirm(UNSAVED_CHANGES_CONFIRM)) return
    }
    isDirtyRef.current = false
    flushRef.current = undefined
    router.push(buildUrl(videoId, showReviewed))
  }, [router, buildUrl, showReviewed, selectedVideoId])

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
