import { z } from 'zod'
import { analyticsSchema, optionsSchema, stepSchema } from './collection'
import { searchSchema } from '../model'

export const newSite = z.strictObject({
  host: z.string().trim().min(1).max(260),
  timezone: z.string().max(80),
})
const siteFields = optionsSchema.shape.site.unwrap()
const replay = optionsSchema.shape.replay.unwrap().shape
// Omitting a field must keep its saved value, not apply the creation default.
export const replayPatch = z
  .strictObject({
    enabled: replay.enabled.unwrap(),
    sampleRate: replay.sampleRate.unwrap(),
    retentionDays: replay.retentionDays.unwrap(),
    maskAllInputs: replay.maskAllInputs.unwrap(),
    maskAllText: replay.maskAllText.unwrap(),
    blockSelector: replay.blockSelector.unwrap(),
    excludePaths: replay.excludePaths.unwrap(),
    maxDurationMin: replay.maxDurationMin.unwrap(),
  })
  .partial()
export const sdkFeatures = ['performance', 'heatmaps', 'replay'] as const
export const siteChanges = z.discriminatedUnion('section', [
  z.object({
    section: z.literal('feature'),
    feature: z.enum(sdkFeatures),
    enabled: z.boolean(),
  }),
  z.object({
    section: z.literal('general'),
    site: siteFields.pick({ hosts: true }),
    // Feature switches save independently of the general settings draft.
    analytics: analyticsSchema.omit({
      performance: true,
      heatmaps: true,
    }),
  }),
  z.object({
    section: z.literal('exclusions'),
    site: siteFields
      .omit({ hosts: true, excludedReferrers: true })
      .extend({
        excludedReferrers: siteFields.shape.excludedReferrers
          .unwrap()
          .optional(),
      }),
    ips: z.array(z.string()).max(100),
  }),
  z.object({
    section: z.literal('alerts'),
    alerts: optionsSchema.shape.alerts,
  }),
  z.object({
    section: z.literal('replay'),
    replay: replayPatch,
  }),
])
const label = z.string().trim().min(1).max(64)
export const goalSchema = stepSchema.safeExtend({ label })
export const funnelSchema = z.object({
  label,
  steps: z.array(stepSchema).min(2).max(8),
})
export const segmentSchema = z.object({
  label,
  conditions: searchSchema.partial(),
})
export const annotationCategories = [
  'release',
  'experiment',
  'marketing',
  'seo',
  'incident',
  'other',
] as const
const annotationFields = z.strictObject({
  at: z.iso.datetime({ offset: true }).optional(),
  category: z.enum(annotationCategories),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000),
  appVersion: z.string().trim().max(64),
  commitSha: z.string().trim().max(64),
  environment: z.string().trim().max(64),
})
export const annotationPatch = annotationFields
  .partial()
  .refine((v) => Object.keys(v).length > 0)
export const annotationSchema = annotationFields.extend({
  category: annotationFields.shape.category.default('release'),
  description: annotationFields.shape.description.default(''),
  appVersion: annotationFields.shape.appVersion.default(''),
  commitSha: annotationFields.shape.commitSha.default(''),
  environment: annotationFields.shape.environment.default(''),
})
