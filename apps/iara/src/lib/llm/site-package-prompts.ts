import { resolveVideoPlaceholders } from '@/lib/youtube/format-chapters'
import type { Persona, PromptField } from '@/types/podcast'
import type { Video } from '@/types/video'

/**
 * Montagem do prompt do pacote do site (Epic 33, story 33.3).
 *
 * Padrão de `newsletter-prompts.ts`: persona `writer`, `description` e
 * `expectedOutput` do prompt em Configurações (`prompts.site.site_package`),
 * formato JSON fixo no código. Os dados do episódio vão no prompt do usuário e
 * a transcrição vai como anexo (`generate-site-package.ts`). Desde 30/11/2026
 * (decisão do Wellington: "Vamos trabalhar com o texto puro de payload para o
 * modelo, não é necessário marcações de tempo") o anexo é a transcrição em texto
 * puro (`src/lib/site/plain-transcript.ts`) e os pontos principais voltam como
 * lista de frases, sem tempo.
 */

/** Temperatura explícita (montagem dos prompts do site, `epic-33-prompts-do-site.md`). */
export const SITE_PACKAGE_TEMPERATURE = 0.3

/**
 * Formato JSON fixo incluído no system prompt.
 * `keyPoints` é uma lista de frases, sem tempo (contrato com o site, 30/11/2026).
 */
export const SITE_PACKAGE_JSON_SCHEMA = `Retorne sua resposta exclusivamente como JSON no seguinte formato:

{
  "summary": "Resumo do episódio",
  "keyPoints": [
    "Frase do ponto principal"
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

/** Segundos → `HH:MM:SS`. */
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
 * User prompt com os dados do episódio: título, descrição, convidados e duração
 * (a linha da duração só entra quando o episódio tem duração: desde 30/11/2026
 * ela não é mais pré-requisito da geração).
 */
export function buildSitePackageUserPrompt(video: Video): string {
  const guests = (video.guests ?? []).filter((g) => g.name && g.name.trim() !== '')
  const guestsText = guests.length > 0 ? guests.map(formatGuest).join('; ') : 'Nenhum convidado informado'

  const lines = [
    `**Título:** ${video.title}`,
    `**Descrição:** ${video.description || ''}`,
    `**Convidados:** ${guestsText}`,
  ]
  if (video.duration && video.duration > 0) {
    lines.push(`**Duração:** ${formatDurationHMS(video.duration)}`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// Introdução do tema (Epic 33, story 33.10)
//
// Mesmo padrão: persona `writer`, `description` e `expectedOutput` de
// `prompts.site.site_topic_intro`, formato JSON fixo no código (`text`). Sem
// transcrição: o insumo são o nome do tema e os títulos dos seus episódios.
// ---------------------------------------------------------------------------

/** Temperatura explícita (montagem dos prompts do site, `epic-33-prompts-do-site.md`). */
export const SITE_TOPIC_INTRO_TEMPERATURE = 0.3

/** Formato JSON fixo incluído no system prompt. */
export const SITE_TOPIC_INTRO_JSON_SCHEMA = `Retorne sua resposta exclusivamente como JSON no seguinte formato:

{
  "text": "Introdução do tema"
}`

/** Dados do tema usados no prompt. */
export interface SiteTopicPromptData {
  name: string
  episodeTitles: string[]
}

/** Interpola `{{topic.name}}` e `{{topic.episodeCount}}`. */
function resolveTopicPlaceholders(template: string, topic: SiteTopicPromptData): string {
  const values: Record<string, string> = {
    name: topic.name,
    episodeCount: String(topic.episodeTitles.length),
  }
  return template.replace(/\{\{topic\.(\w+)\}\}/g, (_match, field: string) => values[field] ?? '')
}

/**
 * Interpola os placeholders do prompt configurado. Retorna null quando
 * `description` ou `expectedOutput` ficam vazios (prompt não configurado).
 */
export function resolveSiteTopicIntroPrompt(
  promptConfig: PromptField | undefined,
  topic: SiteTopicPromptData
): PromptField | null {
  if (!promptConfig) return null
  const description = resolveTopicPlaceholders(promptConfig.description ?? '', topic).trim()
  const expectedOutput = resolveTopicPlaceholders(promptConfig.expectedOutput ?? '', topic).trim()
  if (!description || !expectedOutput) return null
  return { description, expectedOutput }
}

/** System prompt: persona writer + tarefa + retorno esperado + formato JSON. */
export function buildSiteTopicIntroSystemPrompt(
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

${SITE_TOPIC_INTRO_JSON_SCHEMA}`
}

/** User prompt: nome do tema, quantidade e títulos dos episódios. */
export function buildSiteTopicIntroUserPrompt(topic: SiteTopicPromptData): string {
  const titles = topic.episodeTitles.map((title) => `- ${title}`).join('\n')
  return `**Tema:** ${topic.name}
**Quantidade de episódios:** ${topic.episodeTitles.length}
**Títulos dos episódios:**
${titles}`
}
