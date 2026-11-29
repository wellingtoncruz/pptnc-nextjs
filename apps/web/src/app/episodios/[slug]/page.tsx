import { notFound } from "next/navigation";
import { cache } from "react";

import type { Metadata } from "next";
import type { Episode } from "@/types";

import { Container } from "@/components/layout/container";
import {
  EpisodeYouTubeWrapper,
  type ClientEpisode,
  type EpisodeNeighbor,
} from "@/components/episode";
import { EpisodeJsonLd } from "@/components/seo";
import {
  getAdjacentEpisodes,
  getEpisodeBySlugWithTranscript,
  getEpisodes,
  getRelatedEpisodes,
} from "@/lib/datastore/episodes";
import { getChaptersByVideoId } from "@/lib/datastore/chunks";
import { resolveSpotifyUrl } from "@/lib/spotify/resolve-url";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";
import { buildTranscriptParagraphs } from "@/lib/transcript";

/**
 * Story 33.1: metadata e página leem o episódio pela mesma leitura, memoizada
 * por requisição. Quando a página responde 404 (slug fora da lista ou
 * documento ausente), o metadata também não acha o episódio e não declara
 * `robots`: a 404 sai só com o `noindex` do Next.
 */
const loadEpisode = cache((slug: string) => getEpisodeBySlugWithTranscript(slug));

/** Story 33.2: o SRT e o texto bruto da transcrição ficam no servidor. */
function toClientEpisode(episode: Episode): ClientEpisode {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { transcriptSrt: _srt, transcript: _txt, ...clientEpisode } = episode;
  return clientEpisode;
}

/** Story 33.9: do vizinho, o cliente recebe só o endereço e o título. */
function toNeighbor(episode: Episode | null): EpisodeNeighbor | null {
  return episode ? { slug: episode.slug, title: episode.title } : null;
}

interface EpisodePageProps {
  params: Promise<{
    slug: string;
  }>;
}

/**
 * Generate static params for all episode pages (SSG)
 * Pre-renders all episode pages at build time
 */
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const episodes = await getEpisodes();
  return episodes.map((episode) => ({ slug: episode.slug }));
}

/**
 * ISR - revalidate every hour to pick up new episodes
 */
export const revalidate = 3600;

/**
 * O build falha se a rota deixar de ser estática, em vez de virar dinâmica em
 * silêncio. Slug novo continua gerado sob demanda (dynamicParams padrão).
 */
export const dynamic = "error";

/**
 * Generate dynamic metadata for SEO
 * Sets og:title, og:description, og:image from episode data
 */
export async function generateMetadata({
  params,
}: EpisodePageProps): Promise<Metadata> {
  const { slug } = await params;
  const episode = await withTimeout(
    loadEpisode(slug),
    PAGE_DATA_TIMEOUT_MS,
    `episode-metadata ${slug}`
  );

  if (!episode) {
    return { title: "Episodio nao encontrado" };
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";
  const canonicalUrl = `${baseUrl}/episodios/${episode.slug}`;

  // Truncate description at word boundary for better SEO
  const truncateAtWord = (text: string, maxLength: number): string => {
    if (text.length <= maxLength) return text;
    const truncated = text.substring(0, maxLength);
    const lastSpace = truncated.lastIndexOf(" ");
    return lastSpace > 0 ? truncated.substring(0, lastSpace) : truncated;
  };

  // Story 33.6: com pacote Revisado, a descrição declarada (meta, Open Graph e
  // Twitter) são os primeiros 160 caracteres do resumo; sem ele, a do YouTube.
  const summary = episode.sitePackage?.summary.replace(/\s+/g, " ").trim();
  const description =
    (summary && truncateAtWord(summary, 160)) ||
    (episode.description && truncateAtWord(episode.description, 160)) ||
    `Assista ao episodio ${episode.title} do PPT Nao Compila`;

  return {
    robots: { index: true, follow: true },
    title: episode.title,
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      type: "video.episode",
      title: episode.title,
      description,
      url: canonicalUrl,
      images: [
        {
          url: episode.thumbnailUrl || "/og-image.png",
          width: 1280,
          height: 720,
          alt: episode.title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: episode.title,
      description,
      images: [episode.thumbnailUrl || "/og-image.png"],
    },
  };
}

/**
 * Episode detail page
 * Displays full episode information including title, description, thumbnail,
 * publication date, duration, and topics
 */
async function loadEpisodePageData(slug: string) {
  const episode = await loadEpisode(slug);
  if (!episode) {
    return null;
  }

  // Fetch related episodes, chapters, neighbors and resolve Spotify URL in
  // parallel. Os vizinhos (Story 33.9) saem da lista pública já em cache,
  // pelo slug pedido (o que casou com a lista), não pelo do documento.
  const [relatedEpisodes, chapters, resolvedSpotifyUrl, adjacent] = await Promise.all([
    getRelatedEpisodes(episode, 4),
    getChaptersByVideoId(episode.youtubeId),
    resolveSpotifyUrl(episode.spotifyUrl),
    getAdjacentEpisodes(slug),
  ]);

  return { episode, relatedEpisodes, chapters, resolvedSpotifyUrl, adjacent };
}

export default async function EpisodePage({ params }: EpisodePageProps) {
  // A página não lê parâmetros da URL no servidor: ler tornaria a rota
  // dinâmica (montada a cada visita). O link `?t=&tab=` é lido no navegador
  // (`parseEpisodeDeepLink`, no `EpisodeYouTubeWrapper`).
  const { slug } = await params;

  // Teto para a carga de dados da página inteira; falha de leitura propaga.
  const data = await withTimeout(
    loadEpisodePageData(slug),
    PAGE_DATA_TIMEOUT_MS,
    `episode-page ${slug}`
  );

  if (!data) {
    notFound();
  }

  const { episode, relatedEpisodes, chapters, resolvedSpotifyUrl, adjacent } = data;

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";
  const episodeUrl = `${baseUrl}/episodios/${episode.slug}`;

  // Story 33.2: os parágrafos da transcrição saem prontos daqui. O SRT e o
  // texto bruto ficam no servidor: o componente cliente recebe o episódio sem
  // eles, e nada disso vai para o HTML.
  const transcriptParagraphs = buildTranscriptParagraphs(episode.transcriptSrt);
  const clientEpisode = toClientEpisode(episode);
  const resolvedEpisode = resolvedSpotifyUrl !== episode.spotifyUrl
    ? { ...clientEpisode, spotifyUrl: resolvedSpotifyUrl }
    : clientEpisode;

  return (
    <>
      <EpisodeJsonLd episode={episode} baseUrl={baseUrl} />
      <Container className="py-8 md:py-12">
        <EpisodeYouTubeWrapper
          episode={resolvedEpisode}
          episodeUrl={episodeUrl}
          transcriptParagraphs={transcriptParagraphs}
          relatedEpisodes={relatedEpisodes.map(toClientEpisode)}
          chapters={chapters}
          previousEpisode={toNeighbor(adjacent.previous)}
          nextEpisode={toNeighbor(adjacent.next)}
        />
      </Container>
    </>
  );
}
