// Single source of truth: Zod schema in @/lib/schemas/newsletter
export type { NewsletterStatus } from '@/types/newsletter'
import type { NewsletterStatus } from '@/types/newsletter'

/**
 * Limite do prompt de imagem editado pelo produtor (rota + textarea).
 * Deve ficar bem acima de qualquer prompt gerado pela Call 1, que não tem
 * limite: com 2000, prompts gerados maiores eram rejeitados e a rota caía
 * em silêncio no fluxo completo, gerando um prompt novo.
 */
export const EDITED_PROMPT_MAX_LENGTH = 10_000

export type NewsletterAction = 'generateDraft' | 'selectNews' | 'skipNews' | 'generateImage' | 'generateReport'

export class InvalidNewsletterTransitionError extends Error {
  constructor(
    public readonly currentStatus: NewsletterStatus,
    public readonly action: NewsletterAction
  ) {
    super(`Invalid newsletter transition: cannot apply action '${action}' to status '${currentStatus}'`)
    this.name = 'InvalidNewsletterTransitionError'
  }
}
