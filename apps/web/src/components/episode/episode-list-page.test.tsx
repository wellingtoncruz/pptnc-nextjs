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

import { getEpisodes, getEpisodesCount, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import {
  EpisodeListPage,
  loadEpisodeList,
  parsePageParam,
  totalPagesFor,
} from "./episode-list-page";

import type { Episode } from "@/types";

const episode = (id: string) => ({ id, slug: `ep-${id}`, title: `Episode ${id}` }) as unknown as Episode;

describe("parsePageParam", () => {
  it.each([
    ["2", 2],
    ["21", 21],
    ["1", null],
    ["0", null],
    ["02", null],
    ["abc", null],
    ["3abc", null],
    ["-3", null],
    ["2.5", null],
    ["", null],
    ["99999999999999999999", null],
  ])("%j → %j", (raw, expected) => {
    expect(parsePageParam(raw)).toBe(expected);
  });
});

describe("totalPagesFor", () => {
  it.each([
    [0, 1],
    [1, 1],
    [12, 1],
    [13, 2],
    [248, 21],
  ])("%i episódios → %i páginas", (count, pages) => {
    expect(totalPagesFor(count)).toBe(pages);
  });
});

describe("loadEpisodeList", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEpisodes).mockResolvedValue([episode("25")]);
    vi.mocked(getEpisodesCount).mockResolvedValue(248);
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue([
      { name: "Cloud", slug: "cloud", count: 1, latestPublishedAt: new Date() },
    ]);
  });

  it("página 3 lê os episódios 25 a 36", async () => {
    const data = await loadEpisodeList(3);
    expect(getEpisodes).toHaveBeenCalledWith({ limit: 12, offset: 24 });
    expect(data).toMatchObject({ page: 3, totalCount: 248, totalPages: 21, topics: ["Cloud"] });
  });

  it("falha de leitura propaga", async () => {
    vi.mocked(getEpisodesCount).mockRejectedValue(new Error("firestore down"));
    await expect(loadEpisodeList(2)).rejects.toThrow("firestore down");
  });
});

describe("EpisodeListPage", () => {
  it("renderiza cabeçalho, contagem, grade e paginação da página N", () => {
    const episodes = Array.from({ length: 12 }, (_, i) => episode(String(25 + i)));
    render(
      <EpisodeListPage page={3} episodes={episodes} totalCount={248} totalPages={21} topics={["Cloud"]} />
    );

    expect(screen.getByRole("heading", { level: 1, name: "Episódios" })).toBeInTheDocument();
    expect(screen.getByText(/Mostrando 25-36 de 248 episódios/)).toBeInTheDocument();
    expect(screen.getAllByTestId("episode-card")).toHaveLength(12);
    expect(screen.getByRole("link", { name: "Cloud" })).toHaveAttribute("href", "/temas/cloud");
    expect(screen.getByRole("link", { name: "Página 3" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Anterior" })).toHaveAttribute(
      "href",
      "/episodios/pagina/2"
    );
  });

  it("última página: contagem até o total", () => {
    render(
      <EpisodeListPage page={21} episodes={[episode("241")]} totalCount={248} totalPages={21} topics={[]} />
    );
    expect(screen.getByText(/Mostrando 241-248 de 248 episódios/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Próxima" })).toBeDisabled();
  });
});
