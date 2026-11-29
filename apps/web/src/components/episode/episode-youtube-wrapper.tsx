"use client";

import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { parseEpisodeDeepLink } from "@/lib/episode-deep-link";
import { YouTubeProvider, useYouTube } from "./youtube-context";
import { EpisodeHeader } from "./episode-header";
import { ContentTabs } from "./content-tabs";
import { GuestSection } from "./guest-section";
import { SocialActions } from "./social-actions";
import { SubscriptionCta } from "./subscription-cta";
import { RelatedEpisodes } from "./related-episodes";
import { EpisodeNeighbors, type EpisodeNeighbor } from "./episode-neighbors";
import { EpisodeSitePackage } from "./episode-site-package";

import type { Episode, Chapter } from "@/types";
import type { TranscriptParagraph } from "@/lib/transcript";

// A query string não muda sem navegação; não há o que assinar.
const subscribeToNothing = () => () => {};
const getClientSearch = () => window.location.search;
// No servidor (e na hidratação) a query é vazia: o HTML estático é o da aba padrão.
const getServerSearch = () => "";

/** Episódio como chega ao navegador: sem o SRT e sem o texto bruto (Story 33.2). */
export type ClientEpisode = Omit<Episode, "transcriptSrt" | "transcript">;

interface EpisodeYouTubeWrapperProps {
  episode: ClientEpisode;
  episodeUrl: string;
  /** Parágrafos da transcrição, montados no servidor (Story 33.2) */
  transcriptParagraphs?: TranscriptParagraph[];
  relatedEpisodes?: ClientEpisode[];
  chapters?: Chapter[];
  /** Episódio publicado antes (Story 33.9) */
  previousEpisode?: EpisodeNeighbor | null;
  /** Episódio publicado depois (Story 33.9) */
  nextEpisode?: EpisodeNeighbor | null;
}

/**
 * Inner component that has access to YouTube context
 * Renders episode content and connects video player to timestamp links
 */
function EpisodeContent({
  episode,
  episodeUrl,
  transcriptParagraphs,
  relatedEpisodes,
  chapters,
  previousEpisode,
  nextEpisode,
}: EpisodeYouTubeWrapperProps) {
  const { setPlayer, clearPlayer, registerStartPlayback, positionAt } = useYouTube();
  const hasAppliedInitialSeek = useRef(false);

  // `?t=` e `?tab=` são lidos no navegador, depois da hidratação.
  // O HTML pré-gerado é sempre o da aba padrão, igual para todos.
  const search = useSyncExternalStore(subscribeToNothing, getClientSearch, getServerSearch);
  const deepLink = useMemo(() => parseEpisodeDeepLink(search), [search]);
  const initialTimestamp = deepLink.timestamp;
  const initialTab = deepLink.tab;

  // `?t=`: posiciona o player no minuto, sem tocar (Story 33.28). Se o player
  // ainda não respondeu, o contexto guarda o pedido e aplica quando ficar pronto.
  useEffect(() => {
    if (initialTimestamp !== undefined && !hasAppliedInitialSeek.current) {
      positionAt(initialTimestamp, episode.youtubeId);
      hasAppliedInitialSeek.current = true;
    }
  }, [initialTimestamp, positionAt, episode.youtubeId]);

  return (
    <article className="space-y-8">
      {/* 1. Video/Audio + Title + Metadata + Topics */}
      <EpisodeHeader
        episode={episode}
        onYouTubePlayerReady={setPlayer}
        onYouTubePlayerGone={clearPlayer}
        registerStartPlayback={registerStartPlayback}
      />

      {/* 2. Convidados, com o texto revisado sobre eles abaixo dos nomes (Story 33.6) */}
      <GuestSection guests={episode.guests} guestsText={episode.sitePackage?.guestsText} />

      {/* 3. CTA - Social Actions */}
      <SocialActions episodeUrl={episodeUrl} episodeTitle={episode.title} />

      {/* 3a. Sobre este episódio: resumo e pontos principais, só quando Revisado (Story 33.6) */}
      <EpisodeSitePackage sitePackage={episode.sitePackage} episodeId={episode.youtubeId} />

      {/* 4. Descrição + Capítulos + Transcrição em Abas */}
      <ContentTabs
        // remonta quando o link chega, para a aba pedida virar a ativa
        key={`${initialTab ?? "padrao"}-${initialTimestamp ?? ""}`}
        description={episode.description}
        transcriptParagraphs={transcriptParagraphs}
        chapters={chapters}
        episodeId={episode.youtubeId}
        episodeTitle={episode.title}
        episodeUrl={episodeUrl}
        initialTab={initialTab}
        highlightedTimestamp={initialTimestamp}
      />

      {/* 5. Anterior e próximo (Story 33.9) */}
      <EpisodeNeighbors previous={previousEpisode} next={nextEpisode} />

      {/* 6. Episódios Relacionados */}
      {relatedEpisodes && relatedEpisodes.length > 0 && (
        <RelatedEpisodes episodes={relatedEpisodes} />
      )}

      {/* 7. CTA de Conversão - Final call-to-action */}
      <SubscriptionCta />
    </article>
  );
}

/**
 * Wrapper component that provides YouTube context for timestamp synchronization
 * Connects the YouTube player to clickable timestamps in the transcript
 */
export function EpisodeYouTubeWrapper({
  episode,
  episodeUrl,
  transcriptParagraphs,
  relatedEpisodes,
  chapters,
  previousEpisode,
  nextEpisode,
}: EpisodeYouTubeWrapperProps) {
  return (
    <YouTubeProvider>
      <EpisodeContent
        episode={episode}
        episodeUrl={episodeUrl}
        transcriptParagraphs={transcriptParagraphs}
        relatedEpisodes={relatedEpisodes}
        chapters={chapters}
        previousEpisode={previousEpisode}
        nextEpisode={nextEpisode}
      />
    </YouTubeProvider>
  );
}
