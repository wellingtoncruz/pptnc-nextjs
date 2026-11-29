import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { isValidElement, type ReactElement, type ReactNode } from "react";

import type { Episode } from "@/types";

// Mock datastore before importing the page
vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodeBySlugWithTranscript: vi.fn(),
  getEpisodes: vi.fn(),
  getRelatedEpisodes: vi.fn().mockResolvedValue([]),
  getAdjacentEpisodes: vi.fn().mockResolvedValue({ previous: null, next: null }),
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
  getAdjacentEpisodes,
  getEpisodeBySlugWithTranscript,
  getEpisodes,
  getRelatedEpisodes,
} from "@/lib/datastore/episodes";
import { getChaptersByVideoId } from "@/lib/datastore/chunks";
import { EpisodeYouTubeWrapper } from "@/components/episode";

/** Acha, na árvore devolvida pela página, o elemento do componente cliente. */
function findWrapperElement(node: ReactNode): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findWrapperElement(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return null;
  if (node.type === EpisodeYouTubeWrapper) return node;
  return findWrapperElement(node.props.children as ReactNode);
}

const createMockEpisode = (overrides?: Partial<Episode>): Episode => ({
  id: "abc123",
  slug: "test-episode",
  title: "Test Episode Title",
  description: "This is a test description for the episode.",
  publishedAt: new Date("2026-01-15T10:00:00Z"),
  displayDate: new Date("2026-01-15T10:00:00Z"),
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

  // Story 33.2: limpeza e parágrafos no servidor; o SRT e o texto bruto não vão ao cliente.
  it("monta os parágrafos limpos no servidor e não passa o SRT nem o texto bruto ao cliente", async () => {
    const mockEpisode = createMockEpisode({
      transcript: "então [Música] vamos lá de [ __ ] jeito.",
      transcriptSrt: `1
00:00:00,000 --> 00:00:02,000
então [Música] vamos lá

2
00:00:02,000 --> 00:00:03,000
[Música]

3
00:00:03,000 --> 00:00:05,000
de [ __ ] jeito.`,
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);

    const Page = await EpisodePage({
      params: Promise.resolve({ slug: "test-episode" }),
    });

    const wrapper = findWrapperElement(Page);
    expect(wrapper).not.toBeNull();
    const props = wrapper!.props as {
      episode: Record<string, unknown>;
      transcriptParagraphs: unknown;
    };
    expect(props.transcriptParagraphs).toEqual([
      { startTime: 0, text: "então vamos lá de *** jeito." },
    ]);
    expect(props.episode).not.toHaveProperty("transcriptSrt");
    expect(props.episode).not.toHaveProperty("transcript");
    expect(props.episode.title).toBe("Test Episode Title");

    const serializedProps = JSON.stringify(props);
    expect(serializedProps).not.toContain("-->");
    expect(serializedProps).not.toContain("[Música]");

    render(Page);
    expect(screen.getByText(/então vamos lá de \*\*\* jeito\./)).toBeInTheDocument();
    expect(screen.queryByText(/\[Música\]/)).not.toBeInTheDocument();
    // o minuto do parágrafo continua clicável
    expect(screen.getByRole("button", { name: /ir para 0:00 no vídeo/i })).toBeInTheDocument();
  });

  it("não passa o SRT ao cliente mesmo com o link do Spotify resolvido", async () => {
    const mockEpisode = createMockEpisode({
      spotifyUrl: "https://spti.fi/curto",
      transcript: "texto bruto",
      transcriptSrt: `1
00:00:00,000 --> 00:00:02,000
Oi.`,
    });
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(mockEpisode);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue({ url: "https://open.spotify.com/episode/1" } as Response);

    try {
      const Page = await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
      const props = findWrapperElement(Page)!.props as { episode: Record<string, unknown> };
      expect(props.episode.spotifyUrl).toBe("https://open.spotify.com/episode/1");
      expect(props.episode).not.toHaveProperty("transcriptSrt");
      expect(props.episode).not.toHaveProperty("transcript");
    } finally {
      fetchSpy.mockRestore();
    }
  });


  it("não passa o SRT nem o texto bruto dos episódios relacionados ao cliente", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(createMockEpisode());
    vi.mocked(getRelatedEpisodes).mockResolvedValueOnce([
      createMockEpisode({
        id: "rel-1",
        slug: "relacionado",
        transcript: "texto bruto",
        transcriptSrt: `1
00:00:00,000 --> 00:00:02,000
[Música] oi.`,
      }),
    ]);

    const Page = await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
    const props = findWrapperElement(Page)!.props as {
      relatedEpisodes: Record<string, unknown>[];
    };
    expect(props.relatedEpisodes).toHaveLength(1);
    expect(props.relatedEpisodes[0].slug).toBe("relacionado");
    expect(props.relatedEpisodes[0]).not.toHaveProperty("transcriptSrt");
    expect(props.relatedEpisodes[0]).not.toHaveProperty("transcript");
  });

  it("story 33.9: carrega os vizinhos e entrega só endereço e título ao cliente", async () => {
    // O documento pode trazer outro slug; os vizinhos usam o pedido na URL.
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(
      createMockEpisode({ slug: "slug-do-documento" })
    );
    vi.mocked(getAdjacentEpisodes).mockResolvedValueOnce({
      previous: createMockEpisode({ id: "p", slug: "anterior", title: "Ep anterior", transcriptSrt: "x" }),
      next: createMockEpisode({ id: "n", slug: "proximo", title: "Ep próximo" }),
    });

    const Page = await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
    expect(getAdjacentEpisodes).toHaveBeenCalledWith("test-episode");
    const props = findWrapperElement(Page)!.props as {
      previousEpisode: unknown;
      nextEpisode: unknown;
    };
    expect(props.previousEpisode).toEqual({ slug: "anterior", title: "Ep anterior" });
    expect(props.nextEpisode).toEqual({ slug: "proximo", title: "Ep próximo" });

    render(Page);
    expect(screen.getByRole("link", { name: /episódio anterior/i })).toHaveAttribute(
      "href",
      "/episodios/anterior"
    );
    expect(screen.getByRole("link", { name: /próximo episódio/i })).toHaveAttribute(
      "href",
      "/episodios/proximo"
    );
  });

  it("story 33.9: episódio mais novo sai só com o anterior", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(createMockEpisode());
    vi.mocked(getAdjacentEpisodes).mockResolvedValueOnce({
      previous: createMockEpisode({ id: "p", slug: "anterior", title: "Ep anterior" }),
      next: null,
    });

    render(await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) }));
    expect(screen.getByRole("link", { name: /episódio anterior/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /próximo episódio/i })).toBeNull();
  });

  it("SRT só com marcas não gera parágrafos e a aba Transcrição não aparece", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(
      createMockEpisode({
        description: "Episode description here",
        transcriptSrt: `1
00:00:00,000 --> 00:00:02,000
[Música]

2
00:00:02,000 --> 00:00:04,000
[Aplausos]`,
      })
    );

    const Page = await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
    const props = findWrapperElement(Page)!.props as { transcriptParagraphs: unknown };
    expect(props.transcriptParagraphs).toEqual([]);

    render(Page);
    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /transcrição/i })).not.toBeInTheDocument();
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

