/**
 * Aviso ao site público (Epic 33, story 33.5).
 *
 * Chama a rota de revalidação do site (story 33.6) para que a página do
 * episódio (ou do tema) seja regenerada na hora:
 *
 *   POST {SITE_REVALIDATE_URL}
 *   X-Revalidate-Key: {SITE_REVALIDATE_KEY}
 *   { type: 'episode', videoId } | { type: 'topic', name }
 *
 * As duas envs são de runtime do serviço (nunca no `cloudbuild.yaml`, nunca no
 * navegador). A chave nunca vai para log nem para a mensagem de erro.
 *
 * Nunca lança: devolve sucesso (só quando o site respondeu 200) ou o motivo da
 * falha, para a tela mostrar ao produtor.
 */

import { log } from '@/lib/logger'

/** Prazo da chamada ao site. */
export const NOTIFY_SITE_TIMEOUT_MS = 15_000

export type NotifySiteTarget =
  | { type: 'episode'; videoId: string }
  | { type: 'topic'; name: string }

export type NotifySiteFailureCode = 'NOT_CONFIGURED' | 'HTTP_ERROR' | 'TIMEOUT' | 'NETWORK_ERROR'

export type NotifySiteResult =
  | { ok: true }
  | { ok: false; code: NotifySiteFailureCode; message: string }

/** Mensagem do caso de env ausente (matriz da spec). */
export const NOT_CONFIGURED_MESSAGE = 'aviso ao site não configurado'

async function readSiteErrorMessage(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { error?: { message?: unknown } }
    const message = body?.error?.message
    return typeof message === 'string' && message.trim() ? message.trim() : null
  } catch {
    return null
  }
}

function describeHttpFailure(status: number, siteMessage: string | null): string {
  if (status === 401) return 'o site recusou a chave do aviso (401)'
  if (siteMessage) return `o site respondeu ${status}: ${siteMessage}`
  return `o site respondeu ${status}`
}

export async function notifySite(target: NotifySiteTarget): Promise<NotifySiteResult> {
  const url = process.env.SITE_REVALIDATE_URL?.trim()
  const key = process.env.SITE_REVALIDATE_KEY?.trim()
  const logTarget = target.type === 'episode' ? { type: target.type, videoId: target.videoId } : { type: target.type, name: target.name }

  if (!url || !key) {
    log('WARN', 'Site notify not configured', {
      ...logTarget,
      hasUrl: !!url,
      hasKey: !!key,
    })
    return { ok: false, code: 'NOT_CONFIGURED', message: NOT_CONFIGURED_MESSAGE }
  }

  const body =
    target.type === 'episode'
      ? { type: 'episode', videoId: target.videoId }
      : { type: 'topic', name: target.name }

  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Revalidate-Key': key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(NOTIFY_SITE_TIMEOUT_MS),
      cache: 'no-store',
    })
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
    if (isTimeout) {
      log('WARN', 'Site notify timed out', { ...logTarget, timeoutMs: NOTIFY_SITE_TIMEOUT_MS })
      return {
        ok: false,
        code: 'TIMEOUT',
        message: `o site não respondeu em ${NOTIFY_SITE_TIMEOUT_MS / 1000} s`,
      }
    }
    const reason = error instanceof Error ? error.message : String(error)
    log('WARN', 'Site notify failed (network)', { ...logTarget, error: reason })
    return { ok: false, code: 'NETWORK_ERROR', message: `não foi possível falar com o site (${reason})` }
  }

  if (response.status === 200) {
    log('INFO', 'Site notified', logTarget)
    return { ok: true }
  }

  const siteMessage = await readSiteErrorMessage(response)
  log('WARN', 'Site notify rejected', { ...logTarget, status: response.status, siteMessage })
  return { ok: false, code: 'HTTP_ERROR', message: describeHttpFailure(response.status, siteMessage) }
}
