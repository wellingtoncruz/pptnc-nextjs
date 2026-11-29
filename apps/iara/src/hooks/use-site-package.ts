'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { runAsyncJob } from '@/lib/jobs/run-async-job'
import { log } from '@/lib/logger'
import type { SitePackageKeyPoint, SitePackageStatus } from '@/types/site-package'

/** Pacote do site como o `GET /api/videos/{id}/site-package` devolve (datas em ISO). */
export interface SitePackageView {
  status: SitePackageStatus
  summary: string
  keyPoints: SitePackageKeyPoint[]
  guestsText: string
  generatedAt: string
  reviewedAt?: string
}

interface UseSitePackageOptions {
  /** Chamado depois de uma geração bem-sucedida (ex.: recarregar a lista para o selo). */
  onGenerated?: () => void
}

interface UseSitePackageResult {
  /** `null` = episódio sem pacote (Novo). */
  sitePackage: SitePackageView | null
  isLoading: boolean
  isGenerating: boolean
  error: string | null
  /** Qual ação falhou por último (`null` sem erro): define o que "Tentar novamente" faz. */
  failedAction: 'load' | 'generate' | null
  /** Gera (ou regera) o pacote pelo pipeline assíncrono de jobs. */
  generate: () => Promise<void>
  /** Repete a última ação que falhou (leitura ou geração). */
  retry: () => void
}

/**
 * Pacote do site de um episódio (Epic 33, story 33.4): leitura e geração.
 *
 * A geração roda como job (`POST .../site-package/generate?mode=async` + polling),
 * no padrão da newsletter. Ao fim, o pacote é relido do servidor para trazer
 * o estado e a data de geração gravados. Sem Firebase no navegador.
 */
export function useSitePackage(
  videoId: string | null,
  options: UseSitePackageOptions = {}
): UseSitePackageResult {
  const [sitePackage, setSitePackage] = useState<SitePackageView | null>(null)
  const [isLoading, setIsLoading] = useState(() => videoId !== null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const lastFailedRef = useRef<'load' | 'generate'>('load')
  const [failedAction, setFailedAction] = useState<'load' | 'generate' | null>(null)
  const onGeneratedRef = useRef(options.onGenerated)
  useEffect(() => {
    onGeneratedRef.current = options.onGenerated
  }, [options.onGenerated])

  const fetchPackage = useCallback(async (signal: AbortSignal): Promise<SitePackageView | null> => {
    const response = await fetch(`/api/videos/${videoId}/site-package`, { signal })
    if (!response.ok) {
      const body = await response.json().catch(() => ({}))
      throw new Error(body?.error?.message || 'Falha ao carregar o texto do site')
    }
    const { data } = await response.json() as { data: SitePackageView | null }
    return data ?? null
  }, [videoId])

  const load = useCallback(async () => {
    if (!videoId) return

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    setIsLoading(true)
    setIsGenerating(false)
    setError(null)
    setFailedAction(null)

    try {
      const data = await fetchPackage(controller.signal)
      if (controller.signal.aborted) return
      setSitePackage(data)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      if (controller.signal.aborted) return
      log('ERROR', 'Failed to load site package', { videoId, error: err })
      lastFailedRef.current = 'load'
      setFailedAction('load')
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
    } finally {
      if (!controller.signal.aborted) setIsLoading(false)
    }
  }, [videoId, fetchPackage])

  useEffect(() => {
    if (!videoId) {
      setSitePackage(null)
      setIsLoading(false)
      setIsGenerating(false)
      setError(null)
      return
    }
    setSitePackage(null)
    load()
    return () => { abortControllerRef.current?.abort() }
  }, [videoId, load])

  const generate = useCallback(async () => {
    if (!videoId) return

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    setError(null)
    setFailedAction(null)
    setIsLoading(false)
    setIsGenerating(true)

    // Depois que o job terminou, o pacote já está gravado: uma falha daqui em
    // diante é de leitura, e "Tentar novamente" só relê (não chama o LLM de novo).
    let jobDone = false
    try {
      await runAsyncJob({
        url: `/api/videos/${videoId}/site-package/generate`,
        signal: controller.signal,
      })
      jobDone = true
      if (controller.signal.aborted) return
      onGeneratedRef.current?.()
      const data = await fetchPackage(controller.signal)
      if (controller.signal.aborted) return
      setSitePackage(data)
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      if (controller.signal.aborted) return
      log('ERROR', 'Failed to generate site package', { videoId, error: err, jobDone })
      const action = jobDone ? 'load' : 'generate'
      lastFailedRef.current = action
      setFailedAction(action)
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
    } finally {
      if (!controller.signal.aborted) setIsGenerating(false)
    }
  }, [videoId, fetchPackage])

  const retry = useCallback(() => {
    if (lastFailedRef.current === 'generate') {
      generate()
    } else {
      load()
    }
  }, [generate, load])

  return { sitePackage, isLoading, isGenerating, error, failedAction, generate, retry }
}
