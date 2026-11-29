"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import Image from "next/image";

import { Play, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * YouTube IFrame API types
 * @see https://developers.google.com/youtube/iframe_api_reference
 */
declare global {
  interface Window {
    YT: typeof YT;
    onYouTubeIframeAPIReady: () => void;
    __ytCallbackQueue?: Array<() => void>;
  }
}

/**
 * Como o player entra na página.
 * - `thumbnail`: miniatura com botão; o player só é criado no clique (home).
 * - `iframe`: o `<iframe>` de incorporação já vem no HTML do servidor, sem
 *   reprodução automática, e a API do YouTube é ligada a ele depois da carga
 *   (página do episódio, Story 33.28: vídeo conforme a documentação do Google).
 */
export type YouTubeEmbedMode = "thumbnail" | "iframe";

interface YouTubeEmbedProps {
  /** Modo de carga do player (padrão: `thumbnail`) */
  mode?: YouTubeEmbedMode;
  /** YouTube video ID */
  youtubeId: string;
  /** Custom thumbnail URL (falls back to YouTube default) */
  thumbnailUrl?: string;
  /** Video title for accessibility */
  title: string;
  /** Additional CSS classes */
  className?: string;
  /** Callback when player is ready (for Epic 3 timestamp sync) */
  onPlayerReady?: (player: YT.Player) => void;
  /** Callback when player state changes (for Epic 3 timestamp sync) */
  onStateChange?: (state: number) => void;
  /** Modo iframe: o <iframe> saiu da página (ex.: aba Áudio); o player guardado não vale mais */
  onPlayerGone?: () => void;
  /** Register a callback that starts playback with optional start time (allows context to trigger video start) */
  registerStartPlayback?: (callback: (startTime?: number) => void) => void;
}

export function YouTubeEmbed({ mode = "thumbnail", ...props }: YouTubeEmbedProps) {
  if (!props.youtubeId) {
    return <UnavailableVideo className={props.className} />;
  }
  if (mode === "iframe") {
    return <IframeYouTubeEmbed {...props} />;
  }
  return <ThumbnailYouTubeEmbed {...props} />;
}

/** URL de incorporação usada no HTML do servidor (sem `autoplay`). */
export function youtubeEmbedSrc(youtubeId: string): string {
  const params = new URLSearchParams({
    enablejsapi: "1",
    rel: "0",
    playsinline: "1",
    modestbranding: "1",
  });
  return `https://www.youtube.com/embed/${youtubeId}?${params.toString()}`;
}

/**
 * Carrega a API do IFrame do YouTube uma única vez e chama `onReady` quando
 * ela estiver disponível. Devolve a função que tira o `onReady` da fila.
 */
function loadYouTubeAPI(onReady: () => void): () => void {
  // If YT API is already loaded, initialize player directly
  if (window.YT && window.YT.Player) {
    onReady();
    return () => undefined;
  }

  // Initialize callback queue if not exists
  if (!window.__ytCallbackQueue) {
    window.__ytCallbackQueue = [];
  }

  // Add our callback to the queue
  window.__ytCallbackQueue.push(onReady);

  const removeFromQueue = () => {
    if (window.__ytCallbackQueue) {
      const index = window.__ytCallbackQueue.indexOf(onReady);
      if (index > -1) {
        window.__ytCallbackQueue.splice(index, 1);
      }
    }
  };

  // Check if script is already being loaded
  const existingScript = document.querySelector(
    'script[src="https://www.youtube.com/iframe_api"]'
  );

  if (existingScript) {
    // Script already loading, our callback is in the queue
    return removeFromQueue;
  }

  // Load the YouTube IFrame API script
  const tag = document.createElement("script");
  tag.src = "https://www.youtube.com/iframe_api";
  const firstScriptTag = document.getElementsByTagName("script")[0];

  if (firstScriptTag?.parentNode) {
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
  } else {
    // Fallback: append to head (handles test environment)
    document.head.appendChild(tag);
  }

  // Set up the global callback to process the queue
  window.onYouTubeIframeAPIReady = () => {
    const queue = window.__ytCallbackQueue || [];
    window.__ytCallbackQueue = [];
    queue.forEach((callback) => callback());
  };

  return removeFromQueue;
}

function UnavailableVideo({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "relative aspect-video overflow-hidden rounded-lg bg-muted",
        className
      )}
    >
      <div className="flex h-full items-center justify-center">
        <span className="text-muted-foreground">Video nao disponivel</span>
      </div>
    </div>
  );
}

type EmbedProps = Omit<YouTubeEmbedProps, "mode">;

/**
 * Página do episódio: o `<iframe>` está no HTML pré-gerado, no tamanho e na
 * posição do player. Depois da carga, a API do YouTube é ligada a ele para
 * que os links de minuto controlem o vídeo.
 */
