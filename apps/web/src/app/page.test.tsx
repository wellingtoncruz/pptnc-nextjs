import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getLatestEpisode: vi.fn(),
  getTopicsWithEpisodes: vi.fn(),
}));

vi.mock("@/components/episode/episode-card", () => ({
  EpisodeCard: ({ episode }: { episode: { title: string; slug: string } }) => (
    <a href={`/episodios/${episode.slug}`}>{episode.title}</a>
  ),
}));

vi.mock("@/components/home/featured-episode-hero", () => ({
  FeaturedEpisodeHero: ({ episode }: { episode: { title: string } }) => (
    <div data-testid="featured">{episode.title}</div>
  ),
}));

vi.mock("@/components/episode/subscription-cta", () => ({
  SubscriptionCta: () => <div data-testid="subscription-cta" />,
}));

import { getEpisodes, getLatestEpisode, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import HomePage, { dynamic, revalidate } from "./page";

import type { Episode } from "@/types";

const episode = (id: string): Episode =>
  ({ id, slug: `ep-${id}`, title: `Episódio ${id}` }) as unknown as Episode;

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue([]);
  });

  it("mostra o destaque e os anteriores sem repetir o destaque", async () => {
    vi.mocked(getLatestEpisode).mockResolvedValue(episode("1"));
    vi.mocked(getEpisodes).mockResolvedValue([episode("1"), episode("2"), episode("3")]);

    render(await HomePage());

    expect(screen.getByTestId("featured")).toHaveTextContent("Episódio 1");
    expect(screen.getByRole("link", { name: "Episódio 2" })).toHaveAttribute("href", "/episodios/ep-2");
    expect(screen.queryByRole("link", { name: "Episódio 1" })).toBeNull();
  });

  // Falha de leitura propaga; nunca uma home vazia.
  it("propaga a falha de leitura do destaque", async () => {
    vi.mocked(getLatestEpisode).mockRejectedValue(new Error("firestore down"));
    vi.mocked(getEpisodes).mockResolvedValue([]);

    await expect(HomePage()).rejects.toThrow("firestore down");
  });

  it("propaga a falha de leitura da lista", async () => {
    vi.mocked(getLatestEpisode).mockResolvedValue(episode("1"));
    vi.mocked(getEpisodes).mockRejectedValue(new Error("firestore down"));

    await expect(HomePage()).rejects.toThrow("firestore down");
  });

  it("33.27: um bloco JSON-LD com WebSite, Organization e PodcastSeries", async () => {
    vi.mocked(getLatestEpisode).mockResolvedValue(episode("1"));
    vi.mocked(getEpisodes).mockResolvedValue([episode("1")]);

    const { container } = render(await HomePage());

    const scripts = container.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const data = JSON.parse(scripts[0].innerHTML);
    expect(data["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual([
      "WebSite",
      "Organization",
      "PodcastSeries",
    ]);
  });

  it("regenera a cada 1 h e falha o build se virar dinâmica", () => {
    expect(revalidate).toBe(3600);
    expect(dynamic).toBe("error");
  });

  describe("story 33.9: seção Temas", () => {
    const topic = (name: string, slug: string) => ({
      name,
      slug,
      count: 1,
      latestPublishedAt: new Date("2026-01-01T00:00:00Z"),
    });

    it("um link por tema com página, na ordem da listagem, entre anteriores e o convite", async () => {
      vi.mocked(getLatestEpisode).mockResolvedValue(episode("1"));
      vi.mocked(getEpisodes).mockResolvedValue([episode("1"), episode("2")]);
      vi.mocked(getTopicsWithEpisodes).mockResolvedValue([
        topic("Carreira", "carreira"),
        topic("Gestão", "gestao"),
        topic("Inteligência Artificial", "inteligencia-artificial"),
      ]);

      const { container } = render(await HomePage());

      const heading = screen.getByRole("heading", { level: 2, name: "Temas" });
      const temas = Array.from(container.querySelectorAll('a[href^="/temas/"]'));
      expect(temas.map((a) => a.getAttribute("href"))).toEqual([
        "/temas/carreira",
        "/temas/gestao",
        "/temas/inteligencia-artificial",
      ]);
      expect(screen.queryByRole("link", { name: "Todos" })).toBeNull();

      const anteriores = screen.getByRole("heading", { name: "Episódios anteriores" });
      const cta = screen.getByTestId("subscription-cta");
      expect(anteriores.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(heading.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("propaga a falha de leitura dos temas", async () => {
      vi.mocked(getLatestEpisode).mockResolvedValue(episode("1"));
      vi.mocked(getEpisodes).mockResolvedValue([episode("1")]);
      vi.mocked(getTopicsWithEpisodes).mockRejectedValue(new Error("topics down"));

      await expect(HomePage()).rejects.toThrow("topics down");
    });
  });
});
