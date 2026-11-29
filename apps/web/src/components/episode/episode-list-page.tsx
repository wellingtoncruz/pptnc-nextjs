import Link from "next/link";

import { Container } from "@/components/layout/container";
import { EpisodeCard } from "@/components/episode/episode-card";
import { Pagination } from "@/components/episode/pagination";
import { TopicFilter } from "@/components/episode/topic-filter";
import { Button } from "@/components/ui/button";
import {
  getEpisodes,
  getEpisodesCount,
  getTopicsWithEpisodes,
} from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";

import type { Episode } from "@/types";
import type { TopicWithEpisodes } from "@/lib/datastore/episodes";

export const EPISODES_PER_PAGE = 12;

export function totalPagesFor(totalCount: number): number {
  return Math.ceil(totalCount / EPISODES_PER_PAGE) || 1;
}

/**
 * Número da página a partir do segmento. Só inteiros a partir de 2 sem zero à
 * esquerda; a página 1 é `/episodios` (o middleware redireciona
 * `/episodios/pagina/1`). Qualquer outro valor responde 404.
 */
export function parsePageParam(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 2 ? n : null;
}

export interface EpisodeListData {
  page: number;
  episodes: Episode[];
  totalCount: number;
  totalPages: number;
  topics: string[];
}

/**
 * Dados de uma página da listagem. Falha de leitura propaga e a geração é
 * interrompida, nunca uma listagem vazia.
 */
export async function loadEpisodeList(page: number): Promise<EpisodeListData> {
  const offset = (page - 1) * EPISODES_PER_PAGE;
  const [episodes, totalCount, topicsWithEpisodes]: [Episode[], number, TopicWithEpisodes[]] =
    await withTimeout(
      Promise.all([
        getEpisodes({ limit: EPISODES_PER_PAGE, offset }),
        getEpisodesCount(),
        getTopicsWithEpisodes(),
      ]),
      PAGE_DATA_TIMEOUT_MS,
      page === 1 ? "episodios" : `episodios pagina ${page}`
    );

  return {
    page,
    episodes,
    totalCount,
    totalPages: totalPagesFor(totalCount),
    // Chips só dos temas com episódio público (cada um tem página própria).
    topics: topicsWithEpisodes.map((topic) => topic.name),
  };
}

/** Conteúdo comum a `/episodios` e a `/episodios/pagina/N`. */
export function EpisodeListPage({ page, episodes, totalCount, totalPages, topics }: EpisodeListData) {
  const offset = (page - 1) * EPISODES_PER_PAGE;

  return (
    <Container className="py-8 lg:py-12">
      <header>
        <h1 className="text-3xl font-bold text-primary">Episódios</h1>
        <p className="mt-2 text-muted-foreground">
          Explore todos os episódios do PPT Não Compila
        </p>
      </header>

      {topics.length > 0 && (
        <section className="mt-6" aria-label="Filtros">
          <TopicFilter topics={topics} />
        </section>
      )}

      {totalCount > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Mostrando {Math.min(offset + 1, totalCount)}-
          {Math.min(offset + EPISODES_PER_PAGE, totalCount)} de {totalCount}{" "}
          episódios
        </p>
      )}

      {episodes.length > 0 ? (
        <>
          <section className="mt-6" aria-labelledby="episodes-list-title">
            <h2 id="episodes-list-title" className="sr-only">
              Lista de episódios
            </h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {episodes.map((episode) => (
                <article key={episode.id}>
                  <EpisodeCard episode={episode} variant="compact" />
                </article>
              ))}
            </div>
          </section>

          <Pagination page={page} totalPages={totalPages} />
        </>
      ) : (
        <EmptyState />
      )}
    </Container>
  );
}

function EmptyState() {
  return (
    <section className="mt-12 rounded-lg border border-dashed p-8 text-center">
      <span className="text-4xl">🎙️</span>
      <h2 className="mt-4 text-xl font-semibold">Nenhum episódio ainda</h2>
      <p className="mt-2 text-muted-foreground">
        Os episódios aparecerão aqui quando estiverem disponíveis.
      </p>
      <Button asChild className="mt-6">
        <Link href="/">Voltar para Home</Link>
      </Button>
    </section>
  );
}
