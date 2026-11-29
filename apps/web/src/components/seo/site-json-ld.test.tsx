import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";

import { SiteJsonLd } from "./site-json-ld";
import { EpisodeJsonLd } from "./episode-json-ld";
import { EXTERNAL_LINKS, SITE_CONFIG } from "@/lib/constants";

import type { Episode } from "@/types";

const BASE = "https://pptnaocompila.com.br";

function readJsonLd(container: HTMLElement) {
  const scripts = container.querySelectorAll('script[type="application/ld+json"]');
  expect(scripts).toHaveLength(1);
  return JSON.parse(scripts[0].innerHTML);
}

function graphNode(data: { "@graph": Array<Record<string, unknown>> }, type: string) {
  const nodes = data["@graph"].filter((n) => n["@type"] === type);
  expect(nodes).toHaveLength(1);
  return nodes[0];
}

describe("SiteJsonLd (story 33.27)", () => {
  it("um bloco JSON-LD válido com WebSite, Organization e PodcastSeries", () => {
    const { container } = render(<SiteJsonLd baseUrl={BASE} />);
    const data = readJsonLd(container);

    expect(data["@context"]).toBe("https://schema.org");
    expect(data["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual([
      "WebSite",
      "Organization",
      "PodcastSeries",
    ]);
  });

  it("WebSite com nome, descrição e URL de SITE_CONFIG", () => {
    const { container } = render(<SiteJsonLd baseUrl={BASE} />);
    const site = graphNode(readJsonLd(container), "WebSite");

    expect(site).toMatchObject({
      "@id": `${BASE}/#website`,
      name: SITE_CONFIG.name,
      description: SITE_CONFIG.description,
      url: BASE,
      publisher: { "@id": `${BASE}/#organization` },
    });
  });

  it("Organization com logo na imagem padrão e sameAs de EXTERNAL_LINKS", () => {
    const { container } = render(<SiteJsonLd baseUrl={BASE} />);
    const org = graphNode(readJsonLd(container), "Organization");

    expect(org).toMatchObject({
      "@id": `${BASE}/#organization`,
      name: SITE_CONFIG.name,
      url: BASE,
      logo: `${BASE}/og-image.png`,
    });
    expect(org.sameAs).toEqual([
      EXTERNAL_LINKS.youtube,
      EXTERNAL_LINKS.spotify,
      EXTERNAL_LINKS.applePodcasts,
      EXTERNAL_LINKS.instagram,
      EXTERNAL_LINKS.linkedin,
    ]);
  });

  it("PodcastSeries com image na imagem padrão e webFeed em /feed.xml", () => {
    const { container } = render(<SiteJsonLd baseUrl={BASE} />);
    const series = graphNode(readJsonLd(container), "PodcastSeries");

    expect(series).toMatchObject({
      "@id": `${BASE}/#podcast`,
      name: SITE_CONFIG.name,
      url: BASE,
      image: `${BASE}/og-image.png`,
      webFeed: `${BASE}/feed.xml`,
    });
  });

  it("PodcastSeries é a mesma série do partOfSeries do episódio (nome, URL, sameAs)", () => {
    const { container } = render(<SiteJsonLd baseUrl={BASE} />);
    const series = graphNode(readJsonLd(container), "PodcastSeries");

    const episode = {
      id: "x",
      slug: "x",
      title: "X",
      description: "",
      publishedAt: new Date("2026-01-01T00:00:00Z"),
      duration: 60,
      youtubeId: "x",
      position: 1,
    } as unknown as Episode;
    const { container: epContainer } = render(<EpisodeJsonLd episode={episode} baseUrl={BASE} />);
    const partOfSeries = readJsonLd(epContainer).partOfSeries;

    expect(series.name).toBe(partOfSeries.name);
    expect(series.url).toBe(partOfSeries.url);
    expect(series.sameAs).toEqual(partOfSeries.sameAs);
  });
});
