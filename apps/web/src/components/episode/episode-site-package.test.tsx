import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

const { seekTo, trackTimestampClick } = vi.hoisted(() => ({
  seekTo: vi.fn(),
  trackTimestampClick: vi.fn(),
}));
vi.mock("./youtube-context", () => ({
  useYouTubeOptional: () => ({ seekTo }),
}));
vi.mock("@/lib/analytics", () => ({ trackTimestampClick }));

import { EpisodeSitePackage } from "./episode-site-package";

const sitePackage = {
  summary: "Primeira frase do resumo.\n\nSegundo parágrafo do resumo.",
  keyPoints: [
    { time: 192, text: "Ponto aos três minutos" },
    { time: 700, text: "Ponto aos onze minutos" },
    { time: 1445, text: "Ponto aos vinte e quatro minutos" },
  ],
  guestsText: "Texto dos convidados",
};

describe("EpisodeSitePackage (story 33.6)", () => {
  beforeEach(() => {
    seekTo.mockReset();
    trackTimestampClick.mockReset();
  });

  it("sem pacote não renderiza nada", () => {
    const { container } = render(<EpisodeSitePackage episodeId="abc" />);
    expect(container.firstChild).toBeNull();
  });

  it("mostra a seção Sobre este episódio com o resumo em parágrafos", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} episodeId="abc" />);
    const section = screen.getByRole("region", { name: "Sobre este episódio" });
    expect(screen.getByRole("heading", { level: 2, name: "Sobre este episódio" })).toBeInTheDocument();
    const paragraphs = section.querySelectorAll("p");
    expect(Array.from(paragraphs).map((p) => p.textContent)).toEqual([
      "Primeira frase do resumo.",
      "Segundo parágrafo do resumo.",
    ]);
  });

  it("Pontos principais abaixo do resumo, cada um com o minuto", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} episodeId="abc" />);
    expect(screen.getByRole("heading", { level: 3, name: "Pontos principais" })).toBeInTheDocument();
    const items = screen.getByRole("list", { name: "Pontos principais" }).querySelectorAll("li");
    expect(Array.from(items).map((li) => li.textContent)).toEqual([
      "3:12Ponto aos três minutos",
      "11:40Ponto aos onze minutos",
      "24:05Ponto aos vinte e quatro minutos",
    ]);
  });

  it("o minuto leva o player ao ponto, como nos capítulos", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} episodeId="abc" />);
    fireEvent.click(screen.getByRole("button", { name: "Ir para 11:40 no vídeo" }));
    expect(seekTo).toHaveBeenCalledWith(700);
    expect(trackTimestampClick).toHaveBeenCalledWith("abc", 700, "key_points");
  });

  it("o texto está no HTML do servidor", () => {
    const html = renderToString(<EpisodeSitePackage sitePackage={sitePackage} episodeId="abc" />);
    expect(html).toContain("Primeira frase do resumo.");
    expect(html).toContain("Ponto aos vinte e quatro minutos");
    expect(html).not.toMatch(/\shidden(=|\s|>)/);
    expect(html).not.toContain('aria-hidden="true"');
  });

  it("sem pontos não mostra o título Pontos principais", () => {
    render(<EpisodeSitePackage sitePackage={{ ...sitePackage, keyPoints: [] }} episodeId="abc" />);
    expect(screen.queryByText("Pontos principais")).toBeNull();
  });
});
