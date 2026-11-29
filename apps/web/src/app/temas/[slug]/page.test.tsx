import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";

vi.mock("@/lib/datastore/episodes", () => ({
  getTopicsWithEpisodes: vi.fn(),
  getEpisodesByTopic: vi.fn(),
}));

const mockNotFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
vi.mock("next/navigation", () => ({
  notFound: () => mockNotFound(),
}));

vi.mock("@/components/episode/episode-card", () => ({
  EpisodeCard: ({ episode, variant }: { episode: { slug: string; title: string }; variant: string }) => (
    <a data-testid="episode-card" data-variant={variant} href={`/episodios/${episode.slug}`}>
      {episode.title}
    </a>
  ),
}));

import { getEpisodesByTopic, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import TopicPage, { dynamic, generateMetadata, generateStaticParams, revalidate } from "./page";

import type { Episode } from "@/types";

const topics = [
  { name: "Gestão", slug: "gestao", count: 1, latestPublishedAt: new Date("2026-01-01") },
  {
    name: "Inteligência Artificial",
    slug: "inteligencia-artificial",
    count: 3,
    latestPublishedAt: new Date("2026-03-01"),
  },
];

const episode = (id: string, title: string) =>
  ({ id, slug: `ep-${id}`, title, topics: ["Inteligência Artificial"] }) as unknown as Episode;

const iaEpisodes = [episode("3", "Terceiro"), episode("2", "Segundo"), episode("1", "Primeiro")];

const props = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("app/temas/[slug]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue(topics);
    vi.mocked(getEpisodesByTopic).mockResolvedValue(iaEpisodes);
  });

  it("é pré-gerada com revalidate de 1 h e falha se virar dinâmica", () => {
    expect(revalidate).toBe(3600);
    expect(dynamic).toBe("error");
  });

  it("gera um slug por tema com episódio", async () => {
    await expect(generateStaticParams()).resolves.toEqual([
      { slug: "gestao" },
      { slug: "inteligencia-artificial" },
    ]);
  });

  it("propaga a falha de leitura na geração dos slugs", async () => {
    vi.mocked(getTopicsWithEpisodes).mockRejectedValue(new Error("firestore down"));
    await expect(generateStaticParams()).rejects.toThrow("firestore down");
  });

  it("propaga a colisão de slugs (a geração falha)", async () => {
    vi.mocked(getTopicsWithEpisodes).mockRejectedValue(
      new Error('Temas com o mesmo slug "gestao": "Gestao" e "Gestão"')
    );
    await expect(generateStaticParams()).rejects.toThrow('"Gestao" e "Gestão"');
  });

  it("título, description e canonical próprios", async () => {
    const metadata = await generateMetadata(props("inteligencia-artificial"));

    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(metadata.title).toBe("Episódios de Podcast sobre Inteligência Artificial");
    expect(metadata.description).toContain("3 episódios");
    expect(metadata.description).toContain("Inteligência Artificial");
    expect(metadata.alternates?.canonical).toBe(
      "https://pptnaocompila.com.br/temas/inteligencia-artificial"
    );
  });

  it("33.27: og:image e twitter:image na imagem padrão", async () => {
    const metadata = await generateMetadata(props("gestao"));
    expect(metadata.openGraph?.images).toEqual([
      { url: "/og-image.png", width: 1200, height: 630, alt: "Podcast PPT Não Compila" },
    ]);
    expect(metadata.twitter?.images).toEqual(["/og-image.png"]);
  });

  it("description no singular para um episódio", async () => {
    const metadata = await generateMetadata(props("gestao"));
    expect(metadata.description).toMatch(/^1 episódio do/);
  });

  it("metadata de slug desconhecido não lança", async () => {
    const metadata = await generateMetadata(props("xyz"));
    expect(metadata.title).toBe("Tema não encontrado");
    expect(metadata.robots).toBeUndefined();
  });

  it("h1 com o nome do tema, quantidade e todos os episódios na ordem recebida", async () => {
    render(await TopicPage(props("inteligencia-artificial")));

    expect(getEpisodesByTopic).toHaveBeenCalledWith("Inteligência Artificial");
    expect(screen.getByRole("heading", { level: 1, name: "Inteligência Artificial" })).toBeInTheDocument();
    expect(screen.getByText("3 episódios")).toBeInTheDocument();
    const cards = screen.getAllByTestId("episode-card");
    expect(cards.map((c) => c.textContent)).toEqual(["Terceiro", "Segundo", "Primeiro"]);
    expect(cards.every((c) => c.getAttribute("data-variant") === "compact")).toBe(true);
  });

  it("chips de tema com o tema atual destacado e 'Todos' para /episodios", async () => {
    render(await TopicPage(props("inteligencia-artificial")));

    const nav = screen.getByRole("navigation", { name: /filtros por tópico/i });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Todos", "/episodios"],
      ["Gestão", "/temas/gestao"],
      ["Inteligência Artificial", "/temas/inteligencia-artificial"],
    ]);
    // Badge ativo usa a variante default; os demais, outline.
    const active = within(nav).getByText("Inteligência Artificial");
    const todos = within(nav).getByText("Todos");
    const other = within(nav).getByText("Gestão");
    expect(active.className).not.toBe(other.className);
    expect(todos.className).toBe(other.className);
  });

  it("slug desconhecido responde 404", async () => {
    await expect(TopicPage(props("xyz"))).rejects.toThrow("NEXT_NOT_FOUND");
    expect(getEpisodesByTopic).not.toHaveBeenCalled();
  });

  it("propaga a falha de leitura dos episódios", async () => {
    vi.mocked(getEpisodesByTopic).mockRejectedValue(new Error("firestore down"));
    await expect(TopicPage(props("inteligencia-artificial"))).rejects.toThrow("firestore down");
  });
});

describe("app/temas/[slug] — story 33.6: introdução do tema", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEpisodesByTopic).mockResolvedValue(iaEpisodes);
  });

  it("introdução Revisada no topo: depois do nome e da quantidade, antes dos chips e da lista", async () => {
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue([
      topics[0],
      { ...topics[1], intro: "Primeiro parágrafo da introdução.\n\nSegundo parágrafo." },
    ]);

    const { container } = render(await TopicPage(props("inteligencia-artificial")));

    const first = screen.getByText("Primeiro parágrafo da introdução.");
    expect(screen.getByText("Segundo parágrafo.")).toBeInTheDocument();
    const html = container.innerHTML;
    const count = html.indexOf("3 episódios");
    const intro = html.indexOf("Primeiro parágrafo da introdução.");
    const filters = html.indexOf('aria-label="Filtros"');
    const list = html.indexOf('data-testid="episode-card"');
    expect(intro).toBeGreaterThan(count);
    expect(filters).toBeGreaterThan(intro);
    expect(list).toBeGreaterThan(filters);
    expect(first.closest("[hidden]")).toBeNull();
  });

  it("sem introdução Revisada, a página mostra só a lista, como antes", async () => {
    vi.mocked(getTopicsWithEpisodes).mockResolvedValue(topics);

    const { container } = render(await TopicPage(props("inteligencia-artificial")));

    expect(container.querySelector("[data-topic-intro]")).toBeNull();
  });
});
