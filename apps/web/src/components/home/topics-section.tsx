import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { TopicWithEpisodes } from "@/lib/datastore/episodes";

export interface TopicsSectionProps {
  /** Temas com página, já na ordem da listagem (alfabética) */
  topics: Pick<TopicWithEpisodes, "name" | "slug">[];
  className?: string;
}

/**
 * Story 33.9: seção "Temas" da home. Os mesmos chips da listagem, cada um
 * levando à página do tema (`/temas/{slug}`), na ordem recebida (a mesma da
 * listagem). Sem o chip "Todos". Some quando não há tema com página.
 */
export function TopicsSection({ topics, className }: TopicsSectionProps) {
  if (topics.length === 0) {
    return null;
  }

  return (
    <section className={cn(className)} aria-labelledby="topics-title">
      <h2 id="topics-title" className="mb-6 text-xl font-semibold text-primary">
        Temas
      </h2>
      <ul className="flex flex-wrap gap-2">
        {topics.map((topic) => (
          <li key={topic.slug}>
            <Link href={`/temas/${topic.slug}`}>
              <Badge variant="outline" className="cursor-pointer">
                {topic.name}
              </Badge>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
