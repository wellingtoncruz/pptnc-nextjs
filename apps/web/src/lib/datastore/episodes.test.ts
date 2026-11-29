import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock next/cache before any imports that use it. Repasse que registra as
// chaves das funções em cache em execução (33.25: saber se a lista pública é
// lida de dentro do cache dos relacionados).
// `presetCache`: valor devolvido no lugar de executar `fn` (cache já cheio).
const { activeCacheKeys, presetCache } = vi.hoisted(() => ({
  activeCacheKeys: [] as string[],
  presetCache: new Map<string, unknown>(),
}));
vi.mock("next/cache", () => ({
  unstable_cache: <T extends (...args: unknown[]) => Promise<unknown>>(
    fn: T,
    keyParts?: string[],
    _options?: { revalidate?: number; tags?: string[] }
  ) =>
    (async (...args: unknown[]) => {
      const key = (keyParts ?? []).join("|");
      if (presetCache.has(key)) return presetCache.get(key);
      activeCacheKeys.push(key);
      try {
        return await fn(...args);
      } finally {
        activeCacheKeys.splice(activeCacheKeys.lastIndexOf(key), 1);
      }
    }) as unknown as T,
}));

// Mock functions for Firestore query chain
const mockWhere = vi.fn().mockReturnThis();
const mockOrderBy = vi.fn().mockReturnThis();
const mockSelect = vi.fn().mockReturnThis();
const mockGet = vi.fn();
const mockDocGet = vi.fn();
const mockNearestGet = vi.fn();
const mockBatchUpdate = vi.fn();
const mockBatchCommit = vi.fn().mockResolvedValue(undefined);

// Mock the @google-cloud/firestore module
vi.mock("@google-cloud/firestore", () => {
  class Firestore {
    collection(path?: string) {
      return {
        where: (...args: unknown[]) => {
          mockWhere(...args);
          return this.collection(path);
        },
        orderBy: (...args: unknown[]) => {
          mockOrderBy(...args);
          return this.collection(path);
        },
        select: (...args: unknown[]) => {
          mockSelect(...args);
          return this.collection(path);
        },
        get: () => mockGet(path),
        doc: (id: string) => ({ get: () => mockDocGet(id) }),
        findNearest: () => ({ get: () => mockNearestGet() }),
      };
    }
    batch() {
      return {
        update: (...args: unknown[]) => mockBatchUpdate(...args),
        commit: () => mockBatchCommit(),
      };
    }
  }

  const FieldValue = {
    serverTimestamp: () => "__SERVER_TIMESTAMP__",
  };

  return { Firestore, FieldValue };
});

// Logger espionado: a falha na gravação só registra log (33.31).
const { mockLogger } = vi.hoisted(() => ({
  mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/logger", () => ({ logger: mockLogger }));

// Mock the YouTube visibility helper — tests control responses per case.
const mockVisibilitySafe = vi.fn();
vi.mock("@/lib/youtube/visibility", () => ({
  fetchYouTubeVisibilitySafe: (...args: unknown[]) => mockVisibilitySafe(...args),
}));

import { resetFirestoreClient } from "./client";
import {
  getEpisodes,
  getEpisodesCount,
  getEpisodeBySlug,
  getEpisodeBySlugWithTranscript,
  getEpisodeByVideoId,
  getEpisodesByTopic,
  getAllTopics,
  getLatestEpisode,
  getTopicsWithEpisodes,
  clearTopicsCache,
  getRelatedEpisodes,
  getAdjacentEpisodes,
  fetchAllTopicsFromFirestore,
} from "./episodes";

// Sample mock document factory - matches Firestore document structure
// docId parameter sets the Firestore document ID (= YouTube video ID)
const createMockDocument = (overrides: Record<string, unknown> = {}, docId = "0dexQ7BDHME") => {
  const { ...dataOverrides } = overrides;

  const data = {
    title: "Agile Trends 2022 | PPT Não Compila ao vivo no evento",
    description: "O PPT Não Compila vai participar do maior evento...",
    publishedAt: "2022-04-06T13:12:55Z",
    duration: 4000,
    videoType: "episode",
    playlistId: "UUOvTsuQyJq-fpydse7BY2PQ",
    transcriptionTXT: "é [Música] [Aplausos] muito bem...",
    transcriptionSRT: "1\n00:00:00,300 --> 00:00:07,929\né\n...",
    thumbnails: {
      default: {
        url: "https://i.ytimg.com/vi/0dexQ7BDHME/default.jpg",
        width: 120,
        height: 90,
      },
      medium: {
        url: "https://i.ytimg.com/vi/0dexQ7BDHME/mqdefault.jpg",
        width: 320,
        height: 180,
      },
      high: {
        url: "https://i.ytimg.com/vi/0dexQ7BDHME/hqdefault.jpg",
        width: 480,
        height: 360,
      },
    },
    statistics: {
      commentCount: "1",
      favoriteCount: "0",
      viewCount: "153",
      likeCount: "4",
    },
    contentDetails: {
      caption: "false",
      dimension: "2d",
      duration: "PT1H26M25S",
      definition: "hd",
      contentRating: {},
      projection: "rectangular",
      licensedContent: false,
    },
    channelId: "UCOvTsuQyJq-fpydse7BY2PQ",
    channelTitle: "PPT Não Compila",
    position: 0,
    topics: ["javascript", "agile"],
    guests: [{ name: "John Doe", role: "Developer", company: "Acme" }],
    // Default to public so existing tests skip the YouTube reconciliation path.
    // Tests that exercise the reconciler override this explicitly.
    youtubePrivacyStatus: "public",
    ...dataOverrides,
  };

  return {
    id: docId,
    ref: { __docId: docId },
    data: () => data,
  };
};

// Create mock topic document
const createMockTopicDocument = (name: string) => ({
  id: name,
  data: () => ({ name, slug: name.toLowerCase() }),
});

describe("getEpisodes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("returns episodes sorted by publishedAt descending", async () => {
    const doc1 = createMockDocument({
      publishedAt: "2022-01-01T00:00:00Z",
    }, "video1");
    const doc2 = createMockDocument({
      publishedAt: "2022-02-01T00:00:00Z",
    }, "video2");

    mockGet.mockResolvedValue({
      docs: [doc2, doc1], // Firestore returns them ordered
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes).toHaveLength(2);
    expect(episodes[0].id).toBe("video2");
    expect(episodes[1].id).toBe("video1");
    expect(mockWhere).toHaveBeenCalledWith("videoType", "==", "episode");
    expect(mockOrderBy).toHaveBeenCalledWith("publishedAt", "desc");
  });

  it("lança quando a leitura volta sem nenhum episódio", async () => {
    mockGet.mockResolvedValue({ docs: [], empty: true });

    await expect(getEpisodes()).rejects.toThrow(/Nenhum episódio público/);
  });

  it("maps document fields correctly", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument()],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0]).toMatchObject({
      id: "0dexQ7BDHME",
      title: "Agile Trends 2022 | PPT Não Compila ao vivo no evento",
      description: "O PPT Não Compila vai participar do maior evento...",
      duration: 4000,
      youtubeId: "0dexQ7BDHME",
      thumbnailUrl: "https://i.ytimg.com/vi/0dexQ7BDHME/hqdefault.jpg",
      topics: ["javascript", "agile"],
    });
  });

  it("generates slug from title when not present", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ title: "Test Episode: Hello World!" })],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].slug).toBe("test-episode-hello-world");
  });

  it("applies limit option (in-memory slicing)", async () => {
    const docs = Array.from({ length: 10 }, (_, i) =>
      createMockDocument({}, `video${i}`)
    );
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes({ limit: 3 });

    expect(episodes).toHaveLength(3);
  });

  it("applies offset option (in-memory slicing)", async () => {
    const docs = Array.from({ length: 10 }, (_, i) =>
      createMockDocument({ title: `Episode ${i}` }, `video${i}`)
    );
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes({ offset: 5, limit: 3 });

    expect(episodes).toHaveLength(3);
    expect(episodes[0].title).toBe("Episode 5");
  });

  it("propaga o erro quando o Firestore falha", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getEpisodes()).rejects.toThrow("Connection failed");
  });

  it("falha em 9 s quando o Firestore não responde (banco travado)", async () => {
    vi.useFakeTimers();
    try {
      mockGet.mockReturnValueOnce(new Promise(() => {}));

      const result = getEpisodes();
      const assertion = expect(result).rejects.toThrow(/episodes\.list: sem resposta em 9000 ms/);
      await vi.advanceTimersByTimeAsync(9_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("getEpisodesCount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("returns count from cached episodes", async () => {
    const docs = Array.from({ length: 5 }, (_, i) =>
      createMockDocument({}, `video${i}`)
    );
    mockGet.mockResolvedValue({ docs, empty: false });

    const count = await getEpisodesCount();

    expect(count).toBe(5);
  });

  it("propaga o erro quando o Firestore falha", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getEpisodesCount()).rejects.toThrow("Connection failed");
  });
});

