/**
 * Slug do tema, derivado do nome (decisão da 33.8): minúsculas, sem acento,
 * palavras separadas por hífen. Mesma regra do slug de episódio gerado a
 * partir do título. Puro: roda no middleware, sem consultar o banco.
 */
export function topicSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // acentos
    .replace(/[^a-z0-9\s-]/g, "") // outros caracteres
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * Mapa slug → nome. Dois nomes com o mesmo slug interrompem a geração: uma
 * página de tema nunca pode ser ambígua.
 */
export function buildTopicIndex(names: readonly string[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const name of names) {
    const slug = topicSlug(name);
    if (!slug) {
      throw new Error(`Tema sem slug: "${name}" não gera endereço`);
    }
    const existing = index.get(slug);
    if (existing !== undefined && existing !== name) {
      throw new Error(`Temas com o mesmo slug "${slug}": "${existing}" e "${name}"`);
    }
    index.set(slug, name);
  }
  return index;
}
