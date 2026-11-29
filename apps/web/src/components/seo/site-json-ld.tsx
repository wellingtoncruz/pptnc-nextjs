import { DEFAULT_SOCIAL_IMAGE, EXTERNAL_LINKS, SITE_CONFIG } from "@/lib/constants";

export interface SiteJsonLdProps {
  baseUrl: string;
}

/** `@id` do `WebSite`, referenciado pelas páginas de coleção. */
export function websiteId(baseUrl: string): string {
  return `${baseUrl}/#website`;
}

function organizationId(baseUrl: string): string {
  return `${baseUrl}/#organization`;
}

/**
 * Dados estruturados do site, na home (Story 33.27): `WebSite`, `Organization`
 * e `PodcastSeries`. A `PodcastSeries` descreve a mesma série do
 * `partOfSeries` do episódio: mesmo nome, mesma URL, mesmos `sameAs`.
 *
 * @see https://schema.org/WebSite
 * @see https://schema.org/Organization
 * @see https://schema.org/PodcastSeries
 */
export function SiteJsonLd({ baseUrl }: SiteJsonLdProps) {
  const imageUrl = `${baseUrl}${DEFAULT_SOCIAL_IMAGE.url}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": websiteId(baseUrl),
        name: SITE_CONFIG.name,
        alternateName: SITE_CONFIG.shortName,
        description: SITE_CONFIG.description,
        url: baseUrl,
        inLanguage: "pt-BR",
        publisher: { "@id": organizationId(baseUrl) },
      },
      {
        "@type": "Organization",
        "@id": organizationId(baseUrl),
        name: SITE_CONFIG.name,
        alternateName: SITE_CONFIG.shortName,
        url: baseUrl,
        logo: imageUrl,
        sameAs: [
          EXTERNAL_LINKS.youtube,
          EXTERNAL_LINKS.spotify,
          EXTERNAL_LINKS.applePodcasts,
          EXTERNAL_LINKS.instagram,
          EXTERNAL_LINKS.linkedin,
        ],
      },
      {
        "@type": "PodcastSeries",
        "@id": `${baseUrl}/#podcast`,
        name: SITE_CONFIG.name,
        description: SITE_CONFIG.description,
        url: baseUrl,
        image: imageUrl,
        webFeed: `${baseUrl}/feed.xml`,
        inLanguage: "pt-BR",
        publisher: { "@id": organizationId(baseUrl) },
        sameAs: [
          EXTERNAL_LINKS.spotify,
          EXTERNAL_LINKS.applePodcasts,
          EXTERNAL_LINKS.youtube,
        ],
      },
    ],
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
    />
  );
}
