import { unstable_cache } from "next/cache";
import { FieldValue } from "@google-cloud/firestore";
import { getFirestoreClient, COLLECTION_EPISODES, COLLECTION_TOPICS } from "./client";
import { logger } from "@/lib/logger";
import { withTimeout, FIRESTORE_READ_TIMEOUT_MS } from "./with-timeout";
import {
  fetchYouTubeVisibilitySafe,
  type RealVisibility,
  type YouTubeVisibility,
} from "@/lib/youtube/visibility";
import { buildTopicIndex, topicSlug } from "@/lib/topic-slug";
import { parseSiteIntro, parseSitePackage } from "@/lib/site-package";

import type {
  Episode,
  EpisodeEntity,
  EpisodeContentDetails,
  EpisodeStatistics,
  EpisodeThumbnails,
} from "@/types/episode";
import type { Guest } from "@/types/guest";
import type { Firestore, DocumentData } from "@google-cloud/firestore";

/**
 * Options for fetching episodes
 */
interface GetEpisodesOptions {
  /** Maximum number of episodes to return */
  limit?: number;
  /** Number of episodes to skip (for pagination) */
  offset?: number;
}

// Cache duration: 1 hour (matches ISR revalidation)
const CACHE_REVALIDATE = 3600;

/**
 * Internal function to fetch all episodes from Firestore (without transcripts)
 * Transcripts are excluded to keep cache size manageable (~50MB -> ~2MB)
 * This is wrapped by unstable_cache for cross-request caching
 */
// Fields needed for episode listing (excludes large transcript fields).
// `youtubePrivacyStatus` is required for the visibility reconciliation step.
// `effectivePublishedAt` e `scheduledPublishAt` formam as datas (story 33.31).
const EPISODE_LIST_FIELDS = [
  "publishedAt",
  "effectivePublishedAt",
  "scheduledPublishAt",
  "slug",
  "title",
  "description",
  "duration",
  "thumbnails",
  "channelId",
  "channelTitle",
  "playlistId",
  "position",
  "statistics",
  "contentDetails",
  "spotifyUrl",
  "audioUrl",
  "guests",
  "topics",
  "videoType",
  "youtubePrivacyStatus",
];

// Map RealVisibility back to the value stored in Firestore. `private` and
// `deleted` are indistinguishable via API key, so we collapse to `private`.
function visibilityToFirestoreValue(v: RealVisibility): "public" | "unlisted" | "private" {
  return v === "private-or-deleted" ? "private" : v;
}

/**
 * Lista pública de episódios. Falha de leitura lança erro, nunca devolve lista
 * vazia: no build, o build falha e nada é publicado; na regeneração, o Next
 * mantém a página anterior. Zero episódios públicos também lança, porque um
 * site sem episódios nunca é o resultado certo (ex.: banco errado no build).
 * `unstable_cache` não guarda o erro.
 */
