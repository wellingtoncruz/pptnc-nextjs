/**
 * Link da página de episódio: `?t=<segundos>&tab=<aba>`.
 *
 * Lido no navegador, não no servidor: se a página lesse `searchParams` no
 * servidor, o Next a montaria a cada visita e ela deixaria de ser pré-gerada.
 */

export const EPISODE_TABS = ["descricao", "capitulos", "transcricao"] as const;

export type EpisodeTab = (typeof EPISODE_TABS)[number];

export interface EpisodeDeepLink {
  timestamp?: number;
  tab?: EpisodeTab;
}

export function parseEpisodeDeepLink(search: string): EpisodeDeepLink {
  const params = new URLSearchParams(search);
  const t = params.get("t");
  const tab = params.get("tab");

  // Mesma leitura de antes (no servidor): `parseInt`, então `?t=90s` vale 90.
  const parsed = t ? parseInt(t, 10) : undefined;
  const timestamp =
    parsed !== undefined && !Number.isNaN(parsed) && parsed >= 0 ? parsed : undefined;

  const validTab = EPISODE_TABS.find((candidate) => candidate === tab);

  return { timestamp, tab: validTab };
}
