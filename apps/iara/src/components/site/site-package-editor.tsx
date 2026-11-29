'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, Loader2, Plus, X } from 'lucide-react'

import { SaveStatusIndicator } from '@/components/settings/save-status-indicator'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import type { ReviewOutcome, SiteNotifyState, SitePackageView } from '@/hooks/use-site-package'
import { useAutoSave } from '@/hooks/use-auto-save'
import { formatKeyPointTime, parseEditorKeyPointTime } from '@/lib/site/key-point-time'
import {
  SITE_PACKAGE_MAX_KEY_POINTS,
  SITE_PACKAGE_MAX_TEXT_LENGTH,
  SITE_PACKAGE_MIN_KEY_POINTS,
} from '@/lib/schemas/site-package'
import type { SitePackageContent } from '@/types/site-package'

/** Debounce da guarda automática do Rascunho (mesmo da newsletter). */
export const SITE_PACKAGE_AUTOSAVE_DELAY_MS = 1500

interface EditablePoint {
  id: string
  time: string
  text: string
}

interface EditorState {
  summary: string
  points: EditablePoint[]
  guestsText: string
}

interface PointErrors {
  time?: string
  text?: string
}

interface Validation {
  summary?: string
  guestsText?: string
  count?: string
  points: Record<string, PointErrors>
  /** Conteúdo pronto para gravar (pontos ordenados pelo minuto); `null` se inválido. */
  payload: SitePackageContent | null
}

function textError(value: string): string | undefined {
  if (value.trim() === '') return 'Campo vazio'
  if (value.length > SITE_PACKAGE_MAX_TEXT_LENGTH) return `Texto acima de ${SITE_PACKAGE_MAX_TEXT_LENGTH} caracteres`
  return undefined
}

/** Validação campo a campo (story 33.5): as mesmas regras que o servidor aplica. */
export function validateEditorState(state: EditorState, durationSeconds: number): Validation {
  const validation: Validation = { points: {}, payload: null }
  let valid = true

  validation.summary = textError(state.summary)
  validation.guestsText = textError(state.guestsText)
  if (validation.summary || validation.guestsText) valid = false

  const count = state.points.length
  if (count < SITE_PACKAGE_MIN_KEY_POINTS || count > SITE_PACKAGE_MAX_KEY_POINTS) {
    validation.count = `Devem ser de ${SITE_PACKAGE_MIN_KEY_POINTS} a ${SITE_PACKAGE_MAX_KEY_POINTS} pontos principais`
    valid = false
  }

  const keyPoints: SitePackageContent['keyPoints'] = []
  for (const point of state.points) {
    const errors: PointErrors = {}
    const seconds = parseEditorKeyPointTime(point.time)
    if (seconds === null) {
      errors.time = 'Use MM:SS ou H:MM:SS'
    } else if (seconds > durationSeconds) {
      errors.time = `Fora da duração do episódio (${formatKeyPointTime(durationSeconds)})`
    }
    errors.text = textError(point.text)
    if (errors.time || errors.text) {
      validation.points[point.id] = errors
      valid = false
    } else if (seconds !== null) {
      keyPoints.push({ time: seconds, text: point.text.trim() })
    }
  }

  if (valid) {
    validation.payload = {
      summary: state.summary.trim(),
      keyPoints: [...keyPoints].sort((a, b) => a.time - b.time),
      guestsText: state.guestsText.trim(),
    }
  }
  return validation
}

function initialState(pkg: SitePackageView): EditorState {
  return {
    summary: pkg.summary,
    points: pkg.keyPoints.map((point, index) => ({
      id: `p${index}`,
      time: formatKeyPointTime(point.time),
      text: point.text,
    })),
    guestsText: pkg.guestsText,
  }
}

