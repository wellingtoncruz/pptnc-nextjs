"use client";

import { useId } from "react";

import { toParagraphs } from "@/lib/paragraphs";
import { cn } from "@/lib/utils";

import type { EpisodeSitePackage as SitePackage } from "@/types";

export interface EpisodeSitePackageProps {
  /** Pacote Revisado do episódio (story 33.6); sem ele, nada é mostrado */
  sitePackage?: SitePackage;
  className?: string;
}

/**
 * Story 33.6: seção "Sobre este episódio", com o resumo e, abaixo dele,
 * "Pontos principais" em bullets de texto puro, sem minuto (decisão de
 * 30/11/2026: o minuto confundia com os capítulos). Texto no fluxo do HTML,
 * sem bloco oculto.
 */
export function EpisodeSitePackage({ sitePackage, className }: EpisodeSitePackageProps) {
  const headingId = useId();
  const keyPointsHeadingId = useId();

  if (!sitePackage) {
    return null;
  }

  const paragraphs = toParagraphs(sitePackage.summary);

  return (
    <section className={cn("space-y-4", className)} aria-labelledby={headingId}>
      <h2 id={headingId} className="text-xl font-semibold">
        Sobre este episódio
      </h2>
      <div className="space-y-3 text-muted-foreground">
        {paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        ))}
      </div>

      {sitePackage.keyPoints.length > 0 && (
        <div className="space-y-3">
          <h3 id={keyPointsHeadingId} className="text-lg font-semibold">
            Pontos principais
          </h3>
          <ul
            className="list-disc space-y-2 pl-5 text-muted-foreground marker:text-primary"
            aria-labelledby={keyPointsHeadingId}
          >
            {sitePackage.keyPoints.map((point, index) => (
              <li key={index}>{point}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
