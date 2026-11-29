"use client";

import { FileText, List, MessageSquareText } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  parseSrt,
  groupSegmentsIntoParagraphsWithTimestamps,
} from "@/lib/transcript";
import { useMemo, useSyncExternalStore } from "react";
import { TimestampLink } from "./timestamp-link";
import { ChapterShareButton } from "./chapter-share-button";

import type { Chapter } from "@/types";

/**
 * Atributo que liga a recolha das abas (regra em `app/globals.css`).
 * Só o script em linha (na leitura do HTML) ou o React no navegador o colocam:
 * no HTML pré-gerado os três painéis ficam visíveis, um abaixo do outro.
 */
export const TABS_READY_ATTRIBUTE = "data-tabs-ready";

// Roda durante a leitura do HTML, antes dos painéis e antes da primeira pintura.
const COLLAPSE_TABS_SCRIPT = `(function(){var s=document.currentScript;var c=s&&s.closest("[data-content-tabs]");if(c)c.setAttribute("${TABS_READY_ATTRIBUTE}","")})();`;

const subscribeToNothing = () => () => {};
const getClientSnapshot = () => true;
// No servidor e na hidratação: falso, para o HTML sair sem o atributo.
const getServerSnapshot = () => false;

export interface ContentTabsProps {
  /** Episode description */
  description?: string;
  /** SRT formatted transcript content */
  transcriptSrt?: string;
  /** Chapters/segments for the episode */
  chapters?: Chapter[];
  /** Episode ID for analytics tracking */
  episodeId?: string;
  /** Episode title for share text */
  episodeTitle?: string;
  /** Full episode URL for building share links */
  episodeUrl?: string;
  /** Initial tab to show (from deep link) */
  initialTab?: "descricao" | "capitulos" | "transcricao";
  /** Timestamp to highlight (from deep link) */
  highlightedTimestamp?: number;
  /** Additional CSS classes */
  className?: string;
}

/**
 * ContentTabs component for organizing description and transcript in tabs
 * Both contents are rendered in the initial HTML for SEO (no lazy loading)
 * Timestamps in transcript are clickable and sync with video player
 */
