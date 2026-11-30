'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

import { SaveStatusIndicator } from '@/components/settings/save-status-indicator'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import type { SiteNotifyState } from '@/hooks/use-site-package'
import type { SiteTopicIntroView, SiteTopicView } from '@/hooks/use-site-topics'
import { useAutoSave } from '@/hooks/use-auto-save'
import { runAsyncJob } from '@/lib/jobs/run-async-job'
import { log } from '@/lib/logger'
import { SITE_TOPIC_INTRO_MAX_LENGTH } from '@/lib/schemas/site-package'
import type { NotifySiteResult } from '@/lib/site/notify-site'
import {
  canAutoStartSiteGeneration,
  getRunningSiteGeneration,
  getSiteGenerationFailure,
  runSiteGeneration,
  topicGenerationKey,
} from '@/lib/site/site-generation-registry'

import { RegenerateDialog } from './regenerate-dialog'
import { notifyErrorMessage } from './site-package-editor'
import { SitePackageBadge } from './site-package-badge'

interface SiteTopicEditorProps {
  topic: SiteTopicView
  /**
   * Relê a lista de temas depois de uma geração (a introdução nova chega por
   * `topic`). Lança em falha.
   */
  onRefresh: () => Promise<void>
  /** Introdução gravada pelo "Salvar revisão" ou pela guarda do Rascunho (atualiza a lista sem reler). */
  onIntroSaved: (intro: SiteTopicIntroView) => void
  /**
   * Avisa se há edição ainda não gravada. No Rascunho com texto válido, vem
   * junto `flush`, que grava a edição pendente: quem troca de tema grava e
   * segue sem perguntar. Sem `flush` (inválido, ou Revisado), a saída pede
   * confirmação.
   */
  onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
}

type TopicGenerationResult = { text: string; siteNotify?: NotifySiteResult }

/** Resultado da geração de um tema no registro: o job e a releitura da lista. */
interface TopicGenerationOutcome {
  result: TopicGenerationResult | null
  /** Falha ao reler a lista depois do job (a introdução já está gravada). */
  refreshError?: unknown
}

/** Debounce da guarda automática do Rascunho (mesmo dos episódios). */
export const SITE_TOPIC_AUTOSAVE_DELAY_MS = 1500

function topicPath(topicId: string): string {
  return `/api/site/topics/${encodeURIComponent(topicId)}`
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}))
  return body?.error?.message || fallback
}

function toNotifyState(result: NotifySiteResult, source: 'review' | 'regenerate'): SiteNotifyState {
  return result.ok ? { status: 'ok', source } : { status: 'error', source, message: result.message }
}

function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Mesmas regras que o servidor aplica ao "Salvar revisão". */
export function validateTopicIntroText(text: string): string | undefined {
  if (text.trim() === '') return 'Campo vazio'
  if (text.trim().length > SITE_TOPIC_INTRO_MAX_LENGTH) return `Texto acima de ${SITE_TOPIC_INTRO_MAX_LENGTH} caracteres`
  return undefined
}

/** Muda só com nova geração ou nova revisão (não com a guarda do Rascunho). */
function introVersion(intro: SiteTopicIntroView | null): string {
  return intro ? `${intro.status}|${intro.generatedAt}|${intro.reviewedAt ?? ''}` : ''
}

/**
 * Área de trabalho de um tema na aba Site (Epic 33, story 33.10; wireframe,
 * tela 5): a introdução do tema, com os mesmos estados do texto do episódio.
 *
 * - Novo: a geração começa sozinha ao abrir o tema (decisão do Wellington de
 *   30/11/2026: "A mesma observação vale para Temas."), uma vez por tema na
 *   sessão: não dispara de novo com o job rodando nem depois de um erro (fica
 *   o erro com "Tentar novamente").
 * - Rascunho e Revisado: "Regerar" (com confirmação) e "Salvar revisão" no
 *   cabeçalho; a introdução editável.
 * - Rascunho: a edição válida é guardada automaticamente (decisão do
 *   Wellington de 29/11, "igual aos episódios"); no Revisado, só no
 *   "Salvar revisão".
 * - "Salvar revisão" grava como Revisado e só então o servidor avisa o site;
 *   falha no aviso fica à vista, com "Tentar de novo".
 * - Regerar um Revisado volta para Rascunho e avisa o site (o texto sai dele).
 */
