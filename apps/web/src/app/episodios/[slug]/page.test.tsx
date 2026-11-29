import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

import type { Episode } from "@/types";

// Mock datastore before importing the page
vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodeBySlugWithTranscript: vi.fn(),
  getEpisodes: vi.fn(),
  getRelatedEpisodes: vi.fn().mockResolvedValue([]),
}));

// Mock chunks datastore
vi.mock("@/lib/datastore/chunks", () => ({
  getChaptersByVideoId: vi.fn().mockResolvedValue([]),
}));

// Mock Next.js navigation - notFound throws to stop execution like the real one
const mockNotFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  notFound: () => mockNotFound(),
}));

// Import after mocks are set up
import EpisodePage, { generateStaticParams, generateMetadata, dynamic, revalidate } from "./page";
import {
  getEpisodeBySlugWithTranscript,
  getEpisodes,
} from "@/lib/datastore/episodes";
import { getChaptersByVideoId } from "@/lib/datastore/chunks";

const createMockEpisode = (overrides?: Partial<Episode>): Episode => ({
  id: "abc123",
  slug: "test-episode",
  title: "Test Episode Title",
  description: "This is a test description for the episode.",
  publishedAt: new Date("2026-01-15T10:00:00Z"),
  duration: 3700,
  youtubeId: "abc123",
  thumbnailUrl: "https://example.com/thumb.jpg",
  thumbnails: {
    default: { url: "https://example.com/default.jpg", width: 120, height: 90 },
    medium: { url: "https://example.com/medium.jpg", width: 320, height: 180 },
    high: { url: "https://example.com/high.jpg", width: 480, height: 360 },
  },
  topics: ["tech", "ai"],
  guests: [],
  channelId: "channel123",
  channelTitle: "PPT Nao Compila",
  playlistId: "playlist123",
  position: 1,
  statistics: {
    commentCount: "100",
    favoriteCount: "50",
    viewCount: "10000",
    likeCount: "500",
  },
  contentDetails: {
    caption: "false",
    dimension: "2d",
    duration: "PT1H1M40S",
    definition: "hd",
    contentRating: {},
    projection: "rectangular",
    licensedContent: false,
  },
  ...overrides,
});

describe("EpisodePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders episode title and description", async () => {
    const mockEpisode = createMockEpisode();
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });
    render(Page);

    expect(screen.getByText("Test Episode Title")).toBeInTheDocument();
    expect(
      screen.getByText("This is a test description for the episode.")
    ).toBeInTheDocument();
  });

  it("renders episode topics", async () => {
    const mockEpisode = createMockEpisode({ topics: ["tech", "ai"] });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });
    render(Page);

    expect(screen.getByText("tech")).toBeInTheDocument();
    expect(screen.getByText("ai")).toBeInTheDocument();
  });

  it("calls notFound for invalid slug", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(null);

    await expect(
      EpisodePage({
        params: Promise.resolve({ slug: "invalid-slug" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mockNotFound).toHaveBeenCalled();
  });

  it("fetches episode by slug with transcript", async () => {
    const mockEpisode = createMockEpisode();
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "my-episode" }),
    });
    render(Page);

    expect(getEpisodeBySlugWithTranscript).toHaveBeenCalledWith("my-episode");
  });

  it("renders ContentTabs with description and transcript tabs", async () => {
    const mockEpisode = createMockEpisode({
      description: "Episode description here",
      transcriptSrt: `1
00:00:00,000 --> 00:00:05,000
Hello, welcome to the podcast!`,
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });
    render(Page);

    // ContentTabs section should be present
    expect(screen.getByRole("region", { name: /conteúdo do episódio/i })).toBeInTheDocument();
    // Both tabs should be present
    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /transcrição/i })).toBeInTheDocument();
    // Both contents should be in DOM for SEO
    expect(screen.getByText("Episode description here")).toBeInTheDocument();
    expect(screen.getByText(/Hello, welcome to the podcast!/)).toBeInTheDocument();
  });

  it("renders only description tab when transcript is missing", async () => {
    const mockEpisode = createMockEpisode({
      description: "Episode description here",
      transcriptSrt: undefined,
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });
    render(Page);

    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /transcrição/i })).not.toBeInTheDocument();
  });

  it("does not render ContentTabs when both description and transcript are missing", async () => {
    const mockEpisode = createMockEpisode({
      description: undefined,
      transcriptSrt: undefined,
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });
    render(Page);

    expect(screen.queryByRole("region", { name: /conteúdo do episódio/i })).not.toBeInTheDocument();
  });

  // Falha de leitura é erro, nunca página incompleta.
  it("propaga a falha de leitura do episódio (não vira 404 nem página vazia)", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockRejectedValue(new Error("firestore down"));

    await expect(
      EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) })
    ).rejects.toThrow("firestore down");
    expect(mockNotFound).not.toHaveBeenCalled();
  });

  it("propaga a falha de leitura dos capítulos (página incompleta não é gravada)", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(createMockEpisode());
    vi.mocked(getChaptersByVideoId).mockRejectedValueOnce(new Error("chapters timeout"));

    await expect(
      EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) })
    ).rejects.toThrow("chapters timeout");
  });

  it("falha em 20 s quando a carga de dados da página não termina", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(createMockEpisode());
      vi.mocked(getChaptersByVideoId).mockReturnValueOnce(new Promise(() => {}));

      let settled = false;
      const result = EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
      const assertion = expect(result).rejects.toThrow(/episode-page test-episode: sem resposta em 20000 ms/);
      result.catch(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(19_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("configuração da rota", () => {
  it("é pré-gerada com regeneração de 1 h e falha o build se virar dinâmica", () => {
    expect(revalidate).toBe(3600);
    expect(dynamic).toBe("error");
  });
});

describe("generateStaticParams", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns slugs for all episodes", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      createMockEpisode({ slug: "episode-1" }),
      createMockEpisode({ slug: "episode-2" }),
      createMockEpisode({ slug: "episode-3" }),
    ]);

    const params = await generateStaticParams();

    expect(params).toEqual([
      { slug: "episode-1" },
      { slug: "episode-2" },
      { slug: "episode-3" },
    ]);
  });

  it("propaga a falha de leitura (o build falha)", async () => {
    vi.mocked(getEpisodes).mockRejectedValue(new Error("firestore down"));

    await expect(generateStaticParams()).rejects.toThrow("firestore down");
  });

  it("returns empty array when no episodes", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([]);

    const params = await generateStaticParams();

    expect(params).toEqual([]);
  });
});

