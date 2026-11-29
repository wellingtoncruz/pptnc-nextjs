import { describe, it, expect } from "vitest";

import { parseEpisodeDeepLink } from "./episode-deep-link";

describe("parseEpisodeDeepLink", () => {
  it("lê timestamp e aba válidos", () => {
    expect(parseEpisodeDeepLink("?t=754&tab=capitulos")).toEqual({
      timestamp: 754,
      tab: "capitulos",
    });
  });

  it("ignora timestamp inválido ou negativo", () => {
    expect(parseEpisodeDeepLink("?t=abc").timestamp).toBeUndefined();
    expect(parseEpisodeDeepLink("?t=-5").timestamp).toBeUndefined();
    expect(parseEpisodeDeepLink("?t=").timestamp).toBeUndefined();
  });

  it("aceita sufixo como antes (parseInt): ?t=90s vale 90", () => {
    expect(parseEpisodeDeepLink("?t=90s").timestamp).toBe(90);
    expect(parseEpisodeDeepLink("?t=120abc").timestamp).toBe(120);
  });

  it("aceita t=0", () => {
    expect(parseEpisodeDeepLink("?t=0").timestamp).toBe(0);
  });

  it("ignora aba desconhecida", () => {
    expect(parseEpisodeDeepLink("?tab=xpto").tab).toBeUndefined();
  });

  it("sem query devolve vazio", () => {
    expect(parseEpisodeDeepLink("")).toEqual({ timestamp: undefined, tab: undefined });
  });
});
