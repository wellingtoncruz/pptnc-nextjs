import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, it, expect } from "vitest";

/**
 * Invariantes de estrutura do HTML regular e das páginas pré-geradas.
 *
 * Um `loading.tsx` é uma fronteira de Suspense: a resposta sai em streaming
 * antes de o conteúdo chegar, e o conteúdo vem oculto e reposicionado por
 * script. `Suspense` em volta de conteúdo tem o mesmo efeito; o único
 * permitido é o do analytics (fallback nulo, sem conteúdo).
 */
const APP_DIR = __dirname;
const SRC_DIR = path.resolve(APP_DIR, "..");

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

const SUSPENSE_ALLOWED = [path.join(SRC_DIR, "components/analytics-provider.tsx")];

describe("sem conteúdo escondido por streaming", () => {
  it("nenhum loading.* em app/", () => {
    const loadings = listFiles(APP_DIR).filter((file) =>
      /^loading\.[a-z]+$/.test(path.basename(file))
    );
    expect(loadings.map((file) => path.relative(SRC_DIR, file))).toEqual([]);
  });

  it("Suspense só em components/analytics-provider.tsx", () => {
    const withSuspense = listFiles(SRC_DIR)
      .filter((file) => /\.(tsx|ts|jsx|js)$/.test(file) && !/\.test\.(tsx|ts)$/.test(file))
      .filter((file) => /\bSuspense\b/.test(stripComments(readFileSync(file, "utf8"))));
    expect(withSuspense).toEqual(SUSPENSE_ALLOWED);
  });

  it("o analytics-provider continua existindo (a guarda acima não fica vazia por engano)", () => {
    expect(existsSync(SUSPENSE_ALLOWED[0])).toBe(true);
  });
});

/**
 * Episódio, tema, home e a listagem (página 1 e numeradas) são pré-gerados. Ler `searchParams`, `headers()`,
 * `cookies()` ou `connection()` no servidor torna a rota dinâmica: cada visita
 * monta a página de novo e depende do banco. O link `?t=&tab=` do episódio é
 * lido no navegador (`parseEpisodeDeepLink`).
 */
describe.each([
  "episodios/[slug]/page.tsx",
  "temas/[slug]/page.tsx",
  "page.tsx",
  "episodios/page.tsx",
  "episodios/pagina/[n]/page.tsx",
])("app/%s sem API dinâmica", (relative) => {
  const source = stripComments(readFileSync(path.join(APP_DIR, relative), "utf8"));

  it.each(["searchParams", "headers(", "cookies(", "connection("])("não usa %s", (api) => {
    expect(source).not.toContain(api);
  });
});
