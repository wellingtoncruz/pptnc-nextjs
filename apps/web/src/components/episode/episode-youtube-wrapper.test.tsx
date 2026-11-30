import { describe, it, expect, afterEach, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";

import { EpisodeYouTubeWrapper } from "./episode-youtube-wrapper";

// `useYouTube` real por padrão; os testes de `seekTo` trocam por um player pronto.
const youtubeMock = vi.hoisted(() => ({
  override: null as null | Record<string, unknown>,
}));
vi.mock("./youtube-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./youtube-context")>();
  return {
    ...actual,
    useYouTube: () => youtubeMock.override ?? actual.useYouTube(),
  };
});

import type { Episode } from "@/types";
import type { TranscriptParagraph } from "@/lib/transcript";

const mockEpisode = {
  id: "ep-1",
  slug: "test-episode",
  title: "Test Episode Title",
  description: "Test episode description",
  thumbnailUrl: "https://example.com/thumb.jpg",
  youtubeId: "abc123",
  spotifyUrl: "https://spotify.com/episode/123",
  publishedAt: "2024-01-15T10:00:00Z",
  displayDate: "2024-01-15T10:00:00Z",
  duration: 3600,
  topics: ["Tech", "Programming"],
  guests: [],
} as unknown as Episode;

// Story 33.2: a página entrega os parágrafos prontos; o episódio não traz o SRT.
const mockParagraphs: TranscriptParagraph[] = [
  { startTime: 0, text: "Hello, welcome to the show." },
  { startTime: 5.5, text: "Today we discuss programming." },
];