describe("getEpisodeByVideoId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("finds episode by doc ID (videoId)", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({}, "target-video")],
      empty: false,
    });

    const episode = await getEpisodeByVideoId("target-video");

    expect(episode).not.toBeNull();
    expect(episode?.youtubeId).toBe("target-video");
  });

  it("returns null when episode not found", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument()],
      empty: false,
    });

    const episode = await getEpisodeByVideoId("nonexistent");

    expect(episode).toBeNull();
  });
});

describe("getEpisodeBySlug", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("finds episode by generated slug", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ title: "Hello World Episode" })],
      empty: false,
    });

    const episode = await getEpisodeBySlug("hello-world-episode");

    expect(episode).not.toBeNull();
    expect(episode?.slug).toBe("hello-world-episode");
  });

  it("returns null when slug not found", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument()],
      empty: false,
    });

    const episode = await getEpisodeBySlug("nonexistent-slug");

    expect(episode).toBeNull();
  });
});

describe("getEpisodesByTopic", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("filters by topic in memory", async () => {
    const docs = [
      createMockDocument({ topics: ["javascript"] }, "js1"),
      createMockDocument({ topics: ["python"] }, "py1"),
      createMockDocument({ topics: ["javascript", "react"] }, "js2"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodesByTopic("javascript");

    expect(episodes).toHaveLength(2);
    expect(episodes.every((ep) => ep.topics.includes("javascript"))).toBe(true);
  });

  it("applies pagination options after filtering", async () => {
    const docs = Array.from({ length: 10 }, (_, i) =>
      createMockDocument({ topics: ["tech"] }, `video${i}`)
    );
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodesByTopic("tech", { limit: 3, offset: 2 });

    expect(episodes).toHaveLength(3);
    expect(episodes[0].id).toBe("video2");
  });
});

describe("getAllTopics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("returns sorted topics from collection", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockTopicDocument("React"),
        createMockTopicDocument("Angular"),
        createMockTopicDocument("Vue"),
      ],
      empty: false,
    });

    const topics = await getAllTopics();

    expect(topics).toEqual(["Angular", "React", "Vue"]);
  });

  it("ordena pela regra do português", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockTopicDocument("Computação Quântica"),
        createMockTopicDocument("Computação de Borda"),
        createMockTopicDocument("Educação"),
        createMockTopicDocument("DevOps"),
      ],
      empty: false,
    });

    expect(await getAllTopics()).toEqual([
      "Computação de Borda",
      "Computação Quântica",
      "DevOps",
      "Educação",
    ]);
  });

  it("falls back to document ID when name field is missing", async () => {
    mockGet.mockResolvedValue({
      docs: [{ id: "fallback-topic", data: () => ({}) }],
      empty: false,
    });

    const topics = await getAllTopics();

    expect(topics).toContain("fallback-topic");
  });

  it("propaga o erro quando o Firestore falha", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getAllTopics()).rejects.toThrow("Connection failed");
  });

  it("falha em 9 s quando os temas não respondem", async () => {
    vi.useFakeTimers();
    try {
      mockGet.mockReturnValueOnce(new Promise(() => {}));

      const result = getAllTopics();
      const assertion = expect(result).rejects.toThrow(/topics\.list: sem resposta em 9000 ms/);
      await vi.advanceTimersByTimeAsync(9_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("getTopicsWithEpisodes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  function mockCollections(topics: string[], episodes: ReturnType<typeof createMockDocument>[]) {
    mockGet.mockImplementation((path?: string) =>
      Promise.resolve(
        path?.endsWith("/topics")
          ? { docs: topics.map(createMockTopicDocument), empty: topics.length === 0 }
          : { docs: episodes, empty: episodes.length === 0 }
      )
    );
  }

  it("devolve só temas com episódio público, com contagem, slug e data do mais recente", async () => {
    mockCollections(
      ["Inteligência Artificial", "Gestão", "Blockchain"],
      [
        createMockDocument({ topics: ["Inteligência Artificial"], publishedAt: "2026-03-01T10:00:00Z" }, "a"),
        createMockDocument({ topics: ["Gestão", "Inteligência Artificial"], publishedAt: "2026-02-01T10:00:00Z" }, "b"),
        createMockDocument({ topics: ["Gestão"], publishedAt: "2026-01-01T10:00:00Z" }, "c"),
      ]
    );

    const topics = await getTopicsWithEpisodes();

    expect(topics).toEqual([
      {
        name: "Gestão",
        slug: "gestao",
        count: 2,
        latestPublishedAt: new Date("2026-02-01T10:00:00Z"),
      },
      {
        name: "Inteligência Artificial",
        slug: "inteligencia-artificial",
        count: 2,
        latestPublishedAt: new Date("2026-03-01T10:00:00Z"),
      },
    ]);
  });

  it("33.31: data do tema é a maior data de publicação, não a data exibida", async () => {
    mockCollections(
      ["Gestão"],
      [
        createMockDocument(
          {
            topics: ["Gestão"],
            publishedAt: "2026-11-20T12:00:00Z",
            scheduledPublishAt: { toDate: () => new Date("2026-12-02T10:00:00Z") },
          },
          "agendado"
        ),
        createMockDocument({ topics: ["Gestão"], publishedAt: "2026-11-25T10:00:30Z" }, "publicado"),
      ]
    );

    const [topic] = await getTopicsWithEpisodes();

    expect(topic.latestPublishedAt).toEqual(new Date("2026-11-25T10:00:30Z"));
  });

  it("33.31: data inválida não vence na data do tema", async () => {
    mockCollections(
      ["Gestão"],
      [
        createMockDocument({ topics: ["Gestão"], publishedAt: "não é data" }, "invalido"),
        createMockDocument({ topics: ["Gestão"], publishedAt: "2026-11-25T10:00:30Z" }, "publicado"),
      ]
    );

    const [topic] = await getTopicsWithEpisodes();

    expect(topic.latestPublishedAt).toEqual(new Date("2026-11-25T10:00:30Z"));
  });

  it("não conta episódio que não é público", async () => {
    mockCollections(
      ["Gestão", "Carreira"],
      [
        createMockDocument({ topics: ["Gestão"] }, "a"),
        createMockDocument({ topics: ["Carreira"], youtubePrivacyStatus: "private" }, "b"),
      ]
    );
    mockVisibilitySafe.mockResolvedValue(new Map([["b", { visibility: "private-or-deleted" }]]));

    const topics = await getTopicsWithEpisodes();

    expect(topics.map((t) => t.name)).toEqual(["Gestão"]);
  });

  it("lança erro nomeando os dois temas quando os slugs colidem", async () => {
    mockCollections(
      ["Gestão", "Gestao"],
      [createMockDocument({ topics: ["Gestão", "Gestao"] }, "a")]
    );

    await expect(getTopicsWithEpisodes()).rejects.toThrow('"Gestao" e "Gestão"');
  });

  it("propaga a falha de leitura", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getTopicsWithEpisodes()).rejects.toThrow("Connection failed");
  });
});

