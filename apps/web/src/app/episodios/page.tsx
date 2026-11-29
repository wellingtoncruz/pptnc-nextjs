import { EpisodeListPage, loadEpisodeList } from "@/components/episode/episode-list-page";
import { CollectionJsonLd } from "@/components/seo";
import { DEFAULT_SOCIAL_IMAGE } from "@/lib/constants";

import type { Metadata } from "next";

const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";

const TITLE = "Todos os Episódios do Podcast de Tecnologia";
const DESCRIPTION =
  "Explore +200 episódios do podcast de tecnologia PPT Não Compila. Entrevistas com especialistas sobre IA, cloud, carreira tech e transformação digital.";

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  title: TITLE,
  description: DESCRIPTION,
  alternates: {
    canonical: `${baseUrl}/episodios`,
  },
  openGraph: {
    title: "Episódios | PPT Não Compila - Podcast de Tecnologia",
    description: DESCRIPTION,
    url: "/episodios",
    images: [DEFAULT_SOCIAL_IMAGE],
  },
  twitter: {
    title: "Episódios | PPT Não Compila - Podcast de Tecnologia",
    description: DESCRIPTION,
    images: [DEFAULT_SOCIAL_IMAGE.url],
  },
};

// SSG with ISR - revalidate every hour
export const revalidate = 3600;

/** O build falha se a listagem deixar de ser estática. */
export const dynamic = "error";

// `?page=N` responde 301 para /episodios/pagina/N e `?topic=` para
// /temas/{slug}, ambos no middleware.
export default async function EpisodesPage() {
  const data = await loadEpisodeList(1);
  return (
    <>
      {/* Story 33.27: CollectionPage ligada ao WebSite */}
      <CollectionJsonLd baseUrl={baseUrl} path="/episodios" name={TITLE} description={DESCRIPTION} />
      <EpisodeListPage {...data} />
    </>
  );
}