async function fetchAllEpisodesFromFirestore(): Promise<Episode[]> {
  try {
    const db = await getFirestoreClient();

    // Use select() to fetch only needed fields, excluding transcripts (~46MB -> ~2MB)
    const snapshot = await withTimeout(
      db
        .collection(COLLECTION_EPISODES)
        .where("videoType", "==", "episode")
        .orderBy("publishedAt", "desc")
        .select(...EPISODE_LIST_FIELDS)
        .get(),
      FIRESTORE_READ_TIMEOUT_MS,
      "episodes.list"
    );

    const docs = snapshot.docs;

    // SSG build path: no YouTube reconciliation, no write-through. Trust the
    // Firestore state and filter on `youtubePrivacyStatus === 'public'`.
    // Why: YOUTUBE_API_KEY is runtime-only (not in cloudbuild.yaml), so during
    // `next build` the reconciler would always fail-closed and hide every
    // candidate — producing an empty home until the first ISR revalidation.
    // Runtime requests still reconcile against the live YouTube state.
    if (process.env.NEXT_PHASE === "phase-production-build") {
      const visible = docs.filter((doc) => doc.data().youtubePrivacyStatus === "public");
      assertHasPublicEpisodes(visible.length, docs.length);
      return warnOnSlugProblems(
        sortByDisplayDate(
          visible.map((doc) => mapDocumentToEpisode(doc.id, doc.data(), db, false))
        ),
        visible.map((doc) => ({ id: doc.id, slug: doc.data().slug }))
      );
    }

    // Reconcile visibility with YouTube for any doc not already public in Firestore.
    // Source of truth is YouTube; Firestore is treated as a cache that can drift
    // (full sync is not guaranteed to run between video state changes).
    const candidateIds: string[] = [];
    for (const doc of docs) {
      const ps = doc.data().youtubePrivacyStatus;
      if (ps !== "public") candidateIds.push(doc.id);
    }

    let realVisibility = new Map<string, YouTubeVisibility>();
    // Story 33.31: agendamento gravado nesta leitura, aplicado também ao
    // episódio devolvido agora (o `doc.data()` é anterior à gravação).
    const scheduledNow = new Map<string, Date>();
    let promoted = 0;
    let demoted = 0;
    if (candidateIds.length > 0) {
      const t0 = Date.now();
      realVisibility = await fetchYouTubeVisibilitySafe(candidateIds);

      // Write-through: update Firestore docs whose privacy diverged from YouTube.
      if (realVisibility.size > 0) {
        const writer = db.batch();
        let writes = 0;
        for (const doc of docs) {
          const real = realVisibility.get(doc.id);
          if (!real) continue;
          const current = doc.data().youtubePrivacyStatus;
          const next = visibilityToFirestoreValue(real.visibility);
          if (current === next) continue;
          const fields: Record<string, unknown> = {
            youtubePrivacyStatus: next,
            visibilityUpdatedAt: FieldValue.serverTimestamp(),
          };
          // Story 33.31: ao marcar `public`, grava a data de agendamento que a
          // API informa (vídeo aberto para membros e agendado), na mesma
          // gravação da visibilidade. Sem agendamento, não grava o campo.
          if (next === "public" && real.publishAt) {
            fields.scheduledPublishAt = real.publishAt;
            scheduledNow.set(doc.id, real.publishAt);
          }
          writer.update(doc.ref, fields);
          writes++;
          if (next === "public") promoted++;
          else demoted++;
        }
        if (writes > 0) {
          try {
            await writer.commit();
          } catch (error) {
            logger.warn("Failed to write-through youtubePrivacyStatus", {
              service: "episodes",
              writes,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
      }

      logger.info("youtube visibility reconciled", {
        service: "episodes",
        totalDocs: docs.length,
        candidates: candidateIds.length,
        promoted,
        demoted,
        durationMs: Date.now() - t0,
      });
    }

    // Filter: keep only episodes that are public on YouTube right now.
    // - Docs already public in Firestore: trust Firestore (not in candidates).
    // - Docs in the candidates set: trust the YouTube response. Unknowns (API failed
    //   so realVisibility is empty for them) are hidden — conservative fallback.
    const visible = docs.filter((doc) => {
      if (doc.data().youtubePrivacyStatus === "public") return true;
      return realVisibility.get(doc.id)?.visibility === "public";
    });

    assertHasPublicEpisodes(visible.length, docs.length);
    return warnOnSlugProblems(
      sortByDisplayDate(
        visible.map((doc) => {
          const scheduled = scheduledNow.get(doc.id);
          const data = scheduled ? { ...doc.data(), scheduledPublishAt: scheduled } : doc.data();
          return mapDocumentToEpisode(doc.id, data, db, false);
        })
      ),
      visible.map((doc) => ({ id: doc.id, slug: doc.data().slug }))
    );
  } catch (error) {
    logger.error("Failed to load public episodes from Firestore", {
      service: "episodes",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Story 33.31: listas ordenadas pela data mostrada (`displayDate`), da mais
 * nova para a mais antiga. A consulta continua em `publishedAt`; a ordenação
 * final é feita aqui. `sort` é estável: empates mantêm a ordem da consulta.
 */
function sortByDisplayDate(episodes: Episode[]): Episode[] {
  return episodes.sort((a, b) => compareTimeDesc(a.displayDate, b.displayDate));
}

/**
 * Depois do `unstable_cache`, as datas chegam como texto. Data inválida vale
 * como a menor de todas nas comparações.
 */
function toTime(value: Date | string): number {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return isNaN(time) ? -Infinity : time;
}

/** Comparador da mais nova para a mais antiga (inválidas por último). */
function compareTimeDesc(a: Date | string, b: Date | string): number {
  const ta = toTime(a);
  const tb = toTime(b);
  return ta === tb ? 0 : ta > tb ? -1 : 1;
}

const SLUG_FORMAT = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Story 33.25: só registra aviso, sem mudar o comportamento, quando dois
 * episódios públicos têm o mesmo slug (o segundo fica sem página) ou quando o
 * slug gravado no banco está fora do formato. Devolve a lista sem alteração.
 */
function warnOnSlugProblems(
  episodes: Episode[],
  stored: { id: string; slug: unknown }[]
): Episode[] {
  const bySlug = new Map<string, string[]>();
  for (const ep of episodes) {
    bySlug.set(ep.slug, [...(bySlug.get(ep.slug) ?? []), ep.id]);
  }
  for (const [slug, ids] of bySlug) {
    if (ids.length > 1) {
      logger.warn("Slug repetido na lista pública de episódios", {
        service: "episodes",
        slug,
        ids,
      });
    }
  }
  for (const { id, slug } of stored) {
    if (slug && (typeof slug !== "string" || !SLUG_FORMAT.test(slug))) {
      logger.warn("Slug gravado fora do formato", {
        service: "episodes",
        id,
        slug,
      });
    }
  }
  return episodes;
}

function assertHasPublicEpisodes(publicCount: number, totalDocs: number): void {
  if (publicCount === 0) {
    throw new Error(
      `Nenhum episódio público na leitura do Firestore (${totalDocs} documentos lidos)`
    );
  }
}

/**
 * Cached version of fetchAllEpisodesFromFirestore
 * Uses Next.js Data Cache - persists across requests for 1 hour
 */
const getCachedAllEpisodes = unstable_cache(
  fetchAllEpisodesFromFirestore,
  ["all-episodes"],
  { revalidate: CACHE_REVALIDATE, tags: ["episodes"] }
);

/**
 * Fetches episodes sorted by publication date (newest first) with database-level pagination
 * Throws if Firestore cannot be read or there are no public episodes
 *
 * @param options - Optional parameters for the query
 * @returns Array of episodes sorted by publishedAt descending
 */
export async function getEpisodes(
  options?: GetEpisodesOptions
): Promise<Episode[]> {
  // For paginated requests, fetch from cache and slice
  const allEpisodes = await getCachedAllEpisodes();

  const offset = options?.offset || 0;
  const limit = options?.limit;

  if (limit) {
    return allEpisodes.slice(offset, offset + limit);
  }

  return offset > 0 ? allEpisodes.slice(offset) : allEpisodes;
}

/**
 * Gets the total count of full episodes using Firestore COUNT aggregation
 * This is O(1) - does not transfer document data, only the count
 * Throws if Firestore cannot be read or there are no public episodes
 *
 * @returns Total number of full episodes
 */
export async function getEpisodesCount(): Promise<number> {
  // Use cached episodes length - already fetched, no extra query needed
  const episodes = await getCachedAllEpisodes();
  return episodes.length;
}

/**
 * Fetches a single episode by its YouTube video ID
 *
 * @param videoId - The YouTube video ID
 * @returns The episode if found, null otherwise
 */
export async function getEpisodeByVideoId(
  videoId: string
): Promise<Episode | null> {
  const episodes = await getCachedAllEpisodes();
  return episodes.find((ep) => ep.youtubeId === videoId) || null;
}

/**
 * Fetches a single episode by its URL slug (without transcript)
 * Uses cached episode list for O(1) lookup after initial fetch
 *
 * @param slug - The URL-friendly slug of the episode
 * @returns The episode if found, null otherwise
 */
export async function getEpisodeBySlug(slug: string): Promise<Episode | null> {
  const episodes = await getCachedAllEpisodes();
  return episodes.find((episode) => episode.slug === slug) || null;
}

/**
 * Fetches a single episode by slug WITH full transcript data
 * This bypasses the cache and fetches directly from Firestore
 * Use this only on episode detail pages where transcript is needed
 *
 * @param slug - The URL-friendly slug of the episode
 * @returns The episode with transcript if found; null when the slug is not in
 *   the list or the document is missing after the list was read (the page
 *   answers 404).
 * @throws If Firestore cannot be read (list or document).
 */
export async function getEpisodeBySlugWithTranscript(slug: string): Promise<Episode | null> {
  // First find the episode ID from cache (fast)
  const cachedEpisode = await getEpisodeBySlug(slug);
  if (!cachedEpisode) {
    return null;
  }

  // Then fetch full data with transcript directly from Firestore
  try {
    const db = await getFirestoreClient();
    const docRef = db.collection(COLLECTION_EPISODES).doc(cachedEpisode.youtubeId);
    const doc = await withTimeout(docRef.get(), FIRESTORE_READ_TIMEOUT_MS, "episodes.get");

    // Story 33.1: documento apagado depois de a lista ser lida = episódio
    // inexistente (404), nunca a página sem transcrição.
    if (!doc.exists) {
      return null;
    }

    return mapDocumentToEpisode(doc.id, doc.data()!, db, true);
  } catch (error) {
    logger.error("Failed to read episode with transcript", {
      service: "episodes",
      slug,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Fetches episodes filtered by a specific topic with database-level pagination
 *
 * @param topic - The topic slug to filter by
 * @param options - Optional pagination parameters
 * @returns Array of episodes that have the specified topic, sorted by publishedAt desc
 */
export async function getEpisodesByTopic(
  topic: string,
  options?: GetEpisodesOptions
): Promise<Episode[]> {
  const allEpisodes = await getCachedAllEpisodes();
  const filtered = allEpisodes.filter((ep) => ep.topics.includes(topic));

  const offset = options?.offset || 0;
  const limit = options?.limit;

  if (limit) {
    return filtered.slice(offset, offset + limit);
  }

  return offset > 0 ? filtered.slice(offset) : filtered;
}

/** Tema da coleção de temas, com a introdução Revisada quando houver (33.6). */
export interface TopicRecord {
  name: string;
  /** Introdução Revisada e bem formada; ausente nos demais casos */
  intro?: string;
}

/**
 * Lê a coleção de temas direto do Firestore, sem cache. Usada pelo cache dos
 * temas e pela rota de revalidação (33.6), que precisa da leitura atual.
 * Falha de leitura lança erro.
 */
export async function fetchAllTopicsFromFirestore(): Promise<TopicRecord[]> {
  try {
    const db = await getFirestoreClient();

    const snapshot = await withTimeout(
      db.collection(COLLECTION_TOPICS).get(),
      FIRESTORE_READ_TIMEOUT_MS,
      "topics.list"
    );

    return snapshot.docs
      .map((doc): TopicRecord | null => {
        const data = doc.data();
        const name = data.name ? (data.name as string) : doc.id || null;
        if (!name) return null;
        // Story 33.6: só a introdução Revisada e bem formada.
        const intro = parseSiteIntro(data.siteIntro, { topicId: doc.id });
        return intro ? { name, intro } : { name };
      })
      .filter((topic): topic is TopicRecord => topic !== null)
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  } catch (error) {
    // Lança em vez de devolver lista vazia.
    logger.error("Failed to read topics from Firestore", {
      service: "episodes",
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

/**
 * Cached version of fetchAllTopicsFromFirestore
 */
const getCachedAllTopics = unstable_cache(
  fetchAllTopicsFromFirestore,
  // v2 (33.6): o valor passou de nomes para `TopicRecord`; chave nova para
  // não ler um cache gravado no formato antigo.
  ["all-topics-v2"],
  { revalidate: CACHE_REVALIDATE, tags: ["topics"] }
);

/**
 * Gets all topics from the dedicated topics collection (fast query)
 * Uses Next.js Data Cache for cross-request caching
 *
 * @returns Sorted array of unique topic strings
 */
export async function getAllTopics(): Promise<string[]> {
  const topics = await getCachedAllTopics();
  return topics.map((topic) => topic.name);
}

/** Tema com ao menos um episódio público (página `/temas/{slug}`). */
export interface TopicWithEpisodes {
  name: string;
  slug: string;
  /** Episódios públicos do tema */
  count: number;
  /** Maior data de publicação entre os episódios públicos do tema (sitemap) */
  latestPublishedAt: Episode["publishedAt"];
  /** Introdução Revisada do tema (33.6); ausente quando não há */
  intro?: string;
}

/**
 * Temas da coleção de temas que têm ao menos um episódio público, em ordem
 * alfabética. Tema sem episódio fica de fora (sem página, sitemap nem chip).
 * Dois temas com o mesmo slug lançam erro: a geração falha em vez de
 * publicar uma página ambígua.
 */
export async function getTopicsWithEpisodes(): Promise<TopicWithEpisodes[]> {
  // Em sequência: as duas leituras em paralelo criariam dois clientes do
  // Firestore quando o singleton ainda não existe.
  const episodes = await getCachedAllEpisodes();
  const topics = await getCachedAllTopics();

  const result: TopicWithEpisodes[] = [];
  for (const { name, intro } of topics) {
    const withTopic = episodes.filter((ep) => ep.topics.includes(name));
    if (withTopic.length === 0) continue;
    // A lista é ordenada pela data mostrada (33.31); a do sitemap é a de
    // publicação, então procura a maior delas.
    const latest = withTopic.reduce((a, b) =>
      toTime(b.publishedAt) > toTime(a.publishedAt) ? b : a
    );
    result.push({
      name,
      slug: topicSlug(name),
      count: withTopic.length,
      latestPublishedAt: latest.publishedAt,
      ...(intro ? { intro } : {}),
    });
  }

  buildTopicIndex(result.map((topic) => topic.name));
  return result;
}

/**
 * Fetches the most recent full episode (single record from cache)
 * Throws if Firestore cannot be read or there are no public episodes
 *
 * @returns The latest public episode
 */
export async function getLatestEpisode(): Promise<Episode | null> {
  const episodes = await getCachedAllEpisodes();
  return episodes[0] || null;
}

/** Vizinhos de um episódio na ordem da listagem (Story 33.9). */
export interface AdjacentEpisodes {
  /** O seguinte na listagem (data mostrada mais antiga); `null` no último */
  previous: Episode | null;
  /** O que vem antes na listagem (data mostrada mais nova); `null` no primeiro */
  next: Episode | null;
}

/**
 * Story 33.9: episódio anterior e próximo, na mesma ordem da listagem (a
 * lista pública em cache, da data mostrada mais nova para a mais antiga).
 * Sai da lista já em cache: nenhuma leitura a mais por página gerada.
 * Slug fora da lista devolve os dois vazios.
 */
export async function getAdjacentEpisodes(slug: string): Promise<AdjacentEpisodes> {
  const episodes = await getCachedAllEpisodes();
  const index = episodes.findIndex((episode) => episode.slug === slug);
  if (index === -1) {
    return { previous: null, next: null };
  }
  return {
    previous: episodes[index + 1] ?? null,
    next: index > 0 ? episodes[index - 1] : null,
  };
}

/**
 * Clears the cache (useful for testing)
 * Note: In production, use revalidateTag('episodes') or revalidateTag('topics')
 */
export function clearTopicsCache(): void {
  // No-op for unstable_cache - use revalidateTag in production
  // This function is kept for test compatibility
}

/**
 * Finds related episodes using vector search (findNearest) on summaryVector.
 * Falls back to topic-based matching if the episode has no embedding.
 * Cached per episode with 1-hour TTL for granular revalidation.
 *
 * Story 33.25: só episódios da lista pública (com página). O resultado da
 * busca por semelhança que não está na lista é descartado e a lista é
 * completada pelos relacionados por tema até o limite. A lista pública é lida
 * aqui, fora do cache dos relacionados, e entra na função em cache pelo
 * fechamento: lê-la de dentro do cache faria uma leitura completa da lista
 * por episódio gerado.
 *
 * @param currentEpisode - The episode to find related content for
 * @param limit - Maximum number of related episodes to return (default: 4)
 * @returns Array of related episodes
 */
export async function getRelatedEpisodes(
  currentEpisode: Episode,
  limit: number = 4
): Promise<Episode[]> {
  const publicEpisodes = await getCachedAllEpisodes();

  const cachedFn = unstable_cache(
    async () => {
      let vectorResults: Episode[] = [];
      try {
        vectorResults = await getRelatedByVector(currentEpisode, limit, publicEpisodes);
      } catch (error) {
        logger.warn("Vector search failed, falling back to topic matching", {
          service: "episodes",
          episodeId: currentEpisode.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      if (vectorResults.length >= limit) {
        return vectorResults;
      }

      // Completa (ou substitui, sem resultado por semelhança) com os
      // relacionados por tema, sem repetir episódio.
      const taken = new Set(vectorResults.map((ep) => ep.id));
      const byTopics = getRelatedByTopics(
        currentEpisode,
        limit,
        publicEpisodes.filter((ep) => !taken.has(ep.id))
      );
      return [...vectorResults, ...byTopics].slice(0, limit);
    },
    [`related-episodes-${currentEpisode.youtubeId}`, String(limit)],
    { revalidate: CACHE_REVALIDATE, tags: [`episode-related-${currentEpisode.youtubeId}`, "episodes"] }
  );

  // O resultado em cache (1 h) foi montado com a lista da época: só passa o
  // que ainda está na lista pública atual, com os dados (e o slug) dela.
  const currentById = new Map(publicEpisodes.map((ep) => [ep.id, ep]));
  const cached = await cachedFn();
  return cached.flatMap((ep) => {
    const current = currentById.get(ep.id);
    return current ? [current] : [];
  });
}

/**
 * Finds related episodes via Firestore vector search (findNearest).
 * Requires the episode to have a summaryVector embedding.
 * Story 33.25: devolve só episódios da lista pública, com os dados (e o slug)
 * da própria lista, para o link apontar para a página que existe.
 *
 * @returns Related episodes, or empty array if no embedding available
 */
async function getRelatedByVector(
  currentEpisode: Episode,
  limit: number,
  publicEpisodes: Episode[]
): Promise<Episode[]> {
  const db = await getFirestoreClient();

  // Read the current episode's summaryVector directly from Firestore
  const docRef = db.collection(COLLECTION_EPISODES).doc(currentEpisode.youtubeId);
  const docSnap = await withTimeout(docRef.get(), FIRESTORE_READ_TIMEOUT_MS, "related.get");

  if (!docSnap.exists) return [];

  const data = docSnap.data();
  const vectorField = data?.summaryVector;

  // Firestore Vector fields have a toArray() method
  const queryVector: number[] | null = vectorField?.toArray?.() ?? null;
  if (!queryVector || queryVector.length === 0) return [];

  // findNearest: search for similar episodes
  // Request limit+1 to account for the current episode appearing in results
  // select() limits returned fields (server still accesses summaryVector for distance)
  const vectorQuery = db
    .collection(COLLECTION_EPISODES)
    .where("videoType", "==", "episode")
    .where("hasEmbedding", "==", true)
    .select(...EPISODE_LIST_FIELDS)
    .findNearest("summaryVector", queryVector, {
      limit: limit + 1,
      distanceMeasure: "COSINE",
    });

  const snapshot = await withTimeout(vectorQuery.get(), FIRESTORE_READ_TIMEOUT_MS, "related.nearest");

  // Map results, excluding the current episode and any episode without a page
  const publicById = new Map(publicEpisodes.map((ep) => [ep.id, ep]));
  const results: Episode[] = [];
  for (const doc of snapshot.docs) {
    if (doc.id === currentEpisode.youtubeId) continue;
    if (results.length >= limit) break;
    const publicEpisode = publicById.get(doc.id);
    if (!publicEpisode) continue;
    results.push(publicEpisode);
  }

  return results;
}

/**
 * Finds related episodes based on shared topics (legacy fallback).
 * Used when the episode has no embedding vector, and to complete the
 * vector results (story 33.25). `publicEpisodes` é a lista pública já lida.
 */
function getRelatedByTopics(
  currentEpisode: Episode,
  limit: number,
  publicEpisodes: Episode[]
): Episode[] {
  const candidates = publicEpisodes.filter((ep) => ep.id !== currentEpisode.id);

  if (currentEpisode.topics.length === 0) {
    return candidates.slice(0, limit);
  }

  const currentTopicsLower = currentEpisode.topics.map((t) => t.toLowerCase());
  const scored = candidates.map((ep) => ({
    episode: ep,
    sharedTopics: ep.topics.filter((t) =>
      currentTopicsLower.includes(t.toLowerCase())
    ).length,
  }));

  scored.sort((a, b) => {
    if (b.sharedTopics !== a.sharedTopics) {
      return b.sharedTopics - a.sharedTopics;
    }
    // Mesmo critério das listas: a data mostrada (story 33.31).
    return compareTimeDesc(a.episode.displayDate, b.episode.displayDate);
  });

  const related = scored
    .filter((s) => s.sharedTopics > 0)
    .slice(0, limit)
    .map((s) => s.episode);

  if (related.length < limit) {
    const remaining = limit - related.length;
    const relatedIds = new Set(related.map((e) => e.id));
    const recent = candidates
      .filter((e) => !relatedIds.has(e.id))
      .slice(0, remaining);
    return [...related, ...recent];
  }

  return related;
}

/**
 * Generates a URL-friendly slug from a title. Usada só quando o episódio não
 * tem `slug` gravado pela IAra. A cópia da IAra passa pela mesma tabela de
 * casos (`packages/types/fixtures/slug-cases.json`, story 33.25): mudar esta
 * regra muda endereços publicados.
 *
 * @param title - The episode title
 * @returns A URL-friendly slug
 */
export function generateSlugFromTitle(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Remove accents
    .replace(/[^a-z0-9\s-]/g, "") // Remove special chars
    .replace(/\s+/g, "-") // Replace spaces with hyphens
    .replace(/-+/g, "-") // Remove consecutive hyphens
    .replace(/^-|-$/g, ""); // Remove leading/trailing hyphens
}

/**
 * Maps a Firestore document to a typed Episode object
 * Handles field name mapping between Firestore schema and application types
 *
 * @param docId - The Firestore document ID
 * @param data - The raw Firestore document data
 * @param _db - The Firestore client (kept for API compatibility)
 * @param includeTranscript - Whether to include transcript fields (default: true)
 * @returns A typed Episode object
 */
function mapDocumentToEpisode(
  docId: string,
  data: DocumentData,
  _db: Firestore,
  includeTranscript: boolean = true
): Episode {
  const entity = data as EpisodeEntity;

  const id = docId;

  // Story 33.31: data de publicação = `effectivePublishedAt` (Sync da IAra),
  // senão `publishedAt`. Data mostrada = a maior entre ela e o agendamento.
  const publishedAt =
    toDateOrUndefined(entity.effectivePublishedAt) ??
    toDateOrUndefined(entity.publishedAt, { keepInvalid: true }) ??
    new Date();
  const scheduledPublishAt = toDateOrUndefined(entity.scheduledPublishAt);
  // Publicação inválida com agendamento válido: mostra o agendamento.
  const displayDate =
    scheduledPublishAt &&
    (isNaN(publishedAt.getTime()) || scheduledPublishAt.getTime() > publishedAt.getTime())
      ? scheduledPublishAt
      : publishedAt;

  const youtubeId = docId;

  // Story 33.25: o slug gravado pela IAra prevalece e nunca é recalculado;
  // sem ele, o slug calculado do título (como antes). O site não grava slug.
  const slug = entity.slug || generateSlugFromTitle(entity.title || "");

  // Thumbnail URL: always use the standard YouTube URL based on videoId.
  // This is a permanent, public URL guaranteed to work for all YouTube videos.
  // Avoids signed URLs (i9.ytimg.com?sqp=) that expire and return 404.
  const thumbnailUrl = youtubeId
    ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`
    : "";

  // Thumbnails object with standard YouTube URLs at each resolution
  const thumbnails: EpisodeThumbnails = {
    default: {
      url: youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/default.jpg` : "",
      width: 120,
      height: 90,
    },
    medium: {
      url: youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg` : "",
      width: 320,
      height: 180,
    },
    high: {
      url: youtubeId ? `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg` : "",
      width: 480,
      height: 360,
    },
  };

  // Ensure statistics object exists with defaults
  const statistics: EpisodeStatistics = {
    commentCount: entity.statistics?.commentCount || "0",
    favoriteCount: entity.statistics?.favoriteCount || "0",
    viewCount: entity.statistics?.viewCount || "0",
    likeCount: entity.statistics?.likeCount || "0",
  };

  // Ensure contentDetails object exists with defaults
  const contentDetails: EpisodeContentDetails = {
    caption: entity.contentDetails?.caption || "false",
    dimension: entity.contentDetails?.dimension || "2d",
    duration: entity.contentDetails?.duration || "",
    definition: entity.contentDetails?.definition || "hd",
    contentRating: entity.contentDetails?.contentRating || {},
    projection: entity.contentDetails?.projection || "rectangular",
    licensedContent: entity.contentDetails?.licensedContent || false,
  };

  // Map guest entities to Guest objects
  const guests: Guest[] = Array.isArray(entity.guests)
    ? entity.guests.map((g) => ({
        name: g.name || "",
        role: g.role,
        company: g.company,
        photo: g.photo,
        linkedin: g.linkedin,
      }))
    : [];

  // Ensure topics is always an array of strings
  const topics: string[] = Array.isArray(entity.topics) ? entity.topics : [];

  // Story 33.6: o pacote vem só da leitura do documento inteiro (as listas
  // não selecionam o campo) e só quando Revisado e bem formado.
  const sitePackage = includeTranscript
    ? parseSitePackage(entity.sitePackage, { videoId: docId })
    : undefined;

  return {
    id,
    slug,
    title: entity.title || "",
    description: entity.description || "",
    publishedAt,
    displayDate,
    ...(scheduledPublishAt ? { scheduledPublishAt } : {}),
    duration: entity.duration || 0,
    youtubeId,
    thumbnails,
    thumbnailUrl,
    // Only include transcripts when explicitly requested (to keep cache small)
    transcript: includeTranscript ? entity.transcriptionTXT : undefined,
    transcriptSrt: includeTranscript ? entity.transcriptionSRT : undefined,
    channelId: entity.channelId || "",
    channelTitle: entity.channelTitle || "",
    playlistId: entity.playlistId || "",
    position: entity.position || 0,
    statistics,
    contentDetails,
    spotifyUrl: entity.spotifyUrl,
    audioUrl: entity.audioUrl,
    guests,
    topics,
    ...(sitePackage ? { sitePackage } : {}),
  };
}

/**
 * Converts a Firestore date field (Timestamp, Date, ISO string or epoch
 * number) to a Date. Missing values return undefined; invalid ones too,
 * unless `keepInvalid`.
 */
function toDateOrUndefined(
  value: unknown,
  { keepInvalid = false }: { keepInvalid?: boolean } = {}
): Date | undefined {
  let date: Date | undefined;
  if (value && typeof value === "object" && "toDate" in value) {
    date = (value as { toDate: () => Date }).toDate();
  } else if (value instanceof Date) {
    date = value;
  } else if (typeof value === "string" || typeof value === "number") {
    date = new Date(value);
  }
  if (!date) return undefined;
  // `publishedAt` inválido continua virando data inválida ("Data não
  // disponível"), como antes da 33.31.
  return keepInvalid || !isNaN(date.getTime()) ? date : undefined;
}
