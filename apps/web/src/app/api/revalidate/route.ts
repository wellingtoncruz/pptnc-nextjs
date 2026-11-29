import { createHash, timingSafeEqual } from "node:crypto";

import { revalidatePath, revalidateTag } from "next/cache";
import { NextResponse } from "next/server";

import {
  fetchAllTopicsFromFirestore,
  getEpisodeBySlugWithTranscript,
  getEpisodeByVideoId,
  getEpisodesByTopic,
} from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";
import { logger } from "@/lib/logger";
import { topicSlug } from "@/lib/topic-slug";

/**
 * Story 33.6: rota de revalidação chamada pela IAra quando o produtor salva
 * como Revisado.
 *
 * - `POST` com o cabeçalho `X-Revalidate-Key`, comparado em tempo constante
 *   com a env de runtime `SITE_REVALIDATE_KEY` (nunca no `cloudbuild.yaml`).
 * - Corpo `{type:'episode', videoId}`: regenera a página do episódio, a home e
 *   a listagem. Corpo `{type:'topic', name}`: regenera a página do tema.
 * - O banco é lido antes de invalidar: leitura que falha responde 500 e nada é
 *   invalidado, e a página anterior continua no ar.
 * - Vale para a instância que recebe o aviso; as demais seguem até a
 *   regeneração de 1 h ou o rebuild diário.
 *
 * O site não grava nada no pacote nem dispara build ou deploy.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEY_HEADER = "x-revalidate-key";
const LISTING_PAGES = "/episodios/pagina/[n]";

type RevalidateRequest =
  | { type: "episode"; videoId: string }
  | { type: "topic"; name: string };

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Comparação em tempo constante, inclusive para chaves de tamanhos diferentes. */
function keysMatch(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

function parseBody(body: unknown): RevalidateRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { type, videoId, name } = body as Record<string, unknown>;
  if (type === "episode" && typeof videoId === "string" && videoId.trim()) {
    return { type, videoId: videoId.trim() };
  }
  if (type === "topic" && typeof name === "string" && name.trim()) {
    return { type, name: name.trim() };
  }
  return null;
}

function errorResponse(status: number, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status });
}

async function revalidateEpisode(videoId: string): Promise<string[] | null> {
  // A lista pública fica em cache por 1 h: expira já, para achar episódio
  // recém-público e para home e listagem saírem com a lista nova.
  revalidateTag("episodes", { expire: 0 });

  const listed = await withTimeout(
    getEpisodeByVideoId(videoId),
    PAGE_DATA_TIMEOUT_MS,
    `revalidate episode ${videoId}`
  );
  if (!listed) return null;

  // Leitura atual do documento (sem cache): confirma que o banco responde
  // antes de invalidar a página.
  const episode = await withTimeout(
    getEpisodeBySlugWithTranscript(listed.slug),
    PAGE_DATA_TIMEOUT_MS,
    `revalidate episode doc ${videoId}`
  );
  if (!episode) return null;

  const paths = [`/episodios/${listed.slug}`, "/", "/episodios"];
  for (const path of paths) {
    revalidatePath(path);
  }
  // Páginas numeradas da listagem (/episodios/pagina/N)
  revalidatePath(LISTING_PAGES, "page");
  return [...paths, LISTING_PAGES];
}

async function revalidateTopic(name: string): Promise<string[] | null> {
  const slug = topicSlug(name);
  if (!slug) return null;

  // Leitura atual da coleção de temas (sem cache), com a introdução nova.
  const topics = await withTimeout(
    fetchAllTopicsFromFirestore(),
    PAGE_DATA_TIMEOUT_MS,
    `revalidate topic ${slug}`
  );
  const topic = topics.find((t) => topicSlug(t.name) === slug);
  if (!topic) return null;

  // Tema sem episódio público não tem página.
  const episodes = await withTimeout(
    getEpisodesByTopic(topic.name),
    PAGE_DATA_TIMEOUT_MS,
    `revalidate topic episodes ${slug}`
  );
  if (episodes.length === 0) return null;

  // A introdução sai do cache dos temas: expira já, para a página nova lê-la.
  revalidateTag("topics", { expire: 0 });
  const paths = [`/temas/${slug}`];
  for (const path of paths) {
    revalidatePath(path);
  }
  return paths;
}

export async function POST(request: Request): Promise<NextResponse> {
  const expected = process.env.SITE_REVALIDATE_KEY;
  if (!expected) {
    logger.warn("Rota de revalidação sem SITE_REVALIDATE_KEY configurada", {
      service: "revalidate",
    });
    return errorResponse(503, "NOT_CONFIGURED", "Revalidação não configurada");
  }

  const provided = request.headers.get(KEY_HEADER);
  if (!provided || !keysMatch(provided, expected)) {
    // Sem detalhe no corpo.
    return new NextResponse(null, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse(400, "INVALID_BODY", "Corpo inválido");
  }
  const parsed = parseBody(body);
  if (!parsed) {
    return errorResponse(
      400,
      "INVALID_BODY",
      "Esperado {type:'episode', videoId} ou {type:'topic', name}"
    );
  }

  try {
    const paths =
      parsed.type === "episode"
        ? await revalidateEpisode(parsed.videoId)
        : await revalidateTopic(parsed.name);

    if (!paths) {
      return errorResponse(
        404,
        "NOT_FOUND",
        parsed.type === "episode" ? "Episódio desconhecido" : "Tema desconhecido"
      );
    }

    logger.info("Páginas revalidadas", { service: "revalidate", type: parsed.type, paths });
    return NextResponse.json({ revalidated: paths });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error("Falha na revalidação", { service: "revalidate", type: parsed.type, error: message });
    // A IAra mostra a mensagem ao produtor (matriz da spec: "500 com a mensagem").
    return errorResponse(500, "READ_FAILED", message);
  }
}
