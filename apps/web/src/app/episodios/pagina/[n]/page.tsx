import { notFound } from "next/navigation";

import {
  EpisodeListPage,
  loadEpisodeList,
  parsePageParam,
  totalPagesFor,
} from "@/components/episode/episode-list-page";
import { CollectionJsonLd } from "@/components/seo";
import { DEFAULT_SOCIAL_IMAGE } from "@/lib/constants";
import { getEpisodesCount } from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";

import type { Metadata } from "next";

interface NumberedPageProps {
  params: Promise<{ n: string }>;
}

async function loadTotalPages(label: string): Promise<number> {
  const count = await withTimeout(getEpisodesCount(), PAGE_DATA_TIMEOUT_MS, label);
  return totalPagesFor(count);
}

/** Páginas 2 até a última. Página nova (mais episódios) é gerada sob demanda. */
export async function generateStaticParams(): Promise<{ n: string }[]> {
  const totalPages = await loadTotalPages("episodios-pagina-params");
  return Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => ({ n: String(i + 2) }));
}

export const revalidate = 3600;

/** O build falha se a rota deixar de ser estática. */
export const dynamic = "error";

const DESCRIPTION =
  "Explore +200 episódios do podcast de tecnologia PPT Não Compila. Entrevistas com especialistas sobre IA, cloud, carreira tech e transformação digital.";

function getBaseUrl(): string {
  return process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";
}

/** Título e descrição da página N, os mesmos no metadata e no JSON-LD. */
function pageText(page: number, totalPages: number): { title: string; description: string } {
  return {
    title: `Todos os Episódios do Podcast de Tecnologia - Página ${page}`,
    description: `${DESCRIPTION} Página ${page} de ${totalPages}.`,
  };
}

export async function generateMetadata({ params }: NumberedPageProps): Promise<Metadata> {
  const { n } = await params;
  const page = parsePageParam(n);
  if (page === null) {
    return { title: "Página não encontrada" };
  }
  const totalPages = await loadTotalPages(`episodios-pagina-metadata ${page}`);
  if (page > totalPages) {
    return { title: "Página não encontrada" };
  }

  const baseUrl = getBaseUrl();
  const { title, description } = pageText(page, totalPages);
  const socialTitle = `Episódios - Página ${page} | PPT Não Compila - Podcast de Tecnologia`;

  return {
    robots: { index: true, follow: true },
    title,
    description,
    alternates: {
      canonical: `${baseUrl}/episodios/pagina/${page}`,
    },
    openGraph: {
      title: socialTitle,
      description,
      url: `/episodios/pagina/${page}`,
      images: [DEFAULT_SOCIAL_IMAGE],
    },
    twitter: {
      title: socialTitle,
      description,
      images: [DEFAULT_SOCIAL_IMAGE.url],
    },
  };
}

export default async function NumberedEpisodesPage({ params }: NumberedPageProps) {
  const { n } = await params;
  const page = parsePageParam(n);
  if (page === null) {
    notFound();
  }

  const data = await loadEpisodeList(page);
  if (page > data.totalPages) {
    notFound();
  }

  const { title, description } = pageText(page, data.totalPages);
  return (
    <>
      {/* Story 33.27: CollectionPage ligada ao WebSite */}
      <CollectionJsonLd
        baseUrl={getBaseUrl()}
        path={`/episodios/pagina/${page}`}
        name={title}
        description={description}
      />
      <EpisodeListPage {...data} />
    </>
  );
}
