import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";

import { CollectionJsonLd } from "./collection-json-ld";
import { SiteJsonLd } from "./site-json-ld";

const BASE = "https://pptnaocompila.com.br";

function readJsonLd(container: HTMLElement) {
  const scripts = container.querySelectorAll('script[type="application/ld+json"]');
  expect(scripts).toHaveLength(1);
  return JSON.parse(scripts[0].innerHTML);
}

describe("CollectionJsonLd (story 33.27)", () => {
  it("CollectionPage com nome, descrição e URL absoluta da página", () => {
    const { container } = render(
      <CollectionJsonLd baseUrl={BASE} path="/episodios/pagina/2" name="Página 2" description="Desc" />
    );
    const data = readJsonLd(container);

    expect(data).toMatchObject({
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Página 2",
      description: "Desc",
      url: `${BASE}/episodios/pagina/2`,
    });
  });

  it("isPartOf aponta para o @id do WebSite da home", () => {
    const { container } = render(
      <CollectionJsonLd baseUrl={BASE} path="/episodios" name="N" description="D" />
    );
    const { container: home } = render(<SiteJsonLd baseUrl={BASE} />);
    const website = readJsonLd(home)["@graph"].find((n: { "@type": string }) => n["@type"] === "WebSite");

    expect(readJsonLd(container).isPartOf).toMatchObject({
      "@type": "WebSite",
      "@id": website["@id"],
      url: BASE,
    });
  });
});
