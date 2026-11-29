import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

import { EpisodeHeader } from "./episode-header";

import type { Episode } from "@/types";

const createMockEpisode = (overrides?: Partial<Episode>): Episode => ({
  id: "abc123",
  slug: "test-episode",
  title: "Test Episode Title",
  description: "This is a test description for the episode.",
  publishedAt: new Date("2026-01-15T10:00:00Z"),
  displayDate: new Date("2026-01-15T10:00:00Z"),
  duration: 3700, // 1h 1min 40s
  youtubeId: "abc123",
  thumbnailUrl: "https://example.com/thumb.jpg",
  thumbnails: {
    default: { url: "https://example.com/default.jpg", width: 120, height: 90 },
    medium: { url: "https://example.com/medium.jpg", width: 320, height: 180 },
    high: { url: "https://example.com/high.jpg", width: 480, height: 360 },
  },
  topics: ["tech", "ai"],
  guests: [],
  channelId: "channel123",
  channelTitle: "PPT Nao Compila",
  playlistId: "playlist123",
  position: 1,
  statistics: {
    commentCount: "100",
    favoriteCount: "50",
    viewCount: "10000",
    likeCount: "500",
  },
  contentDetails: {
    caption: "false",
    dimension: "2d",
    duration: "PT1H1M40S",
    definition: "hd",
    contentRating: {},
    projection: "rectangular",
    licensedContent: false,
  },
  ...overrides,
});

describe("EpisodeHeader", () => {
  it("renders episode title", () => {
    const episode = createMockEpisode();
    render(<EpisodeHeader episode={episode} />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Test Episode Title"
    );
  });

  it("renders publication date formatted", () => {
    const episode = createMockEpisode();
    render(<EpisodeHeader episode={episode} />);

    // formatDate returns localized date - check for presence of date components
    // Format may vary by locale: "15 jan 2026", "15 de jan. de 2026", etc.
    expect(screen.getByText(/15.*jan.*2026/i)).toBeInTheDocument();
  });

  it("33.31: mostra a data exibida (agendamento), não a de publicação", () => {
    const episode = createMockEpisode({
      publishedAt: new Date("2026-11-20T12:00:00Z"),
      displayDate: new Date("2026-12-02T10:00:00Z"),
      scheduledPublishAt: new Date("2026-12-02T10:00:00Z"),
    });
    render(<EpisodeHeader episode={episode} />);

    const time = screen.getByText(/2.*dez.*2026/i);
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-12-02T10:00:00.000Z");
    expect(screen.queryByText(/20.*nov.*2026/i)).not.toBeInTheDocument();
  });

  it("renders duration when greater than 0", () => {
    const episode = createMockEpisode({ duration: 3700 });
    render(<EpisodeHeader episode={episode} />);

    // formatDuration returns "1h 1min" format for 3700 seconds
    expect(screen.getByText("1h 1min")).toBeInTheDocument();
  });

  it("hides duration when 0", () => {
    const episode = createMockEpisode({ duration: 0 });
    render(<EpisodeHeader episode={episode} />);

    // Duration separator bullet should not be rendered when duration is 0
    const bullets = screen.queryAllByText("•");
    expect(bullets).toHaveLength(0);
  });

  it("renders topics as badges", () => {
    const episode = createMockEpisode({ topics: ["tech", "ai", "podcast"] });
    render(<EpisodeHeader episode={episode} />);

    expect(screen.getByText("tech")).toBeInTheDocument();
    expect(screen.getByText("ai")).toBeInTheDocument();
    expect(screen.getByText("podcast")).toBeInTheDocument();
  });

  it("etiquetas de tema apontam para a página do tema", () => {
    const episode = createMockEpisode({ topics: ["tech", "Inteligência Artificial"] });
    render(<EpisodeHeader episode={episode} />);

    const techLink = screen.getByRole("link", { name: "tech" });
    const aiLink = screen.getByRole("link", { name: "Inteligência Artificial" });

    expect(techLink).toHaveAttribute("href", "/temas/tech");
    expect(aiLink).toHaveAttribute("href", "/temas/inteligencia-artificial");
  });

  it("caracteres especiais saem do slug do tema", () => {
    const episode = createMockEpisode({ topics: ["C# & .NET"] });
    render(<EpisodeHeader episode={episode} />);

    const link = screen.getByRole("link", { name: "C# & .NET" });
    expect(link).toHaveAttribute("href", "/temas/c-net");
  });

  it("hides topics section when no topics", () => {
    const episode = createMockEpisode({ topics: [] });
    const { container } = render(<EpisodeHeader episode={episode} />);

    // No badges should be rendered - query by data-slot attribute
    const badges = container.querySelectorAll('[data-slot="badge"]');
    expect(badges).toHaveLength(0);
  });

  it("33.28: o <iframe> de incorporação do YouTube vem no HTML, sem clique e sem autoplay", () => {
    const episode = createMockEpisode({ youtubeId: "abc123" });
    const { container } = render(<EpisodeHeader episode={episode} />);

    const iframe = container.querySelector("iframe");
    expect(iframe).not.toBeNull();
    const src = iframe?.getAttribute("src") ?? "";
    expect(src).toMatch(/^https:\/\/www\.youtube\.com\/embed\/abc123\?/);
    expect(src).toContain("enablejsapi=1");
    expect(src).not.toContain("autoplay");
    expect(iframe).toHaveAttribute("title", "Test Episode Title");
    // Sem miniatura nem botão de play
    expect(screen.queryByRole("button", { name: /reproduzir/i })).not.toBeInTheDocument();
  });

  it("33.28: o <iframe> está no HTML do servidor, dentro do bloco do vídeo e sem hidden", () => {
    const episode = createMockEpisode({ youtubeId: "abc123" });
    const html = renderToString(<EpisodeHeader episode={episode} />);
    const doc = new DOMParser().parseFromString(html, "text/html");

    const iframe = doc.querySelector("[data-youtube-player] iframe");
    expect(iframe?.getAttribute("src")).toContain("https://www.youtube.com/embed/abc123");
    for (let el: Element | null = iframe; el; el = el.parentElement) {
      expect(el.hasAttribute("hidden")).toBe(false);
    }
  });

  it("33.28: com Spotify, o <iframe> do YouTube está na aba padrão do HTML do servidor", () => {
    const episode = createMockEpisode({
      youtubeId: "abc123",
      spotifyUrl: "https://open.spotify.com/episode/xyz",
    });
    const html = renderToString(<EpisodeHeader episode={episode} />);
    const doc = new DOMParser().parseFromString(html, "text/html");

    const iframe = doc.querySelector("[data-youtube-player] iframe");
    expect(iframe?.getAttribute("src")).toContain("https://www.youtube.com/embed/abc123");
    for (let el: Element | null = iframe; el; el = el.parentElement) {
      expect(el.hasAttribute("hidden")).toBe(false);
    }
  });

  it("shows video unavailable when youtubeId is missing", () => {
    // When youtubeId is empty, YouTubeEmbed shows fallback message
    const episode = createMockEpisode({
      youtubeId: "",
      thumbnailUrl: "",
    });
    render(<EpisodeHeader episode={episode} />);

    expect(screen.getByText("Video nao disponivel")).toBeInTheDocument();
  });

});
