import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { MediaTabs } from "@/components/episode/media-tabs";
import { formatDate, formatDuration } from "@/lib/formatters";
import { topicSlug } from "@/lib/topic-slug";

import type { Episode } from "@/types";

interface EpisodeHeaderProps {
  episode: Episode;
  /** Callback when YouTube player is ready (for timestamp sync) */
  onYouTubePlayerReady?: (player: YT.Player) => void;
  /** O player do YouTube saiu da página (aba Spotify) */
  onYouTubePlayerGone?: () => void;
  /** Register a callback to start video playback */
  registerStartPlayback?: (callback: () => void) => void;
}

export function EpisodeHeader({
  episode,
  onYouTubePlayerReady,
  onYouTubePlayerGone,
  registerStartPlayback,
}: EpisodeHeaderProps) {
  return (
    <header className="space-y-6">
      {/* Media Player - YouTube with optional Spotify tab.
          Story 33.28: o <iframe> do YouTube vem no HTML, sem clique. */}
      <MediaTabs
        youtubeMode="iframe"
        youtubeId={episode.youtubeId}
        thumbnailUrl={episode.thumbnailUrl}
        spotifyUrl={episode.spotifyUrl}
        title={episode.title}
        onYouTubePlayerReady={onYouTubePlayerReady}
        onYouTubePlayerGone={onYouTubePlayerGone}
        registerStartPlayback={registerStartPlayback}
      />

      {/* Title */}
      <h1 className="text-3xl font-bold md:text-4xl">{episode.title}</h1>

      {/* Metadata - date and duration */}
      <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
        {/* Story 33.31: data mostrada; `dateTime` traz o instante exato. */}
        <time dateTime={toIsoOrUndefined(episode.displayDate)}>
          {formatDate(episode.displayDate)}
        </time>
        {episode.duration > 0 && (
          <>
            <span>•</span>
            <span>{formatDuration(episode.duration)}</span>
          </>
        )}
      </div>

      {/* Temas: cada etiqueta leva à página do tema */}
      {episode.topics.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {episode.topics.map((topic) => (
            <Link key={topic} href={`/temas/${topicSlug(topic)}`}>
              <Badge variant="secondary" className="cursor-pointer hover:bg-secondary/80">
                {topic}
              </Badge>
            </Link>
          ))}
        </div>
      )}
    </header>
  );
}

function toIsoOrUndefined(value: Date | string): string | undefined {
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(date.getTime()) ? undefined : date.toISOString();
}
