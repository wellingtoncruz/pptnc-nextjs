import type { z } from 'zod'

import type {
  SitePackageContentSchema,
  SitePackageSchema,
  SitePackageStatusSchema,
  SiteTopicIntroSchema,
} from '@/lib/schemas/site-package'

export type SitePackage = z.infer<typeof SitePackageSchema>
export type SitePackageContent = z.infer<typeof SitePackageContentSchema>
export type SitePackageStatus = z.infer<typeof SitePackageStatusSchema>

export type SiteTopicIntro = z.infer<typeof SiteTopicIntroSchema>