describe("story 33.6: texto revisado na página e na descrição declarada", () => {
  const summary =
    "Neste episódio falamos de arquitetura de software em empresas grandes, dos erros mais comuns na adoção de microsserviços e de como medir se a mudança valeu a pena para o time e para o negócio.";
  const sitePackage = {
    summary,
    keyPoints: [{ time: 192, text: "Quando microsserviços não valem a pena" }],
    guestsText: "A convidada lidera a engenharia de uma fintech.",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("com pacote Revisado: meta, Open Graph e Twitter usam os primeiros 160 caracteres do resumo, cortados em fim de palavra", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(
      createMockEpisode({ sitePackage })
    );

    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "test-episode" }) });

    const expected = summary.substring(0, summary.substring(0, 160).lastIndexOf(" "));
    expect(metadata.description).toBe(expected);
    expect(metadata.description!.length).toBeLessThanOrEqual(160);
    expect(metadata.openGraph?.description).toBe(expected);
    expect(metadata.twitter?.description).toBe(expected);
  });

  it("resumo curto com quebras de linha vira uma linha só na descrição", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(
      createMockEpisode({ sitePackage: { ...sitePackage, summary: "Primeira frase.\n\nSegunda frase." } })
    );

    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "test-episode" }) });

    expect(metadata.description).toBe("Primeira frase. Segunda frase.");
  });

  it("sem pacote Revisado: os três seguem com a descrição do YouTube", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(createMockEpisode());

    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "test-episode" }) });

    expect(metadata.description).toBe("This is a test description for the episode.");
    expect(metadata.openGraph?.description).toBe("This is a test description for the episode.");
    expect(metadata.twitter?.description).toBe("This is a test description for the episode.");
  });

  it("a página mostra resumo, pontos e texto dos convidados; dados estruturados com o resumo inteiro", async () => {
    vi.mocked(getEpisodeBySlugWithTranscript).mockResolvedValue(
      createMockEpisode({ sitePackage, guests: [{ name: "Ana" }] })
    );

    const Page = await EpisodePage({ params: Promise.resolve({ slug: "test-episode" }) });
    const { container } = render(Page);

    expect(screen.getByRole("heading", { level: 2, name: "Sobre este episódio" })).toBeInTheDocument();
    expect(screen.getByText(summary)).toBeInTheDocument();
    expect(screen.getByText("Quando microsserviços não valem a pena")).toBeInTheDocument();
    expect(screen.getByText("A convidada lidera a engenharia de uma fintech.")).toBeInTheDocument();
    // A aba Descrição continua com a descrição do YouTube
    expect(screen.getByText("This is a test description for the episode.")).toBeInTheDocument();

    const jsonLd = JSON.parse(
      container.querySelector('script[type="application/ld+json"]')!.textContent!
    );
    expect(jsonLd.description).toBe(summary);
    expect(jsonLd.associatedMedia.description).toBe(summary);
  });
});