function IframeYouTubeEmbed({
  youtubeId,
  title,
  className,
  onPlayerReady,
  onStateChange,
  onPlayerGone,
}: EmbedProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  // Callbacks em ref: trocar a referência deles não pode recriar o YT.Player.
  const callbacksRef = useRef({ onPlayerReady, onStateChange, onPlayerGone });
  useEffect(() => {
    callbacksRef.current = { onPlayerReady, onStateChange, onPlayerGone };
  });

  useEffect(() => {
    let isMounted = true;

    const attachPlayer = () => {
      if (!iframeRef.current || !isMounted) return;
      new window.YT.Player(iframeRef.current, {
        events: {
          onReady: (event: YT.PlayerEvent) => {
            if (isMounted) callbacksRef.current.onPlayerReady?.(event.target);
          },
          onStateChange: (event: YT.OnStateChangeEvent) => {
            if (isMounted) callbacksRef.current.onStateChange?.(event.data);
          },
        },
      });
    };

    const removeFromQueue = loadYouTubeAPI(attachPlayer);

    return () => {
      isMounted = false;
      removeFromQueue();
      // Sem `destroy()`: ele remove o <iframe>, que pertence ao React.
      // O contexto esquece o player: pedidos de minuto ficam pendentes até o próximo.
      callbacksRef.current.onPlayerGone?.();
    };
  }, [youtubeId]);

  return (
    <div
      className={cn(
        "relative aspect-video overflow-hidden rounded-lg bg-black",
        className
      )}
      data-youtube-player
    >
      <iframe
        ref={iframeRef}
        src={youtubeEmbedSrc(youtubeId)}
        title={title}
        className="absolute inset-0 h-full w-full border-0"
        // `autoplay` na permissão (não no parâmetro): deixa o clique num minuto
        // dar play pela API; sem `autoplay=1` no src, nada toca ao abrir.
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    </div>
  );
}

function ThumbnailYouTubeEmbed({
  youtubeId,
  thumbnailUrl,
  title,
  className,
  onPlayerReady,
  onStateChange,
  registerStartPlayback,
}: EmbedProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<YT.Player | null>(null);
  const startTimeRef = useRef<number | undefined>(undefined);
  const pendingSeekRef = useRef<number | undefined>(undefined);

  // Thumbnail fallback to YouTube default if not provided
  const thumbnail =
    thumbnailUrl || `https://img.youtube.com/vi/${youtubeId}/maxresdefault.jpg`;

  // Load YouTube IFrame API and initialize player
  useEffect(() => {
    if (!isPlaying || !youtubeId) return;

    let isMounted = true;

    const initPlayer = () => {
      if (!containerRef.current || !isMounted) return;

      // Store start time for later seek (after video establishes connection)
      const startTime = startTimeRef.current;
      startTimeRef.current = undefined;

      if (startTime !== undefined) {
        pendingSeekRef.current = startTime;
      }

      const playerVars: YT.PlayerVars = {
        autoplay: 1,
        rel: 0,
        enablejsapi: 1,
        origin: typeof window !== "undefined" ? window.location.origin : "",
        modestbranding: 1,
        playsinline: 1,
        // Don't use start parameter - we'll seek after connection is established
      };

      playerRef.current = new window.YT.Player(containerRef.current, {
        videoId: youtubeId,
        playerVars,
        events: {
          onReady: (event: YT.PlayerEvent) => {
            if (isMounted) {
              onPlayerReady?.(event.target);
              // If no pending seek, we're ready immediately
              if (pendingSeekRef.current === undefined) {
                setIsLoading(false);
              }
            }
          },
          onStateChange: (event: YT.OnStateChangeEvent) => {
            if (isMounted) {
              // When video starts playing (state 1)
              if (event.data === 1) {
                // If we have a pending seek, wait a moment for connection to stabilize, then seek
                if (pendingSeekRef.current !== undefined) {
                  const seekTime = pendingSeekRef.current;
                  pendingSeekRef.current = undefined;

                  // Wait 800ms for YouTube to establish stable connection, then seek
                  setTimeout(() => {
                    if (isMounted && playerRef.current) {
                      playerRef.current.seekTo(seekTime, true);
                      setIsLoading(false);
                    }
                  }, 800);
                } else {
                  setIsLoading(false);
                }
              }
              onStateChange?.(event.data);
            }
          },
          onError: () => {
            setIsLoading(false);
            pendingSeekRef.current = undefined;
          },
        },
      });
    };

    const removeFromQueue = loadYouTubeAPI(initPlayer);

    return () => {
      isMounted = false;
      // Remove our callback from the queue if still pending
      removeFromQueue();
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }
    };
  }, [isPlaying, youtubeId, onPlayerReady, onStateChange]);

  const handlePlay = useCallback((startTime?: number) => {
    // Store start time if provided (used when creating player)
    if (startTime !== undefined) {
      startTimeRef.current = startTime;
    }
    setIsPlaying(true);
    setIsLoading(true);
  }, []);

  // Register the handlePlay callback so context can trigger video start
  // Cleanup on unmount to prevent stale callback references
  useEffect(() => {
    if (registerStartPlayback) {
      registerStartPlayback(handlePlay);
      return () => {
        registerStartPlayback(() => undefined);
      };
    }
  }, [registerStartPlayback, handlePlay]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        handlePlay();
      }
    },
    [handlePlay]
  );

  return (
    <div
      className={cn(
        "relative aspect-video overflow-hidden rounded-lg",
        className
      )}
    >
      {isPlaying ? (
        <div className="absolute inset-0">
          {/* Player container wrapper - keeps React happy when YouTube modifies the DOM */}
          <div className="absolute inset-0">
            <div
              ref={containerRef}
              data-youtube-player
              className="h-full w-full"
            />
          </div>
          {/* Loading state while iframe loads */}
          {isLoading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-black">
              <Loader2 className="h-12 w-12 animate-spin text-white" />
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => handlePlay()}
          onKeyDown={handleKeyDown}
          className="group relative h-full w-full cursor-pointer"
          aria-label={`Reproduzir ${title}`}
        >
          <Image
            src={thumbnail}
            alt={title}
            fill
            className="object-cover"
            sizes="(max-width: 768px) 100vw, 896px"
            priority
          />
          {/* Play button overlay */}
          <div className="absolute inset-0 flex items-center justify-center bg-black/20 transition-colors group-hover:bg-black/40">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-red-600 text-white shadow-lg transition-transform group-hover:scale-110">
              <Play className="h-8 w-8 fill-current pl-1" />
            </div>
          </div>
        </button>
      )}
    </div>
  );
}
