import { EpisodeListPage, loadEpisodeList } from "@/components/episode/episode-list-page";

import type { Metadata } from "next";

const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  title: "Todos os Episódios do Podcast de Tecnologia",
  description:
    "Explore +200 episódios do podcast de tecnologia PPT Não Compila. Entrevistas com especialistas sobre IA, cloud, carreira tech e transformação digital.",
  alternates: {
    canonical: `${baseUrl}/episodios`,
  },
  openGraph: {
    title: "Episódios | PPT Não Compila - Podcast de Tecnologia",
    description:
      "Explore +200 episódios do podcast de tecnologia PPT Não Compila. Entrevistas com especialistas sobre IA, cloud, carreira tech e transformação digital.",
    url: "/episodios",
  },
  twitter: {
    title: "Episódios | PPT Não Compila - Podcast de Tecnologia",
    description:
      "Explore +200 episódios do podcast de tecnologia PPT Não Compila. Entrevistas com especialistas sobre IA, cloud, carreira tech e transformação digital.",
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
  return <EpisodeListPage {...data} />;
}
