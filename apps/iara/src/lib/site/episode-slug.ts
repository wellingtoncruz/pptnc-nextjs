/**
 * Slug do episódio a partir do título (Story 33.25).
 *
 * Cópia fiel de `generateSlugFromTitle` do site (`apps/web/src/lib/datastore/episodes.ts`).
 * NÃO alterar a regra aqui sem alterar lá: o slug gravado pela IAra vira o
 * endereço do episódio no site. As duas funções passam pela mesma tabela de
 * casos (`packages/types/fixtures/slug-cases.json`).
 */
export function episodeSlugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Remove accents
    .replace(/[^a-z0-9\s-]/g, '') // Remove special chars
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Remove consecutive hyphens
    .replace(/^-|-$/g, '') // Remove leading/trailing hyphens
}
