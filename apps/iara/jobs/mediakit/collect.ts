/**
 * Entrypoint do Cloud Run Job `mediakit-collector` (Epic 30).
 *
 * Asset APARTADO (arquitetura v4): roda os adapters em sequência com falha
 * isolada e sai. Disparo: Cloud Scheduler → API do Cloud Run (OIDC).
 * Imagem: `Dockerfile.mediakit-collector` (sem Chromium).
 *
 * Execução local (dev): npx tsx jobs/mediakit/collect.ts
 * Fontes por tenant: MEDIAKIT_ADAPTERS (ver `selectAdapters`).
 * Exit 0 = todos os adapters ok; 1 = pelo menos um falhou (os que passaram
 * JÁ escreveram — dado parcial é melhor que nenhum; o exit≠0 é o sinal de
 * monitoração). O resultado vai para `ingestion_status/mediakit`, que o
 * dashboard da IAra mostra.
 */
import { writeMediakitRunStatus } from '../../src/lib/firebase/ingestion-status-admin'
import { brightdataSocialsAdapter } from '../../src/lib/mediakit/collectors/brightdata-socials'
import { runCollectJob } from '../../src/lib/mediakit/collectors/collect-job'
import { iaraCountsAdapter } from '../../src/lib/mediakit/collectors/iara-counts'
import { spotifyAdapter } from '../../src/lib/mediakit/collectors/spotify'
import { youtubeAdapter } from '../../src/lib/mediakit/collectors/youtube'

const ALL_ADAPTERS = [iaraCountsAdapter, youtubeAdapter, spotifyAdapter, brightdataSocialsAdapter]

runCollectJob(ALL_ADAPTERS, {
  record: writeMediakitRunStatus,
  adapterNames: process.env.MEDIAKIT_ADAPTERS,
}).then(
  (code) => process.exit(code),
  (error) => {
    console.error('[mediakit-collector] FATAL:', error instanceof Error ? error.message : error)
    process.exit(1)
  }
)
