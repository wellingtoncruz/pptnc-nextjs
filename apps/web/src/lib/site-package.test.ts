import { describe, it, expect, vi, beforeEach } from "vitest";

const { mockLogger } = vi.hoisted(() => ({
  mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/logger", () => ({ logger: mockLogger }));

import { parseSiteIntro, parseSitePackage } from "./site-package";
import { toParagraphs } from "./paragraphs";

const timestamp = { toDate: () => new Date("2026-11-28T10:00:00Z") };

const reviewed = {
  status: "reviewed",
  summary: "Resumo do episódio.",
  keyPoints: ["Um", "Dois"],
  guestsText: "Sobre os convidados.",
  generatedAt: timestamp,
  reviewedAt: timestamp,
};

describe("parseSitePackage (story 33.6)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("Revisado e bem formado: devolve só resumo, pontos e texto dos convidados", () => {
    expect(parseSitePackage(reviewed)).toEqual({
      summary: "Resumo do episódio.",
      keyPoints: ["Um", "Dois"],
      guestsText: "Sobre os convidados.",
    });
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("formato antigo dos pontos ({time, text}): aceito, fica só o texto", () => {
    const legacy = {
      ...reviewed,
      keyPoints: [
        { time: 60, text: "Um" },
        { time: 120, text: "Dois" },
      ],
    };
    expect(parseSitePackage(legacy)?.keyPoints).toEqual(["Um", "Dois"]);
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("formato antigo com minuto inválido: o minuto é ignorado, o texto passa", () => {
    const legacy = {
      ...reviewed,
      keyPoints: [
        { time: "00:01:00", text: "Um" },
        { time: -1, text: "Dois" },
        { text: "Três" },
      ],
    };
    expect(parseSitePackage(legacy)?.keyPoints).toEqual(["Um", "Dois", "Três"]);
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("Rascunho: não passa, sem aviso", () => {
    expect(parseSitePackage({ ...reviewed, status: "draft" })).toBeUndefined();
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it("ausente: não passa, sem aviso", () => {
    expect(parseSitePackage(undefined)).toBeUndefined();
    expect(parseSitePackage(null)).toBeUndefined();
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ["sem status", { ...reviewed, status: undefined }],
    ["status desconhecido", { ...reviewed, status: "published" }],
    ["não é objeto", "reviewed"],
    ["lista", [reviewed]],
    ["resumo ausente", { ...reviewed, summary: undefined }],
    ["resumo vazio", { ...reviewed, summary: "   " }],
    ["resumo com tipo errado", { ...reviewed, summary: 42 }],
    ["pontos ausentes", { ...reviewed, keyPoints: undefined }],
    ["pontos com tipo errado", { ...reviewed, keyPoints: "1, 2" }],
    ["ponto vazio", { ...reviewed, keyPoints: ["Um", "   "] }],
    ["ponto com tipo errado", { ...reviewed, keyPoints: ["Um", 42] }],
    ["ponto antigo sem texto", { ...reviewed, keyPoints: [{ time: 1, text: "" }] }],
    ["ponto antigo com texto de tipo errado", { ...reviewed, keyPoints: [{ time: 1, text: 7 }] }],
    ["ponto nulo", { ...reviewed, keyPoints: [null] }],
    ["texto dos convidados ausente", { ...reviewed, guestsText: undefined }],
    ["texto dos convidados com tipo errado", { ...reviewed, guestsText: ["a"] }],
  ])("malformado (%s): não passa e avisa no log", (_label, raw) => {
    expect(parseSitePackage(raw, { videoId: "abc" })).toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("sitePackage ignorado"),
      expect.objectContaining({ videoId: "abc" })
    );
  });
});

describe("parseSiteIntro (story 33.6)", () => {
  beforeEach(() => vi.clearAllMocks());

  const intro = { status: "reviewed", text: "Introdução do tema.", generatedAt: timestamp };

  it("Revisada: devolve o texto", () => {
    expect(parseSiteIntro(intro)).toBe("Introdução do tema.");
  });

  it("Rascunho ou ausente: não passa, sem aviso", () => {
    expect(parseSiteIntro({ ...intro, status: "draft" })).toBeUndefined();
    expect(parseSiteIntro(undefined)).toBeUndefined();
    expect(mockLogger.warn).not.toHaveBeenCalled();
  });

  it.each([
    ["texto ausente", { ...intro, text: undefined }],
    ["texto vazio", { ...intro, text: "" }],
    ["texto com tipo errado", { ...intro, text: 1 }],
    ["sem status", { text: "x" }],
  ])("malformada (%s): não passa e avisa no log", (_label, raw) => {
    expect(parseSiteIntro(raw, { topicId: "t" })).toBeUndefined();
    expect(mockLogger.warn).toHaveBeenCalledWith(
      expect.stringContaining("siteIntro ignorado"),
      expect.objectContaining({ topicId: "t" })
    );
  });
});

describe("toParagraphs", () => {
  it("separa por linha em branco e descarta vazios", () => {
    expect(toParagraphs("Um.\n\nDois.\n \nTrês.\n\n")).toEqual(["Um.", "Dois.", "Três."]);
  });

  it("quebra simples fica no mesmo parágrafo", () => {
    expect(toParagraphs("Linha um\nlinha dois")).toEqual(["Linha um\nlinha dois"]);
  });
});
