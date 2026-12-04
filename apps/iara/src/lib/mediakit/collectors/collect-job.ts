/**
 * Uma rodada do coletor do mediakit, com o resultado gravado para o dashboard.
 *
 * Separado de `jobs/mediakit/collect.ts` para ser testado sem rede.
 */
import { log } from '@/lib/logger'

import { runCollectors, selectAdapters, type CollectorAdapter } from './runner'

export interface CollectJobDeps {
  /** Grava o resultado da rodada. */
  record(ok: boolean, error: string | null): Promise<void>
  /** `MEDIAKIT_ADAPTERS`; ver `selectAdapters`. */
  adapterNames?: string
}

/** Devolve o código de saída: 0 se tudo deu certo, 1 se algo falhou. */
export async function runCollectJob(all: CollectorAdapter[], deps: CollectJobDeps): Promise<number> {
  let ok = false
  let error: string | null = null
  try {
    const adapters = selectAdapters(all, deps.adapterNames)
    console.log('[mediakit-collector] starting —', adapters.map((a) => a.name).join(', '))
    const report = await runCollectors(adapters)
    for (const adapter of report.adapters) {
      console.log(
        `[mediakit-collector] ${adapter.ok ? 'OK  ' : 'FAIL'} ${adapter.name}` +
          (adapter.ok ? ` → ${adapter.fields.join(', ')}` : ` → ${adapter.error}`)
      )
    }
    ok = report.ok
    error = ok
      ? null
      : report.adapters
          .filter((a) => !a.ok)
          .map((a) => `${a.name}: ${a.error ?? 'erro desconhecido'}`)
          .join('; ')
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
    console.error('[mediakit-collector] FATAL:', error)
  }

  try {
    await deps.record(ok, error && error.length > 500 ? `${error.slice(0, 497)}...` : error)
  } catch (err) {
    log('ERROR', 'Mediakit run status not saved', {
      error: err instanceof Error ? err.message : 'Unknown error',
    })
    return 1
  }
  return ok ? 0 : 1
}
