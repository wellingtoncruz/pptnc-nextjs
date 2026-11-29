/**
 * Minuto dos pontos principais na tela (Epic 33, stories 33.4 e 33.5).
 *
 * Exibição: `MM:SS`, ou `H:MM:SS` a partir de uma hora.
 * Entrada do produtor: `MM:SS` (minutos podem passar de 59) ou `H:MM:SS`/`HH:MM:SS`.
 */

/** Segundos → `MM:SS` (ou `H:MM:SS` a partir de uma hora). */
export function formatKeyPointTime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return h > 0 ? `${h}:${mmss}` : mmss
}

/** Texto digitado → segundos; `null` quando o formato é inválido. */
export function parseEditorKeyPointTime(value: string): number | null {
  const trimmed = value.trim()
  const withHours = trimmed.match(/^(\d{1,2}):([0-5]\d):([0-5]\d)$/)
  if (withHours) {
    const [, h, m, s] = withHours
    return Number(h) * 3600 + Number(m) * 60 + Number(s)
  }
  const minutesOnly = trimmed.match(/^(\d{1,3}):([0-5]\d)$/)
  if (minutesOnly) {
    const [, m, s] = minutesOnly
    return Number(m) * 60 + Number(s)
  }
  return null
}