export function SiteTopicEditor({ topic, onRefresh, onIntroSaved, onDirtyChange }: SiteTopicEditorProps) {
  const intro = topic.siteIntro

  const [isGenerating, setIsGenerating] = useState(false)
  // Tema Novo cuja última geração falhou nesta sessão: abre já com o erro.
  const [error, setError] = useState<string | null>(() =>
    intro ? null : getSiteGenerationFailure(topicGenerationKey(topic.id)) ?? null
  )
  // Depois que o job terminou, a introdução já está gravada: falha daqui em
  // diante é de leitura, e "Tentar novamente" só relê.
  const [failedAction, setFailedAction] = useState<'generate' | 'load' | null>(() =>
    !intro && getSiteGenerationFailure(topicGenerationKey(topic.id)) ? 'generate' : null
  )
  const [isReviewing, setIsReviewing] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [notify, setNotify] = useState<SiteNotifyState>({ status: 'idle' })
  const [isRegenerateOpen, setIsRegenerateOpen] = useState(false)

  // Texto em edição; volta ao gravado quando a introdução muda (geração, revisão).
  const [text, setText] = useState(intro?.text ?? '')
  // O que está gravado no banco (para saber se há edição não gravada).
  const [persistedText, setPersistedText] = useState(intro?.text ?? '')
  const [version, setVersion] = useState(introVersion(intro))
  const currentVersion = introVersion(intro)
  if (currentVersion !== version) {
    setVersion(currentVersion)
    setText(intro?.text ?? '')
    setPersistedText(intro?.text ?? '')
  }

  const isDraft = intro?.status === 'draft'
  const validationError = intro ? validateTopicIntroText(text) : undefined
  const validText = validationError ? null : text.trim()
  const isDirty = !!intro && (validText ?? text) !== persistedText

  // Guarda automática só no Rascunho, e só de texto válido.
  const [autoSaveValue, setAutoSaveValue] = useState<string | null>(intro?.text ?? null)
  const introRef = useRef(intro)
  const onIntroSavedRef = useRef(onIntroSaved)
  useEffect(() => {
    introRef.current = intro
    onIntroSavedRef.current = onIntroSaved
  }, [intro, onIntroSaved])
  const saveDraftCallback = useCallback(async (value: string | null) => {
    if (value === null) return
    const response = await fetch(topicPath(topic.id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: value }),
    })
    if (!response.ok) {
      throw new Error(await readErrorMessage(response, 'Falha ao guardar a introdução do tema'))
    }
    setPersistedText(value)
    const current = introRef.current
    if (current) onIntroSavedRef.current({ ...current, text: value })
  }, [topic.id])
  const { saveStatus, save: flushSave, resetValue } = useAutoSave(
    autoSaveValue,
    saveDraftCallback,
    SITE_TOPIC_AUTOSAVE_DELAY_MS
  )

  // Nova geração ou revisão: o gravado passa a ser o texto novo.
  useEffect(() => {
    resetValue(introRef.current?.text ?? null)
  }, [version, resetValue])

  // `flush` estável para quem troca de tema: sempre grava o valor atual.
  const flushRef = useRef(flushSave)
  useEffect(() => {
    flushRef.current = flushSave
  }, [flushSave])
  const flushForLeave = useCallback(() => flushRef.current({ rethrow: true }), [])
  const canFlushOnLeave = isDraft && validText !== null

  useEffect(() => {
    onDirtyChange?.(isDirty, isDirty && canFlushOnLeave ? flushForLeave : undefined)
  }, [isDirty, canFlushOnLeave, flushForLeave, onDirtyChange])

  const [isFlushing, setIsFlushing] = useState(false)
  const isSaveBusy = isDraft && (saveStatus === 'pending' || saveStatus === 'saving' || isFlushing)

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  // Fechar ou recarregar a aba com edição não salva pede confirmação.
  useEffect(() => {
    if (!isDirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty])

  const abortRef = useRef<AbortController | null>(null)
  useEffect(() => () => abortRef.current?.abort(), [])

  const onRefreshRef = useRef(onRefresh)
  useEffect(() => {
    onRefreshRef.current = onRefresh
  }, [onRefresh])

  const generationKey = topicGenerationKey(topic.id)

  const reload = useCallback(async () => {
    setError(null)
    setFailedAction(null)
    try {
      await onRefresh()
    } catch (err) {
      setFailedAction('load')
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
    }
  }, [onRefresh])

  /**
   * Acompanha uma geração (iniciada agora ou já em andamento no registro) até
   * o fim. Se o componente sair antes, o job e a releitura da lista seguem; só
   * o resultado deixa de ir para a tela.
   */
  const follow = useCallback(async (promise: Promise<TopicGenerationOutcome>, controller: AbortController) => {
    setError(null)
    setFailedAction(null)
    setReviewError(null)
    setIsGenerating(true)
    try {
      const outcome = await promise
      if (controller.signal.aborted) return
      // Regerar um Revisado avisa o site: o resultado vem no job.
      if (outcome.result?.siteNotify) {
        setNotify(toNotifyState(outcome.result.siteNotify, 'regenerate'))
      }
      // Depois que o job terminou, a introdução já está gravada: falha na
      // releitura é de leitura, e "Tentar novamente" só relê.
      if (outcome.refreshError) {
        setFailedAction('load')
        setError(outcome.refreshError instanceof Error ? outcome.refreshError.message : 'Erro desconhecido')
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return
      if (controller.signal.aborted) return
      log('ERROR', 'Failed to generate topic intro', { topicId: topic.id, error: err })
      setFailedAction('generate')
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
    } finally {
      if (!controller.signal.aborted) setIsGenerating(false)
    }
  }, [topic.id])

  const generate = useCallback(async (options: { overwrite?: boolean } = {}) => {
    // Sem introdução: "só se não existir" no servidor (nunca sobrescreve);
    // com introdução (Regerar): sobrescreve.
    const overwrite = options.overwrite ?? !!introRef.current
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setNotify({ status: 'idle' })

    // No máximo uma geração por tema: se já houver uma rodando, segue ela. O
    // job não leva o `signal` do componente (só o do teto de 10 min do
    // registro); a releitura da lista vai junto, para o selo e o texto chegarem
    // mesmo que o produtor troque de tema.
    const promise = runSiteGeneration<TopicGenerationOutcome>(generationKey, async (signal) => {
      const result = await runAsyncJob<TopicGenerationResult | null>({
        url: `${topicPath(topic.id)}/generate`,
        ...(overwrite ? {} : { body: { onlyIfAbsent: true } }),
        signal,
      })
      let refreshError: unknown
      try {
        await onRefreshRef.current()
      } catch (err) {
        refreshError = err ?? new Error('Falha ao reler os temas')
      }
      return { result, refreshError }
    })
    await follow(promise, controller)
  }, [topic.id, generationKey, follow])

  /**
   * Geração automática: relê o tema antes (a lista pode estar velha) e só gera
   * se ele continuar sem introdução; com introdução gravada, relê a lista.
   * A geração vai como "só se não existir" (o servidor também confere).
   */
  const autoStart = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    let stored: { siteIntro: SiteTopicIntroView | null; siteIntroStatus: string | null }
    try {
      const response = await fetch(topicPath(topic.id), { signal: controller.signal })
      if (!response.ok) throw new Error(await readErrorMessage(response, 'Falha ao reler o tema'))
      stored = ((await response.json()) as { data: typeof stored }).data
    } catch (err) {
      if (controller.signal.aborted) return
      // "Tentar novamente" gera (só se não existir): o servidor protege.
      setFailedAction('generate')
      setError(err instanceof Error ? err.message : 'Erro desconhecido')
      return
    }
    if (controller.signal.aborted) return
    if (stored.siteIntro || stored.siteIntroStatus) {
      await reload()
      return
    }
    const running = getRunningSiteGeneration<TopicGenerationOutcome>(generationKey)
    if (running) {
      await follow(running, controller)
    } else if (canAutoStartSiteGeneration(generationKey)) {
      await generate()
    }
  }, [topic.id, generationKey, reload, follow, generate])

  // Ao abrir o tema (o editor é remontado a cada troca, `key`): acompanha a
  // geração em andamento; sem introdução, mostra o erro da última geração ou
  // gera automaticamente (decisão de 30/11/2026), uma vez por tema na sessão.
  // O efeito duplo do StrictMode: a releitura da primeira passada é cancelada
  // e o registro impede uma segunda geração.
  const hasIntro = !!intro
  const isUnreadable = !intro && !!topic.siteIntroStatus
  useEffect(() => {
    const running = getRunningSiteGeneration<TopicGenerationOutcome>(generationKey)
    if (running) {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      void follow(running, controller)
      return
    }
    // Introdução gravada mas ilegível: nada gera sozinho por cima dela.
    if (hasIntro || isUnreadable) return
    const failure = getSiteGenerationFailure(generationKey)
    if (failure) {
      setFailedAction('generate')
      setError(failure)
      return
    }
    if (canAutoStartSiteGeneration(generationKey)) {
      void autoStart()
    } else {
      // Já gerado nesta sessão, mas a lista ainda não traz a introdução: relê.
      void reload()
    }
    // Só na abertura do tema.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleRetry = () => {
    if (failedAction === 'load') {
      reload()
    } else if (intro) {
      // A geração sobrescreve o texto gravado: passa pela confirmação.
      setIsRegenerateOpen(true)
    } else {
      void generate()
    }
  }

  const handleSaveReview = async () => {
    setReviewError(null)
    if (validationError) {
      setReviewError('Corrija o texto antes de salvar a revisão.')
      return
    }

    if (isDraft) {
      // Guarda a edição pendente antes de mudar o estado; falhou, não muda.
      setIsFlushing(true)
      try {
        await flushSave({ rethrow: true })
      } catch (err) {
        setReviewError(
          `Não foi possível guardar a edição; o texto continua Rascunho. ${err instanceof Error ? err.message : ''}`.trim()
        )
        return
      } finally {
        setIsFlushing(false)
      }
    }

    setIsReviewing(true)
    setNotify({ status: 'idle' })
    try {
      const response = await fetch(`${topicPath(topic.id)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: validText }),
      })
      if (!response.ok) {
        setReviewError(await readErrorMessage(response, 'Falha ao salvar a revisão'))
        return
      }
      const { data } = (await response.json()) as {
        data: { intro: SiteTopicIntroView | null; notify: NotifySiteResult }
      }
      setNotify(toNotifyState(data.notify, 'review'))
      if (data.intro) {
        onIntroSaved(data.intro)
      } else {
        // Gravou, mas a releitura no servidor falhou: relê a lista daqui.
        await onRefresh().catch(() => undefined)
      }
    } catch (err) {
      log('ERROR', 'Failed to save topic intro review', { topicId: topic.id, error: err })
      setReviewError(err instanceof Error ? err.message : 'Erro desconhecido')
    } finally {
      setIsReviewing(false)
    }
  }

  const retryNotify = async () => {
    const source = notify.status === 'idle' ? 'review' : notify.source
    setNotify({ status: 'sending', source })
    try {
      const response = await fetch(`${topicPath(topic.id)}/notify`, { method: 'POST' })
      if (!response.ok) {
        setNotify({ status: 'error', source, message: await readErrorMessage(response, 'Falha ao avisar o site') })
        return
      }
      const { data } = (await response.json()) as { data: { notify: NotifySiteResult } }
      setNotify(toNotifyState(data.notify, source))
    } catch (err) {
      setNotify({ status: 'error', source, message: err instanceof Error ? err.message : 'Erro desconhecido' })
    }
  }

  const busy = isGenerating || isReviewing || isFlushing
  // Entre a abertura e o efeito que dispara a geração automática, já mostra o
  // andamento (sem piscar o estado vazio).
  const showGenerating =
    isGenerating ||
    (!intro &&
      !isUnreadable &&
      !error &&
      (!!getRunningSiteGeneration(generationKey) || canAutoStartSiteGeneration(generationKey)))

  return (
    <div data-testid="site-topic-editor" className="flex h-full flex-col">
      {/* Cabeçalho da área de trabalho */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 overflow-hidden">
        <h3 className="min-w-0 truncate text-base font-semibold">{topic.name}</h3>
        <div className="flex shrink-0 items-center gap-2">
          <SitePackageBadge status={intro?.status ?? topic.siteIntroStatus ?? undefined} />
          {intro && (
            <>
              <Button size="sm" variant="outline" onClick={() => setIsRegenerateOpen(true)} disabled={busy || isSaveBusy}>
                Regerar
              </Button>
              <Button size="sm" onClick={handleSaveReview} disabled={busy}>
                {isReviewing && <Loader2 className="size-4 animate-spin" />}
                Salvar revisão
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        {showGenerating ? (
          <div data-testid="site-topic-generating" className="flex h-full flex-col items-center justify-center gap-3">
            <Loader2 className="size-8 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">Gerando a introdução do tema…</p>
          </div>
        ) : !intro ? (
          <div data-testid="site-topic-empty" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            {error ? (
              <>
                <AlertCircle className="size-8 text-destructive" />
                <p data-testid="site-topic-error" className="text-sm text-destructive">{error}</p>
                <Button variant="outline" size="sm" onClick={handleRetry}>
                  Tentar novamente
                </Button>
              </>
            ) : isUnreadable ? (
              <>
                <p data-testid="site-topic-unreadable" className="text-sm text-muted-foreground">
                  A introdução gravada deste tema não pôde ser lida.
                </p>
                <Button variant="outline" onClick={() => setIsRegenerateOpen(true)}>
                  Regerar
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">Este tema ainda não tem introdução para o site.</p>
                {/* Só quando a geração automática não se aplica (já gerado nesta
                    sessão e a lista ainda sem a introdução): "só se não existir". */}
                <Button onClick={() => void generate()}>Gerar</Button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p data-testid="site-topic-dates" className="text-xs text-muted-foreground">
                {`Gerado em ${formatDateTime(intro.generatedAt)}`}
                {intro.reviewedAt && ` · Revisado em ${formatDateTime(intro.reviewedAt)}`}
                {notify.status === 'ok' && <span className="text-green-500"> · Site atualizado</span>}
                {notify.status === 'sending' && ' · Avisando o site…'}
              </p>
              {isDraft ? (
                <div data-testid="site-topic-save-status" className="flex items-center gap-2">
                  <SaveStatusIndicator status={saveStatus} />
                  {saveStatus === 'error' && (
                    <p role="status" className="text-xs text-destructive">Erro ao guardar a edição</p>
                  )}
                </div>
              ) : (
                isDirty && (
                  <p data-testid="site-topic-unsaved" className="text-xs text-amber-500">
                    Alterações não salvas: o site só muda no &quot;Salvar revisão&quot;
                  </p>
                )
              )}
            </div>

            {error && (
              <div
                data-testid="site-topic-error"
                className="flex items-center justify-between gap-3 rounded-md border border-destructive px-3 py-2"
              >
                <p className="flex min-w-0 items-center gap-2 text-sm text-destructive">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>{error}</span>
                </p>
                <Button variant="outline" size="sm" onClick={handleRetry}>
                  Tentar novamente
                </Button>
              </div>
            )}

            {notify.status === 'error' && (
              <div
                data-testid="site-topic-notify-error"
                className="flex items-center justify-between gap-3 rounded-md border border-destructive px-3 py-2"
              >
                <p className="flex min-w-0 items-center gap-2 text-sm text-destructive">
                  <AlertCircle className="size-4 shrink-0" />
                  <span>{notifyErrorMessage(notify.source, notify.message)}</span>
                </p>
                <Button variant="outline" size="sm" onClick={retryNotify}>
                  Tentar de novo
                </Button>
              </div>
            )}

            {reviewError && (
              <div
                data-testid="site-topic-review-error"
                role="alert"
                className="flex items-center gap-2 rounded-md border border-destructive px-3 py-2 text-sm text-destructive"
              >
                <AlertCircle className="size-4 shrink-0" />
                <span>{reviewError}</span>
              </div>
            )}

            <section className="rounded-md border border-border p-3">
              <label htmlFor="site-topic-intro" className="mb-2 block text-sm font-semibold">
                Introdução do tema
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  texto curto, aparece no topo da página do tema
                </span>
              </label>
              <Textarea
                id="site-topic-intro"
                value={text}
                onChange={(e) => {
                  const next = e.target.value
                  setReviewError(null)
                  setText(next)
                  if (isDraft && !validateTopicIntroText(next)) setAutoSaveValue(next.trim())
                }}
                aria-invalid={!!validationError}
                className="min-h-40"
              />
              {validationError && <p className="mt-1 text-xs text-destructive">{validationError}</p>}
            </section>
          </div>
        )}
      </div>

      {(intro || topic.siteIntroStatus) && (
        <RegenerateDialog
          open={isRegenerateOpen}
          onOpenChange={setIsRegenerateOpen}
          status={intro?.status ?? topic.siteIntroStatus ?? 'draft'}
          onConfirm={() => void generate({ overwrite: true })}
          subject="topic"
        />
      )}
    </div>
  )
}
