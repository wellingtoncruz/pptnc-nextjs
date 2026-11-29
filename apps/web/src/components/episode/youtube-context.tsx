"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useRef,
  type ReactNode,
} from "react";

interface YouTubeContextValue {
  /** The YouTube player instance */
  player: YT.Player | null;
  /** Set the player instance when ready */
  setPlayer: (player: YT.Player) => void;
  /** O <iframe> saiu da página: esquece o player até o próximo `setPlayer` */
  clearPlayer: () => void;
  /** Seek to a specific time and start playing */
  seekTo: (seconds: number) => void;
  /**
   * Posiciona o vídeo num minuto sem tocar (link com `?t=`).
   * Se o player ainda não respondeu, fica pendente até ele ficar pronto.
   * Um clique num minuto, antes ou depois, prevalece.
   */
  positionAt: (seconds: number, videoId: string) => void;
  /** Whether the player is ready */
  isReady: boolean;
  /**
   * Register a callback that starts video playback.
   * Called by YouTubeEmbed to register its handlePlay function.
   * When seekTo is called before the player exists, this callback
   * is invoked with the start time so the player can be created
   * with the correct initial position.
   */
  registerStartPlayback: (callback: (startTime?: number) => void) => void;
}

// YT.PlayerState.PLAYING / BUFFERING (o enum global só existe com a API carregada)
const PLAYER_PLAYING = 1;
const PLAYER_BUFFERING = 3;

type PendingRequest =
  | { kind: "play"; seconds: number }
  | { kind: "position"; seconds: number; videoId: string };

/**
 * Na aba Áudio o <iframe> sai da página e o player guardado fica sem ele até a
 * aba Vídeo voltar; um clique nesse intervalo não pode quebrar a página.
 */
function callPlayer(action: () => void) {
  try {
    action();
  } catch {
    // player sem <iframe> (aba Áudio): nada a fazer
  }
}

const YouTubeContext = createContext<YouTubeContextValue | null>(null);

interface YouTubeProviderProps {
  children: ReactNode;
}

/**
 * Provider for sharing YouTube player state across components
 * Allows timestamps in transcript to control video playback
 *
 * Autoplay Policy: Clicking on a timestamp is a user gesture, so browsers
 * allow autoplay with sound. In thumbnail mode, registerStartPlayback creates
 * the player on demand; in iframe mode (episode page) the player is already
 * on the page and a minute requested before it responds stays pending.
 */
export function YouTubeProvider({ children }: YouTubeProviderProps) {
  const [player, setPlayerState] = useState<YT.Player | null>(null);
  const [isReady, setIsReady] = useState(false);
  const startPlaybackRef = useRef<((startTime?: number) => void) | null>(null);
  // Story 33.28: minuto pedido antes de o player responder (página do episódio,
  // onde o <iframe> já está na página e não há miniatura para criar o player).
  const pendingRef = useRef<PendingRequest | null>(null);
  // Clique num minuto já feito: o `?t=` não pode mais parar o vídeo.
  const hasPlayRequestRef = useRef(false);

  const setPlayer = useCallback((p: YT.Player) => {
    setPlayerState(p);
    setIsReady(true);
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (pending?.kind === "play") {
      callPlayer(() => {
        p.seekTo(pending.seconds, true);
        p.playVideo();
      });
    } else if (pending?.kind === "position") {
      callPlayer(() => {
        // O visitante já deu play direto no <iframe> antes de a API ligar:
        // a posição do `?t=` não pode parar o vídeo.
        const state = p.getPlayerState();
        if (state === PLAYER_PLAYING || state === PLAYER_BUFFERING) return;
        p.cueVideoById({ videoId: pending.videoId, startSeconds: pending.seconds });
      });
    }
  }, []);

  const clearPlayer = useCallback(() => {
    setPlayerState(null);
    setIsReady(false);
  }, []);

  const registerStartPlayback = useCallback((callback: (startTime?: number) => void) => {
    startPlaybackRef.current = callback;
  }, []);

  const seekTo = useCallback(
    (seconds: number) => {
      hasPlayRequestRef.current = true;
      if (player && isReady) {
        callPlayer(() => {
          player.seekTo(seconds, true);
          player.playVideo();
        });
      } else if (startPlaybackRef.current) {
        // Modo miniatura: o YouTubeEmbed cria o player e aplica o minuto
        startPlaybackRef.current(seconds);
      } else {
        // Player ainda não respondeu: aplicado em setPlayer
        pendingRef.current = { kind: "play", seconds };
      }
    },
    [player, isReady]
  );

  const positionAt = useCallback(
    (seconds: number, videoId: string) => {
      if (hasPlayRequestRef.current) return;
      if (player && isReady) {
        callPlayer(() => player.cueVideoById({ videoId, startSeconds: seconds }));
      } else {
        pendingRef.current = { kind: "position", seconds, videoId };
      }
    },
    [player, isReady]
  );

  return (
    <YouTubeContext.Provider
      value={{ player, setPlayer, clearPlayer, seekTo, positionAt, isReady, registerStartPlayback }}
    >
      {children}
    </YouTubeContext.Provider>
  );
}

/**
 * Hook to access YouTube player controls
 * Must be used within YouTubeProvider
 */
export function useYouTube() {
  const context = useContext(YouTubeContext);
  if (!context) {
    throw new Error("useYouTube must be used within YouTubeProvider");
  }
  return context;
}

/**
 * Hook that returns YouTube context or null if not within provider
 * Useful for optional integration with YouTube player
 */
export function useYouTubeOptional() {
  return useContext(YouTubeContext);
}
