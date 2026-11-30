/**
 * API route para gerar o pacote do site de um episódio via LLM
 * (Epic 33, story 33.3).
 *
 * POST: gera resumo, 5 a 7 pontos principais (frases, sem tempo desde
 * 30/11/2026) e o texto sobre os convidados, com a persona writer, o prompt
 * `prompts.site.site_package` de Configurações e a transcrição em texto puro
 * como anexo. Temperatura 0,3.
 *
 * Grava como Rascunho (`draft`), com `generatedAt`. Gerar de novo sobrescreve,
 * volta para Rascunho e remove `reviewedAt`.
 *
 * Story 33.5: quando o pacote anterior estava Revisado, o site é avisado logo
 * depois de gravar o Rascunho (o texto sai do site), e o resultado do aviso vai
 * no resultado (`siteNotify`). Aviso que falha não desfaz a geração.
 *
 * A geração em si (pré-requisitos, LLM, validação, gravação) está em
 * `lib/site/generate-site-package.ts`, usada também pelo lote do passivo (33.7),
 * um script local fora do git (roteiro: `epic-33-runbook-lote.md`).
 *
 * `?mode=async` → 202 + jobId (padrão de jobs do Epic 27); sem o parâmetro,
 * responde de forma síncrona.
 *
 * Corpo `{ onlyIfAbsent: true }` (geração automática da tela e "Tentar
 * novamente" de episódio sem texto, revisão de 30/11/2026): nunca sobrescreve.
 * Se o episódio já tem pacote (em qualquer estado, mesmo ilegível), não chama o
 * LLM e devolve `{ alreadyExists: true }` (a tela relê e mostra o pacote
 * existente); a gravação é `if-absent`, na transação, para a corrida entre a
 * checagem e o fim da geração. Sem o corpo (Regerar), sobrescreve.
 */

import { NextResponse } from 'next/server'

import { auth } from '@/lib/auth'
import {
  authExpiredResponse,
  createErrorResponse,
  notFoundResponse,
} from '@/lib/api/video-field-handler'
import { PODCAST_ID } from '@/lib/firebase/config'
import { createJob } from '@/lib/firebase/jobs-admin'
import { getPodcastAdmin } from '@/lib/firebase/podcasts-admin'
import { getVideoAdmin } from '@/lib/firebase/videos-admin'
import { runJobInBackground } from '@/lib/jobs/run-job-in-background'
import { LLMError } from '@/lib/llm/errors'
import { log } from '@/lib/logger'
import { prepareSitePackageGeneration } from '@/lib/site/generate-site-package'
import { notifySite, type NotifySiteResult } from '@/lib/site/notify-site'
import type { Podcast } from '@/types/podcast'
import type { SitePackageContent } from '@/types/site-package'

export const runtime = 'nodejs'

interface RouteContext {
  params: Promise<{ videoId: string }>
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const session = await auth()
  if (!session) {
    return authExpiredResponse()
  }

  const { videoId } = await context.params
  const isAsync = new URL(request.url).searchParams.get('mode') === 'async'
  const body = await request.json().catch(() => null)
  const onlyIfAbsent = !!body && typeof body === 'object' && (body as { onlyIfAbsent?: unknown }).onlyIfAbsent === true

  try {
    const [video, podcast] = await Promise.all([
      getVideoAdmin(PODCAST_ID, videoId),
      getPodcastAdmin(PODCAST_ID) as Promise<Podcast | null>,
    ])

    if (!video) {
      return notFoundResponse('Video')
    }

    if (!podcast) {
      return notFoundResponse('Podcast')
    }

    // Geração automática com pacote já gravado: nada a gerar (sem LLM).
    const existing = (video as unknown as Record<string, unknown>).sitePackage
    if (onlyIfAbsent && existing !== undefined && existing !== null) {
      log('INFO', 'Site package generation skipped: already has one', { videoId })
      return alreadyExistsResponse(isAsync, videoId)
    }

    const preparation = prepareSitePackageGeneration(video, podcast, { podcastId: PODCAST_ID })
    if (!preparation.ok) {
      return createErrorResponse(preparation.code, preparation.message, 400)
    }

    // Trabalho LLM + validação + gravação (função única, story 33.7), compartilhado
    // entre sync e async. Lança em falha; nada é gravado se a saída for inválida.
    const runGeneration = async (): Promise<{
      payload: (SitePackageContent & { siteNotify?: NotifySiteResult }) | { alreadyExists: true }
      usage: { promptTokens: number; completionTokens: number; totalTokens: number }
    }> => {
      if (onlyIfAbsent) {
        const result = await preparation.generate({ save: 'if-absent' })
        log('INFO', 'Site package generated via LLM (only if absent)', { videoId, saved: result.saved })
        return { payload: result.saved ? result.content : { alreadyExists: true }, usage: result.usage }
      }

      const result = await preparation.generate({ save: 'overwrite' })
      const { content, usage } = result
      const previousStatus = result.saved ? result.previousStatus : null

      log('INFO', 'Site package generated via LLM', { videoId, mode: isAsync ? 'async' : 'sync', previousStatus })

      // Era Revisado: o texto sai do site agora, não na regeneração seguinte.
      if (previousStatus === 'reviewed') {
        const siteNotify = await notifySite({ type: 'episode', videoId })
        return { payload: { ...content, siteNotify }, usage }
      }

      return { payload: content, usage }
    }

    if (isAsync) {
      const jobId = await createJob(PODCAST_ID, { type: 'site-package', context: { videoId } })
      void runJobInBackground(PODCAST_ID, jobId, async () => {
        const { payload, usage } = await runGeneration()
        return { result: payload, usage }
      })
      return NextResponse.json({ jobId, podcastId: PODCAST_ID, status: 'pending' }, { status: 202 })
    }

    const { payload } = await runGeneration()
    return NextResponse.json({ data: payload })
  } catch (error) {
    if (error instanceof LLMError) {
      const status = error.code === 'RATE_LIMIT' ? 429 : error.code === 'INVALID_RESPONSE' ? 422 : 500
      log('WARN', 'LLM error during site package generation', {
        videoId,
        code: error.code,
        message: error.message,
      })
      return createErrorResponse(error.code, error.message, status)
    }

    log('ERROR', 'Failed to generate site package', {
      videoId,
      error: error instanceof Error ? error.message : 'Unknown error',
    })
    return createErrorResponse('INTERNAL_ERROR', 'Erro ao gerar o texto do site', 500)
  }
}

/**
 * Resposta de "já existe" da geração automática, no mesmo formato do modo
 * pedido: síncrono devolve direto; assíncrono cria um job que termina na hora
 * (a tela segue o mesmo caminho de polling).
 */
async function alreadyExistsResponse(isAsync: boolean, videoId: string): Promise<NextResponse> {
  const payload = { alreadyExists: true as const }
  if (!isAsync) return NextResponse.json({ data: payload })
  const jobId = await createJob(PODCAST_ID, { type: 'site-package', context: { videoId } })
  void runJobInBackground(PODCAST_ID, jobId, async () => ({ result: payload }))
  return NextResponse.json({ jobId, podcastId: PODCAST_ID, status: 'pending' }, { status: 202 })
}
