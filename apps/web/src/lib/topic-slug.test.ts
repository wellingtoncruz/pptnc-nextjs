import { describe, it, expect } from "vitest";

import { buildTopicIndex, topicSlug } from "./topic-slug";

describe("topicSlug", () => {
  it.each([
    ["Inteligência Artificial", "inteligencia-artificial"],
    ["Saúde e Bem-Estar", "saude-e-bem-estar"],
    ["Computação Quântica", "computacao-quantica"],
    ["Gestão de Produtos", "gestao-de-produtos"],
    ["DevOps", "devops"],
    ["C# & .NET", "c-net"],
    ["  Cloud   Computing  ", "cloud-computing"],
    ["Front--End -", "front-end"],
  ])("%s -> %s", (name, slug) => {
    expect(topicSlug(name)).toBe(slug);
  });

  it("é determinístico", () => {
    expect(topicSlug("Inovação")).toBe(topicSlug("Inovação"));
  });
});

describe("buildTopicIndex", () => {
  it("mapeia slug para nome", () => {
    const index = buildTopicIndex(["Inteligência Artificial", "Gestão"]);
    expect(index.get("inteligencia-artificial")).toBe("Inteligência Artificial");
    expect(index.get("gestao")).toBe("Gestão");
    expect(index.size).toBe(2);
  });

  it("aceita o mesmo nome repetido", () => {
    expect(buildTopicIndex(["Gestão", "Gestão"]).size).toBe(1);
  });

  it("lança erro nomeando os dois temas quando os slugs colidem", () => {
    expect(() => buildTopicIndex(["Gestão", "Gestao"])).toThrow(
      'Temas com o mesmo slug "gestao": "Gestão" e "Gestao"'
    );
  });

  it("lança erro quando o nome não gera slug", () => {
    expect(() => buildTopicIndex(["!!!"])).toThrow('Tema sem slug: "!!!"');
  });
});
