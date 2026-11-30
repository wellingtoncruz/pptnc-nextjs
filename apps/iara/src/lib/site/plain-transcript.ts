/**
 * Transcrição em texto puro para o texto do site (Epic 33, decisão do Wellington
 * de 30/11/2026: "Vamos trabalhar com o texto puro de payload para o modelo,
 * não é necessário marcações de tempo, isso vai reduzir ainda mais o custo.").
 *
 * Substitui a transcrição compactada em blocos de 30 s (`[HH:MM:SS] texto…`),
 * que deixou de existir. Só o texto do site usa esta versão; capítulos e os
 * demais usos do SRT não mudam.
 *
 * Regras:
 * - Fonte preferida: `transcriptionTXT`. Normalizada para texto corrido: as
 *   quebras de linha (inclusive CRLF e linhas em branco) viram espaço e os
 *   espaços repetidos colapsam num só.
 * - TXT vazio (ou só espaços): o texto sai do `transcriptionSRT`, sem os
 *   índices e sem os carimbos de tempo. Os cabeçalhos são achados pelo padrão
 *   `[<índice>] <início> --> <fim>`, não pelas quebras de linha: aceita SRT
 *   normal, CRLF, SRT sem linha em branco entre cues e SRT "achatado" numa
 *   linha só (`1 00:00:00,040 --> 00:00:03,240 Quando a gente...  2 00:00:01,719 --> ...`).
 * - Os dois vazios: texto vazio (`source: 'empty'`), e a geração responde
 *   `MISSING_TRANSCRIPTION`.
 *
 * Funções puras: sem I/O, sem dependências (usadas também na tela, para saber
 * se o episódio tem transcrição).
 */

/** Tempo de SRT/VTT: `H:MM:SS,mmm`, `HH:MM:SS.mmm` ou `MM:SS.mmm` (milissegundos opcionais). */
const TIME = String.raw`(?:\d{1,3}:)?\d{1,2}:\d{2}(?:[,.]\d{1,3})?`

/**
 * Cabeçalho de cue: índice opcional, início `-->` fim e, opcionalmente, as
 * configurações de posição do VTT (`align:start position:0%`). O índice só
 * conta se estiver no começo do texto ou depois de um espaço, para não comer
 * o fim de um número do texto do cue anterior.
 */
const CUE_HEADER = new RegExp(
  String.raw`(?<=^|\s)(?:\d+\s+)?${TIME}\s*-->\s*${TIME}(?:[^\S\n]+[a-zA-Z-]+:\S+)*`,
  'g'
)

/** Quebras de linha e espaços repetidos → um espaço; sem espaço nas pontas. */
export function normalizePlainText(text: string | undefined | null): string {
  if (!text || typeof text !== 'string') return ''
  return text.replace(/\s+/g, ' ').trim()
}

/** SRT → texto corrido, sem índices nem carimbos de tempo. */
export function srtToPlainText(srt: string | undefined | null): string {
  if (!srt || typeof srt !== 'string') return ''
  const withoutHeaders = srt
    .replace(/^﻿/, '')
    .replace(/^WEBVTT[^\n]*\n?/, '')
    .replace(CUE_HEADER, ' ')
  return normalizePlainText(withoutHeaders)
}

export interface SiteTranscriptSource {
  transcriptionTXT?: string | null
  transcriptionSRT?: string | null
}

/**
 * Transcrição que vai ao LLM no texto do site: o TXT normalizado ou, sem TXT,
 * o texto extraído do SRT. `source` diz de onde veio (para o log e o lote).
 */
export function siteTranscriptText(video: SiteTranscriptSource): {
  text: string
  source: 'txt' | 'srt' | 'empty'
} {
  const fromTxt = normalizePlainText(video.transcriptionTXT)
  if (fromTxt !== '') return { text: fromTxt, source: 'txt' }
  const fromSrt = srtToPlainText(video.transcriptionSRT)
  if (fromSrt !== '') return { text: fromSrt, source: 'srt' }
  return { text: '', source: 'empty' }
}

/** O episódio tem transcrição utilizável pelo texto do site. */
export function hasSiteTranscript(video: SiteTranscriptSource): boolean {
  return siteTranscriptText(video).source !== 'empty'
}
