import Link from "next/link";

import { cn } from "@/lib/utils";
import type { Episode } from "@/types";

/** O que o bloco precisa de cada vizinho: endereço e título (sem miniatura). */
export type EpisodeNeighbor = Pick<Episode, "slug" | "title">;

export interface EpisodeNeighborsProps {
  /** Data mostrada anterior, na ordem da listagem (33.31); ausente no mais antigo */
  previous?: EpisodeNeighbor | null;
  /** Data mostrada posterior, na ordem da listagem (33.31); ausente no mais novo */
  next?: EpisodeNeighbor | null;
  className?: string;
}

/**
 * Story 33.9: links para o episódio anterior e o próximo, na ordem da
 * listagem (data mostrada, story 33.31). Dois blocos lado a lado ("← Episódio anterior" à esquerda,
 * "Próximo episódio →" à direita), com o rótulo e o título do vizinho, sem
 * miniatura; no celular, um embaixo do outro. Links `<a href>` no HTML.
 */
export function EpisodeNeighbors({ previous, next, className }: EpisodeNeighborsProps) {
  if (!previous && !next) {
    return null;
  }

  return (
    <nav
      aria-label="Episódio anterior e próximo"
      className={cn("grid gap-4 sm:grid-cols-2", className)}
    >
      {previous && (
        <Link
          href={`/episodios/${previous.slug}`}
          rel="prev"
          className="block rounded-lg border border-border p-4 transition-colors hover:border-primary/60 hover:bg-muted/40"
        >
          <span className="mb-1 block text-sm text-muted-foreground">
            <span aria-hidden="true">← </span>Episódio anterior
          </span>
          <span className="block font-medium">{previous.title}</span>
        </Link>
      )}
      {next && (
        <Link
          href={`/episodios/${next.slug}`}
          rel="next"
          className="block rounded-lg border border-border p-4 text-right transition-colors hover:border-primary/60 hover:bg-muted/40 sm:col-start-2"
        >
          <span className="mb-1 block text-sm text-muted-foreground">
            Próximo episódio<span aria-hidden="true"> →</span>
          </span>
          <span className="block font-medium">{next.title}</span>
        </Link>
      )}
    </nav>
  );
}
