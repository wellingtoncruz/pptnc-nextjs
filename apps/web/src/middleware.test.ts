import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { isRateLimitedPath, middleware } from "./middleware";

const BASE = "https://pptnaocompila.com.br";

async function run(path: string) {
  return middleware(new NextRequest(new URL(path, BASE)));
}

describe("middleware: ?topic= antigo", () => {
  it.each([
    ["/episodios?topic=Intelig%C3%AAncia+Artificial", "/temas/inteligencia-artificial"],
    ["/episodios?topic=Intelig%C3%AAncia%20Artificial&page=3", "/temas/inteligencia-artificial"],
    ["/episodios?page=2&topic=Gest%C3%A3o", "/temas/gestao"],
    ["/episodios?topic=Xyz", "/temas/xyz"],
    ["/episodios?topic=Gest%C3%A3o&utm_source=y", "/temas/gestao?utm_source=y"],
    ["/episodios?utm_source=y&topic=Gest%C3%A3o&page=2&utm_medium=z", "/temas/gestao?utm_source=y&utm_medium=z"],
  ])("%s → 301 %s", async (from, to) => {
    const response = await run(from);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${BASE}${to}`);
  });

  it.each(["/episodios", "/episodios?topic=", "/episodios?topic=%2B%2B%2B", "/episodios/algum-slug?topic=Gestão", "/"])(
    "%s segue sem redirecionar",
    async (path) => {
      const response = await run(path);
      expect(response.headers.get("location")).toBeNull();
      expect(response.status).toBe(200);
    }
  );
});

describe("middleware: paginação antiga (33.24)", () => {
  it.each([
    ["/episodios?page=3", "/episodios/pagina/3"],
    ["/episodios?page=2", "/episodios/pagina/2"],
    ["/episodios?page=999", "/episodios/pagina/999"],
    ["/episodios?page=03", "/episodios/pagina/3"],
    ["/episodios?page=1", "/episodios"],
    ["/episodios?page=0", "/episodios"],
    ["/episodios?page=-5", "/episodios"],
    ["/episodios?page=abc", "/episodios"],
    ["/episodios?page=2.5", "/episodios"],
    ["/episodios?page=", "/episodios"],
    ["/episodios?page=3&utm_source=y", "/episodios/pagina/3?utm_source=y"],
    ["/episodios?utm_source=y&page=1", "/episodios?utm_source=y"],
    ["/episodios?topic=&page=2", "/episodios/pagina/2"],
    ["/episodios/pagina/1", "/episodios"],
    ["/episodios/pagina/1?utm_source=y", "/episodios?utm_source=y"],
  ])("%s → 301 %s", async (from, to) => {
    const response = await run(from);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${BASE}${to}`);
  });

  it("?topic= tem prioridade sobre ?page=", async () => {
    const response = await run("/episodios?page=2&topic=Gest%C3%A3o");
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(`${BASE}/temas/gestao`);
  });

  it.each([
    "/episodios/pagina/2",
    "/episodios/pagina/3?utm_source=y",
    "/episodios/pagina/abc",
    "/episodios/pagina/999",
    "/episodios/algum-slug?page=2",
  ])("%s segue sem redirecionar", async (path) => {
    const response = await run(path);
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
  });
});

describe("middleware: limite de pedidos (33.6)", () => {
  it("/api/revalidate fica fora do limite (a rota exige chave)", () => {
    expect(isRateLimitedPath("/api/revalidate")).toBe(false);
  });

  it.each(["/api", "/api/outra", "/contato", "/sugerir-pauta"])("%s segue limitado", (path) => {
    expect(isRateLimitedPath(path)).toBe(true);
  });
});
