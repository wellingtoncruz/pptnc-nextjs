import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock the datastore module
vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getEpisodesCount: vi.fn(),
  getTopicsWithEpisodes: vi.fn(),
}));

// Mock the EpisodeCard component
vi.mock("@/components/episode/episode-card", () => ({
  EpisodeCard: ({ episode, variant }: { episode: { title: string }; variant: string }) => (
    <div data-testid="episode-card" data-variant={variant}>
      {episode.title}
    </div>
  ),
}));

// Mock the TopicFilter component
vi.mock("@/components/episode/topic-filter", () => ({
  TopicFilter: ({ topics, activeTopic }: { topics: string[]; activeTopic?: string }) => (
    <div data-testid="topic-filter" data-active={activeTopic}>
      {topics.map((t) => (
        <span key={t} data-testid="topic-badge">{t}</span>
      ))}
    </div>
  ),
}));

import {
  getEpisodes,
  getEpisodesCount,
  getTopicsWithEpisodes,
} from "@/lib/datastore/episodes";
import EpisodesPage, { dynamic, metadata, revalidate } from "./page";

const mockGetEpisodes = vi.mocked(getEpisodes);
const mockGetEpisodesCount = vi.mocked(getEpisodesCount);
const mockGetTopicsWithEpisodes = vi.mocked(getTopicsWithEpisodes);
const topicsNamed = (...names: string[]) =>
  names.map((name) => ({
    name,
    slug: name.toLowerCase(),
    count: 1,
    latestPublishedAt: new Date("2026-01-01"),
  }));

// Helper to create mock episodes
const createMockEpisode = (id: string, title: string) => ({
  id,
  slug: `episode-${id}`,
  title,
  description: "Test description",
  publishedAt: new Date("2026-01-12T12:00:00Z"),
  displayDate: new Date("2026-01-12T12:00:00Z"),
  duration: 3600,
  youtubeId: id,
  thumbnails: {
    default: { url: "", width: 120, height: 90 },
    medium: { url: "", width: 320, height: 180 },
    high: { url: "", width: 480, height: 360 },
  },
  thumbnailUrl: "https://example.com/thumb.jpg",
  channelId: "channel-1",
  channelTitle: "Test Channel",
  playlistId: "playlist-1",
  position: 0,
  statistics: {
    commentCount: "0",
    favoriteCount: "0",
    viewCount: "100",
    likeCount: "10",
  },
  contentDetails: {
    caption: "false",
    dimension: "2d",
    duration: "PT1H",
    definition: "hd",
    contentRating: {},
    projection: "rectangular",
    licensedContent: false,
  },
  guests: [],
  topics: [],
});

