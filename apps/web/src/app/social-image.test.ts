import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, it, expect, vi } from "vitest";

/**
 * Story 33.27: toda página que não é de episódio compartilha com a imagem
 * padrão `/og-image.png`. No Next, o `openGraph` da página substitui inteiro o
 * do layout; por isso cada página que declara `openGraph` declara `images`.
 */
vi.mock("@/lib/datastore/mediakit", () => ({ getMediakitRendered: vi.fn() }));
vi.mock("@/lib/datastore/episodes", () => ({}));
vi.mock("./contato/contact-form", () => ({ ContactForm: () => null }));
vi.mock("./sugerir-pauta/suggestion-form", () => ({ SuggestionForm: () => null }));
vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "" }),
  Geist_Mono: () => ({ variable: "" }),
}));

import { metadata as layoutMetadata } from "./layout";

import type { Metadata } from "next";

const DEFAULT_IMAGE = { url: "/og-image.png", width: 1200, height: 630, alt: "Podcast PPT Não Compila" };
const PUBLIC_DIR = path.resolve(__dirname, "../../public");

/** Página de episódio usa a miniatura do vídeo, não a imagem padrão. */
const EPISODE_PAGE = "./episodios/[slug]/page.tsx";

function listPages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listPages(full);
    return entry.name === "page.tsx" ? [full] : [];
  });
}

/** Páginas (exceto a de episódio) cujo metadata estático declara `openGraph`. */
const staticOpenGraphPages = listPages(__dirname)
  .map((full) => `./${path.relative(__dirname, full).split(path.sep).join("/")}`)
  .filter((file) => file !== EPISODE_PAGE)
  .filter((file) =>
    /export const metadata\b[\s\S]*?openGraph:/.test(readFileSync(path.join(__dirname, file), "utf8"))
  )
  .sort();

describe("imagem padrão de compartilhamento (story 33.27)", () => {
  it("/og-image.png existe e é PNG 1200×630", () => {
    const png = readFileSync(path.join(PUBLIC_DIR, "og-image.png"));
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1200);
    expect(png.readUInt32BE(20)).toBe(630);
  });

  it("layout (home e páginas sem openGraph próprio) aponta para /og-image.png", () => {
    expect(layoutMetadata.openGraph?.images).toEqual([DEFAULT_IMAGE]);
    expect(layoutMetadata.twitter?.images).toEqual(["/og-image.png"]);
  });

  it("encontra as páginas com openGraph estático", () => {
    expect(staticOpenGraphPages).toEqual(
      expect.arrayContaining([
        "./contato/page.tsx",
        "./episodios/page.tsx",
        "./midiakit/page.tsx",
        "./sugerir-pauta/page.tsx",
      ])
    );
  });

  it.each(staticOpenGraphPages)("%s declara openGraph.images com /og-image.png", async (file) => {
    const { metadata } = (await import(path.join(__dirname, file))) as { metadata?: Metadata };
    expect(metadata?.openGraph?.images).toEqual([DEFAULT_IMAGE]);
    // Com twitter próprio, ele substitui o do layout: precisa da imagem também.
    if (metadata?.twitter) {
      expect(metadata.twitter.images).toEqual(["/og-image.png"]);
    }
  });
});
