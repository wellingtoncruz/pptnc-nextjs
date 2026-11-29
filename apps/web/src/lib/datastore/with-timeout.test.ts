import { describe, it, expect, vi, afterEach } from "vitest";

import {
  withTimeout,
  TimeoutError,
  FIRESTORE_READ_TIMEOUT_MS,
  PAGE_DATA_TIMEOUT_MS,
} from "./with-timeout";

describe("withTimeout", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("devolve o valor quando a promessa resolve antes do prazo", async () => {
    await expect(withTimeout(Promise.resolve(42), 1000, "leitura")).resolves.toBe(42);
  });

  it("propaga o erro original quando a promessa rejeita antes do prazo", async () => {
    await expect(
      withTimeout(Promise.reject(new Error("UNAVAILABLE")), 1000, "leitura")
    ).rejects.toThrow("UNAVAILABLE");
  });

  it("rejeita com TimeoutError e o rótulo quando o prazo vence", async () => {
    vi.useFakeTimers();
    const never = new Promise<number>(() => {});
    const result = withTimeout(never, 9_000, "episodes.list");
    const assertion = expect(result).rejects.toThrow(
      new TimeoutError("episodes.list", 9_000)
    );
    await vi.advanceTimersByTimeAsync(9_000);
    await assertion;
  });

  it("não dispara antes do prazo", async () => {
    vi.useFakeTimers();
    let settled = false;
    const never = new Promise<number>(() => {});
    withTimeout(never, 9_000, "x").catch(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(8_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });

  it("propaga o erro original e limpa o timer quando a promessa rejeita antes do prazo", async () => {
    vi.useFakeTimers();
    await expect(
      withTimeout(Promise.reject(new Error("UNAVAILABLE")), 9_000, "x")
    ).rejects.toThrow("UNAVAILABLE");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("limpa o timer quando a promessa resolve", async () => {
    vi.useFakeTimers();
    await withTimeout(Promise.resolve("ok"), 9_000, "x");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("prazo padrão das leituras do Firestore é 9 s", () => {
    expect(FIRESTORE_READ_TIMEOUT_MS).toBe(9_000);
  });

  it("teto da carga de dados de uma página é 20 s", () => {
    expect(PAGE_DATA_TIMEOUT_MS).toBe(20_000);
  });
});