export function ContentTabs({
  description,
  transcriptSrt,
  chapters = [],
  episodeId,
  episodeTitle,
  episodeUrl,
  initialTab,
  highlightedTimestamp,
  className,
}: ContentTabsProps) {
  // Falso no servidor e na hidratação; verdadeiro depois dela e em toda montagem no navegador
  // (a remontagem pelo `?tab=` não passa pelo script em linha).
  const isClient = useSyncExternalStore(subscribeToNothing, getClientSnapshot, getServerSnapshot);

  const transcriptParagraphs = useMemo(() => {
    if (!transcriptSrt) return [];
    const segments = parseSrt(transcriptSrt);
    return groupSegmentsIntoParagraphsWithTimestamps(segments);
  }, [transcriptSrt]);

  const hasDescription = Boolean(description);
  const hasChapters = chapters.length > 0;
  const hasTranscript = transcriptParagraphs.length > 0;

  // Don't render if no content
  if (!hasDescription && !hasChapters && !hasTranscript) {
    return null;
  }

  // Determine default tab based on initialTab prop or available content
  const getDefaultTab = () => {
    // If initialTab is provided and valid, use it
    if (initialTab) {
      if (initialTab === "descricao" && hasDescription) return "descricao";
      if (initialTab === "capitulos" && hasChapters) return "capitulos";
      if (initialTab === "transcricao" && hasTranscript) return "transcricao";
    }
    // Fallback to first available tab
    return hasDescription ? "descricao" : hasChapters ? "capitulos" : "transcricao";
  };
  const defaultTab = getDefaultTab();

  return (
    <section
      className={cn("space-y-4", className)}
      aria-label="Conteúdo do episódio"
      data-content-tabs=""
      {...(isClient ? { [TABS_READY_ATTRIBUTE]: "" } : {})}
      // o script em linha marca o contêiner antes da hidratação
      suppressHydrationWarning
    >
      <h2 className="text-lg font-semibold text-primary">
        Explore o episódio
      </h2>
      <Tabs defaultValue={defaultTab} className="w-full">
        <TabsList className="h-auto gap-1 bg-primary/10 p-1.5 border border-primary/20">
          {hasDescription && (
            <TabsTrigger
              value="descricao"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
            >
              <FileText className="mr-1.5 h-4 w-4" />
              Descrição
            </TabsTrigger>
          )}
          {hasChapters && (
            <TabsTrigger
              value="capitulos"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
            >
              <List className="mr-1.5 h-4 w-4" />
              Capítulos
            </TabsTrigger>
          )}
          {hasTranscript && (
            <TabsTrigger
              value="transcricao"
              className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
            >
              <MessageSquareText className="mr-1.5 h-4 w-4" />
              Transcrição
            </TabsTrigger>
          )}
        </TabsList>

        {/* Recolhe as abas durante a leitura do HTML; sem script, os três textos ficam visíveis.
            Só existe no HTML do servidor: no navegador o React já marca o contêiner. */}
        {!isClient && (
          <script dangerouslySetInnerHTML={{ __html: COLLAPSE_TABS_SCRIPT }} />
        )}

        {/* Description Tab - forceMount mantém o texto no HTML; a recolha é do CSS com o contêiner marcado */}
        {hasDescription && (
          <TabsContent
            value="descricao"
            className="mt-4"
            forceMount
          >
            <h2 data-tab-heading="" className="mb-2 text-lg font-semibold text-primary">
              Descrição
            </h2>
            <div className="rounded-md border p-4 md:max-h-[500px] md:overflow-y-auto">
              <p className="whitespace-pre-line text-lg leading-relaxed text-muted-foreground">
                {description}
              </p>
            </div>
          </TabsContent>
        )}

        {/* Chapters Tab - forceMount mantém o texto no HTML */}
        {hasChapters && (
          <TabsContent
            value="capitulos"
            className="mt-4"
            forceMount
          >
            <h2 data-tab-heading="" className="mb-2 text-lg font-semibold text-primary">
              Capítulos
            </h2>
            <div className="rounded-md border p-4 md:max-h-[500px] md:overflow-y-auto">
              <ul className="space-y-3">
                {chapters.map((chapter, idx) => {
                  const isHighlighted = highlightedTimestamp !== undefined &&
                    Math.floor(highlightedTimestamp) === Math.floor(chapter.startTime);
                  return (
                    <li
                      key={`${chapter.startTime}-${idx}`}
                      data-chapter-time={chapter.startTime}
                      className={cn(
                        "flex items-center gap-3 border-b pb-3 last:border-0 last:pb-0",
                        isHighlighted && "bg-orange-50 dark:bg-orange-950/20 rounded-md p-2 -m-2 ring-2 ring-orange-300 dark:ring-orange-700"
                      )}
                    >
                      <TimestampLink
                        seconds={chapter.startTime}
                        episodeId={episodeId}
                        source="chapters"
                      />
                      <span className="flex-1 text-lg text-muted-foreground">
                        {chapter.topic}
                      </span>
                      {episodeUrl && (
                        <ChapterShareButton
                          episodeUrl={episodeUrl}
                          startTime={chapter.startTime}
                          topic={chapter.topic}
                          episodeTitle={episodeTitle}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </TabsContent>
        )}

        {/* Transcript Tab - forceMount mantém o texto no HTML */}
        {hasTranscript && (
          <TabsContent
            value="transcricao"
            className="mt-4"
            forceMount
          >
            <h2 data-tab-heading="" className="mb-2 text-lg font-semibold text-primary">
              Transcrição
            </h2>
            {/* Desktop: scroll with max-height, Mobile: natural flow */}
            <div className="rounded-md border p-4 md:max-h-[500px] md:overflow-y-auto">
              <div className="space-y-4 text-lg leading-relaxed text-muted-foreground">
                {transcriptParagraphs.map((paragraph) => (
                  <p key={paragraph.startTime}>
                    <TimestampLink
                      seconds={paragraph.startTime}
                      episodeId={episodeId}
                      source="transcript"
                      className="mr-2"
                    />
                    {paragraph.text}
                  </p>
                ))}
              </div>
            </div>
          </TabsContent>
        )}
      </Tabs>
    </section>
  );
}
