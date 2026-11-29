import { notFound } from "next/navigation";

import { Container } from "@/components/layout/container";
import { EpisodeCard } from "@/components/episode/episode-card";
import { TopicFilter } from "@/components/episode/topic-filter";
import { DEFAULT_SOCIAL_IMAGE } from "@/lib/constants";
import { toParagraphs } from "@/lib/paragraphs";
import { getEpisodesByTopic, getTopicsWithEpisodes } from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";

import type { Metadata } from "next";

interface TopicPageProps {
  params: Promise<{ slug: string }>;
}

/** Uma página por tema com ao menos um episódio público. */
export async function generateStaticParams(): Promise<{ slug: string }[]> {
  const topics = await withTimeout(getTopicsWithEpisodes(), PAGE_DATA_TIMEOUT_MS, "temas-params");
  return topics.map((topic) => ({ slug: topic.slug }));
}

export const revalidate = 3600;

/**
 * O build falha se a rota deixar de ser estática. Tema novo continua gerado
 * sob demanda (dynamicParams padrão); slug desconhecido responde 404.
 */
export const dynamic = "error";

function episodesLabel(count: number): string {
  return count === 1 ? "1 episódio" : `${count} episódios`;
}

export async function generateMetadata({ params }: TopicPageProps): Promise<Metadata> {
  const { slug } = await params;
  const topics = await withTimeout(getTopicsWithEpisodes(), PAGE_DATA_TIMEOUT_MS, `tema-metadata ${slug}`);
  const topic = topics.find((t) => t.slug === slug);

  if (!topic) {
    return { title: "Tema não encontrado" };
  }

  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";
  const title = `Episódios de Podcast sobre ${topic.name}`;
  const description = `${episodesLabel(topic.count)} do PPT Não Compila sobre ${topic.name}: entrevistas com especialistas do podcast de tecnologia.`;

  return {
    robots: { index: true, follow: true },
    title,
    description,
    alternates: {
      canonical: `${baseUrl}/temas/${topic.slug}`,
    },
    openGraph: {
      title: `${title} | PPT Não Compila - Podcast de Tecnologia`,
      description,
      url: `/temas/${topic.slug}`,
      images: [DEFAULT_SOCIAL_IMAGE],
    },
    twitter: {
      title: `${title} | PPT Não Compila - Podcast de Tecnologia`,
      description,
      images: [DEFAULT_SOCIAL_IMAGE.url],
    },
  };
}

export default async function TopicPage({ params }: TopicPageProps) {
  const { slug } = await params;

  // Falha de leitura propaga: a página responde erro, nunca uma lista vazia.
  const { topics, topic, episodes } = await withTimeout(
    (async () => {
      const topics = await getTopicsWithEpisodes();
      const topic = topics.find((t) => t.slug === slug);
      const episodes = topic ? await getEpisodesByTopic(topic.name) : [];
      return { topics, topic, episodes };
    })(),
    PAGE_DATA_TIMEOUT_MS,
    `tema ${slug}`
  );

  if (!topic || episodes.length === 0) {
    notFound();
  }

  return (
    <Container className="py-8 lg:py-12">
      <header>
        <h1 className="text-3xl font-bold text-primary">{topic.name}</h1>
        <p className="mt-2 text-muted-foreground">{episodesLabel(episodes.length)}</p>
        {/* Story 33.6: introdução do tema, só quando Revisada na IAra */}
        {topic.intro && (
          <div className="mt-4 max-w-3xl space-y-3" data-topic-intro="">
            {toParagraphs(topic.intro).map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        )}
      </header>

      <section className="mt-6" aria-label="Filtros">
        <TopicFilter topics={topics.map((t) => t.name)} activeTopic={topic.name} />
      </section>

      <section className="mt-6" aria-labelledby="episodes-list-title">
        <h2 id="episodes-list-title" className="sr-only">
          Episódios sobre {topic.name}
        </h2>
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {episodes.map((episode) => (
            <article key={episode.id}>
              <EpisodeCard episode={episode} variant="compact" />
            </article>
          ))}
        </div>
      </section>
    </Container>
  );
}