describe("getEpisodeBySlugWithTranscript", () => {
  afterEach(() => {
    mockDocGet.mockReset();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  async function slugOfListedEpisode(): Promise<string> {
    mockGet.mockResolvedValue({ docs: [createMockDocument()], empty: false });
    const [episode] = await getEpisodes();
    return episode.slug;
  }

  it("devolve o episódio com transcrição", async () => {
    const slug = await slugOfListedEpisode();
    const doc = createMockDocument();
    mockDocGet.mockResolvedValue({ exists: true, ...doc });

    const episode = await getEpisodeBySlugWithTranscript(slug);

    expect(mockDocGet).toHaveBeenCalledWith("0dexQ7BDHME");
    expect(episode?.transcriptSrt).toContain("00:00:00,300");
  });

  it("devolve null quando o slug não está na lista", async () => {
    mockGet.mockResolvedValue({ docs: [createMockDocument()], empty: false });

    expect(await getEpisodeBySlugWithTranscript("nao-existe")).toBeNull();
    expect(mockDocGet).not.toHaveBeenCalled();
  });

  // Story 33.1: documento apagado depois de a lista ser lida responde 404,
  // nunca a página sem transcrição.
  it("documento ausente depois da lista: devolve null", async () => {
    const slug = await slugOfListedEpisode();
    mockDocGet.mockResolvedValue({ exists: false, id: "0dexQ7BDHME", data: () => undefined });

    const episode = await getEpisodeBySlugWithTranscript(slug);

    expect(mockDocGet).toHaveBeenCalledWith("0dexQ7BDHME");
    expect(episode).toBeNull();
  });

  it("lança quando a leitura do documento falha (não volta sem transcrição)", async () => {
    const slug = await slugOfListedEpisode();
    mockDocGet.mockRejectedValue(new Error("UNAVAILABLE"));

    await expect(getEpisodeBySlugWithTranscript(slug)).rejects.toThrow("UNAVAILABLE");
  });

  it("lança quando a lista não pode ser lida", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getEpisodeBySlugWithTranscript("qualquer")).rejects.toThrow("Connection failed");
  });

  it("falha em 9 s quando o documento não responde", async () => {
    const slug = await slugOfListedEpisode();
    vi.useFakeTimers();
    try {
      mockDocGet.mockReturnValueOnce(new Promise(() => {}));

      const result = getEpisodeBySlugWithTranscript(slug);
      const assertion = expect(result).rejects.toThrow(/episodes\.get: sem resposta em 9000 ms/);
      await vi.advanceTimersByTimeAsync(9_000);
      await assertion;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("getAdjacentEpisodes (story 33.9)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    mockVisibilitySafe.mockResolvedValue(new Map());
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({ title: "Novo", publishedAt: "2022-03-01T00:00:00Z" }, "novo"),
        createMockDocument({ title: "Meio", publishedAt: "2022-02-01T00:00:00Z" }, "meio"),
        createMockDocument({ title: "Antigo", publishedAt: "2022-01-01T00:00:00Z" }, "antigo"),
      ],
      empty: false,
    });
  });

  it("episódio do meio tem anterior (publicado antes) e próximo (publicado depois)", async () => {
    const { previous, next } = await getAdjacentEpisodes("meio");
    expect(previous?.id).toBe("antigo");
    expect(next?.id).toBe("novo");
  });

  it("o mais novo não tem próximo", async () => {
    const { previous, next } = await getAdjacentEpisodes("novo");
    expect(previous?.id).toBe("meio");
    expect(next).toBeNull();
  });

  it("o mais antigo não tem anterior", async () => {
    const { previous, next } = await getAdjacentEpisodes("antigo");
    expect(previous).toBeNull();
    expect(next?.id).toBe("meio");
  });

  it("segue a ordem da listagem (data mostrada), não a da consulta", async () => {
    // Agendado para depois: a data mostrada passa à frente do "Meio".
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({ title: "Meio", publishedAt: "2022-02-01T00:00:00Z" }, "meio"),
        createMockDocument(
          {
            title: "Agendado",
            publishedAt: "2022-01-15T00:00:00Z",
            scheduledPublishAt: "2022-03-01T00:00:00Z",
          },
          "agendado"
        ),
        createMockDocument({ title: "Antigo", publishedAt: "2022-01-01T00:00:00Z" }, "antigo"),
      ],
      empty: false,
    });
    expect((await getEpisodes()).map((ep) => ep.id)).toEqual(["agendado", "meio", "antigo"]);
    const { previous, next } = await getAdjacentEpisodes("meio");
    expect(previous?.id).toBe("antigo");
    expect(next?.id).toBe("agendado");
  });

  it("slug fora da lista devolve os dois vazios", async () => {
    expect(await getAdjacentEpisodes("nao-existe")).toEqual({ previous: null, next: null });
  });

  it("não faz leitura além da lista pública", async () => {
    await getAdjacentEpisodes("meio");
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockDocGet).not.toHaveBeenCalled();
  });
});

