'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { log } from '@/lib/logger'
import type { SitePackageStatus } from '@/types/site-package'

/** Introdução do tema como a API devolve (datas em ISO). */
export interface SiteTopicIntroView {
  status: SitePackageStatus
  text: string
  generatedAt: string
  reviewedAt?: string
}

/** Tema da aba Site (`GET /api/site/topics`). `siteIntro` null = Novo. */
export interface SiteTopicView {
  id: string
  name: string
  episodeCount: number
  siteIntro: SiteTopicIntroView | null
  /**
   * Estado cru gravado (null/ausente = sem introdução). Com `siteIntro` null e
   * estado preenchido, a introdução gravada é ilegível: não é Nova.
   */
  siteIntroStatus?: SitePackageStatus | null
}

interface UseSiteTopicsResult {
  topics: SiteTopicView[]
  /** Só na primeira leitura (as releituras não apagam a lista). */
  isLoading: boolean
  error: string | null
  /** Relê a lista. Lança em falha (e deixa o erro em `error`). */
  refresh: () => Promise<void>
  /** Troca a introdução de um tema na lista, sem reler (ex.: resposta do "Salvar revisão"). */
  setTopicIntro: (topicId: string, intro: SiteTopicIntroView) => void
}

/**
 * Lista de temas da aba Site (Epic 33, story 33.10): todos os temas com
 * episódio, numa lista só, na ordem da API (número de episódios, do maior
 * para o menor). Sem Firebase no navegador.
 */
export function useSiteTopics(): UseSiteTopicsResult {
  const [topics, setTopics] = useState<SiteTopicView[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)

  const load = useCallback(async (rethrow: boolean) => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller

    try {
      const response = await fetch('/api/site/topics', { signal: controller.signal })
      if (!response.ok) {
        const body = await response.json().catch(() => ({}))
        throw new Error(body?.error?.message || 'Falha ao carregar os temas')
      }
      const { data } = (await response.json()) as { data: { topics: SiteTopicView[] } }
      if (controller.signal.aborted) return
      setTopics(data.topics)
      setError(null)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      if (controller.signal.aborted) return
      log('ERROR', 'Failed to load site topics', { error: err })
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
      if (rethrow) throw err
    } finally {
      if (!controller.signal.aborted) setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    load(false)
    return () => controllerRef.current?.abort()
  }, [load])

  const refresh = useCallback(() => load(true), [load])

  const setTopicIntro = useCallback((topicId: string, intro: SiteTopicIntroView) => {
    setTopics((prev) => prev.map((topic) => (topic.id === topicId ? { ...topic, siteIntro: intro } : topic)))
  }, [])

  return { topics, isLoading, error, refresh, setTopicIntro }
}
