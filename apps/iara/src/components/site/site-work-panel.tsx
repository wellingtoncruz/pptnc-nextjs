'use client'

import { useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { useSitePackage, type SitePackageView } from '@/hooks/use-site-package'
import type { VideoSummary } from '@/types/video'

import { RegenerateDialog } from './regenerate-dialog'
import { SitePackageBadge } from './site-package-badge'

interface SiteWorkPanelProps {
  videoId: string
  video: VideoSummary
  /** Chamado ao fim de uma geração (recarrega a lista para atualizar o selo). */
  onGenerated?: () => void
}

/** Segundos → `MM:SS` (ou `H:MM:SS` a partir de uma hora). */
function formatKeyPointTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return h > 0 ? `${h}:${mmss}` : mmss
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

/**
 * Área de trabalho da aba Site (Epic 33, story 33.4): o texto do site de um
 * episódio. "Gerar" no episódio Novo; "Regerar" no cabeçalho, com confirmação.
 * Mostra o andamento e o erro da geração, com "Tentar novamente".
 *
 * A edição do pacote e o "Salvar revisão" são da story 33.5: aqui o pacote é
 * só exibido.
 */
export function SiteWorkPanel({ videoId, video, onGenerated }: SiteWorkPanelProps) {
  const { sitePackage, isLoading, isGenerating, error, failedAction, generate, retry } = useSitePackage(videoId, { onGenerated })
  const [isRegenerateOpen, setIsRegenerateOpen] = useState(false)

  // Regerar que falhou num episódio com pacote: "Tentar novamente" passa pela
  // mesma confirmação, porque a geração sobrescreve o texto gravado.
  const handleRetry = () => {
    if (failedAction === 'generate' && sitePackage) {
      setIsRegenerateOpen(true)
    } else {
      retry()
    }
  }

  const hasTranscription = !!video.transcriptionSRT && video.transcriptionSRT.trim() !== ''
  // Enquanto o pacote carrega (ou se a leitura falhou), o selo usa o estado que veio na lista.
  const badgeStatus = sitePackage?.status ?? (isLoading || error ? video.sitePackageStatus : undefined)

  return (
    <div data-testid="site-work-panel" className="flex h-full flex-col">
      {/* Cabeçalho da área de trabalho */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-4 overflow-hidden">
        <h3 className="min-w-0 truncate text-base font-semibold">{video.title}</h3>
        <div className="flex shrink-0 items-center gap-2">
          <SitePackageBadge status={badgeStatus} />
          {sitePackage && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setIsRegenerateOpen(true)}
              disabled={isGenerating}
            >
              Regerar
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        <SiteWorkBody
          sitePackage={sitePackage}
          isLoading={isLoading}
          isGenerating={isGenerating}
          error={error}
          hasTranscription={hasTranscription}
          onGenerate={generate}
          onRetry={handleRetry}
        />
      </div>

      {sitePackage && (
        <RegenerateDialog
          open={isRegenerateOpen}
          onOpenChange={setIsRegenerateOpen}
          status={sitePackage.status}
          onConfirm={generate}
        />
      )}
    </div>
  )
}

interface SiteWorkBodyProps {
  sitePackage: SitePackageView | null
  isLoading: boolean
  isGenerating: boolean
  error: string | null
  hasTranscription: boolean
  onGenerate: () => void
  onRetry: () => void
}

function SiteWorkBody({
  sitePackage,
  isLoading,
  isGenerating,
  error,
  hasTranscription,
  onGenerate,
  onRetry,
}: SiteWorkBodyProps) {
  if (isLoading) {
    return (
      <div data-testid="site-work-loading" className="flex h-full items-center justify-center">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (isGenerating) {
    return (
      <div data-testid="site-work-generating" className="flex h-full flex-col items-center justify-center gap-3">
        <Loader2 className="size-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Gerando o texto do site…</p>
      </div>
    )
  }

  // Sem pacote, o erro ocupa a área; com pacote, vira aviso acima do texto gravado.
  if (error && !sitePackage) {
    return (
      <div data-testid="site-work-error" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <AlertCircle className="size-8 text-destructive" />
        <p className="text-sm text-destructive">{error}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Tentar novamente
        </Button>
      </div>
    )
  }

  if (!sitePackage) {
    return (
      <div data-testid="site-work-empty" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-sm text-muted-foreground">Este episódio ainda não tem texto para o site.</p>
        <Button onClick={onGenerate} disabled={!hasTranscription}>
          Gerar
        </Button>
        {hasTranscription ? (
          <p className="text-xs text-muted-foreground">
            Gera o resumo, os pontos principais e o texto sobre os convidados.
          </p>
        ) : (
          <p data-testid="site-work-no-transcription" className="text-xs text-muted-foreground">
            Indisponível: este episódio ainda não tem transcrição.
          </p>
        )}
      </div>
    )
  }

  const generatedAt = formatDateTime(sitePackage.generatedAt)
  const reviewedAt = sitePackage.reviewedAt ? formatDateTime(sitePackage.reviewedAt) : ''

  return (
    <div data-testid="site-work-package" className="flex flex-col gap-4 p-4">
      {error && (
        <div
          data-testid="site-work-error"
          className="flex items-center justify-between gap-3 rounded-md border border-destructive px-3 py-2"
        >
          <p className="flex min-w-0 items-center gap-2 text-sm text-destructive">
            <AlertCircle className="size-4 shrink-0" />
            <span>{error}</span>
          </p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Tentar novamente
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {generatedAt && `Gerado em ${generatedAt}`}
        {reviewedAt && ` · Revisado em ${reviewedAt}`}
      </p>

      <section className="rounded-md border border-border p-3">
        <h4 className="mb-2 text-sm font-semibold">Resumo</h4>
        <p className="whitespace-pre-line text-sm">{sitePackage.summary}</p>
      </section>

      <section className="rounded-md border border-border p-3">
        <h4 className="mb-2 text-sm font-semibold">Pontos principais</h4>
        <ul className="flex flex-col gap-2">
          {sitePackage.keyPoints.map((point, index) => (
            <li key={`${point.time}-${index}`} className="flex gap-3 text-sm">
              <span className="w-16 shrink-0 rounded border border-border px-1.5 text-center text-xs leading-5 text-muted-foreground tabular-nums">
                {formatKeyPointTime(point.time)}
              </span>
              <span className="min-w-0">{point.text}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-md border border-border p-3">
        <h4 className="mb-2 text-sm font-semibold">Sobre os convidados</h4>
        <p className="whitespace-pre-line text-sm">{sitePackage.guestsText}</p>
      </section>
    </div>
  )
}
