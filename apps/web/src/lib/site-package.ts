import { logger } from "@/lib/logger";

import type { EpisodeSitePackage } from "@/types";

/**
 * Story 33.6: leitura do texto revisado gravado pela IAra.
 *
 * Contratos (specs 33.3 e 33.10):
 * - episódio: `sitePackage = { status, summary, keyPoints: string[], guestsText, generatedAt, reviewedAt? }`
 *   (desde 30/11/2026 os pontos são texto puro, sem minuto; o formato antigo
 *   `[{time, text}]` ainda é aceito e vira só o texto)
 * - tema: `siteIntro = { status, text, generatedAt, reviewedAt? }`
 *
 * Só passa o que está `reviewed` e bem formado. Rascunho ou ausência devolvem
 * `undefined` sem aviso; Revisado malformado devolve `undefined` com aviso no
 * log, e a página fica como sem pacote. O site nunca grava nesses campos.
 */

const KNOWN_STATUSES = new Set(["draft", "reviewed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Texto do ponto principal, ou `null` quando o item é inválido.
 * Aceita a frase pura (contrato atual) e o formato antigo `{time, text}`,
 * do qual só o texto é aproveitado: o site não mostra mais o minuto.
 */
function readKeyPoint(value: unknown): string | null {
  if (isNonEmptyString(value)) return value;
  if (isRecord(value) && isNonEmptyString(value.text)) return value.text;
  return null;
}

/** Status do campo, ou `null` quando ele não é um objeto com status conhecido. */
function readStatus(raw: unknown): string | null {
  if (!isRecord(raw) || typeof raw.status !== "string" || !KNOWN_STATUSES.has(raw.status)) {
    return null;
  }
  return raw.status;
}

function warnMalformed(field: string, context: Record<string, unknown>, reason: string): void {
  logger.warn(`${field} ignorado: ${reason}`, { service: "site-package", ...context });
}

/**
 * Pacote do episódio pronto para a página, ou `undefined` quando não deve
 * aparecer (ausente, Rascunho ou malformado).
 */
export function parseSitePackage(
  raw: unknown,
  context: Record<string, unknown> = {}
): EpisodeSitePackage | undefined {
  if (raw === undefined || raw === null) return undefined;

  const status = readStatus(raw);
  if (status === null) {
    warnMalformed("sitePackage", context, "sem status válido");
    return undefined;
  }
  if (status !== "reviewed") return undefined;

  const pkg = raw as Record<string, unknown>;
  if (!isNonEmptyString(pkg.summary)) {
    warnMalformed("sitePackage", context, "resumo ausente ou inválido");
    return undefined;
  }
  const keyPoints = Array.isArray(pkg.keyPoints) ? pkg.keyPoints.map(readKeyPoint) : null;
  if (keyPoints === null || keyPoints.some((point) => point === null)) {
    warnMalformed("sitePackage", context, "pontos principais ausentes ou inválidos");
    return undefined;
  }
  if (typeof pkg.guestsText !== "string") {
    warnMalformed("sitePackage", context, "texto dos convidados ausente ou inválido");
    return undefined;
  }

  return {
    summary: pkg.summary,
    keyPoints: keyPoints as string[],
    guestsText: pkg.guestsText,
  };
}

/**
 * Introdução do tema pronta para a página, ou `undefined` quando não deve
 * aparecer (ausente, Rascunho ou malformada).
 */
export function parseSiteIntro(
  raw: unknown,
  context: Record<string, unknown> = {}
): string | undefined {
  if (raw === undefined || raw === null) return undefined;

  const status = readStatus(raw);
  if (status === null) {
    warnMalformed("siteIntro", context, "sem status válido");
    return undefined;
  }
  if (status !== "reviewed") return undefined;

  const text = (raw as Record<string, unknown>).text;
  if (!isNonEmptyString(text)) {
    warnMalformed("siteIntro", context, "texto ausente ou inválido");
    return undefined;
  }
  return text;
}
