import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { generateSlugFromTitle } from "./episodes";

/**
 * Story 33.25: tabela de casos compartilhada com a cópia da regra na IAra.
 * Lida do disco por caminho relativo a este arquivo; mudar a regra do site
 * sem mudar a tabela quebra este teste (e muda endereços publicados).
 */
const FIXTURE = resolve(__dirname, "../../../../../packages/types/fixtures/slug-cases.json");

const cases = JSON.parse(readFileSync(FIXTURE, "utf8")) as { title: string; slug: string }[];

describe("generateSlugFromTitle × slug-cases.json", () => {
  it("a tabela não está vazia", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)("$title → $slug", ({ title, slug }) => {
    expect(generateSlugFromTitle(title)).toBe(slug);
  });
});
