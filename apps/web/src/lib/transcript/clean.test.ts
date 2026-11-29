import { describe, it, expect } from "vitest";

import { cleanTranscriptText } from "./clean";

describe("cleanTranscriptText", () => {
  it.each(["[Música]", "[Aplausos]", "[Risadas]", "[música]", "[limpando a garganta]"])(
    "remove a marca de som %s; o trecho só com ela fica vazio",
    (mark) => {
      expect(cleanTranscriptText(mark)).toBe("");
      expect(cleanTranscriptText(`  ${mark}  `)).toBe("");
    }
  );

  it.each(["[ __ ]", "[__]", "[ _ ]", "[  ___  ]", "[_]", "[ _ _ ]", "[__ __]"])("troca o palavrão mascarado %s por ***", (mark) => {
    expect(cleanTranscriptText(mark)).toBe("***");
    expect(cleanTranscriptText(`posição de ${mark} eh`)).toBe("posição de *** eh");
  });

  it("reconhece a marca de palavrão com espaço não separável, como vem do YouTube", () => {
    expect(cleanTranscriptText("posição de [\u00A0__\u00A0] eh")).toBe("posição de *** eh");
  });

  it("remove a marca no meio da frase deixando um espaço só", () => {
    expect(cleanTranscriptText("então [Música] vamos lá")).toBe("então vamos lá");
  });

  it("não deixa espaço antes da pontuação quando a marca está colada a ela", () => {
    expect(cleanTranscriptText("então [Música], vamos")).toBe("então, vamos");
    expect(cleanTranscriptText("fim [Aplausos].")).toBe("fim.");
  });

  it("mantém colchete colado a palavra (não é marca)", () => {
    expect(cleanTranscriptText("array[0] e [Música] fim")).toBe("array[0] e fim");
    expect(cleanTranscriptText("lista[i]")).toBe("lista[i]");
  });

  it("remove várias marcas no mesmo trecho", () => {
    expect(cleanTranscriptText("[Música] oi [Aplausos] [ __ ] tchau [Risadas]")).toBe("oi *** tchau");
  });

  it("mantém colchete sem fechar como está", () => {
    expect(cleanTranscriptText("texto [sem fim")).toBe("texto [sem fim");
    expect(cleanTranscriptText("texto sem começo]")).toBe("texto sem começo]");
  });

  it("não mexe no texto sem marcas", () => {
    expect(cleanTranscriptText("Olá, bem-vindos ao PPT Não Compila!")).toBe(
      "Olá, bem-vindos ao PPT Não Compila!"
    );
  });

  it("devolve vazio para texto vazio", () => {
    expect(cleanTranscriptText("")).toBe("");
  });

  it("é determinística: mesma entrada, mesma saída", () => {
    const input = "então [Música] vamos [ __ ] lá";
    expect(cleanTranscriptText(input)).toBe(cleanTranscriptText(input));
  });
});
