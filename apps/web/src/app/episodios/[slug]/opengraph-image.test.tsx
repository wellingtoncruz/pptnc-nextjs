import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/datastore/episodes", () => ({
  getEpisodes: vi.fn(),
  getEpisodeBySlug: vi.fn(),
}));

vi.mock("next/og", () => ({
  ImageResponse: class {},
}));

import { getEpisodes } from "@/lib/datastore/episodes";
import { generateStaticParams } from "./opengraph-image";

import type { Episode } from "@/types";

describe("opengraph-image generateStaticParams", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gera uma imagem por episódio, a partir da lista", async () => {
    vi.mocked(getEpisodes).mockResolvedValue([
      { slug: "ep-1" },
      { slug: "ep-2" },
    ] as unknown as Episode[]);

    expect(await generateStaticParams()).toEqual([{ slug: "ep-1" }, { slug: "ep-2" }]);
  });

  it("propaga a falha de leitura (o build falha)", async () => {
    vi.mocked(getEpisodes).mockRejectedValue(new Error("firestore down"));

    await expect(generateStaticParams()).rejects.toThrow("firestore down");
  });
});
