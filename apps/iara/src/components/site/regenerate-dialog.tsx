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
}

/** Textos aprovados no wireframe (tela 4); o do Revisado é a decisão 6 de 28/11. */
export const REGENERATE_MESSAGES: Record<SitePackageStatus, string> = {
  draft: 'O texto atual será substituído por um novo. As suas edições serão perdidas.',
  reviewed:
    'O texto revisado será substituído por um novo e o episódio volta para Rascunho. O texto sai do site até você revisar de novo.',
}

/**
 * Confirmação do "Regerar" do texto do site (Epic 33, story 33.4).
 * Cancelar não muda nada.
 */
export function RegenerateDialog({ open, onOpenChange, status, onConfirm }: RegenerateDialogProps) {
  const handleConfirm = () => {
    onOpenChange(false)
    onConfirm()
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Regerar o texto deste episódio?</AlertDialogTitle>
          <AlertDialogDescription>{REGENERATE_MESSAGES[status]}</AlertDialogDescription>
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
