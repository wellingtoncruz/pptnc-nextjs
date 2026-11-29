import type { Guest, GuestEntity } from "./guest";

/**
 * YouTube thumbnail image data
 */
export interface EpisodeThumbnail {
  /** Thumbnail URL */
  url: string;
  /** Thumbnail width in pixels */
  width: number;
  /** Thumbnail height in pixels */
  height: number;
}

/**
 * Collection of YouTube thumbnails in different resolutions
 */
export interface EpisodeThumbnails {
  /** Default thumbnail (120x90) */
  default: EpisodeThumbnail;
  /** Medium thumbnail (320x180) */
  medium: EpisodeThumbnail;
  /** High quality thumbnail (480x360) */
  high: EpisodeThumbnail;
}

/**
 * YouTube video statistics
 */
export interface EpisodeStatistics {
  /** Number of comments */
  commentCount: string;
  /** Number of favorites */
  favoriteCount: string;
  /** Number of views */
  viewCount: string;
  /** Number of likes */
  likeCount: string;
}

/**
 * YouTube video content details
 */
export interface EpisodeContentDetails {
  /** Whether captions are available */
  caption: string;
  /** Video dimension (2d/3d) */
  dimension: string;
  /** ISO 8601 duration (e.g., "PT9M56S") */
  duration: string;
  /** Video definition (hd/sd) */
  definition: string;
  /** Content rating information */
  contentRating: Record<string, unknown>;
  /** Video projection type */
  projection: string;
  /** Whether content is licensed */
  licensedContent: boolean;
}

/**
 * Ponto principal do texto revisado do episódio (story 33.6)
 */
export interface EpisodeKeyPoint {
  /** Minuto do ponto, em segundos */
  time: number;
  /** Texto do ponto */
  text: string;
}

/**
 * Texto do episódio gerado e revisado na IAra (`sitePackage`, story 33.3).
 * O site só recebe o pacote quando ele está Revisado e bem formado (33.6).
 */
export interface EpisodeSitePackage {
  /** Resumo em texto corrido */
  summary: string;
  /** Pontos principais, cada um com o minuto */
  keyPoints: EpisodeKeyPoint[];
  /** Texto sobre os convidados */
  guestsText: string;
}

/**
 * Represents a podcast episode with all its metadata
 * Combines actual Datastore fields with derived/future fields
 */
export interface Episode {
  /** Unique identifier for the episode (Firestore document ID = YouTube video ID) */
  id: string;
  /** URL-friendly slug: o `slug` gravado pela IAra no episódio; sem ele, derivado do título */
  slug: string;
  /** Episode title */
  title: string;
  /** Episode description/summary */
  description: string;
  /**
   * Data de publicação: `effectivePublishedAt` do banco (gravada pelo Sync da
   * IAra) ou, se faltar, `publishedAt`. Usada nos dados estruturados, no
   * sitemap e no feed.
   */
  publishedAt: Date;
  /**
   * Data mostrada na página e nos cards, e usada na ordenação das listas:
   * a maior entre `publishedAt` e `scheduledPublishAt` (story 33.31).
   */
  displayDate: Date;
  /** Data de agendamento do YouTube, gravada pelo site ao marcar `public` */
  scheduledPublishAt?: Date;
  /** Episode duration in seconds */
  duration: number;
  /** YouTube video ID for embedding */
  youtubeId: string;
  /** Thumbnail images in different resolutions */
  thumbnails: EpisodeThumbnails;
  /** Convenience: High quality thumbnail URL */
  thumbnailUrl: string;
  /** Plain text transcript */
  transcript?: string;
  /** SRT formatted transcript with timestamps */
  transcriptSrt?: string;
  /** YouTube channel ID */
  channelId: string;
  /** YouTube channel title */
  channelTitle: string;
  /** YouTube playlist ID */
  playlistId: string;
  /** Position in playlist */
  position: number;
  /** Video statistics (views, likes, comments) */
  statistics: EpisodeStatistics;
  /** Video content details */
  contentDetails: EpisodeContentDetails;
  /** Spotify episode URL (future field) */
  spotifyUrl?: string;
  /** Direct audio file URL (future field) */
  audioUrl?: string;
  /** List of guests who appeared on this episode */
  guests: Guest[];
  /** List of topic slugs associated with this episode */
  topics: string[];
  /**
   * Texto revisado do episódio (story 33.6). Presente só quando o pacote da
   * IAra está Revisado e bem formado; nunca nas listas.
   */
  sitePackage?: EpisodeSitePackage;
}

/**
 * Episode data as returned from Datastore (raw entity)
 * Field names match actual Datastore schema
 */
export interface EpisodeEntity {
  /** Episode title */
  title: string;
  /** Episode description */
  description: string;
  /** Publication date as ISO string */
  publishedAt: string | Date | number;
  /** Data de publicação gravada pelo Sync da IAra (Timestamp do Firestore) */
  effectivePublishedAt?: unknown;
  /** Data de agendamento gravada pelo site ao marcar `public` (story 33.31) */
  scheduledPublishAt?: unknown;
  /** Duration in seconds */
  duration: number;
  /** YouTube playlist ID */
  playlistId: string;
  /** Plain text transcript */
  transcriptionTXT?: string;
  /** SRT formatted transcript */
  transcriptionSRT?: string;
  /** Thumbnail images object */
  thumbnails: EpisodeThumbnails;
  /** Video statistics */
  statistics: EpisodeStatistics;
  /** Video content details */
  contentDetails: EpisodeContentDetails;
  /** Channel ID */
  channelId: string;
  /** Channel title */
  channelTitle: string;
  /** Video owner channel ID */
  videoOwnerChannelId: string;
  /** Video owner channel title */
  videoOwnerChannelTitle: string;
  /** Position in playlist */
  position: number;
  /** URL-friendly slug, gravado pela IAra (story 33.25); o site só lê */
  slug?: string;
  // Future fields (optional)
  /** Spotify URL (future) */
  spotifyUrl?: string;
  /** Audio URL (future) */
  audioUrl?: string;
  /** Guest list */
  guests?: GuestEntity[];
  /** Topic tags */
  topics?: string[];
  /** Video type classification (set by IAra backoffice) */
  videoType?: 'episode' | 'cut' | 'reel';
  /** Thumbnail stored in Firebase Storage (works for private/scheduled videos) */
  storageThumbnailUrl?: string;
  /** Pacote do site gravado pela IAra (story 33.3); validado pelo site (33.6) */
  sitePackage?: unknown;
}
