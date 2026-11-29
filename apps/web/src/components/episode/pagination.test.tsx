import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";

import { Pagination, episodesPageHref, visiblePageNumbers } from "./pagination";

function pageLinks() {
  const nav = screen.getByRole("navigation", { name: "Paginação de episódios" });
  return within(nav)
    .getAllByRole("link")
    .filter((a) => /^Página \d+$/.test(a.getAttribute("aria-label") ?? ""));
}

const hidden = (a: HTMLElement) => a.classList.contains("sr-only");

describe("episodesPageHref", () => {
  it("página 1 é /episodios; N é /episodios/pagina/N", () => {
    expect(episodesPageHref(1)).toBe("/episodios");
    expect(episodesPageHref(2)).toBe("/episodios/pagina/2");
    expect(episodesPageHref(21)).toBe("/episodios/pagina/21");
  });
});

describe("visiblePageNumbers", () => {
  it.each([
    [1, 21, [1, 2, 21]],
    [2, 21, [1, 2, 3, 21]],
    [10, 21, [1, 9, 10, 11, 21]],
    [20, 21, [1, 19, 20, 21]],
    [21, 21, [1, 20, 21]],
    [1, 2, [1, 2]],
    [2, 3, [1, 2, 3]],
  ])("página %i de %i mostra %j", (page, total, expected) => {
    expect(visiblePageNumbers(page, total)).toEqual(expected);
  });
});

describe("Pagination", () => {
  it("não renderiza com uma página só", () => {
    const { container } = render(<Pagination page={1} totalPages={1} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("o HTML traz o link de todas as páginas, na ordem", () => {
    render(<Pagination page={10} totalPages={21} />);
    const links = pageLinks();
    expect(links.map((a) => a.getAttribute("href"))).toEqual(
      Array.from({ length: 21 }, (_, i) => episodesPageHref(i + 1))
    );
  });

  it("oculta só na tela os números que a barra não mostra, sem hidden nem display:none", () => {
    render(<Pagination page={10} totalPages={21} />);
    const links = pageLinks();
    const shown = links.filter((a) => !hidden(a)).map((a) => a.textContent);
    expect(shown).toEqual(["1", "9", "10", "11", "21"]);
    for (const a of links) {
      expect(a).not.toHaveAttribute("hidden");
      expect(a.className).not.toMatch(/(^|\s)hidden(\s|$)/);
      expect(a.style.display).not.toBe("none");
    }
  });

  it("números ocultos ficam fora da ordem de Tab; os visíveis, não", () => {
    render(<Pagination page={10} totalPages={21} />);
    const links = pageLinks();
    for (const a of links.filter(hidden)) {
      expect(a).toHaveAttribute("tabindex", "-1");
    }
    for (const a of links.filter((a) => !hidden(a))) {
      expect(a).not.toHaveAttribute("tabindex");
    }
  });

  it("página atual com aria-current=page, só ela", () => {
    render(<Pagination page={10} totalPages={21} />);
    const current = pageLinks().filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("href"))).toEqual(["/episodios/pagina/10"]);
  });

  it("Anterior e Próxima apontam para as vizinhas", () => {
    render(<Pagination page={2} totalPages={21} />);
    expect(screen.getByRole("link", { name: "Anterior" })).toHaveAttribute("href", "/episodios");
    expect(screen.getByRole("link", { name: "Próxima" })).toHaveAttribute(
      "href",
      "/episodios/pagina/3"
    );
  });

  it("Anterior desabilitado na primeira página", () => {
    render(<Pagination page={1} totalPages={3} />);
    expect(screen.getByRole("button", { name: "Anterior" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Anterior" })).not.toBeInTheDocument();
  });

  it("Próxima desabilitado na última página", () => {
    render(<Pagination page={3} totalPages={3} />);
    expect(screen.getByRole("button", { name: "Próxima" })).toBeDisabled();
    expect(screen.queryByRole("link", { name: "Próxima" })).not.toBeInTheDocument();
  });

  it("reticências só onde há páginas ocultas", () => {
    const { container, unmount } = render(<Pagination page={10} totalPages={21} />);
    expect(container.textContent?.match(/…/g)).toHaveLength(2);
    unmount();
    const second = render(<Pagination page={2} totalPages={3} />);
    expect(second.container.textContent).not.toContain("…");
  });
});
