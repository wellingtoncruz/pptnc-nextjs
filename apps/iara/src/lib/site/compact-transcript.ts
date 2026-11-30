/**
 * Transcrição compactada para o texto do site (Epic 33, decisão do Wellington
 * em 30/11/2026: "Compacte a cada 30 s.").
 *
 * Só o texto do site usa esta versão; capítulos e os demais usos do SRT
 * continuam recebendo o SRT cru.
 *
 * Regras:
 * - Agrupa os cues do SRT em janelas de 30 s: um novo grupo começa quando
 *   `inicio_do_cue - inicio_do_grupo >= 30` (segundos) ou quando o cue começa
 *   ANTES do início do grupo atual (fora de ordem).
 * - Cada grupo vira uma linha `[HH:MM:SS] texto…`, com o instante (truncado no
 *   segundo) do PRIMEIRO cue do grupo, sempre com hora — o mesmo formato que
 *   o prompt pede de volta nos pontos principais.
 * - O texto dos cues é concatenado com espaço; quebras de linha (inclusive
 *   linhas em branco dentro do texto de um cue) viram espaço.
 * - Os cues são achados pelo cabeçalho `[<índice>] <início> --> <fim>`, não
 *   pelas quebras de linha: aceita SRT normal, CRLF, SRT sem linha em branco
 *   entre cues e SRT "achatado" numa linha só (episódio `j5Qie7aCg7c` no DEV).
 * - Cabeçalho com tempo inválido (ex.: `xx:00:01`, minuto 61, formato VTT
 *   `MM:SS.mmm`) delimita o cue mas ele é descartado, com o seu texto; cue sem
 *   texto também.
 * - SRT vazio ou sem nenhum cue válido → string vazia.
 *
 * `siteTranscriptInput()` decide o que vai ao LLM: a compactada ou, quando ela
 * sai vazia com um SRT não vazio (formato não reconhecido), o SRT cru como antes.
 *
 * Funções puras: sem I/O, sem dependências.
 */

/** Tamanho da janela de compactação, em segundos. */
export const COMPACT_WINDOW_SECONDS = 30

/**
 * Delimitador de cue: qualquer `<início> --> <fim>`, com o índice opcional
 * antes, separados por QUALQUER espaço em branco. O índice entra no match para
 * que o número do cue seguinte não fique grudado no fim do texto do anterior;
 * ele precisa estar no começo do texto ou depois de um espaço. O início é
 * capturado cru e validado depois (`VALID_START`).
 */
const CUE_HEADER = /(?<=^|\s)(?:\d+\s+)?(\S+?)\s*-->\s*\S+/g

/** Início válido: `H:MM:SS[,.]mmm` (hora com 1 a 3 dígitos). */
const VALID_START = /^(\d{1,3}):(\d{2}):(\d{2})[,.](\d{1,3})$/

function formatHMS(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return [h, m, sec].map((n) => String(n).padStart(2, '0')).join(':')
}

interface Cue {
  start: number
  text: string
}

function parseCues(srt: string): Cue[] {
  const normalized = srt.replace(/\r\n?/g, '\n')
  const headers = [...normalized.matchAll(CUE_HEADER)]
  const cues: Cue[] = []
  headers.forEach((match, i) => {
    // Texto do cue: do fim do cabeçalho até o próximo cabeçalho (índice incluso nele).
    const textEnd = i + 1 < headers.length ? headers[i + 1].index! : normalized.length
    const text = normalized
      .slice(match.index! + match[0].length, textEnd)
      .replace(/\s+/g, ' ')
      .trim()
    const start = VALID_START.exec(match[1])
    if (!start || text === '') return
    const [h, m, s, ms] = start.slice(1, 5).map(Number)
    if (m >= 60 || s >= 60) return
    cues.push({ start: h * 3600 + m * 60 + s + ms / 1000, text })
  })
  return cues
}

/**
 * SRT → linhas `[HH:MM:SS] texto…` em blocos de 30 s. Ver regras no topo.
 */
export function compactTranscript(srt: string | undefined | null): string {
  if (!srt || typeof srt !== 'string') return ''

  const lines: string[] = []
  let groupStart: number | undefined
  let groupTexts: string[] = []

  const flush = () => {
    if (groupStart !== undefined && groupTexts.length > 0) {
      lines.push(`[${formatHMS(groupStart)}] ${groupTexts.join(' ')}`)
    }
  }

  for (const cue of parseCues(srt)) {
    if (
      groupStart === undefined ||
      cue.start < groupStart ||
      cue.start - groupStart >= COMPACT_WINDOW_SECONDS
    ) {
      flush()
      groupStart = cue.start
      groupTexts = []
    }
    groupTexts.push(cue.text)
  }
  flush()

  return lines.join('\n')
}

/**
 * Transcrição que vai ao LLM no texto do site.
 * - `compacted`: a versão em blocos de 30 s.
 * - `raw`: a compactação saiu vazia mas o SRT não é vazio (formato não
 *   reconhecido, ex.: VTT) — vai o SRT cru, como antes de 30/11. Quem chama
 *   registra o aviso.
 * - `empty`: não há transcrição.
 */
export function siteTranscriptInput(srt: string | undefined | null): {
  text: string
  mode: 'compacted' | 'raw' | 'empty'
} {
  if (!srt || typeof srt !== 'string' || srt.trim() === '') return { text: '', mode: 'empty' }
  const compacted = compactTranscript(srt)
  if (compacted !== '') return { text: compacted, mode: 'compacted' }
  return { text: srt, mode: 'raw' }
}