describe("getLatestEpisode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("returns the first episode from cached data (already sorted)", async () => {
    const doc1 = createMockDocument({
      publishedAt: "2022-02-01T00:00:00Z",
    }, "latest");
    const doc2 = createMockDocument({
      publishedAt: "2022-01-01T00:00:00Z",
    }, "older");

    mockGet.mockResolvedValue({
      docs: [doc1, doc2], // Sorted by Firestore
      empty: false,
    });

    const episode = await getLatestEpisode();

    expect(episode).not.toBeNull();
    expect(episode?.id).toBe("latest");
  });

  it("lança quando não há nenhum episódio público", async () => {
    mockGet.mockResolvedValue({ docs: [], empty: true });

    await expect(getLatestEpisode()).rejects.toThrow(/Nenhum episódio público/);
  });

  it("propaga o erro quando o Firestore falha", async () => {
    mockGet.mockRejectedValue(new Error("Connection failed"));

    await expect(getLatestEpisode()).rejects.toThrow("Connection failed");
  });
});

describe("Date handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("handles ISO string dates", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ publishedAt: "2022-06-15T10:30:00Z" })],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].publishedAt).toBeInstanceOf(Date);
    expect(episodes[0].publishedAt.toISOString()).toBe("2022-06-15T10:30:00.000Z");
  });

  it("handles Firestore Timestamp objects", async () => {
    const timestamp = {
      toDate: () => new Date("2022-06-15T10:30:00Z"),
    };
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ publishedAt: timestamp })],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].publishedAt).toBeInstanceOf(Date);
  });

  it("handles numeric timestamps", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ publishedAt: 1655288400000 })],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].publishedAt).toBeInstanceOf(Date);
  });

  it("defaults to current date for missing publishedAt", async () => {
    const before = Date.now();
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ publishedAt: undefined })],
      empty: false,
    });

    const episodes = await getEpisodes();
    const after = Date.now();

    expect(episodes[0].publishedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(episodes[0].publishedAt.getTime()).toBeLessThanOrEqual(after);
  });
});

describe("Datas de publicação e de exibição (story 33.31)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  const ts = (iso: string) => ({ toDate: () => new Date(iso) });

  it("pede effectivePublishedAt e scheduledPublishAt na lista", async () => {
    mockGet.mockResolvedValue({ docs: [createMockDocument()], empty: false });

    await getEpisodes();

    const fields = mockSelect.mock.calls[0];
    expect(fields).toContain("publishedAt");
    expect(fields).toContain("effectivePublishedAt");
    expect(fields).toContain("scheduledPublishAt");
  });

  it("janela de membros: publicação = envio; exibição = agendamento", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          publishedAt: "2026-11-30T12:00:00Z",
          effectivePublishedAt: ts("2026-11-30T12:00:00Z"),
          scheduledPublishAt: ts("2026-12-02T10:00:00Z"),
        }),
      ],
      empty: false,
    });

    const [ep] = await getEpisodes();

    expect(ep.publishedAt).toEqual(new Date("2026-11-30T12:00:00Z"));
    expect(ep.scheduledPublishAt).toEqual(new Date("2026-12-02T10:00:00Z"));
    expect(ep.displayDate).toEqual(new Date("2026-12-02T10:00:00Z"));
  });

  it("depois do Sync: instante real maior que o agendamento é o exibido", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          publishedAt: "2026-11-30T12:00:00Z",
          effectivePublishedAt: ts("2026-12-02T10:00:27Z"),
          scheduledPublishAt: ts("2026-12-02T10:00:00Z"),
        }),
      ],
      empty: false,
    });

    const [ep] = await getEpisodes();

    expect(ep.publishedAt).toEqual(new Date("2026-12-02T10:00:27Z"));
    expect(ep.displayDate).toEqual(new Date("2026-12-02T10:00:27Z"));
  });

  it("episódio antigo sem agendamento: exibe a data de publicação", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          publishedAt: "2026-10-01T12:00:00Z",
          effectivePublishedAt: ts("2026-10-08T10:00:05Z"),
        }),
      ],
      empty: false,
    });

    const [ep] = await getEpisodes();

    expect(ep.publishedAt).toEqual(new Date("2026-10-08T10:00:05Z"));
    expect(ep.displayDate).toEqual(new Date("2026-10-08T10:00:05Z"));
    expect(ep).not.toHaveProperty("scheduledPublishAt");
  });

  it("sem effectivePublishedAt: usa publishedAt", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ publishedAt: "2022-06-15T10:30:00Z" })],
      empty: false,
    });

    const [ep] = await getEpisodes();

    expect(ep.publishedAt).toEqual(new Date("2022-06-15T10:30:00Z"));
    expect(ep.displayDate).toEqual(new Date("2022-06-15T10:30:00Z"));
  });

  it("ordena a lista pela data exibida, da mais nova para a mais antiga", async () => {
    // A consulta devolve por publishedAt (envio); o agendado vem depois.
    const enviadoAntes = createMockDocument(
      {
        publishedAt: "2026-11-20T12:00:00Z",
        scheduledPublishAt: ts("2026-12-02T10:00:00Z"),
      },
      "agendado"
    );
    const publicadoOntem = createMockDocument(
      { publishedAt: "2026-11-25T10:00:30Z" },
      "publicado"
    );
    mockGet.mockResolvedValue({ docs: [publicadoOntem, enviadoAntes], empty: false });

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.id)).toEqual(["agendado", "publicado"]);
  });

  it("data inválida vai para o fim da lista sem quebrar a ordenação", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({ publishedAt: "2026-11-01T10:00:00Z" }, "antigo"),
        createMockDocument({ publishedAt: "não é data" }, "invalido"),
        createMockDocument({ publishedAt: "2026-11-25T10:00:00Z" }, "novo"),
      ],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.id)).toEqual(["novo", "antigo", "invalido"]);
  });

  it("publicação inválida com agendamento válido: mostra o agendamento", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          publishedAt: "não é data",
          scheduledPublishAt: ts("2026-12-02T10:00:00Z"),
        }),
      ],
      empty: false,
    });

    const [ep] = await getEpisodes();

    expect(isNaN(ep.publishedAt.getTime())).toBe(true);
    expect(ep.displayDate).toEqual(new Date("2026-12-02T10:00:00Z"));
  });

  it("no build também ordena pela data exibida", async () => {
    const originalPhase = process.env.NEXT_PHASE;
    process.env.NEXT_PHASE = "phase-production-build";
    try {
      mockGet.mockResolvedValue({
        docs: [
          createMockDocument({ publishedAt: "2026-11-25T10:00:30Z" }, "publicado"),
          createMockDocument(
            { publishedAt: "2026-11-20T12:00:00Z", scheduledPublishAt: ts("2026-12-02T10:00:00Z") },
            "agendado"
          ),
        ],
        empty: false,
      });

      const episodes = await getEpisodes();

      expect(mockVisibilitySafe).not.toHaveBeenCalled();
      expect(episodes.map((e) => e.id)).toEqual(["agendado", "publicado"]);
    } finally {
      if (originalPhase === undefined) delete process.env.NEXT_PHASE;
      else process.env.NEXT_PHASE = originalPhase;
    }
  });
});

