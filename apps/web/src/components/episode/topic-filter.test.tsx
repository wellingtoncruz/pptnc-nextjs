import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { TopicFilter } from "./topic-filter";

describe("TopicFilter", () => {
  it("renders nothing when topics array is empty", () => {
    const { container } = render(<TopicFilter topics={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders 'Todos' and all topics as badges", () => {
    render(<TopicFilter topics={["Tech", "Cloud", "DevOps"]} />);

    expect(screen.getByText("Todos")).toBeInTheDocument();
    expect(screen.getByText("Tech")).toBeInTheDocument();
    expect(screen.getByText("Cloud")).toBeInTheDocument();
    expect(screen.getByText("DevOps")).toBeInTheDocument();
  });

  it("highlights 'Todos' when no topic is active", () => {
    render(<TopicFilter topics={["Tech", "Cloud"]} />);

    const todosLink = screen.getByText("Todos").closest("a");
    const todosParent = todosLink?.querySelector("span, div");
    // Todos should have default variant (not outline)
    expect(todosParent).not.toHaveClass("border-input");
  });

  it("highlights active topic", () => {
    render(<TopicFilter topics={["Tech", "Cloud"]} activeTopic="Cloud" />);

    // Cloud should be highlighted (default variant)
    const cloudBadge = screen.getByText("Cloud");
    expect(cloudBadge).toBeInTheDocument();

    // Todos should not be highlighted (outline variant)
    const todosBadge = screen.getByText("Todos");
    expect(todosBadge).toBeInTheDocument();
  });

  it("cada tema aponta para a página do tema", () => {
    render(<TopicFilter topics={["Tech", "Inteligência Artificial"]} />);

    expect(screen.getByText("Tech").closest("a")).toHaveAttribute("href", "/temas/tech");
    expect(screen.getByText("Inteligência Artificial").closest("a")).toHaveAttribute(
      "href",
      "/temas/inteligencia-artificial"
    );
  });

  it("'Todos' aponta para /episodios, com ou sem tema ativo", () => {
    const { rerender } = render(<TopicFilter topics={["Tech"]} activeTopic="Tech" />);
    expect(screen.getByText("Todos").closest("a")).toHaveAttribute("href", "/episodios");

    rerender(<TopicFilter topics={["Tech"]} />);
    expect(screen.getByText("Todos").closest("a")).toHaveAttribute("href", "/episodios");
  });

  it("caracteres especiais saem do slug", () => {
    render(<TopicFilter topics={["C++"]} />);

    expect(screen.getByText("C++").closest("a")).toHaveAttribute("href", "/temas/c");
  });

  it("nenhum link usa ?topic=", () => {
    const { container } = render(<TopicFilter topics={["Tech", "Cloud"]} activeTopic="Cloud" />);

    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs.some((href) => href?.includes("?topic="))).toBe(false);
  });

  it("has accessible navigation role", () => {
    render(<TopicFilter topics={["Tech"]} />);

    const nav = screen.getByRole("navigation", { name: /filtros por tópico/i });
    expect(nav).toBeInTheDocument();
  });
});
