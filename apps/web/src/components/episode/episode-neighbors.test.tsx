import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

import { EpisodeNeighbors } from "./episode-neighbors";

const previous = { slug: "ep-antigo", title: "Episódio antigo" };
const next = { slug: "ep-novo", title: "Episódio novo" };

describe("EpisodeNeighbors (story 33.9)", () => {
  it("episódio do meio: os dois links, com o rótulo e o título de cada vizinho", () => {
    render(<EpisodeNeighbors previous={previous} next={next} />);

    const prevLink = screen.getByRole("link", { name: /episódio anterior/i });
    expect(prevLink).toHaveAttribute("href", "/episodios/ep-antigo");
    expect(prevLink).toHaveTextContent("Episódio antigo");
    expect(prevLink).toHaveAttribute("rel", "prev");

    const nextLink = screen.getByRole("link", { name: /próximo episódio/i });
    expect(nextLink).toHaveAttribute("href", "/episodios/ep-novo");
    expect(nextLink).toHaveTextContent("Episódio novo");
    expect(nextLink).toHaveAttribute("rel", "next");
  });

  it("as setas ficam fora do nome acessível", () => {
    render(<EpisodeNeighbors previous={previous} next={next} />);
    expect(
      screen.getByRole("link", { name: /^Episódio anterior\s*Episódio antigo$/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /^Próximo episódio\s*Episódio novo$/ })
    ).toBeInTheDocument();
  });

  it("anterior vem antes do próximo (esquerda e direita)", () => {
    render(<EpisodeNeighbors previous={previous} next={next} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/episodios/ep-antigo",
      "/episodios/ep-novo",
    ]);
  });

  it("episódio mais novo: só o anterior", () => {
    render(<EpisodeNeighbors previous={previous} next={null} />);
    expect(screen.getByRole("link", { name: /episódio anterior/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /próximo episódio/i })).toBeNull();
  });

  it("episódio mais antigo: só o próximo, na coluna da direita", () => {
    render(<EpisodeNeighbors previous={null} next={next} />);
    expect(screen.queryByRole("link", { name: /episódio anterior/i })).toBeNull();
    const nextLink = screen.getByRole("link", { name: /próximo episódio/i });
    expect(nextLink.className).toContain("sm:col-start-2");
  });

  it("sem vizinhos não renderiza nada", () => {
    const { container } = render(<EpisodeNeighbors />);
    expect(container).toBeEmptyDOMElement();
  });

  it("sem miniatura", () => {
    render(<EpisodeNeighbors previous={previous} next={next} />);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("os links estão no HTML do servidor", () => {
    const html = renderToString(<EpisodeNeighbors previous={previous} next={next} />);
    expect(html).toContain('href="/episodios/ep-antigo"');
    expect(html).toContain('href="/episodios/ep-novo"');
  });
});
