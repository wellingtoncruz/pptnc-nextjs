import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

import { EpisodeSitePackage } from "./episode-site-package";

const sitePackage = {
  summary: "Primeira frase do resumo.\n\nSegundo parágrafo do resumo.",
  keyPoints: [
    "Primeiro ponto principal",
    "Segundo ponto principal",
    "Terceiro ponto principal",
  ],
  guestsText: "Texto dos convidados",
};

describe("EpisodeSitePackage (story 33.6)", () => {
  it("sem pacote não renderiza nada", () => {
    const { container } = render(<EpisodeSitePackage />);
    expect(container.firstChild).toBeNull();
  });

  it("mostra a seção Sobre este episódio com o resumo em parágrafos", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} />);
    const section = screen.getByRole("region", { name: "Sobre este episódio" });
    expect(screen.getByRole("heading", { level: 2, name: "Sobre este episódio" })).toBeInTheDocument();
    const paragraphs = section.querySelectorAll("p");
    expect(Array.from(paragraphs).map((p) => p.textContent)).toEqual([
      "Primeira frase do resumo.",
      "Segundo parágrafo do resumo.",
    ]);
  });

  it("Pontos principais abaixo do resumo, em bullets só com o texto (30/11/2026)", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} />);
    expect(screen.getByRole("heading", { level: 3, name: "Pontos principais" })).toBeInTheDocument();
    const list = screen.getByRole("list", { name: "Pontos principais" });
    expect(list).toHaveClass("list-disc");
    const items = list.querySelectorAll("li");
    expect(Array.from(items).map((li) => li.textContent)).toEqual([
      "Primeiro ponto principal",
      "Segundo ponto principal",
      "Terceiro ponto principal",
    ]);
  });

  it("os pontos não têm minuto nem link de tempo", () => {
    render(<EpisodeSitePackage sitePackage={sitePackage} />);
    const list = screen.getByRole("list", { name: "Pontos principais" });
    expect(list.querySelector("button, a")).toBeNull();
    expect(list.textContent).not.toMatch(/\d+:\d{2}/);
  });

  it("o texto está no HTML do servidor", () => {
    const html = renderToString(<EpisodeSitePackage sitePackage={sitePackage} />);
    expect(html).toContain("Primeira frase do resumo.");
    expect(html).toContain("Terceiro ponto principal");
    expect(html).not.toMatch(/\shidden(=|\s|>)/);
    expect(html).not.toContain('aria-hidden="true"');
  });

  it("sem pontos não mostra o título Pontos principais", () => {
    render(<EpisodeSitePackage sitePackage={{ ...sitePackage, keyPoints: [] }} />);
    expect(screen.queryByText("Pontos principais")).toBeNull();
  });
});
