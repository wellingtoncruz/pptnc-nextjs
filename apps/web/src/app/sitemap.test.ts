import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getTopicsWithEpisodes: vi.fn(),
}));

import sitemap from "./sitemap";
import { getEpisodes, getTopicsWithEpisodes } from "@/lib/datastore/episodes";

import type { Episode } from "@/types";

describe("sitemap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue([]);
  });

  it("inclui uma página por tema com a data do episódio mais recente do tema", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "ep-1", publishedAt: new Date("2026-03-01") },
    ] as unknown as Episode[]);
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue([
      { name: "Gestão", slug: "gestao", count: 4, latestPublishedAt: new Date("2026-02-10") },
      {
        name: "Inteligência Artificial",
        slug: "inteligencia-artificial",
        count: 9,
        latestPublishedAt: new Date("2026-03-01"),
      },
    ]);

    const result = await sitemap();

    const topicPages = result.filter((item) => item.url.includes("/temas/"));
    expect(topicPages).toEqual([
      expect.objectContaining({
        url: "https://pptnaocompila.com.br/temas/gestao",
        lastModified: new Date("2026-02-10"),
      }),
      expect.objectContaining({
        url: "https://pptnaocompila.com.br/temas/inteligencia-artificial",
        lastModified: new Date("2026-03-01"),
      }),
    ]);
    expect(result).toHaveLength(5 + 2 + 1);
  });

  it("propaga a falha de leitura dos temas", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([]);
    vi.mocked(getTopicsWithEpisodes).mockRejectedValue(new Error("topics down"));

    await expect(sitemap()).rejects.toThrow("topics down");
  });

  it("generates sitemap with static pages when no episodes", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([]);

    const result = await sitemap();

    expect(result).toHaveLength(5); // homepage, episodios, contato, sugerir-pauta, midiakit
    expect(result[0]).toEqual(
      expect.objectContaining({
        url: expect.stringMatching(/pptnaocompila\.com\.br$/),
        priority: 1.0,
        changeFrequency: "daily",
      })
    );
    expect(result[1]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/episodios"),
        priority: 0.9,
        changeFrequency: "daily",
      })
    );
    expect(result[2]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/contato"),
        priority: 0.5,
        changeFrequency: "monthly",
      })
    );
    expect(result[3]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/sugerir-pauta"),
        priority: 0.5,
        changeFrequency: "monthly",
      })
    );
    expect(result[4]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/midiakit"),
        priority: 0.6,
        changeFrequency: "monthly",
      })
    );
  });

  it("includes all episodes in sitemap", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "ep-1", publishedAt: new Date("2026-01-10") },
      { slug: "ep-2", publishedAt: new Date("2026-01-11") },
    ] as any);

    const result = await sitemap();

    expect(result).toHaveLength(7); // 5 static + 2 episodes
    expect(result[5]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/episodios/ep-1"),
        priority: 0.8,
        changeFrequency: "monthly",
      })
    );
    expect(result[6]).toEqual(
      expect.objectContaining({
        url: expect.stringContaining("/episodios/ep-2"),
        priority: 0.8,
        changeFrequency: "monthly",
      })
    );
  });

  it("sets appropriate priority values", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "test-ep", publishedAt: new Date() },
    ] as any);

    const result = await sitemap();

    const homePage = result.find((item) => item.url?.endsWith("pptnaocompila.com.br"));
    const episodesPage = result.find(
      (item) => item.url?.endsWith("/episodios")
    );
    const episodePage = result.find((item) =>
      item.url?.includes("/episodios/test-ep")
    );

    expect(homePage?.priority).toBe(1.0);
    expect(episodesPage?.priority).toBe(0.9);
    expect(episodePage?.priority).toBe(0.8);
  });

  it("uses episode publishedAt as lastModified", async () => {
    const publishDate = new Date("2026-01-10T12:00:00Z");
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "dated-ep", publishedAt: publishDate },
    ] as any);

    const result = await sitemap();

    const episodePage = result.find((item) =>
      item.url?.includes("/episodios/dated-ep")
    );
    expect(episodePage?.lastModified).toEqual(publishDate);
  });

  it("33.31: lastModified usa publishedAt, não displayDate", async () => {
    const publishDate = new Date("2026-11-20T12:00:00Z");
    vi.mocked(getEpisodes).mockResolvedValue([
      {
        slug: "agendado",
        publishedAt: publishDate,
        displayDate: new Date("2026-12-02T10:00:00Z"),
        scheduledPublishAt: new Date("2026-12-02T10:00:00Z"),
      },
    ] as unknown as Episode[]);

    const result = await sitemap();

    const episodePage = result.find((item) => item.url?.includes("/episodios/agendado"));
    const homePage = result.find((item) => item.url?.endsWith("pptnaocompila.com.br"));
    expect(episodePage?.lastModified).toEqual(publishDate);
    expect(homePage?.lastModified).toEqual(publishDate);
  });

  it("33.31: home, /episodios e /midiakit usam a maior publicação da lista", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      {
        slug: "agendado",
        publishedAt: new Date("2026-11-20T12:00:00Z"),
        displayDate: new Date("2026-12-02T10:00:00Z"),
        scheduledPublishAt: new Date("2026-12-02T10:00:00Z"),
      },
      {
        slug: "publicado",
        publishedAt: new Date("2026-11-25T10:00:30Z"),
        displayDate: new Date("2026-11-25T10:00:30Z"),
      },
    ] as unknown as Episode[]);

    const result = await sitemap();

    const esperado = new Date("2026-11-25T10:00:30Z");
    expect(result.find((i) => i.url?.endsWith("pptnaocompila.com.br"))?.lastModified).toEqual(esperado);
    expect(result.find((i) => i.url?.endsWith("/episodios"))?.lastModified).toEqual(esperado);
    expect(result.find((i) => i.url?.includes("/midiakit"))?.lastModified).toEqual(esperado);
  });

  it("uses latest episode date for dynamic static pages", async () => {
    const latestDate = new Date("2026-03-15T10:00:00Z");
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "latest-ep", publishedAt: latestDate },
      { slug: "older-ep", publishedAt: new Date("2026-01-01") },
    ] as any);

    const result = await sitemap();

    const homePage = result.find((item) => item.url?.endsWith("pptnaocompila.com.br"));
    const episodesPage = result.find((item) => item.url?.endsWith("/episodios"));
    const midiakit = result.find((item) => item.url?.includes("/midiakit"));

    expect(homePage?.lastModified).toEqual(latestDate);
    expect(episodesPage?.lastModified).toEqual(latestDate);
    expect(midiakit?.lastModified).toEqual(latestDate);
  });

  it("uses fixed date for rarely-changing pages", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "ep", publishedAt: new Date("2026-03-20") },
    ] as any);

    const result = await sitemap();

    const contato = result.find((item) => item.url?.includes("/contato"));
    const sugerirPauta = result.find((item) => item.url?.includes("/sugerir-pauta"));
    const fixedDate = new Date("2026-01-01");

    expect(contato?.lastModified).toEqual(fixedDate);
    expect(sugerirPauta?.lastModified).toEqual(fixedDate);
  });

  // No build, o build falha; nunca um sitemap sem episódios.
  it("propaga a falha de leitura", async () => {
    vi.mocked(getEpisodes).mockRejectedValue(new Error("Datastore unavailable"));

    await expect(sitemap()).rejects.toThrow("Datastore unavailable");
  });
});
