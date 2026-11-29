import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getLatestEpisode: vi.fn(),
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

import { getEpisodes, getLatestEpisode } from "@/lib/datastore/episodes";
import HomePage, { dynamic, revalidate } from "./page";

import type { Episode } from "@/types";

const episode = (id: string): Episode =>
  ({ id, slug: `ep-${id}`, title: `Episódio ${id}` }) as unknown as Episode;

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it("regenera a cada 1 h e falha o build se virar dinâmica", () => {
    expect(revalidate).toBe(3600);
    expect(dynamic).toBe("error");
  });
});
