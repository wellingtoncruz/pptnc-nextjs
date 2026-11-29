import { resolveVideoPlaceholders } from '@/lib/youtube/format-chapters'
import type { Persona, PromptField } from '@/types/podcast'
import type { Video } from '@/types/video'

/**
 * Montagem do prompt do pacote do site (Epic 33, story 33.3).
 *
 * Padrão de `newsletter-prompts.ts`: persona `writer`, `description` e
 * `expectedOutput` do prompt em Configurações (`prompts.site.site_package`),
 * formato JSON fixo no código. Os dados do episódio vão no prompt do usuário e
 * a transcrição SRT vai como anexo (montado na rota).
 */

/** Temperatura explícita: tarefa extrativa (tempos copiados do SRT), como capítulos. */
export const SITE_PACKAGE_TEMPERATURE = 0.3

/**
 * Formato JSON fixo incluído no system prompt.
 * O `time` de cada ponto vem como texto `HH:MM:SS`; o código converte.
 */
export const SITE_PACKAGE_JSON_SCHEMA = `Retorne sua resposta exclusivamente como JSON no seguinte formato:

{
  "summary": "Resumo do episódio",
  "keyPoints": [
    { "time": "HH:MM:SS", "text": "Frase do ponto principal" }
  ],
  "guestsText": "Texto sobre os convidados"
}`

/**
 * Interpola os placeholders `{{video.campo}}` do prompt configurado.
 *
 * Retorna null quando, depois da interpolação, `description` ou
 * `expectedOutput` ficam vazios (prompt não configurado).
 */
export function resolveSitePackagePrompt(
  promptConfig: PromptField | undefined,
  video: Video
): PromptField | null {
  if (!promptConfig) return null
  const videoData = video as unknown as Record<string, unknown>
  const description = resolveVideoPlaceholders(promptConfig.description ?? '', videoData).trim()
  const expectedOutput = resolveVideoPlaceholders(promptConfig.expectedOutput ?? '', videoData).trim()
  if (!description || !expectedOutput) return null
  return { description, expectedOutput }
}

/**
 * System prompt: persona writer + tarefa + retorno esperado + formato JSON.
 * Cai para textos vazios se a persona não estiver configurada.
 *
 * @param promptConfig - prompt já interpolado (ver `resolveSitePackagePrompt`)
 */
export function buildSitePackageSystemPrompt(
  persona: Persona | undefined,
  promptConfig: PromptField
): string {
  const role = persona?.role || ''
  const objective = persona?.objective || ''
  const resume = persona?.resume || ''

  return `Seu papel: ${role}
Seu objetivo: ${objective}
Seu contexto: ${resume}

## TAREFA
${promptConfig.description}

## RETORNO ESPERADO
${promptConfig.expectedOutput}

${SITE_PACKAGE_JSON_SCHEMA}`
}

/** Segundos → `HH:MM:SS`, o mesmo formato dos tempos do SRT. */
export function formatDurationHMS(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':')
}

function formatGuest(guest: NonNullable<Video['guests']>[number]): string {
  const details = [guest.role, guest.company].filter((v) => v && v.trim() !== '')
  return details.length > 0 ? `${guest.name} (${details.join(', ')})` : guest.name
}

/**
 * User prompt com os dados do episódio: título, descrição, convidados e duração.
 */
export function buildSitePackageUserPrompt(video: Video): string {
  const guests = (video.guests ?? []).filter((g) => g.name && g.name.trim() !== '')
  const guestsText = guests.length > 0 ? guests.map(formatGuest).join('; ') : 'Nenhum convidado informado'

  return `**Título:** ${video.title}
**Descrição:** ${video.description || ''}
**Convidados:** ${guestsText}
**Duração:** ${formatDurationHMS(video.duration ?? 0)}`
}
