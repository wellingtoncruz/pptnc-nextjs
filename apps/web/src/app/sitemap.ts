import type { MetadataRoute } from "next";

import { getEpisodes, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";
import { SITE_CONFIG } from "@/lib/constants";

import type { Episode } from "@/types";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";

  // Falha de leitura propaga (o build falha). Nunca um sitemap sem episódios.
  const [episodes, topics] = await withTimeout(
    Promise.all([getEpisodes(), getTopicsWithEpisodes()]),
    PAGE_DATA_TIMEOUT_MS,
    "sitemap"
  );

  // For dynamic pages (home, episodes list), use the most recent publication
  // date. A lista vem ordenada pela data mostrada (33.31), então procura a maior.
  const latestEpisodeDate =
    episodes.length > 0 ? latestPublishedAt(episodes) : new Date("2026-01-01");

  // Static pages
  const staticPages: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      lastModified: latestEpisodeDate,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${baseUrl}/episodios`,
      lastModified: latestEpisodeDate,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${baseUrl}/contato`,
      lastModified: new Date("2026-01-01"),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${baseUrl}/sugerir-pauta`,
      lastModified: new Date("2026-01-01"),
      changeFrequency: "monthly",
      priority: 0.5,
    },
    {
      url: `${baseUrl}/midiakit`,
      lastModified: latestEpisodeDate,
      changeFrequency: "monthly",
      priority: 0.6,
    },
  ];

  // Episode pages (if available). Story 33.28: cada uma informa o seu vídeo.
  const episodePages: MetadataRoute.Sitemap = episodes.map((episode) => ({
    url: `${baseUrl}/episodios/${episode.slug}`,
    lastModified: episode.publishedAt,
    changeFrequency: "monthly" as const,
    priority: 0.8,
    ...(episode.youtubeId ? { videos: [episodeVideo(episode)] } : {}),
  }));

  // Páginas de tema: data do episódio mais recente do tema
  const topicPages: MetadataRoute.Sitemap = topics.map((topic) => ({
    url: `${baseUrl}/temas/${topic.slug}`,
    lastModified: topic.latestPublishedAt,
    changeFrequency: "weekly" as const,
    priority: 0.7,
  }));

  return [...staticPages, ...topicPages, ...episodePages];
}

function publishedTime(episode: Episode): number {
  const time = new Date(episode.publishedAt).getTime();
  return isNaN(time) ? -Infinity : time;
}

function latestPublishedAt(episodes: Episode[]): Episode["publishedAt"] {
  return episodes.reduce((a, b) => (publishedTime(b) > publishedTime(a) ? b : a)).publishedAt;
}

/** Limite do protocolo de sitemap de vídeo do Google para `video:description`. */
const VIDEO_DESCRIPTION_MAX = 2048;

/**
 * Entrada `<video:video>` do episódio: os mesmos título, miniatura e
 * `embedUrl` do `VideoObject` da página.
 *
 * O Next 16 escreve esses campos no XML sem escapar; por isso o escape é feito
 * aqui (`&` num título quebraria o sitemap inteiro).
 */
function episodeVideo(episode: Episode): NonNullable<MetadataRoute.Sitemap[number]["videos"]>[number] {
  const thumbnail =
    episode.thumbnailUrl || `https://img.youtube.com/vi/${episode.youtubeId}/hqdefault.jpg`;
  const title = stripInvalidXml(episode.title ?? "");
  const text =
    [episode.description, title, SITE_CONFIG.name]
      .map((value) => stripInvalidXml(value ?? ""))
      .find((value) => value.trim() !== "") ?? SITE_CONFIG.name;
  // Corte por caractere (não por unidade UTF-16), para não partir um emoji.
  const description = Array.from(text).slice(0, VIDEO_DESCRIPTION_MAX).join("");
  const duration = videoDuration(episode.duration);
  const publicationDate = videoPublicationDate(episode.publishedAt);
  return {
    title: escapeXml(title),
    description: escapeXml(description),
    thumbnail_loc: escapeXml(thumbnail),
    player_loc: escapeXml(`https://www.youtube.com/embed/${episode.youtubeId}`),
    ...(duration !== undefined ? { duration } : {}),
    ...(publicationDate ? { publication_date: publicationDate } : {}),
  };
}

/** Limite do protocolo de sitemap de vídeo do Google para `video:duration` (8 h). */
const VIDEO_DURATION_MAX_S = 28800;

/** Duração em segundos inteiros, de 1 a 8 h; fora disso o campo é omitido. */
function videoDuration(seconds: number | undefined): number | undefined {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return undefined;
  const rounded = Math.round(seconds);
  return rounded >= 1 && rounded <= VIDEO_DURATION_MAX_S ? rounded : undefined;
}

/**
 * Data de publicação gravada (a mesma do `uploadDate` do JSON-LD) em ISO 8601.
 * String, não `Date`: o Next interpola o valor direto no XML.
 */
function videoPublicationDate(value: Episode["publishedAt"]): string | undefined {
  const time = new Date(value).getTime();
  return isNaN(time) ? undefined : new Date(time).toISOString();
}

/**
 * Tira o que não é caractere válido em XML 1.0: controles, U+FFFE, U+FFFF e
 * metades de surrogate soltas.
 */
function stripInvalidXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

function escapeXml(value: string): string {
  return (
    stripInvalidXml(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;")
  );
}