/** Chave de comparação do que está na tela com o que está gravado. */
function contentKey(validation: Validation, state: EditorState): string {
  if (validation.payload) return JSON.stringify(validation.payload)
  return `invalid:${JSON.stringify({ ...state, points: state.points.map(({ time, text }) => ({ time, text })) })}`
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

/** Mensagens do aviso ao site que falhou (wireframe, tela 3). */
export function notifyErrorMessage(source: 'review' | 'regenerate', message: string): string {
  return source === 'review'
    ? `O texto foi salvo como Revisado, mas o site não foi atualizado: ${message}.`
    : `O texto voltou para Rascunho, mas o site não foi avisado para retirá-lo: ${message}.`
}

interface SitePackageEditorProps {
  sitePackage: SitePackageView
  /** Duração do episódio, em segundos: teto do minuto de cada ponto. */
  durationSeconds: number
  /** Onde fica o botão "Salvar revisão" (cabeçalho da área de trabalho). */
  actionsContainer: HTMLElement | null
  /** Bloqueia o "Salvar revisão" (ex.: geração em andamento). */
  disabled?: boolean
  isReviewing: boolean
  notify: SiteNotifyState
  onSaveDraft: (content: SitePackageContent) => Promise<void>
  onSaveReview: (content: SitePackageContent) => Promise<ReviewOutcome>
  onRetryNotify: () => void
  /**
   * Avisa se há alteração ainda não gravada. No Rascunho com conteúdo válido,
   * vem junto `flush`, que grava a edição pendente: quem troca de episódio
   * grava e segue sem perguntar. Sem `flush` (inválido, ou Revisado), a saída
   * pede confirmação.
   */
  onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
  /**
   * Avisa se há guarda automática pendente ou em andamento no Rascunho
   * (ex.: bloquear "Regerar", para um PATCH atrasado não sobrescrever o texto novo).
   */
  onSaveBusyChange?: (busy: boolean) => void
}

/**
 * Editor do pacote do site (Epic 33, story 33.5; wireframe, telas 2 e 3).
 *
 * - Rascunho: a edição válida é guardada automaticamente enquanto o produtor
 *   digita, sem mudar o estado.
 * - Revisado: nada é guardado automaticamente; a edição só é gravada no
 *   "Salvar revisão" (o site só muda aí).
 * - "Salvar revisão" valida, guarda primeiro a edição pendente e só depois
 *   muda o estado; se a guarda falhar, o estado não muda.
 * - Pontos principais: uma linha por ponto (minuto e texto), ✕ para remover,
 *   "Adicionar ponto"; ordenados pelo minuto ao salvar.
 */
export function SitePackageEditor({
  sitePackage,
  durationSeconds,
  actionsContainer,
  disabled = false,
  isReviewing,
  notify,
  onSaveDraft,
  onSaveReview,
  onRetryNotify,
  onDirtyChange,
  onSaveBusyChange,
}: SitePackageEditorProps) {
  const isDraft = sitePackage.status === 'draft'

  const [state, setState] = useState<EditorState>(() => initialState(sitePackage))
  const nextIdRef = useRef(sitePackage.keyPoints.length)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [isFlushing, setIsFlushing] = useState(false)

  const validation = useMemo(() => validateEditorState(state, durationSeconds), [state, durationSeconds])
  const currentKey = contentKey(validation, state)

  // O que está gravado no banco (para saber se há alteração não salva).
  const [persistedKey, setPersistedKey] = useState(currentKey)
  const isDirty = currentKey !== persistedKey

  // Guarda automática só no Rascunho, e só de conteúdo válido: o valor
  // acompanhado pelo useAutoSave só muda nesses casos.
  const [autoSaveValue, setAutoSaveValue] = useState<SitePackageContent | null>(validation.payload)
  const saveDraftCallback = useCallback(async (value: SitePackageContent | null) => {
    if (!value) return
    await onSaveDraft(value)
    setPersistedKey(JSON.stringify(value))
  }, [onSaveDraft])
  const { saveStatus, save: flushSave } = useAutoSave(
    autoSaveValue,
    saveDraftCallback,
    SITE_PACKAGE_AUTOSAVE_DELAY_MS
  )

  // Cada edição vem de um evento; `state` já é o da última renderização.
  const applyEdit = (update: (prev: EditorState) => EditorState) => {
    const next = update(state)
    setReviewError(null)
    setState(next)
    if (isDraft) {
      const nextValidation = validateEditorState(next, durationSeconds)
      if (nextValidation.payload) setAutoSaveValue(nextValidation.payload)
    }
  }

  // `flush` estável para quem troca de episódio: sempre grava o valor atual.
  const flushRef = useRef(flushSave)
  useEffect(() => {
    flushRef.current = flushSave
  }, [flushSave])
  const flushForLeave = useCallback(() => flushRef.current({ rethrow: true }), [])
  const canFlushOnLeave = isDraft && validation.payload !== null

  useEffect(() => {
    onDirtyChange?.(isDirty, isDirty && canFlushOnLeave ? flushForLeave : undefined)
  }, [isDirty, canFlushOnLeave, flushForLeave, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const isSaveBusy = isDraft && (saveStatus === 'pending' || saveStatus === 'saving' || isFlushing)
  useEffect(() => {
    onSaveBusyChange?.(isSaveBusy)
  }, [isSaveBusy, onSaveBusyChange])

  useEffect(() => () => onSaveBusyChange?.(false), [onSaveBusyChange])

  // Fechar ou recarregar a aba com alteração não gravada pede confirmação.
  useEffect(() => {
    if (!isDirty) return
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [isDirty])

  const containerRef = useRef<HTMLDivElement>(null)

  const focusFirstInvalid = () => {
    containerRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }

  const handleSaveReview = async () => {
    setReviewError(null)
    const payload = validation.payload
    if (!payload) {
      setReviewError('Corrija os campos marcados antes de salvar a revisão.')
      focusFirstInvalid()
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

    const outcome = await onSaveReview(payload)
    if (!outcome.ok) {
      setReviewError(outcome.message)
    }
  }

  const updatePoint = (id: string, field: 'time' | 'text', value: string) =>
    applyEdit((prev) => ({
      ...prev,
      points: prev.points.map((point) => (point.id === id ? { ...point, [field]: value } : point)),
    }))

  const removePoint = (id: string) =>
    applyEdit((prev) => ({ ...prev, points: prev.points.filter((point) => point.id !== id) }))

  const addPoint = () => {
    const id = `p${nextIdRef.current}`
    nextIdRef.current += 1
    applyEdit((prev) => ({ ...prev, points: [...prev.points, { id, time: '', text: '' }] }))
  }

  const isSaving = isFlushing || isReviewing
  const generatedAt = formatDateTime(sitePackage.generatedAt)
  const reviewedAt = sitePackage.reviewedAt ? formatDateTime(sitePackage.reviewedAt) : ''

  const saveButton = (
    <Button size="sm" onClick={handleSaveReview} disabled={disabled || isSaving}>
      {isSaving && <Loader2 className="size-4 animate-spin" />}
      Salvar revisão
    </Button>
  )

  return (
    <div ref={containerRef} data-testid="site-package-editor" className="flex flex-col gap-4 p-4">
      {actionsContainer && createPortal(saveButton, actionsContainer)}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p data-testid="site-package-dates" className="text-xs text-muted-foreground">
          {generatedAt && `Gerado em ${generatedAt}`}
          {reviewedAt && ` · Revisado em ${reviewedAt}`}
          {notify.status === 'ok' && <span className="text-green-500"> · Site atualizado</span>}
          {notify.status === 'sending' && ' · Avisando o site…'}
        </p>
        {isDraft ? (
          <div data-testid="site-package-save-status" className="flex items-center gap-2">
            <SaveStatusIndicator status={saveStatus} />
            {saveStatus === 'error' && (
              <p role="status" className="text-xs text-destructive">Erro ao guardar a edição</p>
            )}
          </div>
        ) : (
          isDirty && (
            <p data-testid="site-package-unsaved" className="text-xs text-amber-500">
              Alterações não salvas: o site só muda no &quot;Salvar revisão&quot;
            </p>
          )
        )}
      </div>

      {notify.status === 'error' && (
        <div
          data-testid="site-notify-error"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive px-3 py-2"
        >
          <p className="flex min-w-0 items-center gap-2 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span>{notifyErrorMessage(notify.source, notify.message)}</span>
          </p>
          <Button variant="outline" size="sm" onClick={onRetryNotify}>
            Tentar de novo
          </Button>
        </div>
      )}

      {reviewError && (
        <div
          data-testid="site-review-error"
          role="alert"
          className="flex items-center gap-2 rounded-md border border-destructive px-3 py-2 text-sm text-destructive"
        >
          <AlertCircle className="size-4 shrink-0" />
          <span>{reviewError}</span>
        </div>
      )}

      <section className="rounded-md border border-border p-3">
        <label htmlFor="site-package-summary" className="mb-2 block text-sm font-semibold">
          Resumo <span className="ml-1 text-xs font-normal text-muted-foreground">texto corrido</span>
        </label>
        <Textarea
          id="site-package-summary"
          value={state.summary}
          onChange={(e) => applyEdit((prev) => ({ ...prev, summary: e.target.value }))}
          aria-invalid={!!validation.summary}
          className="min-h-32"
        />
        {validation.summary && <p className="mt-1 text-xs text-destructive">{validation.summary}</p>}
      </section>

      <section className="rounded-md border border-border p-3">
        <h4 className="mb-2 text-sm font-semibold">
          Pontos principais
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            {SITE_PACKAGE_MIN_KEY_POINTS} a {SITE_PACKAGE_MAX_KEY_POINTS}, cada um com o minuto
          </span>
        </h4>
        <ul className="flex flex-col gap-2">
          {state.points.map((point, index) => {
            const errors = validation.points[point.id] ?? {}
            return (
              <li key={point.id} data-testid="site-key-point" className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Input
                    aria-label={`Minuto do ponto ${index + 1}`}
                    value={point.time}
                    placeholder="MM:SS"
                    onChange={(e) => updatePoint(point.id, 'time', e.target.value)}
                    aria-invalid={!!errors.time}
                    className="w-24 shrink-0 text-center tabular-nums"
                  />
                  <Input
                    aria-label={`Texto do ponto ${index + 1}`}
                    value={point.text}
                    onChange={(e) => updatePoint(point.id, 'text', e.target.value)}
                    aria-invalid={!!errors.text}
                    className="min-w-0 flex-1"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover o ponto ${index + 1}`}
                    onClick={() => removePoint(point.id)}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
                {(errors.time || errors.text) && (
                  <p className="text-xs text-destructive">
                    {[errors.time && `Minuto: ${errors.time}`, errors.text && `Texto: ${errors.text}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        {validation.count && (
          <p data-testid="site-key-points-count-error" className="mt-2 text-xs text-destructive">
            {validation.count}
          </p>
        )}
        <Button
          variant="outline"
          size="sm"
          className="mt-3"
          onClick={addPoint}
          disabled={state.points.length >= SITE_PACKAGE_MAX_KEY_POINTS}
        >
          <Plus className="size-4" />
          Adicionar ponto
        </Button>
      </section>

      <section className="rounded-md border border-border p-3">
        <label htmlFor="site-package-guests" className="mb-2 block text-sm font-semibold">
          Sobre os convidados
        </label>
        <Textarea
          id="site-package-guests"
          value={state.guestsText}
          onChange={(e) => applyEdit((prev) => ({ ...prev, guestsText: e.target.value }))}
          aria-invalid={!!validation.guestsText}
          className="min-h-24"
        />
        {validation.guestsText && <p className="mt-1 text-xs text-destructive">{validation.guestsText}</p>}
      </section>
    </div>
  )
}