describe("Field mapping edge cases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("handles missing optional fields with defaults", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          thumbnails: undefined,
          statistics: undefined,
          contentDetails: undefined,
          guests: undefined,
          topics: undefined,
        }),
      ],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].thumbnailUrl).toBe("https://i.ytimg.com/vi/0dexQ7BDHME/hqdefault.jpg");
    expect(episodes[0].statistics).toEqual({
      commentCount: "0",
      favoriteCount: "0",
      viewCount: "0",
      likeCount: "0",
    });
    expect(episodes[0].guests).toEqual([]);
    expect(episodes[0].topics).toEqual([]);
  });

  it("preserves future fields when present", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({
          spotifyUrl: "https://spotify.com/episode/123",
          audioUrl: "https://audio.example.com/ep.mp3",
        }),
      ],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].spotifyUrl).toBe("https://spotify.com/episode/123");
    expect(episodes[0].audioUrl).toBe("https://audio.example.com/ep.mp3");
  });

  it("uses document ID as episode ID", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ title: "Test" }, "my-doc-id")],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes[0].id).toBe("my-doc-id");
  });
});

describe("getRelatedEpisodes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    // Default: no candidates (all docs are public in Firestore in the existing tests).
    // The reconciler tests below override this with explicit scenarios.
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("cai nos relacionados por tema quando a busca por semelhança falha, como antes", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "other"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    mockDocGet.mockRejectedValueOnce(new Error("UNAVAILABLE"));

    try {
      const related = await getRelatedEpisodes(currentEpisode, 4);

      expect(mockDocGet).toHaveBeenCalledWith("current");
      expect(related.map((e) => e.id)).toEqual(["other"]);
    } finally {
      mockDocGet.mockReset();
    }
  });

  it("cai nos relacionados por tema em 9 s quando a busca por semelhança não responde", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "other"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;

    vi.useFakeTimers();
    try {
      mockDocGet.mockReturnValueOnce(new Promise(() => {}));

      let related: Awaited<ReturnType<typeof getRelatedEpisodes>> | undefined;
      const pending = getRelatedEpisodes(currentEpisode, 4).then((r) => (related = r));
      await vi.advanceTimersByTimeAsync(8_999);
      expect(related).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      await pending;

      expect(related?.map((e) => e.id)).toEqual(["other"]);
    } finally {
      vi.useRealTimers();
      mockDocGet.mockReset();
    }
  });

  it("returns episodes with shared topics sorted by number of shared topics", async () => {
    const docs = [
      createMockDocument({ topics: ["tech", "ai"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech", "cloud"], publishedAt: "2022-01-02T00:00:00Z" }, "ep1"),
      createMockDocument({ topics: ["tech", "ai"], publishedAt: "2022-01-03T00:00:00Z" }, "ep2"),
      createMockDocument({ topics: ["business"], publishedAt: "2022-01-04T00:00:00Z" }, "ep3"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    expect(related).toHaveLength(2);
    // ep2 should be first (2 shared topics)
    expect(related[0].id).toBe("ep2");
    // ep1 should be second (1 shared topic)
    expect(related[1].id).toBe("ep1");
  });

  it("excludes current episode from results", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "other"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 4);

    expect(related.every((ep) => ep.id !== "current")).toBe(true);
    expect(related).toHaveLength(1);
  });

  it("falls back to recent episodes when not enough related found", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "related"),
      createMockDocument({ topics: ["business"], publishedAt: "2022-01-04T00:00:00Z" }, "recent1"),
      createMockDocument({ topics: ["marketing"], publishedAt: "2022-01-03T00:00:00Z" }, "recent2"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 3);

    expect(related).toHaveLength(3);
    // First should be the related episode
    expect(related[0].id).toBe("related");
    // Then fill with recent (sorted by date desc)
    expect(related[1].id).toBe("recent1");
    expect(related[2].id).toBe("recent2");
  });

  it("returns recent episodes when current episode has no topics", async () => {
    const docs = [
      createMockDocument({ topics: [], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-04T00:00:00Z" }, "ep1"),
      createMockDocument({ topics: ["business"], publishedAt: "2022-01-03T00:00:00Z" }, "ep2"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    expect(related).toHaveLength(2);
    // Returns recent episodes sorted by date (from cache order)
    expect(related[0].id).toBe("ep1");
    expect(related[1].id).toBe("ep2");
  });

  it("sorts by date when episodes have same number of shared topics", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "older"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "newer"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    expect(related).toHaveLength(2);
    // Newer episode should come first when same shared topics
    expect(related[0].id).toBe("newer");
    expect(related[1].id).toBe("older");
  });

  it("33.31: no empate de temas, desempata pela data mostrada, não pela publicação", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2026-11-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2026-11-25T10:00:30Z" }, "publicado"),
      createMockDocument(
        {
          topics: ["tech"],
          publishedAt: "2026-11-20T12:00:00Z",
          scheduledPublishAt: { toDate: () => new Date("2026-12-02T10:00:00Z") },
        },
        "agendado"
      ),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    expect(related.map((e) => e.id)).toEqual(["agendado", "publicado"]);
  });

  it("respects limit parameter", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      ...Array.from({ length: 10 }, (_, i) =>
        createMockDocument(
          { topics: ["tech"], publishedAt: `2022-01-${String(i + 2).padStart(2, "0")}T00:00:00Z` },
          `ep${i}`
        )
      ),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 4);

    expect(related).toHaveLength(4);
  });

  it("returns empty array when only one episode exists", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "only"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes[0];
    const related = await getRelatedEpisodes(currentEpisode, 4);

    expect(related).toHaveLength(0);
  });

  it("returns recent episodes when current has topics but no matches found", async () => {
    const docs = [
      createMockDocument({ topics: ["unique-topic"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["different"], publishedAt: "2022-01-03T00:00:00Z" }, "other1"),
      createMockDocument({ topics: ["another"], publishedAt: "2022-01-02T00:00:00Z" }, "other2"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    // Should fallback to recent episodes
    expect(related).toHaveLength(2);
    expect(related[0].id).toBe("other1"); // More recent
    expect(related[1].id).toBe("other2");
  });

  describe("33.25: busca por semelhança só com episódios com página", () => {
    const vectorDoc = (id: string) => ({ id, data: () => ({ title: `Título ${id}` }) });
    const withVector = () =>
      mockDocGet.mockResolvedValueOnce({
        exists: true,
        data: () => ({ summaryVector: { toArray: () => [0.1, 0.2] } }),
      });

    afterEach(() => {
      mockDocGet.mockReset();
      mockNearestGet.mockReset();
    });

    it("descarta o resultado que não está na lista pública e completa com os relacionados por tema", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "similar"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "tema"),
        createMockDocument(
          { topics: ["tech"], publishedAt: "2022-01-04T00:00:00Z", youtubePrivacyStatus: "unlisted" },
          "sem-pagina"
        ),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      withVector();
      mockNearestGet.mockResolvedValueOnce({
        docs: [vectorDoc("current"), vectorDoc("sem-pagina"), vectorDoc("similar")],
      });

      const related = await getRelatedEpisodes(currentEpisode, 2);

      expect(related.map((e) => e.id)).toEqual(["similar", "tema"]);
    });

    it("usa os dados da lista pública, com o slug gravado, e não os do resultado da busca", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument(
          { topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z", slug: "slug-gravado" },
          "similar"
        ),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      withVector();
      mockNearestGet.mockResolvedValueOnce({ docs: [vectorDoc("similar")] });

      const related = await getRelatedEpisodes(currentEpisode, 1);

      expect(related.map((e) => e.slug)).toEqual(["slug-gravado"]);
    });

    it("não repete episódio ao completar com os relacionados por tema", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-05T00:00:00Z" }, "similar"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "tema"),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      withVector();
      mockNearestGet.mockResolvedValueOnce({ docs: [vectorDoc("similar")] });

      const related = await getRelatedEpisodes(currentEpisode, 4);

      expect(related.map((e) => e.id)).toEqual(["similar", "tema"]);
    });

    it("lê a lista pública uma vez, fora da função em cache dos relacionados", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "similar"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "tema"),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      const keysAtListRead: string[][] = [];
      mockGet.mockReset();
      mockGet.mockImplementation(async () => {
        keysAtListRead.push([...activeCacheKeys]);
        return { docs, empty: false };
      });
      withVector();
      mockNearestGet.mockResolvedValueOnce({ docs: [vectorDoc("sem-pagina")] });

      const related = await getRelatedEpisodes(currentEpisode, 2);

      expect(related.map((e) => e.id)).toEqual(["tema", "similar"]);
      expect(keysAtListRead).toHaveLength(1);
      expect(keysAtListRead[0].some((k) => k.startsWith("related-episodes-"))).toBe(false);
    });

    it("cai nos relacionados por tema quando a busca por semelhança lança", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "a"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "b"),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      withVector();
      mockNearestGet.mockRejectedValueOnce(new Error("FAILED_PRECONDITION"));

      const related = await getRelatedEpisodes(currentEpisode, 4);

      expect(related.map((e) => e.id)).toEqual(["b", "a"]);
    });

    it.each([
      ["só o próprio episódio", ["current"]],
      ["só episódios sem página", ["sem-pagina", "outro-sem-pagina"]],
    ])("busca devolve %s: tudo por tema", async (_label, ids) => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "a"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "b"),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      withVector();
      mockNearestGet.mockResolvedValueOnce({ docs: ids.map(vectorDoc) });

      const related = await getRelatedEpisodes(currentEpisode, 4);

      expect(related.map((e) => e.id)).toEqual(["b", "a"]);
    });

    it("episódio sem documento para o vetor: por tema, sem chamar a busca", async () => {
      const docs = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "a"),
      ];
      mockGet.mockResolvedValue({ docs, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      mockDocGet.mockResolvedValueOnce({ exists: false, data: () => undefined });

      const related = await getRelatedEpisodes(currentEpisode, 4);

      expect(related.map((e) => e.id)).toEqual(["a"]);
      expect(mockNearestGet).not.toHaveBeenCalled();
    });

    it("tira do resultado em cache o episódio que saiu da lista pública atual", async () => {
      const before = [
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "saiu"),
        createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "ficou"),
      ];
      mockGet.mockResolvedValue({ docs: before, empty: false });
      const episodes = await getEpisodes();
      const currentEpisode = episodes.find((e) => e.id === "current")!;
      // Resultado em cache montado com a lista antiga (ainda com "saiu");
      // a lista atual, lida fora do cache, já não o tem.
      const stale = ["saiu", "ficou"].map((id) => episodes.find((e) => e.id === id)!);
      presetCache.set("related-episodes-current|4", stale);
      mockGet.mockResolvedValue({ docs: [before[0], before[2]], empty: false });

      try {
        const related = await getRelatedEpisodes(currentEpisode, 4);
        expect(related.map((e) => e.id)).toEqual(["ficou"]);
      } finally {
        presetCache.clear();
      }
    });
  });

  it("33.25: a chave do cache dos relacionados inclui o limite", async () => {
    const docs = [
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-02T00:00:00Z" }, "a"),
      createMockDocument({ topics: ["tech"], publishedAt: "2022-01-03T00:00:00Z" }, "b"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    presetCache.set("related-episodes-current|1", [episodes.find((e) => e.id === "a")!]);

    try {
      expect((await getRelatedEpisodes(currentEpisode, 1)).map((e) => e.id)).toEqual(["a"]);
      expect((await getRelatedEpisodes(currentEpisode, 2)).map((e) => e.id)).toEqual(["b", "a"]);
    } finally {
      presetCache.clear();
    }
  });

  it("matches topics case-insensitively", async () => {
    const docs = [
      createMockDocument({ topics: ["Tech", "AI"], publishedAt: "2022-01-01T00:00:00Z" }, "current"),
      createMockDocument({ topics: ["tech", "ai"], publishedAt: "2022-01-02T00:00:00Z" }, "match"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();
    const currentEpisode = episodes.find((e) => e.id === "current")!;
    const related = await getRelatedEpisodes(currentEpisode, 2);

    expect(related).toHaveLength(1);
    expect(related[0].id).toBe("match");
  });
});

describe("getEpisodes — visibility reconciliation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  it("does NOT call YouTube when every Firestore doc is already public", async () => {
    const docs = [
      createMockDocument({}, "pub1"),
      createMockDocument({}, "pub2"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();

    expect(mockVisibilitySafe).not.toHaveBeenCalled();
    expect(episodes).toHaveLength(2);
  });

  it("hides private candidate even when YouTube confirms it is private-or-deleted", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "pub"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "scheduled"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["scheduled", { visibility: "private-or-deleted" }]]));

    const episodes = await getEpisodes();

    expect(mockVisibilitySafe).toHaveBeenCalledWith(["scheduled"]);
    expect(episodes.map((e) => e.id)).toEqual(["pub"]);
  });

  it("promotes unlisted-in-Firestore doc that is now public on YouTube AND writes back", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "unlisted" }, "stale"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["stale", { visibility: "public" }]]));

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.id)).toEqual(["stale"]);
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      { __docId: "stale" },
      expect.objectContaining({
        youtubePrivacyStatus: "public",
        visibilityUpdatedAt: "__SERVER_TIMESTAMP__",
      })
    );
    expect(mockBatchCommit).toHaveBeenCalled();
  });

  it("hides unlisted videos even when YouTube confirms unlisted", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "pub"),
      createMockDocument({ youtubePrivacyStatus: "unlisted" }, "unl"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["unl", { visibility: "unlisted" }]]));

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.id)).toEqual(["pub"]);
  });

  it("lança quando nenhum episódio sobra público depois da reconciliação", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "unlisted" }, "unl"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["unl", { visibility: "unlisted" }]]));

    await expect(getEpisodes()).rejects.toThrow(/Nenhum episódio público/);
  });

  it("hides candidates conservatively when YouTube fetch fails (empty map)", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "ok"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "unknown"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map()); // failure path returns empty

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.id)).toEqual(["ok"]);
  });

  it("treats docs without youtubePrivacyStatus as candidates", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: undefined }, "legacy"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["legacy", { visibility: "public" }]]));

    const episodes = await getEpisodes();

    expect(mockVisibilitySafe).toHaveBeenCalledWith(["legacy"]);
    expect(episodes.map((e) => e.id)).toEqual(["legacy"]);
  });

  it("33.31: ao marcar public, grava scheduledPublishAt na mesma gravação da visibilidade", async () => {
    const docs = [
      createMockDocument(
        { youtubePrivacyStatus: "private", publishedAt: "2026-11-30T12:00:00Z" },
        "membros"
      ),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    const agendamento = new Date("2026-12-02T10:00:00Z");
    mockVisibilitySafe.mockResolvedValue(
      new Map([["membros", { visibility: "public", publishAt: agendamento }]])
    );

    const episodes = await getEpisodes();

    expect(mockBatchUpdate).toHaveBeenCalledTimes(1);
    expect(mockBatchUpdate).toHaveBeenCalledWith(
      { __docId: "membros" },
      {
        youtubePrivacyStatus: "public",
        visibilityUpdatedAt: "__SERVER_TIMESTAMP__",
        scheduledPublishAt: agendamento,
      }
    );
    expect(mockBatchCommit).toHaveBeenCalledTimes(1);
    // O episódio devolvido nesta leitura já usa o agendamento.
    expect(episodes[0].scheduledPublishAt).toEqual(agendamento);
    expect(episodes[0].displayDate).toEqual(agendamento);
    expect(episodes[0].publishedAt).toEqual(new Date("2026-11-30T12:00:00Z"));
  });

  it("33.31: fica público sem agendamento: grava só a visibilidade", async () => {
    const docs = [createMockDocument({ youtubePrivacyStatus: "private" }, "direto")];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["direto", { visibility: "public" }]]));

    const episodes = await getEpisodes();

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      { __docId: "direto" },
      { youtubePrivacyStatus: "public", visibilityUpdatedAt: "__SERVER_TIMESTAMP__" }
    );
    expect(episodes[0].scheduledPublishAt).toBeUndefined();
  });

  it("33.31: não grava scheduledPublishAt quando a mudança não é para public", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "pub"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "nao-listado"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(
      new Map([
        ["nao-listado", { visibility: "unlisted", publishAt: new Date("2026-12-02T10:00:00Z") }],
      ])
    );

    await getEpisodes();

    expect(mockBatchUpdate).toHaveBeenCalledWith(
      { __docId: "nao-listado" },
      { youtubePrivacyStatus: "unlisted", visibilityUpdatedAt: "__SERVER_TIMESTAMP__" }
    );
  });

  it("33.31: falha na gravação só registra log; o episódio sai com o agendamento", async () => {
    const docs = [createMockDocument({ youtubePrivacyStatus: "private" }, "membros")];
    mockGet.mockResolvedValue({ docs, empty: false });
    const agendamento = new Date("2026-12-02T10:00:00Z");
    mockVisibilitySafe.mockResolvedValue(
      new Map([["membros", { visibility: "public", publishAt: agendamento }]])
    );
    mockBatchCommit.mockRejectedValueOnce(new Error("permission denied"));

    const episodes = await getEpisodes();

    expect(mockLogger.warn).toHaveBeenCalledWith(
      "Failed to write-through youtubePrivacyStatus",
      expect.objectContaining({ writes: 1, error: "permission denied" })
    );
    expect(episodes.map((e) => e.id)).toEqual(["membros"]);
    expect(episodes[0].displayDate).toEqual(agendamento);
  });

  it("does not call commit when no doc actually diverged from YouTube", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "pub"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "still-private"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });
    mockVisibilitySafe.mockResolvedValue(new Map([["still-private", { visibility: "private-or-deleted" }]]));

    await getEpisodes();

    expect(mockBatchUpdate).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
  });
});

