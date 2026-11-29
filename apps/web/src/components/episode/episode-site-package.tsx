"use client";

import { useId } from "react";

import { TimestampLink } from "./timestamp-link";
import { toParagraphs } from "@/lib/paragraphs";
import { cn } from "@/lib/utils";

import type { EpisodeSitePackage as SitePackage } from "@/types";

export interface EpisodeSitePackageProps {
  /** Pacote Revisado do episódio (story 33.6); sem ele, nada é mostrado */
  sitePackage?: SitePackage;
  /** ID do vídeo, para o analytics do link de minuto */
  episodeId: string;
  className?: string;
}

/**
 * Story 33.6: seção "Sobre este episódio", com o resumo e, abaixo dele,
 * "Pontos principais". O minuto de cada ponto leva o player ao ponto, como
 * nos capítulos. Texto no fluxo do HTML, sem bloco oculto.
 */
export function EpisodeSitePackage({ sitePackage, episodeId, className }: EpisodeSitePackageProps) {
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
          <ul className="space-y-2" aria-labelledby={keyPointsHeadingId}>
            {sitePackage.keyPoints.map((point, index) => (
              <li key={`${point.time}-${index}`} className="flex items-baseline gap-3">
                <TimestampLink seconds={point.time} episodeId={episodeId} source="key_points" />
                <span className="flex-1 text-muted-foreground">{point.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
