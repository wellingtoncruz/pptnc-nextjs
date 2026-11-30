'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  useSitePackage,
  type ReviewOutcome,
  type SiteNotifyState,
  type SitePackageView,
} from '@/hooks/use-site-package'
import { hasSiteTranscript } from '@/lib/site/plain-transcript'
import { canAutoStartSiteGeneration, episodeGenerationKey } from '@/lib/site/site-generation-registry'
import type { SitePackageContent } from '@/types/site-package'
import type { VideoSummary } from '@/types/video'

import { RegenerateDialog } from './regenerate-dialog'
import { SitePackageEditor } from './site-package-editor'
import { SitePackageBadge } from './site-package-badge'

interface SiteWorkPanelProps {
  videoId: string
  video: VideoSummary
  /** Chamado ao fim de uma geração ou revisão (recarrega a lista para atualizar o selo). */
  onGenerated?: () => void
  /** Avisa se o editor tem alteração ainda não gravada (para confirmar a saída). */
  onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
}

/**
 * Área de trabalho da aba Site (Epic 33, story 33.4): o texto do site de um
 * episódio. "Regerar" no cabeçalho, com confirmação. Mostra o andamento e o
 * erro da geração, com "Tentar novamente".
 *
 * Geração automática (decisão do Wellington de 30/11/2026: "Ao clicar em um
 * episódio que ainda não possui os textos, esse pode iniciar a geração
 * automaticamente. Não há necessidade de apresentar um botão para clique do
 * produtor, uma vez que não existe outra opção disponível."): episódio Novo com
 * transcrição gera sozinho ao ser aberto, uma vez. Não dispara de novo com o
 * job rodando (voltar ao episódio mostra o andamento), nem depois de um erro
 * (fica o erro com "Tentar novamente"), nem no efeito duplo do StrictMode — o
 * controle fica no registro da aba (`site-generation-registry`). Sem
 * transcrição, mostra o motivo e não gera.
 *
 * Story 33.5: Rascunho e Revisado abrem no editor (`SitePackageEditor`), com
 * "Salvar revisão" no cabeçalho, ao lado de "Regerar".
 */
