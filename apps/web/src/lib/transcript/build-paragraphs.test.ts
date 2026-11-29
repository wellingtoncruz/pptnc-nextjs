import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, it, expect } from "vitest";

import { buildTranscriptParagraphs } from "./build-paragraphs";
import { parseSrt, groupSegmentsIntoParagraphsWithTimestamps } from "./parse-srt";

const REAL_SRT = readFileSync(path.join(__dirname, "__fixtures__/trecho-real.srt"), "utf8");

function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

describe("buildTranscriptParagraphs", () => {
  it("devolve vazio sem SRT", () => {
    expect(buildTranscriptParagraphs(undefined)).toEqual([]);
    expect(buildTranscriptParagraphs(null)).toEqual([]);
    expect(buildTranscriptParagraphs("")).toEqual([]);
  });

  it("ignora blocos inválidos e nunca lança erro", () => {
    const srt = `lixo
sem formato

1
00:00:00,000 --> 00:00:02,000
Oi.

x
00:00:02,000 --> 00:00:03,000
índice inválido

3
sem tempo
texto`;
    expect(() => buildTranscriptParagraphs(srt)).not.toThrow();
    expect(buildTranscriptParagraphs(srt)).toEqual([{ startTime: 0, text: "Oi." }]);
  });

  it("trecho só com marca não cria quebra (pausa medida nos trechos originais)", () => {
    const srt = `1
00:00:00,000 --> 00:00:10,000
então

2
00:00:10,000 --> 00:00:20,000
[Música]

3
00:00:20,000 --> 00:00:22,000
vamos lá.`;
    expect(buildTranscriptParagraphs(srt)).toEqual([{ startTime: 0, text: "então vamos lá." }]);
  });

  it("`fim. [Música]` seguido de fala sem pausa mantém o agrupamento antigo", () => {
    const srt = `1
00:00:00,000 --> 00:00:02,000
fim. [Música]

2
00:00:02,000 --> 00:00:04,000
continua a fala.`;
    // Regra antiga: o trecho termina em "]", não em fim de frase, então não quebra.
    expect(groupSegmentsIntoParagraphsWithTimestamps(parseSrt(srt))).toHaveLength(1);
    expect(buildTranscriptParagraphs(srt)).toEqual([{ startTime: 0, text: "fim. continua a fala." }]);
  });

  it("parágrafo só com marcas some", () => {
    const srt = `1
00:00:00,000 --> 00:00:02,000
Oi.

2
00:00:10,000 --> 00:00:12,000
[Música]

3
00:00:20,000 --> 00:00:22,000
Tchau.`;
    expect(buildTranscriptParagraphs(srt)).toEqual([
      { startTime: 0, text: "Oi." },
      { startTime: 20, text: "Tchau." },
    ]);
  });

  it("SRT só com marcas não gera parágrafo", () => {
    const srt = `1
00:00:00,000 --> 00:00:02,000
[Música]

2
00:00:02,000 --> 00:00:04,000
[Aplausos]`;
    expect(buildTranscriptParagraphs(srt)).toEqual([]);
  });

  it("mantém a regra atual de quebra para SRT sem marcas", () => {
    const srt = `1
00:00:00,000 --> 00:00:02,000
Primeira frase.

2
00:00:02,000 --> 00:00:04,000
segunda sem ponto

3
00:00:10,000 --> 00:00:12,000
depois da pausa`;
    expect(buildTranscriptParagraphs(srt)).toEqual(
      groupSegmentsIntoParagraphsWithTimestamps(parseSrt(srt))
    );
  });

  it("é determinística: mesma entrada, mesma saída", () => {
    expect(buildTranscriptParagraphs(REAL_SRT)).toEqual(buildTranscriptParagraphs(REAL_SRT));
  });

  describe("trecho real de SRT", () => {
    const paragraphs = buildTranscriptParagraphs(REAL_SRT);
    const output = paragraphs.map((p) => p.text).join(" ");

    it("não deixa marca entre colchetes nem marca de tempo", () => {
      expect(paragraphs.length).toBeGreaterThan(0);
      expect(output).not.toMatch(/[[\]]/);
      expect(output).not.toContain("-->");
      expect(output.toLowerCase()).not.toContain("música");
    });

    it("mostra [ __ ] como ***", () => {
      expect(output).toContain("posição de *** eh");
    });

    it("preserva a contagem de palavras faladas (116, conferida à mão no trecho)", () => {
      // 25 trechos: 115 palavras faladas fora das marcas + o `[ __ ]` que vira `***`.
      // Marcas removidas: 3× [música], [roncando], [limpando a garganta].
      expect(countWords(output)).toBe(116);
      expect(output.split("***").length - 1).toBe(1);
    });

    it("quebra nos mesmos pontos da regra antiga", () => {
      const old = groupSegmentsIntoParagraphsWithTimestamps(parseSrt(REAL_SRT));
      const oldWithSpeech = old.filter((p) => !/^(\s*\[[^\]]*\]\s*)+$/.test(p.text));
      expect(paragraphs.map((p) => p.startTime)).toEqual(oldWithSpeech.map((p) => p.startTime));
    });
  });
});
