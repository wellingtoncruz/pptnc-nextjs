import Link from "next/link";

import { Button } from "@/components/ui/button";

/** Página 1 em `/episodios`; página N em `/episodios/pagina/N`. */
export function episodesPageHref(page: number): string {
  return page <= 1 ? "/episodios" : `/episodios/pagina/${page}`;
}

/** Números que a barra mostra: a primeira, a última, a atual e as vizinhas. */
export function visiblePageNumbers(page: number, totalPages: number): number[] {
  const shown = new Set([1, totalPages, page - 1, page, page + 1]);
  return [...shown].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b);
}

interface PaginationProps {
  page: number;
  totalPages: number;
}

/**
 * Barra de paginação da listagem. O HTML traz o `<a href>` de todas as
 * páginas; as que a barra não mostra ficam ocultas só na tela (`sr-only`),
 * para que o rastreador alcance todas a partir de qualquer página.
 */
export function Pagination({ page, totalPages }: PaginationProps) {
  if (totalPages <= 1) {
    return null;
  }

  const visible = new Set(visiblePageNumbers(page, totalPages));
  const numbers = Array.from({ length: totalPages }, (_, i) => i + 1);

  return (
    <nav
      className="mt-8 flex flex-wrap items-center justify-center gap-2"
      aria-label="Paginação de episódios"
    >
      {page > 1 ? (
        <Button variant="outline" size="sm" asChild>
          <Link href={episodesPageHref(page - 1)}>Anterior</Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          Anterior
        </Button>
      )}

      {numbers.map((n) => {
        const isCurrent = n === page;
        if (!visible.has(n)) {
          return (
            <Link
              key={n}
              href={episodesPageHref(n)}
              className="sr-only"
              aria-label={`Página ${n}`}
              prefetch={false}
              tabIndex={-1}
            >
              {n}
            </Link>
          );
        }
        // Reticências antes de um número visível quando há páginas ocultas no meio.
        const gapBefore = n > 1 && !visible.has(n - 1);
        return (
          <span key={n} className="contents">
            {gapBefore && (
              <span aria-hidden="true" className="px-1 text-sm text-muted-foreground">
                …
              </span>
            )}
            <Button variant={isCurrent ? "default" : "outline"} size="sm" asChild>
              <Link
                href={episodesPageHref(n)}
                aria-label={`Página ${n}`}
                aria-current={isCurrent ? "page" : undefined}
              >
                {n}
              </Link>
            </Button>
          </span>
        );
      })}

      {page < totalPages ? (
        <Button variant="outline" size="sm" asChild>
          <Link href={episodesPageHref(page + 1)}>Próxima</Link>
        </Button>
      ) : (
        <Button variant="outline" size="sm" disabled>
          Próxima
        </Button>
      )}
    </nav>
  );
}