export function SiteWorkPanel({ videoId, video, onGenerated, onDirtyChange }: SiteWorkPanelProps) {
  const {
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
  } = useSitePackage(videoId, { onGenerated })
  const [isRegenerateOpen, setIsRegenerateOpen] = useState(false)
  // Onde o editor põe o "Salvar revisão" (cabeçalho, wireframe telas 2 e 3).
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null)
  // Guarda automática do Rascunho pendente ou em andamento: "Regerar" espera,
  // para um PATCH atrasado não sobrescrever o texto novo com a edição antiga.
  const [isDraftSaveBusy, setIsDraftSaveBusy] = useState(false)

  // Regerar que falhou num episódio com pacote: "Tentar novamente" passa pela
  // mesma confirmação, porque a geração sobrescreve o texto gravado.
  const handleRetry = () => {
    if (failedAction === 'generate' && sitePackage) {
      setIsRegenerateOpen(true)
    } else {
      retry()
    }
  }

  const hasTranscription = useMemo(
    () => hasSiteTranscript({ transcriptionTXT: video.transcriptionTXT, transcriptionSRT: video.transcriptionSRT }),
    [video.transcriptionTXT, video.transcriptionSRT]
  )

  // Geração automática: só no episódio Novo (sem pacote na leitura E na lista —
  // um pacote gravado que não pôde ser lido não é sobrescrito sozinho), com
  // transcrição, sem erro, e nunca duas vezes para o mesmo episódio na sessão.
  const generationKey = episodeGenerationKey(videoId)
  const isNewEpisode =
    !isLoading && !isGenerating && !error && sitePackage === null && video.sitePackageStatus === undefined
  const shouldAutoStart = isNewEpisode && hasTranscription && canAutoStartSiteGeneration(generationKey)
  useEffect(() => {
    if (!shouldAutoStart) return
    // Confere de novo na hora: o efeito pode rodar duas vezes (StrictMode).
    if (!canAutoStartSiteGeneration(generationKey)) return
    generate()
  }, [shouldAutoStart, generationKey, generate])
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
              disabled={isGenerating || isReviewing || isDraftSaveBusy}
            >
              Regerar
            </Button>
          )}
          <div ref={setActionsEl} data-testid="site-work-actions" className="flex items-center" />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
        <SiteWorkBody
          sitePackage={sitePackage}
          isLoading={isLoading}
          isGenerating={isGenerating || shouldAutoStart}
          error={error}
          hasTranscription={hasTranscription}
          onGenerate={() => generate()}
          onRetry={handleRetry}
          unreadableStored={!sitePackage && !!video.sitePackageStatus}
          onRegenerate={() => setIsRegenerateOpen(true)}
          editor={{
            actionsContainer: actionsEl,
            isReviewing,
            notify,
            onSaveDraft: saveDraft,
            onSaveReview: saveReview,
            onRetryNotify: retryNotify,
            onDirtyChange,
            onSaveBusyChange: setIsDraftSaveBusy,
          }}
        />
      </div>

      {(sitePackage || video.sitePackageStatus) && (
        <RegenerateDialog
          open={isRegenerateOpen}
          onOpenChange={setIsRegenerateOpen}
          status={sitePackage?.status ?? video.sitePackageStatus ?? 'draft'}
          onConfirm={() => generate({ overwrite: true })}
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
  /** A lista aponta um texto gravado que a leitura não trouxe (ilegível). */
  unreadableStored: boolean
  onRegenerate: () => void
  onRetry: () => void
  editor: {
    actionsContainer: HTMLElement | null
    isReviewing: boolean
    notify: SiteNotifyState
    onSaveDraft: (content: SitePackageContent) => Promise<void>
    onSaveReview: (content: SitePackageContent) => Promise<ReviewOutcome>
    onRetryNotify: () => void
    onDirtyChange?: (dirty: boolean, flush?: () => Promise<void>) => void
    onSaveBusyChange: (busy: boolean) => void
  }
}

function SiteWorkBody({
  sitePackage,
  isLoading,
  isGenerating,
  error,
  hasTranscription,
  onGenerate,
  unreadableStored,
  onRegenerate,
  onRetry,
  editor,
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

  if (!sitePackage && unreadableStored) {
    // Há texto gravado, mas ilegível: nada gera sozinho por cima dele; regerar
    // (com confirmação) sobrescreve.
    return (
      <div data-testid="site-work-unreadable" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-sm text-muted-foreground">O texto gravado deste episódio não pôde ser lido.</p>
        <Button variant="outline" onClick={onRegenerate} disabled={!hasTranscription}>
          Regerar
        </Button>
      </div>
    )
  }

  if (!sitePackage) {
    return (
      <div data-testid="site-work-empty" className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-sm text-muted-foreground">Este episódio ainda não tem texto para o site.</p>
        {hasTranscription ? (
          // Só quando a geração automática não se aplica (já gerado nesta sessão
          // e a releitura ainda sem pacote): "só se não existir", à mão.
          <Button onClick={onGenerate}>Gerar</Button>
        ) : (
          <p data-testid="site-work-no-transcription" className="text-xs text-muted-foreground">
            Indisponível: este episódio ainda não tem transcrição.
          </p>
        )}
      </div>
    )
  }

  // Nova geração ou nova revisão remontam o editor com o texto gravado.
  const editorKey = `${sitePackage.status}|${sitePackage.generatedAt}|${sitePackage.reviewedAt ?? ''}`

  return (
    <div data-testid="site-work-package" className="flex flex-col">
      {error && (
        <div
          data-testid="site-work-error"
          className="mx-4 mt-4 flex items-center justify-between gap-3 rounded-md border border-destructive px-3 py-2"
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
      <SitePackageEditor key={editorKey} sitePackage={sitePackage} {...editor} />
    </div>
  )
}