describe("generateMetadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns proper metadata for valid episode", async () => {
    const mockEpisode = createMockEpisode({
      title: "My Episode Title",
      description: "My episode description",
      slug: "my-episode",
      thumbnailUrl: "https://example.com/thumb.jpg",
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "my-episode" }),
    });

    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.title).toBe("My Episode Title");
    expect(metadata.description).toBe("My episode description");
    expect(metadata.openGraph?.title).toBe("My Episode Title");
    expect(metadata.openGraph?.description).toBe("My episode description");
  });

  it("truncates long descriptions at word boundary", async () => {
    const longDescription =
      "This is a very long description that exceeds 160 characters. It needs to be truncated for SEO purposes because meta descriptions should be concise and to the point for search engines to display properly.";
    const mockEpisode = createMockEpisode({ description: longDescription });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "test" }),
    });

    // Should truncate at word boundary, not exceed 160 chars
    expect(metadata.description!.length).toBeLessThanOrEqual(160);
    // Should contain expected beginning of text
    expect(metadata.description).toContain("This is a very long description");
    // Should end with complete word (no trailing space, no cut word)
    expect(metadata.description).toMatch(/\w$/);
  });

  it("returns fallback title for invalid episode", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(null);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "invalid" }),
    });

    expect(metadata.title).toBe("Episodio nao encontrado");
    expect(metadata.robots).toBeUndefined();
  });

  it("propaga a falha de leitura", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockRejectedValue(new Error("firestore down"));

    await expect(
      generateMetadata({ params: Promise.resolve({ slug: "test" }) })
    ).rejects.toThrow("firestore down");
  });

  it("uses fallback og-image when no thumbnail", async () => {
    const mockEpisode = createMockEpisode({ thumbnailUrl: "" });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "test" }),
    });

    const ogImages = metadata.openGraph?.images as Array<{ url: string }>;
    expect(ogImages?.[0]?.url).toBe("/og-image.png");
  });

  it("generates fallback description when missing", async () => {
    const mockEpisode = createMockEpisode({
      title: "Episode Title",
      description: "",
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "test" }),
    });

    expect(metadata.description).toBe(
      "Assista ao episodio Episode Title do PPT Nao Compila"
    );
  });

  it("includes Twitter card metadata", async () => {
    const mockEpisode = createMockEpisode();
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const metadata = await generateMetadata({
      params: Promise.resolve({ slug: "test" }),
    });

    expect(metadata.twitter?.card).toBe("summary_large_image");
    expect(metadata.twitter?.title).toBe(mockEpisode.title);
  });
});
