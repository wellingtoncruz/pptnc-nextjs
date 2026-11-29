/* eslint-disable @next/next/no-img-element */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import { YouTubeEmbed } from "./youtube-embed";

// Mock next/image - using native img element for testing
vi.mock("next/image", () => ({
  default: ({
    src,
    alt,
    ...props
  }: {
    src: string;
    alt: string;
    fill?: boolean;
    className?: string;
    sizes?: string;
    priority?: boolean;
  }) => <img src={src} alt={alt} {...props} />,
}));

describe("YouTubeEmbed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Clean up any YouTube API global state
    // @ts-expect-error - cleaning up global state for tests
    delete window.YT;
    // @ts-expect-error - cleaning up global state for tests
    delete window.onYouTubeIframeAPIReady;
    // @ts-expect-error - cleaning up global state for tests
    delete window.__ytCallbackQueue;
  });

  afterEach(() => {
    // Clean up scripts added during tests
    const scripts = document.querySelectorAll(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    scripts.forEach((script) => script.remove());
    // Clean up callback queue
    // @ts-expect-error - cleaning up global state for tests
    delete window.__ytCallbackQueue;
  });

  describe("initial render (thumbnail state)", () => {
    it("renders thumbnail initially without iframe", () => {
      render(
        <YouTubeEmbed
          youtubeId="abc123"
          thumbnailUrl="https://example.com/thumb.jpg"
          title="Test Video"
        />
      );

      // Should show play button
      expect(screen.getByRole("button")).toBeInTheDocument();
      // Should show thumbnail image
      expect(screen.getByRole("img")).toHaveAttribute("alt", "Test Video");
      // Should NOT show iframe yet
      expect(screen.queryByTitle("Test Video")).not.toBeInTheDocument();
    });

    it("uses provided thumbnailUrl for image", () => {
      render(
        <YouTubeEmbed
          youtubeId="abc123"
          thumbnailUrl="https://example.com/custom-thumb.jpg"
          title="Test Video"
        />
      );

      const img = screen.getByRole("img");
      expect(img).toHaveAttribute("src", "https://example.com/custom-thumb.jpg");
    });

    it("uses YouTube default thumbnail when thumbnailUrl not provided", () => {
      render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);

      const img = screen.getByRole("img");
      expect(img).toHaveAttribute(
        "src",
        "https://img.youtube.com/vi/abc123/maxresdefault.jpg"
      );
    });

    it("has responsive aspect-video container", () => {
      const { container } = render(
        <YouTubeEmbed youtubeId="abc123" title="Test Video" />
      );

      const wrapper = container.firstChild as HTMLElement;
      expect(wrapper).toHaveClass("aspect-video");
    });
  });

  describe("play button interaction", () => {
    it("loads player after clicking play button", async () => {
      render(
        <YouTubeEmbed
          youtubeId="abc123"
          thumbnailUrl="https://example.com/thumb.jpg"
          title="Test Video"
        />
      );

      fireEvent.click(screen.getByRole("button"));

      // Play button should be gone after clicking
      await waitFor(() => {
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
      });

      // Thumbnail should be gone
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });

    it("supports keyboard activation with Enter key", async () => {
      render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);

      fireEvent.keyDown(screen.getByRole("button"), { key: "Enter" });

      // Should trigger play state
      await waitFor(() => {
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
      });
    });

    it("supports keyboard activation with Space key", async () => {
      render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);

      fireEvent.keyDown(screen.getByRole("button"), { key: " " });

      // Should trigger play state
      await waitFor(() => {
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
      });
    });

    it("does not trigger play on other keys", () => {
      render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);

      fireEvent.keyDown(screen.getByRole("button"), { key: "Tab" });

      // Should still show play button
      expect(screen.getByRole("button")).toBeInTheDocument();
    });
  });

  describe("accessibility", () => {
    it("has accessible play button with aria-label", () => {
      render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);

      expect(screen.getByRole("button")).toHaveAttribute(
        "aria-label",
        "Reproduzir Test Video"
      );
    });

    it("includes video title in aria-label", () => {
      render(
        <YouTubeEmbed youtubeId="abc123" title="My Amazing Episode Title" />
      );

      expect(screen.getByRole("button")).toHaveAttribute(
        "aria-label",
        "Reproduzir My Amazing Episode Title"
      );
    });

    it("thumbnail image has alt text matching title", () => {
      render(
        <YouTubeEmbed youtubeId="abc123" title="Episode About Technology" />
      );

      expect(screen.getByRole("img")).toHaveAttribute(
        "alt",
        "Episode About Technology"
      );
    });
  });

  describe("edge cases", () => {
    it("shows fallback message when youtubeId is empty string", () => {
      render(<YouTubeEmbed youtubeId="" title="Test Video" />);

      expect(screen.getByText("Video nao disponivel")).toBeInTheDocument();
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    });

    it("applies custom className to container", () => {
      const { container } = render(
        <YouTubeEmbed
          youtubeId="abc123"
          title="Test Video"
          className="custom-class"
        />
      );

      const wrapper = container.firstChild as HTMLElement;
      expect(wrapper).toHaveClass("custom-class");
    });

    it("maintains rounded-lg styling on container", () => {
      const { container } = render(
        <YouTubeEmbed youtubeId="abc123" title="Test Video" />
      );

      const wrapper = container.firstChild as HTMLElement;
      expect(wrapper).toHaveClass("rounded-lg");
    });
  });

  describe("loading state", () => {
    it("shows loading indicator when player is loading", async () => {
      const { container } = render(
        <YouTubeEmbed youtubeId="abc123" title="Test Video" />
      );

      fireEvent.click(screen.getByRole("button"));

      // After clicking, the play button should be gone and loading state should be active
      await waitFor(() => {
        expect(screen.queryByRole("button")).not.toBeInTheDocument();
      });

      // The component should show a loading spinner (has animate-spin class)
      const spinner = container.querySelector(".animate-spin");
      expect(spinner).toBeInTheDocument();
    });
  });

  describe("YouTube API callbacks", () => {
    it("calls onPlayerReady when player is ready", async () => {
      const onPlayerReady = vi.fn();
      const mockPlayer = { playVideo: vi.fn(), destroy: vi.fn() };

      // Mock the YouTube API with a proper constructor
      const MockPlayer = function (
        this: typeof mockPlayer,
        _container: HTMLElement,
        config: { events: { onReady: (e: { target: typeof mockPlayer }) => void } }
      ) {
        setTimeout(() => {
          config.events.onReady({ target: mockPlayer });
        }, 0);
        Object.assign(this, mockPlayer);
      } as unknown as typeof YT.Player;

      window.YT = { Player: MockPlayer } as unknown as typeof YT;

      render(
        <YouTubeEmbed
          youtubeId="abc123"
          title="Test Video"
          onPlayerReady={onPlayerReady}
        />
      );

      fireEvent.click(screen.getByRole("button"));

      await waitFor(() => {
        expect(onPlayerReady).toHaveBeenCalledWith(mockPlayer);
      });
    });

    it("calls onStateChange when player state changes", async () => {
      const onStateChange = vi.fn();
      const mockPlayer = {
        playVideo: vi.fn(),
        destroy: vi.fn(),
        isMuted: vi.fn().mockReturnValue(false),
        unMute: vi.fn(),
      };

      // Mock the YouTube API with a proper constructor
      const MockPlayer = function (
        this: typeof mockPlayer,
        _container: HTMLElement,
        config: {
          events: {
            onReady: (e: { target: typeof mockPlayer }) => void;
            onStateChange: (e: { data: number; target: typeof mockPlayer }) => void;
          };
        }
      ) {
        setTimeout(() => {
          config.events.onReady({ target: mockPlayer });
          config.events.onStateChange({ data: 1, target: mockPlayer }); // 1 = playing
        }, 0);
        Object.assign(this, mockPlayer);
      } as unknown as typeof YT.Player;

      window.YT = { Player: MockPlayer } as unknown as typeof YT;

      render(
        <YouTubeEmbed
          youtubeId="abc123"
          title="Test Video"
          onStateChange={onStateChange}
        />
      );

      fireEvent.click(screen.getByRole("button"));

      await waitFor(() => {
        expect(onStateChange).toHaveBeenCalledWith(1);
      });
    });

    it("adds callback to queue when multiple embeds load simultaneously", async () => {
      render(
        <>
          <YouTubeEmbed youtubeId="video1" title="Video 1" />
          <YouTubeEmbed youtubeId="video2" title="Video 2" />
        </>
      );

      // Click both play buttons
      const buttons = screen.getAllByRole("button");
      fireEvent.click(buttons[0]);
      fireEvent.click(buttons[1]);

      // Both should be in the queue
      await waitFor(() => {
        expect(window.__ytCallbackQueue).toBeDefined();
        expect(window.__ytCallbackQueue?.length).toBe(2);
      });
    });
  });

  describe("33.28: modo iframe (página do episódio)", () => {
    it("renderiza o <iframe> de incorporação já na montagem, sem miniatura nem botão", () => {
      const { container } = render(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="Test Video" />
      );

      const iframe = container.querySelector("iframe");
      expect(iframe).not.toBeNull();
      expect(iframe).toHaveAttribute("title", "Test Video");
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(screen.queryByRole("img")).not.toBeInTheDocument();
    });

    it("src com enablejsapi=1 e sem autoplay", () => {
      const { container } = render(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="Test Video" />
      );

      const src = container.querySelector("iframe")?.getAttribute("src") ?? "";
      const url = new URL(src);
      expect(url.origin + url.pathname).toBe("https://www.youtube.com/embed/abc123");
      expect(url.searchParams.get("enablejsapi")).toBe("1");
      expect(url.searchParams.has("autoplay")).toBe(false);
    });

    it("bloco do player com data-youtube-player e proporção de vídeo", () => {
      const { container } = render(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="Test Video" className="extra" />
      );

      const block = container.firstChild as HTMLElement;
      expect(block).toHaveAttribute("data-youtube-player");
      expect(block).toHaveClass("aspect-video", "extra");
      expect(block.querySelector("iframe")).not.toBeNull();
    });

    it("liga a API do YouTube ao <iframe> existente e avisa quando o player fica pronto", async () => {
      const onPlayerReady = vi.fn();
      const onStateChange = vi.fn();
      const mockPlayer = { seekTo: vi.fn(), destroy: vi.fn() };
      const constructed: Array<{ target: unknown; config: Record<string, unknown> }> = [];

      const MockPlayer = function (
        this: typeof mockPlayer,
        target: HTMLElement,
        config: {
          events: {
            onReady: (e: { target: typeof mockPlayer }) => void;
            onStateChange: (e: { data: number }) => void;
          };
        }
      ) {
        constructed.push({ target, config: config as unknown as Record<string, unknown> });
        setTimeout(() => {
          config.events.onReady({ target: mockPlayer });
          config.events.onStateChange({ data: 2 });
        }, 0);
        Object.assign(this, mockPlayer);
      } as unknown as typeof YT.Player;
      window.YT = { Player: MockPlayer } as unknown as typeof YT;

      const { container } = render(
        <YouTubeEmbed
          mode="iframe"
          youtubeId="abc123"
          title="Test Video"
          onPlayerReady={onPlayerReady}
          onStateChange={onStateChange}
        />
      );

      await waitFor(() => {
        expect(onPlayerReady).toHaveBeenCalledWith(mockPlayer);
      });
      expect(onStateChange).toHaveBeenCalledWith(2);
      expect(constructed).toHaveLength(1);
      // Ligado ao <iframe> do HTML, sem criar outro player nem pedir autoplay
      expect(constructed[0].target).toBe(container.querySelector("iframe"));
      expect(constructed[0].config).not.toHaveProperty("videoId");
      expect(constructed[0].config).not.toHaveProperty("playerVars");
    });

    it("carrega o script da API depois da montagem, quando ela ainda não existe", async () => {
      render(<YouTubeEmbed mode="iframe" youtubeId="abc123" title="Test Video" />);

      await waitFor(() => {
        expect(
          document.querySelector('script[src="https://www.youtube.com/iframe_api"]')
        ).not.toBeNull();
      });
      expect(window.__ytCallbackQueue?.length).toBe(1);
    });

    it("ao desmontar não chama destroy (o <iframe> é do React) e sai da fila", async () => {
      const { unmount } = render(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="Test Video" />
      );
      await waitFor(() => expect(window.__ytCallbackQueue?.length).toBe(1));

      unmount();

      expect(window.__ytCallbackQueue?.length).toBe(0);
    });

    it("trocar a referência dos callbacks não recria o player; desmontar avisa onPlayerGone", async () => {
      let constructed = 0;
      const MockPlayer = function (
        this: unknown,
        _target: HTMLElement,
        config: { events: { onReady: (e: { target: unknown }) => void } }
      ) {
        constructed++;
        setTimeout(() => config.events.onReady({ target: this }), 0);
      } as unknown as typeof YT.Player;
      window.YT = { Player: MockPlayer } as unknown as typeof YT;

      const first = vi.fn();
      const second = vi.fn();
      const onPlayerGone = vi.fn();
      const { rerender, unmount } = render(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="T" onPlayerReady={first} onPlayerGone={onPlayerGone} />
      );
      rerender(
        <YouTubeEmbed mode="iframe" youtubeId="abc123" title="T" onPlayerReady={second} onPlayerGone={onPlayerGone} />
      );

      await waitFor(() => expect(second).toHaveBeenCalledTimes(1));
      expect(constructed).toBe(1);
      expect(first).not.toHaveBeenCalled();
      expect(onPlayerGone).not.toHaveBeenCalled();

      unmount();
      expect(onPlayerGone).toHaveBeenCalledTimes(1);
    });

    it("sem youtubeId mostra o aviso de vídeo indisponível", () => {
      render(<YouTubeEmbed mode="iframe" youtubeId="" title="Test Video" />);
      expect(screen.getByText("Video nao disponivel")).toBeInTheDocument();
    });

    it("o modo padrão continua sendo a miniatura com clique", () => {
      const { container } = render(<YouTubeEmbed youtubeId="abc123" title="Test Video" />);
      expect(container.querySelector("iframe")).toBeNull();
      expect(screen.getByRole("button", { name: /reproduzir/i })).toBeInTheDocument();
    });
  });
});