describe("getEpisodes — SSG build phase skips reconciliation", () => {
  const originalPhase = process.env.NEXT_PHASE;

  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    clearTopicsCache();
    mockVisibilitySafe.mockResolvedValue(new Map());
    process.env.NEXT_PHASE = "phase-production-build";
  });

  afterEach(() => {
    if (originalPhase === undefined) delete process.env.NEXT_PHASE;
    else process.env.NEXT_PHASE = originalPhase;
  });

  it("does NOT call YouTube nor batch.commit during build, even with candidates", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "public" }, "pub"),
      createMockDocument({ youtubePrivacyStatus: "unlisted" }, "unl"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "priv"),
      createMockDocument({ youtubePrivacyStatus: undefined }, "legacy"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    const episodes = await getEpisodes();

    expect(mockVisibilitySafe).not.toHaveBeenCalled();
    expect(mockBatchUpdate).not.toHaveBeenCalled();
    expect(mockBatchCommit).not.toHaveBeenCalled();
    // Build trusts Firestore: only youtubePrivacyStatus === 'public' passes.
    expect(episodes.map((e) => e.id)).toEqual(["pub"]);
  });

  it("lança no build quando nenhum documento é público (o build falha)", async () => {
    const docs = [
      createMockDocument({ youtubePrivacyStatus: "unlisted" }, "unl"),
      createMockDocument({ youtubePrivacyStatus: "private" }, "priv"),
    ];
    mockGet.mockResolvedValue({ docs, empty: false });

    await expect(getEpisodes()).rejects.toThrow(/Nenhum episódio público/);
  });
});

