import { cleanTranscriptText } from "./clean";
import {
  parseSrt,
  groupSegmentsIntoParagraphsWithTimestamps,
  type TranscriptParagraph,
} from "./parse-srt";

/**
 * Story 33.2: monta os parágrafos da transcrição na geração da página.
 *
 * Agrupa os trechos originais do SRT pela regra atual (fim de frase, pausa
 * acima de 3 s ou último trecho), sem alterar os pontos de quebra, e só depois
 * limpa o texto de cada parágrafo; parágrafo que fica vazio (só marcas) some.
 * Mesma entrada, mesma saída; blocos inválidos do SRT são ignorados e nunca há
 * erro.
 */
export function buildTranscriptParagraphs(srt: string | undefined | null): TranscriptParagraph[] {
  if (!srt) return [];

  return groupSegmentsIntoParagraphsWithTimestamps(parseSrt(srt))
    .map((paragraph) => ({ ...paragraph, text: cleanTranscriptText(paragraph.text) }))
    .filter((paragraph) => paragraph.text.length > 0);
}
