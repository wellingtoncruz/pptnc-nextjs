'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

import { runAsyncJob } from '@/lib/jobs/run-async-job'
import { log } from '@/lib/logger'
import {
  episodeGenerationKey,
  getRunningSiteGeneration,
  getSiteGenerationFailure,
  runSiteGeneration,
} from '@/lib/site/site-generation-registry'
import type { NotifySiteResult } from '@/lib/site/notify-site'
import type { SitePackageContent, SitePackageStatus } from '@/types/site-package'

/** Pacote do site como o `GET /api/videos/{id}/site-package` devolve (datas em ISO). */
export interface SitePackageView {
  status: SitePackageStatus
  summary: string
  /** Pontos principais: frases, em ordem cronológica (sem tempo desde 30/11/2026). */
  keyPoints: string[]
  guestsText: string
  generatedAt: string
  reviewedAt?: string
}

/**
 * Aviso ao site (story 33.5). `source` diz o que disparou o aviso: o
 * "Salvar revisão" ou a regeração de um Revisado.
 */
export type SiteNotifyState =
  | { status: 'idle' }
  | { status: 'sending'; source: 'review' | 'regenerate' }
  | { status: 'ok'; source: 'review' | 'regenerate' }
  | { status: 'error'; source: 'review' | 'regenerate'; message: string }

/** Resultado do "Salvar revisão" (a gravação; o aviso vai em `notify`). */
export type ReviewOutcome = { ok: true } | { ok: false; message: string }

interface UseSitePackageOptions {
  /**
   * Chamado depois de uma geração ou de um "Salvar revisão" bem-sucedidos
   * (ex.: recarregar a lista para o selo).
   */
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
  /**
   * Gera (ou regera) o pacote pelo pipeline assíncrono de jobs. Sem pacote na
   * tela, pede "só se não existir" ao servidor (nunca sobrescreve); com pacote,
   * sobrescreve (Regerar). `overwrite` força a escolha.
   */
  generate: (options?: { overwrite?: boolean }) => Promise<void>
  /** Repete a última ação que falhou (leitura ou geração). */
  retry: () => void
  /** Guarda edições de um Rascunho (PATCH). Lança em falha. */
  saveDraft: (content: SitePackageContent) => Promise<void>
  /** "Salvar revisão": grava como Revisado e, só então, o servidor avisa o site. */
  saveReview: (content: SitePackageContent) => Promise<ReviewOutcome>
  isReviewing: boolean
  /** Estado do último aviso ao site. */
  notify: SiteNotifyState
  /** "Tentar de novo": refaz só o aviso ao site. */
  retryNotify: () => Promise<void>
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}))
  return body?.error?.message || fallback
}

function toNotifyState(result: NotifySiteResult, source: 'review' | 'regenerate'): SiteNotifyState {
  return result.ok ? { status: 'ok', source } : { status: 'error', source, message: result.message }
}

