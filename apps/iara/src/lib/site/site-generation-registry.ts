/**
 * Registro das gerações da aba Site em andamento nesta sessão do navegador
 * (Epic 33, decisão do Wellington de 30/11/2026: "Ao clicar em um episódio que
 * ainda não possui os textos, esse pode iniciar a geração automaticamente.
 * [...] A mesma observação vale para Temas.").
 *
 * A área de trabalho é remontada a cada troca de item (`key`), e o efeito de
 * montagem roda duas vezes no StrictMode. Sem um registro fora do componente,
 * voltar a um item com o job ainda rodando (ou um efeito duplicado) dispararia
 * uma segunda geração paga. Aqui fica, por chave (`episode:<id>`, `topic:<id>`):
 *
 * - `running`: a promessa do job em andamento. Quem chegar depois se pendura
 *   nela em vez de iniciar outra (no máximo uma geração por item por vez).
 * - `failed`: a última geração falhou. A geração automática NÃO volta a
 *   disparar; a tela mostra o erro e "Tentar novamente" (geração explícita).
 * - `done`: a geração terminou bem nesta sessão. A geração automática também
 *   não volta a disparar para o item (se a tela ainda o vê como Novo, relê).
 *
 * O job continua no servidor mesmo que o produtor troque de item; o polling da
 * promessa segue até o fim, para o resultado chegar ao registro.
 *
 * Teto de acompanhamento (revisão de 30/11/2026): se o job não terminar em
 * 10 minutos, o polling é cancelado (sem polling infinito em segundo plano), o
 * item sai de `running` e fica `failed` com a mensagem do teto: a tela mostra o
 * erro com "Tentar novamente" e o "Regerar" volta a funcionar.
 *
 * Vive só na memória da aba (recarregar a página zera).
 */

type Entry =
  | { status: 'running'; promise: Promise<unknown> }
  | { status: 'failed'; message: string }
  | { status: 'done' }

const entries = new Map<string, Entry>()

/** Teto do acompanhamento de uma geração. */
export const SITE_GENERATION_TIMEOUT_MS = 10 * 60 * 1000

export const SITE_GENERATION_TIMEOUT_MESSAGE =
  'A geração passou de 10 minutos sem terminar e deixou de ser acompanhada. Use "Tentar novamente".'

/** O acompanhamento passou do teto. Não é `AbortError`: a tela mostra o erro. */
export class SiteGenerationTimeoutError extends Error {
  constructor() {
    super(SITE_GENERATION_TIMEOUT_MESSAGE)
    this.name = 'SiteGenerationTimeoutError'
  }
}

export function episodeGenerationKey(videoId: string): string {
  return `episode:${videoId}`
}

export function topicGenerationKey(topicId: string): string {
  return `topic:${topicId}`
}

/**
 * Inicia a geração do item ou, se já houver uma em andamento, devolve a
 * promessa dela (sem chamar `start`). `start` recebe o `signal` que o teto
 * cancela (passar ao polling).
 */
export function runSiteGeneration<T>(
  key: string,
  start: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number = SITE_GENERATION_TIMEOUT_MS
): Promise<T> {
  const current = entries.get(key)
  if (current?.status === 'running') return current.promise as Promise<T>

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new SiteGenerationTimeoutError())
    }, timeoutMs)
  })
  const work = start(controller.signal)
  // Depois do teto, a rejeição do polling cancelado não tem mais quem a trate.
  work.catch(() => undefined)
  const promise = Promise.race([work, timeout]).finally(() => clearTimeout(timer))
  entries.set(key, { status: 'running', promise })
  promise.then(
    () => {
      if (entries.get(key)?.status === 'running') entries.set(key, { status: 'done' })
    },
    (error: unknown) => {
      if (entries.get(key)?.status === 'running') {
        entries.set(key, {
          status: 'failed',
          message: error instanceof Error ? error.message : 'Erro desconhecido',
        })
      }
    }
  )
  return promise
}

/** Promessa da geração em andamento do item, se houver. */
export function getRunningSiteGeneration<T>(key: string): Promise<T> | undefined {
  const current = entries.get(key)
  return current?.status === 'running' ? (current.promise as Promise<T>) : undefined
}

/** Mensagem da última geração que falhou (e que não foi seguida de outra). */
export function getSiteGenerationFailure(key: string): string | undefined {
  const current = entries.get(key)
  return current?.status === 'failed' ? current.message : undefined
}

/**
 * A geração automática pode disparar para o item? Só se ele nunca teve geração
 * nesta sessão (nem em andamento, nem com erro, nem concluída).
 */
export function canAutoStartSiteGeneration(key: string): boolean {
  return !entries.has(key)
}

/** Só para testes. */
export function resetSiteGenerationRegistry(): void {
  entries.clear()
}