describe("33.25: avisos de slug na lista pública", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  const slugWarnings = () =>
    mockLogger.warn.mock.calls.filter(([msg]) => String(msg).toLowerCase().includes("slug"));

  it("avisa slug repetido com os ids, sem tirar episódio da lista", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({ title: "Mesmo Título" }, "a"),
        createMockDocument({ title: "Mesmo título!" }, "b"),
      ],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes).toHaveLength(2);
    expect(slugWarnings()).toEqual([
      [
        "Slug repetido na lista pública de episódios",
        expect.objectContaining({ slug: "mesmo-titulo", ids: expect.arrayContaining(["a", "b"]) }),
      ],
    ]);
  });

  it("avisa slug gravado fora do formato, e o site continua usando o slug gravado", async () => {
    mockGet.mockResolvedValue({
      docs: [
        createMockDocument({ slug: "Fora_Do-Formato-" }, "x"),
        createMockDocument({ slug: "no-formato-1" }, "y"),
      ],
      empty: false,
    });

    const episodes = await getEpisodes();

    expect(episodes.map((e) => e.slug).sort()).toEqual(["Fora_Do-Formato-", "no-formato-1"]);
    expect(slugWarnings()).toEqual([
      ["Slug gravado fora do formato", expect.objectContaining({ id: "x", slug: "Fora_Do-Formato-" })],
    ]);
  });

  it("sem repetição e sem slug fora do formato: nenhum aviso", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ title: "Um" }, "a"), createMockDocument({ slug: "dois" }, "b")],
      empty: false,
    });

    await getEpisodes();

    expect(slugWarnings()).toEqual([]);
  });
});

