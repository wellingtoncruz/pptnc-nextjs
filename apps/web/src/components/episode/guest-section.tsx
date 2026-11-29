"use client";

import { useId } from "react";

import { GuestCard } from "./guest-card";
import { toParagraphs } from "@/lib/paragraphs";
import { cn } from "@/lib/utils";

import type { Guest } from "@/types";

export interface GuestSectionProps {
  /** List of guests to display */
  guests: Guest[];
  /** Texto sobre os convidados do pacote Revisado (story 33.6), abaixo dos nomes */
  guestsText?: string;
  /** Additional CSS classes */
  className?: string;
}

/**
 * Section component that displays a list of episode guests
 * Returns null when no guests are provided (graceful degradation)
 */
export function GuestSection({ guests, guestsText, className }: GuestSectionProps) {
  // Generate unique ID to avoid duplicate IDs if multiple sections exist
  const headingId = useId();

  const hasGuests = Array.isArray(guests) && guests.length > 0;
  const textParagraphs = guestsText ? toParagraphs(guestsText) : [];

  // Sem convidados e sem texto revisado: nada a mostrar
  if (!hasGuests && textParagraphs.length === 0) {
    return null;
  }

  return (
    <section className={cn("space-y-4", className)} aria-labelledby={headingId}>
      <h2 id={headingId} className="text-xl font-semibold">
        Convidados
      </h2>
      {hasGuests && (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {guests.map((guest, index) => (
            <GuestCard key={`${guest.name}-${index}`} guest={guest} />
          ))}
        </div>
      )}
      {textParagraphs.length > 0 && (
        <div className="space-y-3 text-muted-foreground" data-guests-text="">
          {textParagraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      )}
    </section>
  );
}
