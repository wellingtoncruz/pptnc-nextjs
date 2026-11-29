/**
 * Parágrafos de um texto corrido, separados por linha em branco (story 33.6).
 * Sem dependência de servidor: usada também em componentes de cliente.
 */
export function toParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0);
}
