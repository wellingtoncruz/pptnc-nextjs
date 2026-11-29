'use client'

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import type { SitePackageStatus } from '@/types/site-package'

interface RegenerateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Estado atual do pacote: define o texto da confirmação. */
  status: SitePackageStatus
  onConfirm: () => void
  /** O que é regerado: o texto do episódio (padrão) ou a introdução do tema (story 33.10). */
  subject?: 'episode' | 'topic'
}

/** Textos aprovados no wireframe (tela 4); o do Revisado é a decisão 6 de 28/11. */
export const REGENERATE_MESSAGES: Record<SitePackageStatus, string> = {
  draft: 'O texto atual será substituído por um novo. As suas edições serão perdidas.',
  reviewed:
    'O texto revisado será substituído por um novo e o episódio volta para Rascunho. O texto sai do site até você revisar de novo.',
}

/** Textos da introdução do tema (story 33.10): os do episódio, ditos do tema. */
export const TOPIC_REGENERATE_MESSAGES: Record<SitePackageStatus, string> = {
  draft: 'O texto atual será substituído por um novo. As suas edições serão perdidas.',
  reviewed:
    'O texto revisado será substituído por um novo e o tema volta para Rascunho. O texto sai do site até você revisar de novo.',
}

const TITLES = {
  episode: 'Regerar o texto deste episódio?',
  topic: 'Regerar a introdução deste tema?',
} as const

/**
 * Confirmação do "Regerar" do texto do site (Epic 33, story 33.4).
 * Cancelar não muda nada.
 */
export function RegenerateDialog({
  open,
  onOpenChange,
  status,
  onConfirm,
  subject = 'episode',
}: RegenerateDialogProps) {
  const messages = subject === 'topic' ? TOPIC_REGENERATE_MESSAGES : REGENERATE_MESSAGES
  const handleConfirm = () => {
    onOpenChange(false)
    onConfirm()
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{TITLES[subject]}</AlertDialogTitle>
          <AlertDialogDescription>{messages[status]}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancelar</AlertDialogCancel>
          <Button variant="destructive" onClick={handleConfirm}>
            Regerar
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
