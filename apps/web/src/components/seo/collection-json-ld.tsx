import { SITE_CONFIG } from "@/lib/constants";

import { websiteId } from "./site-json-ld";

export interface CollectionJsonLdProps {
  baseUrl: string;
  /** Caminho da página, começando por `/` (ex.: `/episodios/pagina/2`). */
  path: string;
  name: string;
  description: string;
}

/**
 * Dados estruturados da listagem e das páginas numeradas (Story 33.27):
 * `CollectionPage` ligada ao `WebSite` da home.
 *
 * @see https://schema.org/CollectionPage
 */
export function CollectionJsonLd({ baseUrl, path, name, description }: CollectionJsonLdProps) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name,
    description,
    url: `${baseUrl}${path}`,
    inLanguage: "pt-BR",
    isPartOf: {
      "@type": "WebSite",
      "@id": websiteId(baseUrl),
      name: SITE_CONFIG.name,
      url: baseUrl,
    },
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  );
}
