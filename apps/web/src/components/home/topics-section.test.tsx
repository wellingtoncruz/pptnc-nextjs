import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";

import { TopicsSection } from "./topics-section";

const topics = [
  { name: "Carreira", slug: "carreira" },
  { name: "Gestão", slug: "gestao" },
  { name: "Inteligência Artificial", slug: "inteligencia-artificial" },
];

describe("TopicsSection (story 33.9)", () => {
  it("tem o título Temas como <h2>", () => {
    render(<TopicsSection topics={topics} />);
    expect(screen.getByRole("heading", { level: 2, name: "Temas" })).toBeInTheDocument();
  });

  it("um link por tema, para /temas/{slug}, na ordem recebida", () => {
    render(<TopicsSection topics={topics} />);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Carreira", "/temas/carreira"],
      ["Gestão", "/temas/gestao"],
      ["Inteligência Artificial", "/temas/inteligencia-artificial"],
    ]);
  });

  it("sem o chip Todos", () => {
    render(<TopicsSection topics={topics} />);
    expect(screen.queryByRole("link", { name: "Todos" })).toBeNull();
  });

  it("sem temas não renderiza nada", () => {
    const { container } = render(<TopicsSection topics={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("os links estão no HTML do servidor", () => {
    const html = renderToString(<TopicsSection topics={topics} />);
    expect(html).toContain('href="/temas/gestao"');
  });
});
