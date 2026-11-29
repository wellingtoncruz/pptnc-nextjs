import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getEpisodesCount: vi.fn(),
  getTopicsWithEpisodes: vi.fn(),
}));

vi.mock("@/components/episode/episode-card", () => ({
  EpisodeCard: ({ episode }: { episode: { title: string } }) => (
    <div data-testid="episode-card">{episode.title}</div>
  ),
}));

const notFoundError = new Error("NEXT_NOT_FOUND");
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw notFoundError;
  }),
}));

import { getEpisodes, getEpisodesCount, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import NumberedEpisodesPage, {
  dynamic,
  generateMetadata,
  generateStaticParams,
  revalidate,
} from "./page";

import type { Episode } from "@/types";

const episode = (id: string) => ({ id, slug: `ep-${id}`, title: `Episode ${id}` }) as unknown as Episode;
const params = (n: string) => ({ params: Promise.resolve({ n }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getEpisodesCount).mockResolvedValue(248); // 21 páginas
  vi.mocked(getTopicsWithEpisodes).mockResolvedValue([]);
  vi.mocked(getEpisodes).mockImplementation(async (options) =>
    Array.from({ length: 12 }, (_, i) => episode(String((options?.offset ?? 0) + i + 1)))
  );
});

describe("/episodios/pagina/[n]", () => {
  it("revalidate de 1 h", () => {
    expect(revalidate).toBe(3600);
  });

  it("dynamic = error", () => {
    expect(dynamic).toBe("error");
  });

  it("última página (21) renderiza sem 404", async () => {
    render(await NumberedEpisodesPage(params("21")));
    expect(screen.getByText(/Mostrando 241-248 de 248 episódios/)).toBeInTheDocument();
  });

  it("metadata da última página", async () => {
    const m = await generateMetadata(params("21"));
    expect(m.title).toContain("Página 21");
    expect(String(m.alternates?.canonical)).toMatch(/\/episodios\/pagina\/21$/);
  });

  it("generateMetadata propaga falha de leitura", async () => {
    vi.mocked(getEpisodesCount).mockRejectedValue(new Error("firestore down"));
    await expect(generateMetadata(params("2"))).rejects.toThrow("firestore down");
  });

  it("generateStaticParams gera de 2 até a última", async () => {
    const result = await generateStaticParams();
    expect(result).toEqual(Array.from({ length: 20 }, (_, i) => ({ n: String(i + 2) })));
  });

  it("generateStaticParams sem páginas além da 1", async () => {
    vi.mocked(getEpisodesCount).mockResolvedValue(12);
    expect(await generateStaticParams()).toEqual([]);
  });

  it("generateStaticParams propaga falha de leitura", async () => {
    vi.mocked(getEpisodesCount).mockRejectedValue(new Error("firestore down"));
    await expect(generateStaticParams()).rejects.toThrow("firestore down");
  });

  it("página 3 mostra os episódios 25 a 36", async () => {
    render(await NumberedEpisodesPage(params("3")));
    expect(getEpisodes).toHaveBeenCalledWith({ limit: 12, offset: 24 });
    const cards = screen.getAllByTestId("episode-card").map((c) => c.textContent);
    expect(cards[0]).toBe("Episode 25");
    expect(cards.at(-1)).toBe("Episode 36");
    expect(screen.getByText(/Mostrando 25-36 de 248 episódios/)).toBeInTheDocument();
  });

  it.each(["999", "22", "abc", "1", "0", "02"])("%s responde 404", async (n) => {
    await expect(NumberedEpisodesPage(params(n))).rejects.toBe(notFoundError);
  });

  it("propaga falha de leitura", async () => {
    vi.mocked(getEpisodes).mockRejectedValue(new Error("firestore down"));
    await expect(NumberedEpisodesPage(params("2"))).rejects.toThrow("firestore down");
  });

  it("33.27: og:image e twitter:image na imagem padrão", async () => {
    const m = await generateMetadata(params("3"));
    expect(m.openGraph?.images).toEqual([
      { url: "/og-image.png", width: 1200, height: 630, alt: "Podcast PPT Não Compila" },
    ]);
    expect(m.twitter?.images).toEqual(["/og-image.png"]);
  });

  it("33.27: um bloco JSON-LD CollectionPage da própria página, ligado ao WebSite", async () => {
    const { container } = render(await NumberedEpisodesPage(params("3")));
    const m = await generateMetadata(params("3"));

    const scripts = container.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const data = JSON.parse(scripts[0].innerHTML);
    expect(data["@type"]).toBe("CollectionPage");
    expect(data.name).toBe(m.title);
    expect(data.description).toBe(m.description);
    expect(data.url).toMatch(/\/episodios\/pagina\/3$/);
    expect(data.isPartOf).toMatchObject({ "@type": "WebSite", "@id": expect.stringMatching(/\/#website$/) });
  });

  it("metadata com título e canonical próprios por página", async () => {
    const m3 = await generateMetadata(params("3"));
    const m4 = await generateMetadata(params("4"));
    expect(m3.title).toContain("Página 3");
    expect(String(m3.alternates?.canonical)).toMatch(/\/episodios\/pagina\/3$/);
    expect(m4.title).not.toBe(m3.title);
    expect(m4.alternates?.canonical).not.toBe(m3.alternates?.canonical);
    expect(m3.openGraph?.url).toBe("/episodios/pagina/3");
    expect(m3.robots).toEqual({ index: true, follow: true });
  });

  it.each(["999", "abc"])("metadata de %s não é de página válida", async (n) => {
    const m = await generateMetadata(params(n));
    expect(m.alternates).toBeUndefined();
    expect(m.robots).toBeUndefined();
  });
});
