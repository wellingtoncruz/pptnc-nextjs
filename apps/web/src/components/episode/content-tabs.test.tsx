import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "react";
import { readFileSync } from "node:fs";
import path from "node:path";

import { ContentTabs, type ContentTabsProps } from "./content-tabs";
import { toast } from "sonner";

import type { Chapter } from "@/types";
import type { TranscriptParagraph } from "@/lib/transcript";

// Mock toast
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const mockedToast = vi.mocked(toast);

const mockDescription = "Esta é a descrição do episódio sobre tecnologia.";

const mockChapters: Chapter[] = [
  { startTime: 0, topic: "Introdução" },
  { startTime: 300, topic: "Desenvolvimento Principal" },
  { startTime: 900, topic: "Conclusão" },
];

// Story 33.2: o componente recebe os parágrafos prontos, montados no servidor.
const mockParagraphs: TranscriptParagraph[] = [
  { startTime: 0, text: "Olá, bem-vindos ao PPT Não Compila!" },
  { startTime: 5.5, text: "Hoje vamos falar sobre microsserviços." },
];

describe("ContentTabs", () => {
  it("renders both tabs when description and transcript are provided", () => {
    render(
      <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
    );

    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /transcrição/i })).toBeInTheDocument();
  });

  it("renders only description tab when transcript is missing", () => {
    render(<ContentTabs description={mockDescription} />);

    expect(screen.getByRole("tab", { name: /descrição/i })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /transcrição/i })).not.toBeInTheDocument();
  });

  it("renders only transcript tab when description is missing", () => {
    render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    expect(screen.queryByRole("tab", { name: /descrição/i })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /transcrição/i })).toBeInTheDocument();
  });

  it("renders nothing when both description and transcript are missing", () => {
    const { container } = render(<ContentTabs />);

    expect(container).toBeEmptyDOMElement();
  });

  it("shows description tab as default when both are available", () => {
    render(
      <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
    );

    const descriptionTab = screen.getByRole("tab", { name: /descrição/i });
    expect(descriptionTab).toHaveAttribute("data-state", "active");
  });

  it("shows transcript tab as default when only transcript is available", () => {
    render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    const transcriptTab = screen.getByRole("tab", { name: /transcrição/i });
    expect(transcriptTab).toHaveAttribute("data-state", "active");
  });

  it("tabs are clickable and have correct attributes", () => {
    render(
      <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
    );

    const descriptionTab = screen.getByRole("tab", { name: /descrição/i });
    const transcriptTab = screen.getByRole("tab", { name: /transcrição/i });

    // Both tabs should be present and interactive
    expect(descriptionTab).not.toBeDisabled();
    expect(transcriptTab).not.toBeDisabled();

    // Tabs should have proper ARIA attributes
    expect(descriptionTab).toHaveAttribute("aria-selected");
    expect(transcriptTab).toHaveAttribute("aria-selected");
  });

  it("renders description content", () => {
    render(<ContentTabs description={mockDescription} />);

    expect(screen.getByText(mockDescription)).toBeInTheDocument();
  });

  it("renders transcript content", () => {
    render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    expect(screen.getByText(/Olá, bem-vindos ao PPT Não Compila!/)).toBeInTheDocument();
  });

  it("renders both contents in DOM for SEO (not lazy loaded)", () => {
    const { container } = render(
      <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
    );

    // Both contents should be in the DOM regardless of active tab
    expect(container.textContent).toContain(mockDescription);
    expect(container.textContent).toContain("Olá, bem-vindos ao PPT Não Compila!");
  });

  it("applies custom className", () => {
    const { container } = render(
      <ContentTabs description={mockDescription} className="mt-8" />
    );

    const section = container.querySelector("section");
    expect(section).toHaveClass("mt-8");
  });

  it("has proper accessibility attributes", () => {
    render(
      <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
    );

    const section = screen.getByRole("region", { name: /conteúdo do episódio/i });
    expect(section).toBeInTheDocument();
  });

  it("renders scroll container for transcript with overflow classes", () => {
    const { container } = render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    // Check for the scroll container div with overflow classes
    const scrollContainer = container.querySelector(".md\\:overflow-y-auto");
    expect(scrollContainer).toBeInTheDocument();
  });

  it("renders timestamp links in transcript", () => {
    render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    // Find timestamp buttons
    const timestampButtons = screen.getAllByRole("button", {
      name: /ir para .* no vídeo/i,
    });

    expect(timestampButtons.length).toBeGreaterThan(0);
  });

  it("renders timestamp with correct format", () => {
    render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

    // First segment starts at 0:00
    expect(screen.getByText("0:00")).toBeInTheDocument();
  });

  it("renders timestamps for each paragraph", () => {
    const longerParagraphs: TranscriptParagraph[] = [
      { startTime: 0, text: "First sentence ends here." },
      { startTime: 10, text: "Second paragraph after gap." },
      { startTime: 20, text: "Third paragraph." },
    ];

    render(<ContentTabs transcriptParagraphs={longerParagraphs} />);

    const timestampButtons = screen.getAllByRole("button", {
      name: /ir para .* no vídeo/i,
    });

    // Each paragraph should have a timestamp
    expect(timestampButtons.length).toBe(3);
  });

  // Chapters tab tests
  describe("chapters tab", () => {
    it("renders chapters tab when chapters are provided", () => {
      render(<ContentTabs description={mockDescription} chapters={mockChapters} />);

      expect(screen.getByRole("tab", { name: /capítulos/i })).toBeInTheDocument();
    });

    it("does not render chapters tab when chapters array is empty", () => {
      render(<ContentTabs description={mockDescription} chapters={[]} />);

      expect(screen.queryByRole("tab", { name: /capítulos/i })).not.toBeInTheDocument();
    });

    it("does not render chapters tab when chapters is undefined", () => {
      render(<ContentTabs description={mockDescription} />);

      expect(screen.queryByRole("tab", { name: /capítulos/i })).not.toBeInTheDocument();
    });

    it("ordem das abas: Capítulos, Descrição, Transcrição (30/11/2026)", () => {
      render(
        <ContentTabs
          description={mockDescription}
          transcriptParagraphs={mockParagraphs}
          chapters={mockChapters}
        />
      );

      const tabs = screen.getAllByRole("tab");
      expect(tabs).toHaveLength(3);
      expect(tabs[0]).toHaveTextContent(/capítulos/i);
      expect(tabs[1]).toHaveTextContent(/descrição/i);
      expect(tabs[2]).toHaveTextContent(/transcrição/i);
    });

    it("com capítulos, Capítulos abre por padrão", () => {
      render(
        <ContentTabs
          description={mockDescription}
          transcriptParagraphs={mockParagraphs}
          chapters={mockChapters}
        />
      );

      expect(screen.getByRole("tab", { name: /capítulos/i })).toHaveAttribute("data-state", "active");
      expect(screen.getByRole("tab", { name: /descrição/i })).toHaveAttribute("data-state", "inactive");
      expect(screen.getByRole("tab", { name: /transcrição/i })).toHaveAttribute("data-state", "inactive");
    });

    it("sem capítulos: a aba não aparece e Descrição abre por padrão", () => {
      render(
        <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} chapters={[]} />
      );

      expect(screen.queryByRole("tab", { name: /capítulos/i })).toBeNull();
      const tabs = screen.getAllByRole("tab");
      expect(tabs[0]).toHaveTextContent(/descrição/i);
      expect(tabs[1]).toHaveTextContent(/transcrição/i);
      expect(tabs[0]).toHaveAttribute("data-state", "active");
    });

    it("sem capítulos e sem descrição: Transcrição abre por padrão", () => {
      render(<ContentTabs transcriptParagraphs={mockParagraphs} />);

      expect(screen.getByRole("tab", { name: /transcrição/i })).toHaveAttribute("data-state", "active");
    });

    it("painéis no HTML do servidor na ordem Capítulos, Descrição, Transcrição", () => {
      const html = renderToString(
        <ContentTabs
          description={mockDescription}
          transcriptParagraphs={mockParagraphs}
          chapters={mockChapters}
        />
      );
      const chapters = html.indexOf("Desenvolvimento Principal");
      const description = html.indexOf(mockDescription);
      const transcript = html.indexOf("Hoje vamos falar sobre microsserviços.");
      expect(chapters).toBeGreaterThan(-1);
      expect(description).toBeGreaterThan(chapters);
      expect(transcript).toBeGreaterThan(description);
    });

    it("renders all chapter topics", () => {
      render(<ContentTabs chapters={mockChapters} />);

      expect(screen.getByText("Introdução")).toBeInTheDocument();
      expect(screen.getByText("Desenvolvimento Principal")).toBeInTheDocument();
      expect(screen.getByText("Conclusão")).toBeInTheDocument();
    });

    it("renders chapter timestamps as clickable links", () => {
      render(<ContentTabs chapters={mockChapters} />);

      // Find timestamp buttons for chapters
      const timestampButtons = screen.getAllByRole("button", {
        name: /ir para .* no vídeo/i,
      });

      expect(timestampButtons.length).toBe(3);
    });

    it("renders correct timestamp formats for chapters", () => {
      render(<ContentTabs chapters={mockChapters} />);

      // 0 seconds = 0:00
      expect(screen.getByText("0:00")).toBeInTheDocument();
      // 300 seconds = 5:00
      expect(screen.getByText("5:00")).toBeInTheDocument();
      // 900 seconds = 15:00
      expect(screen.getByText("15:00")).toBeInTheDocument();
    });

    it("shows chapters tab as default when only chapters available", () => {
      render(<ContentTabs chapters={mockChapters} />);

      const chaptersTab = screen.getByRole("tab", { name: /capítulos/i });
      expect(chaptersTab).toHaveAttribute("data-state", "active");
    });

    it("renders chapter content in DOM for SEO (forceMount)", () => {
      const { container } = render(
        <ContentTabs description={mockDescription} chapters={mockChapters} />
      );

      // Chapter content should be in DOM even when description tab is active
      expect(container.textContent).toContain("Introdução");
      expect(container.textContent).toContain("Desenvolvimento Principal");
    });

    it("renders nothing when all content is missing", () => {
      const { container } = render(<ContentTabs chapters={[]} />);

      expect(container).toBeEmptyDOMElement();
    });

    // Share chapter tests - ChapterShareButton renders a dropdown menu
    describe("share button", () => {
      it("renders share button for each chapter when episodeUrl is provided", () => {
        render(
          <ContentTabs
            chapters={mockChapters}
            episodeUrl="https://pptnc.com.br/episodios/test"
          />
        );

        const shareButtons = screen.getAllByRole("button", {
          name: /compartilhar capítulo/i,
        });

        expect(shareButtons).toHaveLength(3);
      });

      it("does not render share button when episodeUrl is not provided", () => {
        render(<ContentTabs chapters={mockChapters} />);

        const shareButtons = screen.queryAllByRole("button", {
          name: /compartilhar capítulo/i,
        });

        expect(shareButtons).toHaveLength(0);
      });

      it("share button has correct accessibility label for each chapter", () => {
        render(
          <ContentTabs
            chapters={mockChapters}
            episodeUrl="https://pptnc.com.br/episodios/test"
          />
        );

        expect(
          screen.getByRole("button", { name: /compartilhar capítulo: introdução/i })
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: /compartilhar capítulo: desenvolvimento principal/i })
        ).toBeInTheDocument();
        expect(
          screen.getByRole("button", { name: /compartilhar capítulo: conclusão/i })
        ).toBeInTheDocument();
      });

      it("share button is clickable and expands dropdown", () => {
        render(
          <ContentTabs
            chapters={mockChapters}
            episodeUrl="https://pptnc.com.br/episodios/test"
          />
        );

        const shareButton = screen.getByRole("button", {
          name: /compartilhar capítulo: introdução/i,
        });

        // Button should be clickable (not disabled)
        expect(shareButton).not.toBeDisabled();
        // Button should have aria-haspopup for dropdown
        expect(shareButton).toHaveAttribute("aria-haspopup");
      });
    });

    // initialTab tests
    describe("initialTab", () => {
      it("activates capitulos tab when initialTab is set", () => {
        render(
          <ContentTabs
            description={mockDescription}
            chapters={mockChapters}
            transcriptParagraphs={mockParagraphs}
            initialTab="capitulos"
          />
        );

        const chaptersTab = screen.getByRole("tab", { name: /capítulos/i });
        expect(chaptersTab).toHaveAttribute("data-state", "active");
      });

      it("activates transcricao tab when initialTab is set", () => {
        render(
          <ContentTabs
            description={mockDescription}
            chapters={mockChapters}
            transcriptParagraphs={mockParagraphs}
            initialTab="transcricao"
          />
        );

        const transcriptTab = screen.getByRole("tab", { name: /transcrição/i });
        expect(transcriptTab).toHaveAttribute("data-state", "active");
      });

      it("?tab=descricao abre a Descrição mesmo com capítulos", () => {
        render(
          <ContentTabs
            description={mockDescription}
            chapters={mockChapters}
            transcriptParagraphs={mockParagraphs}
            initialTab="descricao"
          />
        );

        expect(screen.getByRole("tab", { name: /descrição/i })).toHaveAttribute("data-state", "active");
        expect(screen.getByRole("tab", { name: /capítulos/i })).toHaveAttribute("data-state", "inactive");
      });

      it("?tab=capitulos sem capítulos cai na Descrição", () => {
        render(
          <ContentTabs
            description={mockDescription}
            transcriptParagraphs={mockParagraphs}
            initialTab="capitulos"
          />
        );

        expect(screen.getByRole("tab", { name: /descrição/i })).toHaveAttribute("data-state", "active");
      });

      it("falls back to first available tab if initialTab content is missing", () => {
        render(
          <ContentTabs
            chapters={mockChapters}
            initialTab="descricao" // description is not provided
          />
        );

        const chaptersTab = screen.getByRole("tab", { name: /capítulos/i });
        expect(chaptersTab).toHaveAttribute("data-state", "active");
      });
    });

    // highlightedTimestamp tests
    describe("highlightedTimestamp", () => {
      it("highlights chapter with matching timestamp", () => {
        const { container } = render(
          <ContentTabs
            chapters={mockChapters}
            highlightedTimestamp={300}
          />
        );

        // Find the chapter item with data-chapter-time="300"
        const highlightedChapter = container.querySelector('[data-chapter-time="300"]');
        expect(highlightedChapter).toHaveClass("ring-2");
        expect(highlightedChapter).toHaveClass("ring-orange-300");
      });

      it("does not highlight chapters when highlightedTimestamp does not match", () => {
        const { container } = render(
          <ContentTabs
            chapters={mockChapters}
            highlightedTimestamp={999}
          />
        );

        // No chapter should have the highlight ring
        const highlightedChapters = container.querySelectorAll(".ring-orange-300");
        expect(highlightedChapters).toHaveLength(0);
      });

      it("floors decimal timestamps for comparison", () => {
        const { container } = render(
          <ContentTabs
            chapters={mockChapters}
            highlightedTimestamp={300.8}
          />
        );

        const highlightedChapter = container.querySelector('[data-chapter-time="300"]');
        expect(highlightedChapter).toHaveClass("ring-orange-300");
      });

      it("adds data-chapter-time attribute for each chapter", () => {
        const { container } = render(<ContentTabs chapters={mockChapters} />);

        expect(container.querySelector('[data-chapter-time="0"]')).toBeInTheDocument();
        expect(container.querySelector('[data-chapter-time="300"]')).toBeInTheDocument();
        expect(container.querySelector('[data-chapter-time="900"]')).toBeInTheDocument();
      });
    });
  });

  describe("33.26 texto das abas presente no HTML", () => {
    const fullTabs = (
      <ContentTabs
        description={mockDescription}
        chapters={mockChapters}
        transcriptParagraphs={mockParagraphs}
      />
    );

    // A regra real de app/globals.css, entre os marcadores da 33.26.
    const collapseCss = (() => {
      const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
      const match = css.match(/\/\* content-tabs:start \*\/([\s\S]*?)\/\* content-tabs:end \*\//);
      if (!match) throw new Error("regra das abas não encontrada em globals.css");
      return match[1];
    })();

    function mountServerHtml(html: string) {
      const host = document.createElement("div");
      host.innerHTML = html;
      document.body.appendChild(host);
      const style = document.createElement("style");
      style.textContent = collapseCss;
      document.head.appendChild(style);
      return {
        host,
        cleanup: () => {
          host.remove();
          style.remove();
        },
      };
    }

    function panels(root: ParentNode) {
      return Array.from(root.querySelectorAll<HTMLElement>('[role="tabpanel"]'));
    }

    function runInlineScript(script: HTMLScriptElement) {
      // innerHTML não executa script: reexecuta com currentScript apontando para ele
      Object.defineProperty(document, "currentScript", { value: script, configurable: true });
      try {
        new Function(script.textContent ?? "")();
      } finally {
        delete (document as { currentScript?: unknown }).currentScript;
      }
    }

    function visiblePanels(root: ParentNode) {
      return panels(root).filter((p) => getComputedStyle(p).display !== "none");
    }

    it("HTML do servidor: três painéis com texto, sem hidden e sem classe de esconder", () => {
      const { host, cleanup } = mountServerHtml(renderToString(fullTabs));
      try {
        const section = host.querySelector("[data-content-tabs]")!;
        expect(section).not.toHaveAttribute("data-tabs-ready");

        const list = panels(host);
        expect(list).toHaveLength(3);
        for (const panel of list) {
          expect(panel.textContent?.trim().length).toBeGreaterThan(0);
          expect(panel).not.toHaveAttribute("hidden");
          expect(panel.className).not.toMatch(/(^|[\s:])hidden(\s|$)/);
          expect(getComputedStyle(panel).display).not.toBe("none");
        }
        expect(list.map((p) => p.textContent)).toEqual([
          expect.stringContaining("Desenvolvimento Principal"),
          expect.stringContaining(mockDescription),
          expect.stringContaining("microsserviços"),
        ]);
      } finally {
        cleanup();
      }
    });

    it("sem script: cada painel mostra o seu título", () => {
      const { host, cleanup } = mountServerHtml(renderToString(fullTabs));
      try {
        const headings = panels(host).map((panel) => panel.querySelector("h2"));
        expect(headings.map((h) => h?.textContent?.trim())).toEqual([
          "Capítulos",
          "Descrição",
          "Transcrição",
        ]);
        for (const h of headings) {
          expect(getComputedStyle(h!).display).not.toBe("none");
        }
      } finally {
        cleanup();
      }
    });

    it("o script em linha vem antes dos painéis e marca o contêiner", () => {
      const { host, cleanup } = mountServerHtml(renderToString(fullTabs));
      try {
        const script = host.querySelector("script")!;
        expect(script).toBeInTheDocument();
        const firstPanel = panels(host)[0];
        expect(
          script.compareDocumentPosition(firstPanel) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        // innerHTML não executa script: reexecuta com currentScript apontando para ele
        Object.defineProperty(document, "currentScript", { value: script, configurable: true });
        try {
          new Function(script.textContent ?? "")();
        } finally {
          delete (document as { currentScript?: unknown }).currentScript;
        }

        const section = host.querySelector("[data-content-tabs]")!;
        expect(section).toHaveAttribute("data-tabs-ready");
      } finally {
        cleanup();
      }
    });

    it("com o contêiner marcado: só o painel ativo visível e títulos recolhidos", () => {
      const { host, cleanup } = mountServerHtml(renderToString(fullTabs));
      try {
        host.querySelector("[data-content-tabs]")!.setAttribute("data-tabs-ready", "");
        const visible = panels(host).filter((p) => getComputedStyle(p).display !== "none");
        expect(visible).toHaveLength(1);
        expect(visible[0]).toHaveAttribute("data-state", "active");
        expect(visible[0].textContent).toContain("Desenvolvimento Principal");
        for (const h of host.querySelectorAll("[data-tab-heading]")) {
          expect(getComputedStyle(h).display).toBe("none");
        }
      } finally {
        cleanup();
      }
    });

    it("no navegador o React marca o contêiner e não renderiza o script", () => {
      const style = document.createElement("style");
      style.textContent = collapseCss;
      document.head.appendChild(style);
      try {
        const { container } = render(fullTabs);
        expect(container.querySelector("[data-content-tabs]")).toHaveAttribute("data-tabs-ready");
        expect(container.querySelector("script")).toBeNull();

        const visible = panels(container).filter((p) => getComputedStyle(p).display !== "none");
        expect(visible).toHaveLength(1);

        fireEvent.mouseDown(screen.getByRole("tab", { name: /transcrição/i }));
        const afterClick = panels(container).filter((p) => getComputedStyle(p).display !== "none");
        expect(afterClick).toHaveLength(1);
        expect(afterClick[0].textContent).toContain("microsserviços");
      } finally {
        style.remove();
      }
    });
  
    it("?tab=transcricao: com o contêiner marcado, só a Transcrição visível", () => {
      const { container } = render(
        <ContentTabs
          description={mockDescription}
          chapters={mockChapters}
          transcriptParagraphs={mockParagraphs}
          initialTab="transcricao"
        />
      );
      const style = document.createElement("style");
      style.textContent = collapseCss;
      document.head.appendChild(style);
      try {
        expect(container.querySelector("[data-content-tabs]")).toHaveAttribute("data-tabs-ready");
        const visible = visiblePanels(container);
        expect(visible).toHaveLength(1);
        expect(visible[0].textContent).toContain("microsserviços");
      } finally {
        style.remove();
      }
    });

    it.each([
      ["inválido", "nao-existe"],
      ["ausente", undefined],
    ])("?tab= %s: com o contêiner marcado, só o primeiro painel (Capítulos) visível", (_label, tab) => {
      const { container } = render(
        <ContentTabs
          description={mockDescription}
          chapters={mockChapters}
          transcriptParagraphs={mockParagraphs}
          initialTab={tab as ContentTabsProps["initialTab"]}
        />
      );
      const style = document.createElement("style");
      style.textContent = collapseCss;
      document.head.appendChild(style);
      try {
        const visible = visiblePanels(container);
        expect(visible).toHaveLength(1);
        expect(visible[0].textContent).toContain("Desenvolvimento Principal");
      } finally {
        style.remove();
      }
    });

    it("hidratação real: script executado antes, sem erro nem aviso, script sai e um painel visível", async () => {
      const { host, cleanup } = mountServerHtml(renderToString(fullTabs));
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      const onRecoverableError = vi.fn();
      let root: ReturnType<typeof hydrateRoot> | undefined;
      try {
        const script = host.querySelector("script")!;
        runInlineScript(script);
        expect(host.querySelector("[data-content-tabs]")).toHaveAttribute("data-tabs-ready");

        await act(async () => {
          root = hydrateRoot(host, fullTabs, { onRecoverableError });
        });

        expect(onRecoverableError).not.toHaveBeenCalled();
        expect(consoleError).not.toHaveBeenCalled();
        expect(host.querySelector("script")).toBeNull();
        expect(host.querySelector("[data-content-tabs]")).toHaveAttribute("data-tabs-ready");
        const visible = visiblePanels(host);
        expect(visible).toHaveLength(1);
        expect(visible[0].textContent).toContain("Desenvolvimento Principal");
      } finally {
        act(() => root?.unmount());
        consoleError.mockRestore();
        cleanup();
      }
    });

    it("só descrição e transcrição: só esses painéis e títulos, script antes, um painel visível", () => {
      const partial = (
        <ContentTabs description={mockDescription} transcriptParagraphs={mockParagraphs} />
      );
      const { host, cleanup } = mountServerHtml(renderToString(partial));
      try {
        const list = panels(host);
        expect(list).toHaveLength(2);
        expect(list.map((p) => p.querySelector("h2")?.textContent?.trim())).toEqual([
          "Descrição",
          "Transcrição",
        ]);
        expect(host.querySelectorAll("[data-tab-heading]")).toHaveLength(2);
        for (const panel of list) {
          expect(getComputedStyle(panel).display).not.toBe("none");
        }

        const script = host.querySelector("script")!;
        expect(
          script.compareDocumentPosition(list[0]) & Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();

        runInlineScript(script);
        const visible = visiblePanels(host);
        expect(visible).toHaveLength(1);
        expect(visible[0].textContent).toContain(mockDescription);
      } finally {
        cleanup();
      }
    });
  });
});
