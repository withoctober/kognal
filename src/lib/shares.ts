import { z } from 'zod'
import { searchSchema, dimensionKeys, type Filters } from '../model'

export const sections = {
  overview: 'metrics.overview',
  trend: 'metrics.trend',
  source: 'metrics.source',
  path: 'metrics.pages',
  events: 'metrics.events',
  goals: 'metrics.goals',
  funnel: 'metrics.funnel',
}
export type Section = keyof typeof sections
export const sectionKeys = Object.keys(sections) as Section[]
export const guestKeys = [
  'source',
  'channel',
  'path',
  'entry_path',
  'country',
  'device',
  'browser',
  'os',
] as const
export const guestQuery = searchSchema
  .pick({
    period: true,
    from: true,
    to: true,
    offset: true,
    interval: true,
    source: true,
    channel: true,
    path: true,
    entry_path: true,
    country: true,
    device: true,
    browser: true,
    os: true,
  })
  .partial()
  .strict()
export function lockedFilters(filters: Partial<Filters>) {
  return Object.fromEntries(
    [...dimensionKeys, 'view' as const, 'funnel' as const]
      .filter((k) => filters[k])
      .map((k) => [k, filters[k]]),
  )
}
export const createShareSchema = z.object({
  siteId: z.uuid(),
  label: z.string().trim().min(1).max(80),
  reports: z.array(z.enum(sectionKeys)).min(1).max(sectionKeys.length),
  password: z.string().min(1).max(128).optional(),
  expires: z.iso.datetime().optional(),
  conditions: searchSchema
    .partial()
    .extend({ view: z.enum(['all', 'human', 'ai']).optional() }),
})
