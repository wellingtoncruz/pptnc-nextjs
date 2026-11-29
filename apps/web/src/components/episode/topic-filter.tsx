import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { topicSlug } from "@/lib/topic-slug";

interface TopicFilterProps {
  topics: string[];
  activeTopic?: string;
}

/**
 * Chips de tema da listagem e das páginas de tema. Cada tema leva à página
 * dele (`/temas/{slug}`); "Todos" leva à listagem geral.
 * Hides automatically when no topics are available.
 */
export function TopicFilter({ topics, activeTopic }: TopicFilterProps) {
  if (topics.length === 0) {
    return null;
  }

  return (
    <div
      className="flex flex-wrap gap-2"
      role="navigation"
      aria-label="Filtros por tópico"
    >
      <Link href="/episodios">
        <Badge
          variant={!activeTopic ? "default" : "outline"}
          className="cursor-pointer"
        >
          Todos
        </Badge>
      </Link>
      {topics.map((topic) => (
        <Link key={topic} href={`/temas/${topicSlug(topic)}`}>
          <Badge
            variant={activeTopic === topic ? "default" : "outline"}
            className="cursor-pointer"
          >
            {topic}
          </Badge>
        </Link>
      ))}
    </div>
  );
}