describe("EpisodesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no topics available
    mockGetTopicsWithEpisodes.mockResolvedValue([]);
  });

  it("33.27: og:image e twitter:image na imagem padrão", () => {
    expect(metadata.openGraph?.images).toEqual([
      { url: "/og-image.png", width: 1200, height: 630, alt: "Podcast PPT Não Compila" },
    ]);
    expect(metadata.twitter?.images).toEqual(["/og-image.png"]);
  });

  it("33.27: um bloco JSON-LD CollectionPage ligado ao WebSite", async () => {
    mockGetEpisodes.mockResolvedValue([createMockEpisode("1", "Ep 1")] as never);
    mockGetEpisodesCount.mockResolvedValue(1);

    const { container } = render(await EpisodesPage());

    const scripts = container.querySelectorAll('script[type="application/ld+json"]');
    expect(scripts).toHaveLength(1);
    const data = JSON.parse(scripts[0].innerHTML);
    expect(data["@type"]).toBe("CollectionPage");
    expect(data.name).toBe(metadata.title);
    expect(data.description).toBe(metadata.description);
    expect(data.url).toMatch(/\/episodios$/);
    expect(data.isPartOf).toMatchObject({ "@type": "WebSite", "@id": expect.stringMatching(/\/#website$/) });
  });

  it("metadata com canonical /episodios e revalidate de 1 h", () => {
    expect(metadata.title).toBe("Todos os Episódios do Podcast de Tecnologia");
    expect(String(metadata.alternates?.canonical)).toMatch(/\/episodios$/);
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(revalidate).toBe(3600);
    expect(dynamic).toBe("error");
  });

  it("com mais de uma página, traz link para /episodios/pagina/2", async () => {
    mockGetEpisodes.mockResolvedValue(
      Array.from({ length: 12 }, (_, i) => createMockEpisode(`${i + 1}`, `Episode ${i + 1}`))
    );
    mockGetEpisodesCount.mockResolvedValue(24);

    render(await EpisodesPage());

    expect(screen.getByRole("link", { name: "Página 2" })).toHaveAttribute(
      "href",
      "/episodios/pagina/2"
    );
  });

  it("renders episode list with cards", async () => {
    const mockEpisodes = [
      createMockEpisode("1", "Episode One"),
      createMockEpisode("2", "Episode Two"),
      createMockEpisode("3", "Episode Three"),
    ];
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(3);

    const page = await EpisodesPage();
    render(page);

    expect(screen.getByRole("heading", { name: "Episódios" })).toBeInTheDocument();
    expect(screen.getAllByTestId("episode-card")).toHaveLength(3);
    expect(screen.getByText("Episode One")).toBeInTheDocument();
    expect(screen.getByText("Episode Two")).toBeInTheDocument();
  });

  it("renders episode cards with compact variant", async () => {
    const mockEpisodes = [createMockEpisode("1", "Test Episode")];
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(1);

    const page = await EpisodesPage();
    render(page);

    const card = screen.getByTestId("episode-card");
    expect(card).toHaveAttribute("data-variant", "compact");
  });

  it("renders empty state when no episodes exist", async () => {
    mockGetEpisodes.mockResolvedValue([]);
    mockGetEpisodesCount.mockResolvedValue(0);

    const page = await EpisodesPage();
    render(page);

    expect(screen.getByText("Nenhum episódio ainda")).toBeInTheDocument();
    expect(screen.getByText("Voltar para Home")).toBeInTheDocument();
    expect(screen.queryAllByTestId("episode-card")).toHaveLength(0);
  });

  it("renders pagination when more than one page exists", async () => {
    const mockEpisodes = Array.from({ length: 12 }, (_, i) =>
      createMockEpisode(`${i + 1}`, `Episode ${i + 1}`)
    );
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(24); // 2 pages

    const page = await EpisodesPage();
    render(page);

    expect(screen.getByRole("navigation", { name: "Paginação de episódios" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Página 1" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Próxima" })).toBeInTheDocument();
  });

  it("does not render pagination for single page", async () => {
    const mockEpisodes = [createMockEpisode("1", "Only Episode")];
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(1);

    const page = await EpisodesPage();
    render(page);

    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("shows episode count text", async () => {
    const mockEpisodes = Array.from({ length: 5 }, (_, i) =>
      createMockEpisode(`${i + 1}`, `Episode ${i + 1}`)
    );
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(5);

    const page = await EpisodesPage();
    render(page);

    expect(screen.getByText(/Mostrando 1-5 de 5 episódios/)).toBeInTheDocument();
  });

  it("lê os 12 primeiros episódios", async () => {
    mockGetEpisodes.mockResolvedValue([createMockEpisode("1", "Test")]);
    mockGetEpisodesCount.mockResolvedValue(24);

    render(await EpisodesPage());

    expect(mockGetEpisodes).toHaveBeenCalledWith({ limit: 12, offset: 0 });
  });

  it("renders previous button disabled on first page", async () => {
    const mockEpisodes = [createMockEpisode("1", "Test")];
    mockGetEpisodes.mockResolvedValue(mockEpisodes);
    mockGetEpisodesCount.mockResolvedValue(24);

    const page = await EpisodesPage();
    render(page);

    const prevButton = screen.getByRole("button", { name: "Anterior" });
    expect(prevButton).toBeDisabled();
  });

  describe("topic filtering", () => {
    it("renders topic filter when topics exist", async () => {
      mockGetEpisodes.mockResolvedValue([createMockEpisode("1", "Test")]);
      mockGetEpisodesCount.mockResolvedValue(1);
      mockGetTopicsWithEpisodes.mockResolvedValue(topicsNamed("Agilidade", "Cloud", "DevOps"));

      const page = await EpisodesPage();
      render(page);

      expect(screen.getByTestId("topic-filter")).toBeInTheDocument();
      expect(screen.getAllByTestId("topic-badge")).toHaveLength(3);
    });

    it("does not render topic filter when no topics exist", async () => {
      mockGetEpisodes.mockResolvedValue([createMockEpisode("1", "Test")]);
      mockGetEpisodesCount.mockResolvedValue(1);
      mockGetTopicsWithEpisodes.mockResolvedValue([]);

      const page = await EpisodesPage();
      render(page);

      expect(screen.queryByTestId("topic-filter")).not.toBeInTheDocument();
    });

    it("chips na ordem recebida, sem tema ativo", async () => {
      mockGetEpisodes.mockResolvedValue([createMockEpisode("1", "Test")]);
      mockGetEpisodesCount.mockResolvedValue(1);
      mockGetTopicsWithEpisodes.mockResolvedValue(topicsNamed("Agilidade", "Cloud"));

      render(await EpisodesPage());

      const filter = screen.getByTestId("topic-filter");
      expect(filter).not.toHaveAttribute("data-active");
      expect(screen.getAllByTestId("topic-badge").map((b) => b.textContent)).toEqual([
        "Agilidade",
        "Cloud",
      ]);
    });

    it("links de paginação não carregam ?topic=", async () => {
      mockGetEpisodes.mockResolvedValue(
        Array.from({ length: 12 }, (_, i) => createMockEpisode(`${i + 1}`, `Episode ${i + 1}`))
      );
      mockGetEpisodesCount.mockResolvedValue(24);

      render(await EpisodesPage());

      expect(screen.getByRole("link", { name: "Próxima" })).toHaveAttribute(
        "href",
        "/episodios/pagina/2"
      );
    });
  });

  // Falha de leitura vira erro, nunca listagem vazia.
  describe("falha de leitura", () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it("propaga o erro da lista de episódios", async () => {
      mockGetEpisodes.mockRejectedValue(new Error("firestore down"));
      mockGetEpisodesCount.mockResolvedValue(0);
      mockGetTopicsWithEpisodes.mockResolvedValue([]);

      await expect(EpisodesPage()).rejects.toThrow(
        "firestore down"
      );
    });

    it("propaga o erro dos temas", async () => {
      mockGetEpisodes.mockResolvedValue([]);
      mockGetEpisodesCount.mockResolvedValue(0);
      mockGetTopicsWithEpisodes.mockRejectedValue(new Error("topics timeout"));

      await expect(EpisodesPage()).rejects.toThrow(
        "topics timeout"
      );
    });
  });
});