/**
 * Pacote do site de um episódio (Epic 33, stories 33.4 e 33.5): leitura,
 * geração, guarda das edições do Rascunho, "Salvar revisão" e aviso ao site.
 *
 * A geração roda como job (`POST .../site-package/generate?mode=async` + polling),
 * no padrão da newsletter. Ao fim, o pacote é relido do servidor para trazer
 * o estado e a data de geração gravados. Sem Firebase no navegador.
 *
 * Desde 30/11/2026 (geração automática), a geração passa pelo registro da aba
 * Site (`site-generation-registry`): uma por episódio por vez, e quem volta ao
 * episódio com o job rodando acompanha o andamento em vez de gerar de novo.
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
  const [isReviewing, setIsReviewing] = useState(false)
  const [notify, setNotify] = useState<SiteNotifyState>({ status: 'idle' })
  const onGeneratedRef = useRef(options.onGenerated)
  // Pacote na tela, para o `generate` decidir entre sobrescrever e "só se não existir".
  const sitePackageRef = useRef<SitePackageView | null>(null)
  useEffect(() => {
    sitePackageRef.current = sitePackage
  }, [sitePackage])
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

  /**
   * Acompanha uma geração (iniciada agora ou já em andamento no registro) até
   * o fim e relê o pacote gravado. Se o componente sair antes, o job segue no
   * servidor e no registro; só o resultado deixa de ir para a tela.
   */
  const follow = useCallback(async (
    promise: Promise<{ siteNotify?: NotifySiteResult } | null>,
    controller: AbortController
  ) => {
    setError(null)
    setFailedAction(null)
    setIsLoading(false)
    setIsGenerating(true)

    // Depois que o job terminou, o pacote já está gravado: uma falha daqui em
    // diante é de leitura, e "Tentar novamente" só relê (não chama o LLM de novo).
    let jobDone = false
    try {
      const result = await promise
      jobDone = true
      if (controller.signal.aborted) return
      // Regerar um Revisado avisa o site (story 33.5): o resultado vem no job.
      if (result?.siteNotify) {
        setNotify(toNotifyState(result.siteNotify, 'regenerate'))
      }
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

  const load = useCallback(async () => {
    if (!videoId) return

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    // Geração deste episódio ainda rodando (o produtor saiu e voltou): segue o
    // andamento dela em vez de ler o pacote (que ainda não existe).
    const running = getRunningSiteGeneration<{ siteNotify?: NotifySiteResult } | null>(
      episodeGenerationKey(videoId)
    )
    if (running) {
      await follow(running, controller)
      return
    }

    setIsLoading(true)
    setIsGenerating(false)
    setError(null)
    setFailedAction(null)

    try {
      const data = await fetchPackage(controller.signal)
      if (controller.signal.aborted) return
      setSitePackage(data)
      // A última geração deste episódio falhou nesta sessão: mostra o erro com
      // "Tentar novamente" (a geração automática não dispara de novo).
      const failure = data ? undefined : getSiteGenerationFailure(episodeGenerationKey(videoId))
      if (failure) {
        lastFailedRef.current = 'generate'
        setFailedAction('generate')
        setError(failure)
      }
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
  }, [videoId, fetchPackage, follow])

  useEffect(() => {
    if (!videoId) {
      setSitePackage(null)
      setIsLoading(false)
      setIsGenerating(false)
      setError(null)
      return
    }
    setSitePackage(null)
    setNotify({ status: 'idle' })
    load()
    return () => { abortControllerRef.current?.abort() }
  }, [videoId, load])

  const generate = useCallback(async (options: { overwrite?: boolean } = {}) => {
    if (!videoId) return
    const overwrite = options.overwrite ?? sitePackageRef.current !== null

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    setNotify({ status: 'idle' })

    // No máximo uma geração por episódio: se já houver uma rodando, segue ela.
    // O job não leva o `signal` do componente: trocar de episódio não o
    // interrompe, e quem voltar ao episódio encontra o andamento no registro.
    const promise = runSiteGeneration(episodeGenerationKey(videoId), async (signal) => {
      // Sem pacote: "só se não existir" no servidor; se já existir, o job
      // devolve `alreadyExists` e a releitura abaixo mostra o pacote gravado.
      const result = await runAsyncJob<{ siteNotify?: NotifySiteResult } | null>({
        url: `/api/videos/${videoId}/site-package/generate`,
        ...(overwrite ? {} : { body: { onlyIfAbsent: true } }),
        signal,
      })
      // Atualiza o selo da lista mesmo que o produtor já esteja em outro episódio.
      onGeneratedRef.current?.()
      return result
    })
    await follow(promise, controller)
  }, [videoId, follow])

  const retry = useCallback(() => {
    if (lastFailedRef.current === 'generate') {
      generate()
    } else {
      load()
    }
  }, [generate, load])

  const saveDraft = useCallback(async (content: SitePackageContent) => {
    if (!videoId) return
    const response = await fetch(`/api/videos/${videoId}/site-package`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(content),
    })
    if (!response.ok) {
      throw new Error(await readErrorMessage(response, 'Falha ao guardar o texto do site'))
    }
  }, [videoId])

  const saveReview = useCallback(async (content: SitePackageContent): Promise<ReviewOutcome> => {
    if (!videoId) return { ok: false, message: 'Nenhum episódio selecionado' }

    setIsReviewing(true)
    setNotify({ status: 'idle' })
    try {
      const response = await fetch(`/api/videos/${videoId}/site-package/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(content),
      })
      if (!response.ok) {
        return { ok: false, message: await readErrorMessage(response, 'Falha ao salvar a revisão') }
      }

      const { data } = await response.json() as {
        data: { package: SitePackageView | null; notify: NotifySiteResult }
      }
      setNotify(toNotifyState(data.notify, 'review'))

      let saved = data.package
      if (!saved) {
        // Gravou, mas a releitura no servidor falhou: relê daqui.
        const controller = new AbortController()
        saved = await fetchPackage(controller.signal).catch(() => null)
      }
      if (saved) setSitePackage(saved)
      onGeneratedRef.current?.()
      return { ok: true }
    } catch (err) {
      log('ERROR', 'Failed to save site package review', { videoId, error: err })
      return { ok: false, message: err instanceof Error ? err.message : 'Erro desconhecido' }
    } finally {
      setIsReviewing(false)
    }
  }, [videoId, fetchPackage])

  const retryNotify = useCallback(async () => {
    if (!videoId) return
    const source = notify.status === 'idle' ? 'review' : notify.source
    setNotify({ status: 'sending', source })
    try {
      const response = await fetch(`/api/videos/${videoId}/site-package/notify`, { method: 'POST' })
      if (!response.ok) {
        setNotify({ status: 'error', source, message: await readErrorMessage(response, 'Falha ao avisar o site') })
        return
      }
      const { data } = await response.json() as { data: { notify: NotifySiteResult } }
      setNotify(toNotifyState(data.notify, source))
    } catch (err) {
      setNotify({ status: 'error', source, message: err instanceof Error ? err.message : 'Erro desconhecido' })
    }
  }, [videoId, notify])

  return {
    sitePackage,
    isLoading,
    isGenerating,
    error,
    failedAction,
    generate,
    retry,
    saveDraft,
    saveReview,
    isReviewing,
    notify,
    retryNotify,
  }
}
