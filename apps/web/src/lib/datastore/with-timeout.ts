/**
 * Prazo para as leituras usadas na geração das páginas.
 *
 * O cliente do Firestore não tem prazo nos tipos públicos: por padrão uma
 * consulta espera até 300 s e retenta até 600 s. Com o banco travado, a
 * geração ficava pendurada. Aqui a geração para de esperar e falha; a chamada
 * de fundo segue até o prazo dela, mas o resultado é descartado.
 */

/**
 * Prazo de cada leitura do Firestore (decisão do Wellington, 27/11/2026).
 * Só para leituras: escritas não usam esta constante.
 */
export const FIRESTORE_READ_TIMEOUT_MS = 9_000;

/**
 * Teto da carga de dados de uma página inteira. Uma página faz várias
 * leituras (lista, documento, capítulos, relacionados); sem teto, a soma dos
 * prazos individuais passaria de 40 s com o banco lento.
 */
export const PAGE_DATA_TIMEOUT_MS = 20_000;

export class TimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`${label}: sem resposta em ${ms} ms`);
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimeoutError(label, ms)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
