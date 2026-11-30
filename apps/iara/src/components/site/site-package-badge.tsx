import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { sitePackageStatusColors, sitePackageStatusLabels } from '@/lib/video-constants'
import type { SitePackageStatus } from '@/types/site-package'

interface SitePackageBadgeProps {
  /** Estado do pacote; ausente = Novo. */
  status?: SitePackageStatus | null
  className?: string
}

/**
 * Selo do estado do texto do site (Novo, Rascunho, Revisado). Epic 33, story 33.4.
 */
export function SitePackageBadge({ status, className }: SitePackageBadgeProps) {
  const key = status ?? 'new'
  return (
    <Badge
      variant="outline"
      data-testid="site-package-badge"
      className={cn('text-xs', sitePackageStatusColors[key], className)}
    >
      {sitePackageStatusLabels[key]}
    </Badge>
  )
}
