import type { MetadataRoute } from "next";

import { getEpisodes, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";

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

  // Episode pages (if available)
  const episodePages: MetadataRoute.Sitemap = episodes.map((episode) => ({
    url: `${baseUrl}/episodios/${episode.slug}`,
    lastModified: episode.publishedAt,
    changeFrequency: "monthly" as const,
    priority: 0.8,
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