describe("story 33.6: pacote do episódio e introdução do tema", () => {
  const reviewedPackage = {
    status: "reviewed",
    summary: "Resumo revisado.",
    keyPoints: [{ time: 60, text: "Ponto" }],
    guestsText: "Sobre os convidados.",
    generatedAt: { toDate: () => new Date("2026-11-28T10:00:00Z") },
    reviewedAt: { toDate: () => new Date("2026-11-28T11:00:00Z") },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetFirestoreClient();
    mockVisibilitySafe.mockResolvedValue(new Map());
  });

  afterEach(() => {
    mockDocGet.mockReset();
  });

  async function episodeWithDoc(docOverrides: Record<string, unknown>) {
    mockGet.mockResolvedValue({ docs: [createMockDocument()], empty: false });
    const [listed] = await getEpisodes();
    mockDocGet.mockResolvedValue({ exists: true, ...createMockDocument(docOverrides) });
    return getEpisodeBySlugWithTranscript(listed.slug);
  }

  it("pacote Revisado: o episódio da página carrega resumo, pontos e texto dos convidados", async () => {
    const episode = await episodeWithDoc({ sitePackage: reviewedPackage });
    expect(episode?.sitePackage).toEqual({
      summary: "Resumo revisado.",
      keyPoints: [{ time: 60, text: "Ponto" }],
      guestsText: "Sobre os convidados.",
    });
  });

  it("pacote em Rascunho: o episódio é igual ao de um episódio sem pacote", async () => {
    const draft = await episodeWithDoc({ sitePackage: { ...reviewedPackage, status: "draft" } });
    const without = await episodeWithDoc({});
    expect(draft).not.toHaveProperty("sitePackage");
    expect(draft).toEqual(without);
  });

  it("pacote Revisado malformado: episódio como sem pacote e aviso no log", async () => {
    const episode = await episodeWithDoc({ sitePackage: { ...reviewedPackage, summary: 1 } });
    expect(episode).not.toHaveProperty("sitePackage");
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("sitePackage ignorado"),
      expect.objectContaining({ videoId: "0dexQ7BDHME" })
    );
  });

  it("a lista pública não carrega o pacote (só a leitura do documento inteiro)", async () => {
    mockGet.mockResolvedValue({
      docs: [createMockDocument({ sitePackage: reviewedPackage })],
      empty: false,
    });
    const [listed] = await getEpisodes();
    expect(listed).not.toHaveProperty("sitePackage");
    expect(mockSelect.mock.calls[0]).not.toContain("sitePackage");
  });

  function topicDoc(name: string, siteIntro?: unknown) {
    return { id: name, data: () => ({ name, ...(siteIntro ? { siteIntro } : {}) }) };
  }

  function mockTopicsAndEpisodes(topicDocs: ReturnType<typeof topicDoc>[]) {
    mockGet.mockImplementation((path?: string) =>
      Promise.resolve(
        path?.endsWith("/topics")
          ? { docs: topicDocs, empty: topicDocs.length === 0 }
          : {
              docs: [createMockDocument({ topics: ["Gestão", "Cloud"] }, "a")],
              empty: false,
            }
      )
    );
  }

  it("tema com introdução Revisada carrega o texto; Rascunho e ausente não", async () => {
    mockTopicsAndEpisodes([
      topicDoc("Gestão", { status: "reviewed", text: "Introdução de gestão." }),
      topicDoc("Cloud", { status: "draft", text: "Rascunho de cloud." }),
    ]);

    const topics = await getTopicsWithEpisodes();

    expect(topics.find((t) => t.name === "Gestão")?.intro).toBe("Introdução de gestão.");
    expect(topics.find((t) => t.name === "Cloud")).not.toHaveProperty("intro");
  });

  it("getAllTopics continua devolvendo só os nomes", async () => {
    mockTopicsAndEpisodes([
      topicDoc("Gestão", { status: "reviewed", text: "Introdução de gestão." }),
      topicDoc("Cloud"),
    ]);
    await expect(getAllTopics()).resolves.toEqual(["Cloud", "Gestão"]);
  });

  it("fetchAllTopicsFromFirestore lê sem cache e lança na falha", async () => {
    mockGet.mockRejectedValue(new Error("UNAVAILABLE"));
    await expect(fetchAllTopicsFromFirestore()).rejects.toThrow("UNAVAILABLE");
  });
});
