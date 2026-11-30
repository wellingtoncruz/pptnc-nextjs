/**
 * Sync da IAra sem tela (story 33.30), executado como passo do build do site.
 *
 * Roda o MESMO Sync do botão "Sincronizar" (`syncVideos`), sem tela, com o
 * OAuth do dono do canal guardado no banco (renovado quando expirado — o
 * mesmo acesso do job do mídia kit). Não é Cloud Run Job nem tem agendamento
 * próprio: quem executa é o passo `sync-iara` do `apps/web/cloudbuild.yaml`
 * (só com `_SYNC=true`), dentro do Cloud Build, antes do `next build`; ou
 * alguém à mão. Saída != 0 derruba o build do site.
 *
 * Execução local (dev): npx tsx jobs/sync/run.ts
 * Usuário do canal: env opcional SYNC_YOUTUBE_USER_ID; sem ela, o primeiro
 * usuário com refresh token que a busca no banco devolver (em produção, fixar).
 *
 * Saída: o resultado do Sync em JSON numa linha e exit 0 quando `syncVideos`
 * termina sem lançar erro. Falhas best-effort dentro do Sync (miniatura,
 * embeddings) só vão ao log e a saída continua 0, igual ao botão. Falha que
 * interrompe (sem acesso, renovação recusada, erro do YouTube, do banco ou do
 * Sync) → mensagem no log e exit 1.
 */
import { PODCAST_ID } from '../../src/lib/firebase/config'
import { syncVideos, type SyncResult } from '../../src/lib/sync/sync-videos'
import { resolveStoredAccessToken } from '../../src/lib/youtube/stored-access-token'

export const SYNC_USER_ID_ENV = 'SYNC_YOUTUBE_USER_ID'

export async function runSyncJob(): Promise<SyncResult> {
  const accessToken = await resolveStoredAccessToken({
    userIdEnv: SYNC_USER_ID_ENV,
    consumer: 'iara-sync job',
  })
  return syncVideos(PODCAST_ID, accessToken)
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error) ?? String(error)
  } catch {
    return String(error)
  }
}

export async function main(): Promise<void> {
  try {
    console.log(`[iara-sync] starting — podcast ${PODCAST_ID}`)
    const result = await runSyncJob()
    console.log(JSON.stringify({ job: 'iara-sync', ok: true, podcastId: PODCAST_ID, result }))
  } catch (error) {
    console.error('[iara-sync] FATAL:', describeError(error))
    process.exit(1)
    return
  }
  // Explícito: clientes de Storage/Vertex podem segurar o event loop e travar
  // o passo do build do site.
  process.exit(0)
}

if (!process.env.VITEST) {
  void main()
}
