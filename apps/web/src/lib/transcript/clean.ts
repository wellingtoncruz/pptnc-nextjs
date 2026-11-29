/**
 * Story 33.2: limpeza determinística da legenda automática do YouTube.
 *
 * - A marca de palavrão `[ __ ]` (qualquer quantidade de espaços ou
 *   sublinhados) vira `***`.
 * - As demais marcas entre colchetes (`[Música]`, `[Aplausos]`,
 *   `[limpando a garganta]`) são removidas; colchete colado a palavra
 *   (`array[0]`) não é marca e fica.
 * - Colchete sem fechar fica como está.
 * - Espaços repetidos que sobram da remoção viram um só, e não sobra espaço
 *   antes de pontuação (`então [Música], vamos` → `então, vamos`).
 *
 * O texto falado não muda: nada é reescrito, resumido ou corrigido.
 */

/** `[__]`, `[ __ ]`, `[ _ ]`, `[ _ _ ]`, `[__ __]` */
const PROFANITY_MARK = /\[[\s_]*_[\s_]*\]/g;

/** Trecho entre colchetes fechado, sem colchete dentro, não colado a palavra. */
const BRACKET_MARK = /(?<![\p{L}\p{N}_])\[[^[\]]*\]/gu;

const PROFANITY_REPLACEMENT = "***";

export function cleanTranscriptText(text: string): string {
  if (!text) return "";

  return text
    .replace(PROFANITY_MARK, PROFANITY_REPLACEMENT)
    .replace(BRACKET_MARK, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:!?])/g, "$1")
    .trim();
}