describe("EpisodeYouTubeWrapper", () => {
  it("renders episode header with title", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Test Episode Title"
    );
  });

  it("renders content tabs with description and transcript", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /transcrição/i })).toBeInTheDocument();
  });

  it("renders timestamp links in transcript", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    // Transcript contains timestamps
    const timestampButtons = screen.getAllByRole("button", {
      name: /ir para .* no vídeo/i,
    });
    expect(timestampButtons.length).toBeGreaterThan(0);
  });

  it("renders social actions", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    // Social actions should be present
    expect(screen.getByLabelText(/seguir no youtube/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/copiar link do episódio/i)).toBeInTheDocument();
  });

  it("renders subscription CTA", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    // Subscription CTA should be present
    expect(screen.getByText(/próximos episódios/i)).toBeInTheDocument();
  });

  it("33.28: renderiza o <iframe> do YouTube, sem botão de reproduzir", () => {
    const { container } = render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(
      container.querySelector('[data-youtube-player] iframe[src^="https://www.youtube.com/embed/abc123"]')
    ).not.toBeNull();
    expect(screen.queryByRole("button", { name: /reproduzir/i })).not.toBeInTheDocument();
  });

  it("renders article wrapper for content", () => {
    const { container } = render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(container.querySelector("article")).toBeInTheDocument();
  });

  it("handles episode without transcript", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(
      screen.queryByRole("tab", { name: /transcrição/i })
    ).not.toBeInTheDocument();
  });

  it("handles episode without description", () => {
    const episodeNoDescription = {
      ...mockEpisode,
      description: undefined,
    };

    render(
      <EpisodeYouTubeWrapper
        episode={episodeNoDescription}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(
      screen.queryByRole("tab", { name: /descrição/i })
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /transcrição/i })).toBeInTheDocument();
  });

  it("renders related episodes when provided", () => {
    const relatedEpisodes = [
      {
        ...mockEpisode,
        id: "related-1",
        slug: "related-episode-1",
        title: "Related Episode 1",
      },
      {
        ...mockEpisode,
        id: "related-2",
        slug: "related-episode-2",
        title: "Related Episode 2",
      },
    ];

    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
        relatedEpisodes={relatedEpisodes}
      />
    );

    expect(
      screen.getByRole("heading", { name: /episódios relacionados/i })
    ).toBeInTheDocument();
    expect(screen.getByText("Related Episode 1")).toBeInTheDocument();
    expect(screen.getByText("Related Episode 2")).toBeInTheDocument();
  });

  it("does not render related episodes section when array is empty", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
        relatedEpisodes={[]}
      />
    );

    expect(
      screen.queryByRole("heading", { name: /episódios relacionados/i })
    ).not.toBeInTheDocument();
  });

  it("does not render related episodes section when not provided", () => {
    render(
      <EpisodeYouTubeWrapper
        episode={mockEpisode}
        transcriptParagraphs={mockParagraphs}
        episodeUrl="https://example.com/episodios/test-episode"
      />
    );

    expect(
      screen.queryByRole("heading", { name: /episódios relacionados/i })
    ).not.toBeInTheDocument();
  });

  describe("link com minuto lido no navegador", () => {
    const chapters = [
      { startTime: 0, topic: "Abertura" },
      { startTime: 120, topic: "Segundo bloco" },
    ];

    function renderAt(url: string) {
      window.history.pushState({}, "", url);
      return render(
        <EpisodeYouTubeWrapper
          episode={mockEpisode}
          transcriptParagraphs={mockParagraphs}
          chapters={chapters}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
    }

    afterEach(() => {
      window.history.pushState({}, "", "/");
    });

    it("sem query, a aba padrão é Capítulos (30/11/2026)", () => {
      renderAt("/episodios/test-episode");

      expect(screen.getByRole("tab", { name: /capítulos/i, selected: true })).toBeInTheDocument();
    });

    it("?tab=descricao ativa a aba Descrição", async () => {
      renderAt("/episodios/test-episode?tab=descricao");

      expect(
        await screen.findByRole("tab", { name: /descrição/i, selected: true })
      ).toBeInTheDocument();
    });

    it("?tab=transcricao ativa a aba Transcrição", async () => {
      renderAt("/episodios/test-episode?tab=transcricao");

      expect(
        await screen.findByRole("tab", { name: /transcrição/i, selected: true })
      ).toBeInTheDocument();
    });

    it("?t=120&tab=capitulos ativa Capítulos e destaca o capítulo de 2:00", async () => {
      renderAt("/episodios/test-episode?t=120&tab=capitulos");

      expect(
        await screen.findByRole("tab", { name: /capítulos/i, selected: true })
      ).toBeInTheDocument();
      const highlighted = document.querySelector('li[data-chapter-time="120"]');
      expect(highlighted?.className).toContain("ring-2");
      const other = document.querySelector('li[data-chapter-time="0"]');
      expect(other?.className).not.toContain("ring-2");
    });

    it("t e tab inválidos são ignorados", () => {
      renderAt("/episodios/test-episode?t=abc&tab=xpto");

      expect(screen.getByRole("tab", { name: /capítulos/i, selected: true })).toBeInTheDocument();
      expect(document.querySelector("li.ring-2")).toBeNull();
    });

    it("hidratação: HTML do servidor com URL limpa, ?tab=transcricao ativa a aba depois de hidratar", async () => {
      const element = (
        <EpisodeYouTubeWrapper
          episode={mockEpisode}
          transcriptParagraphs={mockParagraphs}
          chapters={chapters}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
      window.history.pushState({}, "", "/episodios/test-episode");
      const container = document.createElement("div");
      container.innerHTML = renderToString(element);
      document.body.appendChild(container);
      try {
        window.history.pushState({}, "", "/episodios/test-episode?tab=transcricao");
        let root: ReturnType<typeof hydrateRoot> | undefined;
        const onRecoverableError = vi.fn();
        await act(async () => {
          root = hydrateRoot(container, element, { onRecoverableError });
        });

        expect(onRecoverableError).not.toHaveBeenCalled();

        expect(
          screen.getByRole("tab", { name: /transcrição/i, selected: true })
        ).toBeInTheDocument();
        act(() => root?.unmount());
      } finally {
        container.remove();
      }
    });

    describe("posição do ?t= (33.28: posiciona, não toca)", () => {
      const seekTo = vi.fn();
      const positionAt = vi.fn();

      afterEach(() => {
        youtubeMock.override = null;
        seekTo.mockReset();
        positionAt.mockReset();
      });

      function withMockedPlayer(isReady: boolean) {
        youtubeMock.override = {
          setPlayer: vi.fn(),
          registerStartPlayback: vi.fn(),
          seekTo,
          positionAt,
          isReady,
        };
      }

      it("?t=120 posiciona o vídeo em 120 s, sem tocar", () => {
        withMockedPlayer(true);
        renderAt("/episodios/test-episode?t=120");

        expect(positionAt).toHaveBeenCalledTimes(1);
        expect(positionAt).toHaveBeenCalledWith(120, "abc123");
        expect(seekTo).not.toHaveBeenCalled();
      });

      it("?t=120 antes de o player responder também pede a posição (fica pendente no contexto)", () => {
        withMockedPlayer(false);
        renderAt("/episodios/test-episode?t=120");

        expect(positionAt).toHaveBeenCalledWith(120, "abc123");
      });

      it("?t=90s posiciona em 90, como antes", () => {
        withMockedPlayer(true);
        renderAt("/episodios/test-episode?t=90s");

        expect(positionAt).toHaveBeenCalledWith(90, "abc123");
      });

      it("?t=abc é ignorado", () => {
        withMockedPlayer(true);
        renderAt("/episodios/test-episode?t=abc");

        expect(positionAt).not.toHaveBeenCalled();
        expect(seekTo).not.toHaveBeenCalled();
      });
    });
  });

  describe("story 33.9: anterior e próximo", () => {
    const neighbors = {
      previousEpisode: { slug: "ep-anterior", title: "Episódio Anterior Título" },
      nextEpisode: { slug: "ep-proximo", title: "Episódio Próximo Título" },
    };
    const related = [
      { ...mockEpisode, id: "rel-1", slug: "relacionado-1", title: "Relacionado Um" },
    ] as unknown as Episode[];

    it("fica depois das abas e antes dos relacionados, no HTML do servidor", () => {
      const html = renderToString(
        <EpisodeYouTubeWrapper
          episode={mockEpisode}
          transcriptParagraphs={mockParagraphs}
          episodeUrl="https://example.com/episodios/test-episode"
          relatedEpisodes={related}
          {...neighbors}
        />
      );
      const tabs = html.indexOf("Today we discuss programming.");
      const prev = html.indexOf('href="/episodios/ep-anterior"');
      const next = html.indexOf('href="/episodios/ep-proximo"');
      const rel = html.indexOf("Episódios Relacionados");
      expect(tabs).toBeGreaterThan(-1);
      expect(prev).toBeGreaterThan(tabs);
      expect(next).toBeGreaterThan(prev);
      expect(rel).toBeGreaterThan(next);
    });

    it("o bloco fica fora de painel de aba e de elemento oculto", () => {
      render(
        <EpisodeYouTubeWrapper
          episode={mockEpisode}
          transcriptParagraphs={mockParagraphs}
          episodeUrl="https://example.com/episodios/test-episode"
          {...neighbors}
        />
      );
      const nav = screen.getByRole("navigation", { name: /anterior e próximo/i });
      expect(nav.closest('[role="tabpanel"]')).toBeNull();
      expect(nav.closest("[hidden]")).toBeNull();
      expect(nav.closest('[aria-hidden="true"]')).toBeNull();
    });

    it("sem vizinhos não mostra o bloco", () => {
      render(
        <EpisodeYouTubeWrapper
          episode={mockEpisode}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
      expect(screen.queryByRole("navigation", { name: /anterior e próximo/i })).toBeNull();
    });
  });

  describe("story 33.6: texto revisado", () => {
    const sitePackage = {
      summary: "Resumo revisado do episódio sobre arquitetura.",
      keyPoints: ["Primeiro ponto revisado", "Segundo ponto revisado"],
      guestsText: "Texto revisado sobre a convidada.",
    };
    const withPackage = {
      ...mockEpisode,
      guests: [{ name: "Maria Convidada" }],
      sitePackage,
    } as unknown as Episode;

    function serverHtml(episode: Episode): string {
      return renderToString(
        <EpisodeYouTubeWrapper
          episode={episode}
          transcriptParagraphs={mockParagraphs}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
    }

    it("posição A: convidados com o texto abaixo dos nomes, ações, Sobre este episódio, depois as abas", () => {
      const html = serverHtml(withPackage);
      const guestName = html.indexOf("Maria Convidada");
      const guestsText = html.indexOf("Texto revisado sobre a convidada.");
      const actions = html.indexOf("Copiar link do episódio");
      const about = html.indexOf("Sobre este episódio");
      const summary = html.indexOf("Resumo revisado do episódio sobre arquitetura.");
      const keyPoints = html.indexOf("Pontos principais");
      const firstPoint = html.indexOf("Primeiro ponto revisado");
      // A barra das abas de conteúdo (a do player, no cabeçalho, vem antes)
      const tabs = html.indexOf("Test episode description");

      expect(guestName).toBeGreaterThan(-1);
      expect(guestsText).toBeGreaterThan(guestName);
      expect(actions).toBeGreaterThan(guestsText);
      expect(about).toBeGreaterThan(actions);
      expect(summary).toBeGreaterThan(about);
      expect(keyPoints).toBeGreaterThan(summary);
      expect(firstPoint).toBeGreaterThan(keyPoints);
      expect(tabs).toBeGreaterThan(firstPoint);
    });

    it("a aba Descrição continua com a descrição do YouTube", () => {
      render(
        <EpisodeYouTubeWrapper
          episode={withPackage}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
      const panel = screen.getByRole("tabpanel", { name: /descrição/i });
      expect(panel).toHaveTextContent("Test episode description");
      expect(panel).not.toHaveTextContent("Resumo revisado");
    });

    it("o texto fica fora de painel de aba e de elemento oculto", () => {
      render(
        <EpisodeYouTubeWrapper
          episode={withPackage}
          episodeUrl="https://example.com/episodios/test-episode"
        />
      );
      for (const text of [
        "Resumo revisado do episódio sobre arquitetura.",
        "Primeiro ponto revisado",
        "Texto revisado sobre a convidada.",
      ]) {
        const node = screen.getByText(text);
        expect(node.closest('[role="tabpanel"]')).toBeNull();
        expect(node.closest("[hidden]")).toBeNull();
        expect(node.closest('[aria-hidden="true"]')).toBeNull();
      }
    });

    it("sem pacote, o HTML é igual ao de antes (sem Sobre este episódio)", () => {
      const without = { ...withPackage, sitePackage: undefined } as unknown as Episode;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { sitePackage: _pkg, ...absent } = withPackage;
      const html = serverHtml(without);
      expect(html).not.toContain("Sobre este episódio");
      expect(html).not.toContain("Pontos principais");
      expect(html).toBe(serverHtml(absent as Episode));
    });
  });
});
