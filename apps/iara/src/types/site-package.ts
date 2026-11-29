import type { z } from 'zod'

import type {
  SitePackageContentSchema,
  SitePackageKeyPointSchema,
  SitePackageSchema,
  SitePackageStatusSchema,
  SiteTopicIntroSchema,
} from '@/lib/schemas/site-package'

export type SitePackage = z.infer<typeof SitePackageSchema>
export type SitePackageContent = z.infer<typeof SitePackageContentSchema>
export type SitePackageKeyPoint = z.infer<typeof SitePackageKeyPointSchema>
export type SitePackageStatus = z.infer<typeof SitePackageStatusSchema>

export type SiteTopicIntro = z.infer<typeof SiteTopicIntroSchema>
