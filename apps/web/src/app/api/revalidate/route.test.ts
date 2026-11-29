import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodeByVideoId: vi.fn(),
  getEpisodeBySlugWithTranscript: vi.fn(),
  fetchAllTopicsFromFirestore: vi.fn(),
  getEpisodesByTopic: vi.fn(),
}));

const { mockLogger } = vi.hoisted(() => ({
  mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/logger", () => ({ logger: mockLogger }));

import { revalidatePath, revalidateTag } from "next/cache";
import {
  fetchAllTopicsFromFirestore,
  getEpisodeBySlugWithTranscript,
  getEpisodeByVideoId,
  getEpisodesByTopic,
} from "@/lib/datastore/episodes";
import { POST } from "./route";

import type { Episode } from "@/types";

const KEY = "chave-de-teste-123";

function request(body: unknown, key?: string | null): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (key) headers["X-Revalidate-Key"] = key;
  return new Request("http://localhost/api/revalidate", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const episode = { id: "vid1", youtubeId: "vid1", slug: "episodio-um" } as unknown as Episode;

describe("POST /api/revalidate (story 33.6)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.SITE_REVALIDATE_KEY = KEY;
    vi.mocked(getEpisodeByVideoId).mockResolvedValue(episode);
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(episode);
    vi.mocked(fetchAllTopicsFromFirestore).mockResolvedValue([
      { name: "Inteligência Artificial", intro: "Introdução." },
      { name: "Gestão" },
    ]);
    vi.mocked(getEpisodesByTopic).mockResolvedValue([episode]);
  });

  afterEach(() => {
    delete process.env.SITE_REVALIDATE_KEY;
  });

  function expectNothingRevalidated() {
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  }

  /** Caminho do episódio: só a lista em cache expira (para ser relida), nenhuma página. */
  function expectOnlyListExpired() {
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(vi.mocked(revalidateTag).mock.calls).toEqual([["episodes", { expire: 0 }]]);
  }

  describe("chave", () => {
    it("sem a env: 503, aviso no log, nada regenerado", async () => {
      delete process.env.SITE_REVALIDATE_KEY;

      const res = await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(res.status).toBe(503);
      expect(mockLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("SITE_REVALIDATE_KEY"),
        expect.anything()
      );
      expectNothingRevalidated();
    });

    it("sem o cabeçalho: 401 sem detalhe no corpo, nada regenerado", async () => {
      const res = await POST(request({ type: "episode", videoId: "vid1" }));

      expect(res.status).toBe(401);
      expect(await res.text()).toBe("");
      expectNothingRevalidated();
      expect(getEpisodeByVideoId).not.toHaveBeenCalled();
    });

    it.each([
      ["diferente", "outra-chave"],
      ["prefixo da certa", KEY.slice(0, -1)],
      ["certa com sobra", `${KEY}x`],
    ])("chave %s: 401 sem detalhe, nada regenerado", async (_label, key) => {
      const res = await POST(request({ type: "episode", videoId: "vid1" }, key));

      expect(res.status).toBe(401);
      expect(await res.text()).toBe("");
      expectNothingRevalidated();
    });

    it("a chave não vai para o log", async () => {
      await POST(request({ type: "episode", videoId: "vid1" }, KEY));
      await POST(request({ type: "episode", videoId: "vid1" }, "errada"));

      const logged = JSON.stringify([
        mockLogger.info.mock.calls,
        mockLogger.warn.mock.calls,
        mockLogger.error.mock.calls,
      ]);
      expect(logged).not.toContain(KEY);
      expect(logged).not.toContain("errada");
    });
  });

  describe("corpo", () => {
    it.each([
      ["JSON inválido", "{"],
      ["tipo desconhecido", { type: "home" }],
      ["episódio sem videoId", { type: "episode" }],
      ["tema sem nome", { type: "topic", name: "  " }],
    ])("%s: 400, nada regenerado", async (_label, body) => {
      const res = await POST(request(body, KEY));
      expect(res.status).toBe(400);
      expectNothingRevalidated();
    });
  });

  describe("episódio", () => {
    it("regenera o episódio, a home, a listagem e as páginas numeradas e responde com a lista", async () => {
      const res = await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        revalidated: ["/episodios/episodio-um", "/", "/episodios", "/episodios/pagina/[n]"],
      });
      expect(getEpisodeByVideoId).toHaveBeenCalledWith("vid1");
      // leitura atual do documento antes de invalidar
      expect(getEpisodeBySlugWithTranscript).toHaveBeenCalledWith("episodio-um");
      expect(vi.mocked(revalidatePath).mock.calls).toEqual([
        ["/episodios/episodio-um"],
        ["/"],
        ["/episodios"],
        ["/episodios/pagina/[n]", "page"],
      ]);
    });

    it("expira a lista em cache antes de localizar o episódio (recém-público é achado)", async () => {
      await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(revalidateTag).toHaveBeenCalledWith("episodes", { expire: 0 });
      expect(vi.mocked(revalidateTag).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(getEpisodeByVideoId).mock.invocationCallOrder[0]
      );
    });

    it("videoId com espaços é aparado", async () => {
      const res = await POST(request({ type: "episode", videoId: "  vid1  " }, KEY));

      expect(res.status).toBe(200);
      expect(getEpisodeByVideoId).toHaveBeenCalledWith("vid1");
    });

    it("falha na primeira leitura (lista): 500 com a mensagem, nenhuma página invalidada", async () => {
      vi.mocked(getEpisodeByVideoId).mockRejectedValue(new Error("UNAVAILABLE lista"));

      const res = await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({
        error: { code: "READ_FAILED", message: "UNAVAILABLE lista" },
      });
      expect(getEpisodeBySlugWithTranscript).not.toHaveBeenCalled();
      expectOnlyListExpired();
    });

    it("leitura que não responde (timeout): 500, nenhuma página invalidada", async () => {
      vi.useFakeTimers();
      try {
        vi.mocked(getEpisodeBySlugWithTranscript).mockReturnValue(new Promise(() => {}));

        const pending = POST(request({ type: "episode", videoId: "vid1" }, KEY));
        await vi.advanceTimersByTimeAsync(20_000);
        const res = await pending;

        expect(res.status).toBe(500);
        expect((await res.json()).error.code).toBe("READ_FAILED");
        expectOnlyListExpired();
      } finally {
        vi.useRealTimers();
      }
    });

    it("episódio desconhecido: 404, nenhuma página regenerada", async () => {
      vi.mocked(getEpisodeByVideoId).mockResolvedValue(null);

      const res = await POST(request({ type: "episode", videoId: "nao-existe" }, KEY));

      expect(res.status).toBe(404);
      expectOnlyListExpired();
    });

    it("documento sumiu depois da lista: 404, nenhuma página regenerada", async () => {
      vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(null);

      const res = await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(res.status).toBe(404);
      expectOnlyListExpired();
    });

    it("leitura do documento falha: 500 com a mensagem, também no log, nenhuma página invalidada", async () => {
      vi.mocked(getEpisodeBySlugWithTranscript).mockRejectedValue(new Error("UNAVAILABLE"));

      const res = await POST(request({ type: "episode", videoId: "vid1" }, KEY));

      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        error: { code: "READ_FAILED", message: "UNAVAILABLE" },
      });
      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ error: "UNAVAILABLE" })
      );
      expectOnlyListExpired();
    });
  });

  describe("tema", () => {
    it("regenera a página do tema, com o cache dos temas expirado já", async () => {
      const res = await POST(request({ type: "topic", name: "Inteligência Artificial" }, KEY));

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ revalidated: ["/temas/inteligencia-artificial"] });
      expect(fetchAllTopicsFromFirestore).toHaveBeenCalled();
      expect(revalidateTag).toHaveBeenCalledWith("topics", { expire: 0 });
      expect(revalidatePath).toHaveBeenCalledWith("/temas/inteligencia-artificial");
    });

    it("nome com espaços é aparado", async () => {
      const res = await POST(request({ type: "topic", name: "  Inteligência Artificial  " }, KEY));

      expect(res.status).toBe(200);
      expect(revalidatePath).toHaveBeenCalledWith("/temas/inteligencia-artificial");
    });

    it("leitura que não responde (timeout): 500, nada invalidado", async () => {
      vi.useFakeTimers();
      try {
        vi.mocked(fetchAllTopicsFromFirestore).mockReturnValue(new Promise(() => {}));

        const pending = POST(request({ type: "topic", name: "Gestão" }, KEY));
        await vi.advanceTimersByTimeAsync(20_000);
        const res = await pending;

        expect(res.status).toBe(500);
        expect((await res.json()).error.code).toBe("READ_FAILED");
        expectNothingRevalidated();
      } finally {
        vi.useRealTimers();
      }
    });

    it("tema desconhecido: 404, nada regenerado", async () => {
      const res = await POST(request({ type: "topic", name: "Culinária" }, KEY));

      expect(res.status).toBe(404);
      expectNothingRevalidated();
    });

    it("tema sem episódio público (sem página): 404, nada regenerado", async () => {
      vi.mocked(getEpisodesByTopic).mockResolvedValue([]);

      const res = await POST(request({ type: "topic", name: "Gestão" }, KEY));

      expect(res.status).toBe(404);
      expectNothingRevalidated();
    });

    it("leitura do banco falha: 500 com a mensagem, nada invalidado", async () => {
      vi.mocked(fetchAllTopicsFromFirestore).mockRejectedValue(new Error("DEADLINE_EXCEEDED"));

      const res = await POST(request({ type: "topic", name: "Gestão" }, KEY));

      expect(res.status).toBe(500);
      expect((await res.json()).error).toEqual({
        code: "READ_FAILED",
        message: "DEADLINE_EXCEEDED",
      });
      expectNothingRevalidated();
    });
  });
});
