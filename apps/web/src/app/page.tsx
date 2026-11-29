import type { Metadata } from "next";
import Image from "next/image";

import { Container } from "@/components/layout/container";
import { EpisodeCard } from "@/components/episode/episode-card";
import { SubscriptionCta } from "@/components/episode/subscription-cta";
import { FeaturedEpisodeHero } from "@/components/home/featured-episode-hero";
import { TopicsSection } from "@/components/home/topics-section";
import { SiteJsonLd } from "@/components/seo";
import {
  getEpisodes,
  getLatestEpisode,
  getTopicsWithEpisodes,
} from "@/lib/datastore/episodes";
import { withTimeout, PAGE_DATA_TIMEOUT_MS } from "@/lib/datastore/with-timeout";

const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || "https://pptnaocompila.com.br";

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  alternates: {
    canonical: baseUrl,
  },
};

// SSG with ISR - revalidate every hour
export const revalidate = 3600;
// O build falha se a rota deixar de ser estática, em vez de virar dinâmica em silêncio.
export const dynamic = "error";

export default async function HomePage() {
  // Falha de leitura propaga: no build, o build falha; na regeneração, o Next
  // mantém a página anterior. Nunca uma home vazia.
  const [latestEpisode, episodes, topics] = await withTimeout(
    Promise.all([
      getLatestEpisode(),
      getEpisodes({ limit: 9 }), // Get 9 to have 8 after filtering out latest
      // Story 33.9: temas com página, em ordem alfabética (a da listagem)
      getTopicsWithEpisodes(),
    ]),
    PAGE_DATA_TIMEOUT_MS,
    "home"
  );

  // Filter out the latest from recent list to avoid duplication
  const recentEpisodes = episodes
    .filter((ep) => ep.id !== latestEpisode?.id)
    .slice(0, 8);

  return (
    <>
      {/* Story 33.27: dados estruturados do site (WebSite, Organization, PodcastSeries) */}
      <SiteJsonLd baseUrl={baseUrl} />
      <Container className="py-8 lg:py-12">
        {/* Hero Section with Podcast Description */}
        <header className="mb-10 text-center lg:mb-12">
          <h1>
            <span className="sr-only">PPT Não Compila: Podcast de Tecnologia</span>
            <Image
              src="/pptnc_logo.png"
              alt=""
              width={588}
              height={360}
              className="mx-auto h-32 w-auto sm:h-40"
              priority
              aria-hidden="true"
            />
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
            O principal podcast de tecnologia do Brasil. Toda semana, conversas com
            especialistas sobre inteligência artificial, transformação digital, carreira
            tech e as tendências que moldam o futuro da tecnologia.
          </p>
        </header>

        {/* Featured Episode Section */}
        {latestEpisode ? (
          <section aria-labelledby="featured-episode-title">
            <h2 id="featured-episode-title" className="mb-6 text-xl font-semibold text-primary">
              Episódio mais recente
            </h2>
            <FeaturedEpisodeHero episode={latestEpisode} />
          </section>
        ) : (
          <section className="rounded-lg border border-dashed p-8 text-center">
            <span className="text-4xl">🎙️</span>
            <h2 className="mt-4 text-xl font-semibold">Nenhum episódio ainda</h2>
            <p className="mt-2 text-muted-foreground">
              Os episódios aparecerão aqui quando estiverem disponíveis.
            </p>
          </section>
        )}

        {/* Recent Episodes Section */}
        {recentEpisodes.length > 0 && (
          <section className="mt-12 border-t border-border/50 pt-8" aria-labelledby="recent-episodes-title">
            <h2 id="recent-episodes-title" className="mb-6 text-xl font-semibold text-primary">
              Episódios anteriores
            </h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {recentEpisodes.map((episode) => (
                <article key={episode.id}>
                  <EpisodeCard episode={episode} variant="compact" />
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Temas (Story 33.9): entre "Episódios anteriores" e o convite */}
        <TopicsSection
          topics={topics.map(({ name, slug }) => ({ name, slug }))}
          className="mt-12 border-t border-border/50 pt-8"
        />

        {/* Subscription CTA */}
        <section className="mt-12 lg:mt-16">
          <SubscriptionCta />
        </section>
      </Container>
    </>
  );
}
