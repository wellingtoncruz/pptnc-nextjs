import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { middleware } from "./middleware";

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

  it.each(["/episodios", "/episodios?page=2", "/episodios?topic=", "/episodios?topic=%2B%2B%2B", "/episodios/algum-slug?topic=Gestão", "/"])(
    "%s segue sem redirecionar",
    async (path) => {
      const response = await run(path);
      expect(response.headers.get("location")).toBeNull();
      expect(response.status).toBe(200);
    }
  );
});
