import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requireAdmin } from '../server/auth.server'
import { issueFilters, issueStatus } from '../lib/issues'
import { changeIssue } from '../server/errors.server'
import { breakdowns, vitals } from '../lib/vitals'
import { performanceRanking, performanceReport } from '../server/performance.server'
import { heatmapDetails, heatmapPages, issueReport } from '../server/signals.server'
import { requestSchema } from '../model'
import { sharedSearch } from '../lib/replays'
import { sql } from '../../scripts/database.mjs'
import { optionsSchema } from '../lib/collection'

export const signalSearch = sharedSearch.extend({
  ...issueFilters.shape,
  tab: z.enum(['performance', 'errors']).optional().catch(undefined),
  vital: z.enum(vitals).optional().catch(undefined),
  breakdown: z.enum(breakdowns).optional().catch(undefined),
  selected: z.string().max(20).optional().catch(undefined),
})
export const getSignals = createServerFn({ method: 'POST' })
  .validator(
    signalSearch.extend({
      siteId: z.uuid(),
      mode: z.enum(['performance', 'heatmaps']),
    }),
  )
  .handler(async ({ data }) => {
    const user = await requireAdmin(data.siteId)
    const site = user.sites.find((s) => s.id === data.siteId)!
    const [row] = await sql`SELECT options FROM sites WHERE id=${site.id}`
    const { analytics } = optionsSchema.parse(row.options)
    const enabled = analytics[data.mode]
    const q = requestSchema.parse(data)
    if (data.mode === 'heatmaps')
      return { enabled, ...(await heatmapPages(q, site.timezone)) }
    if (data.tab === 'errors')
      return {
        enabled,
        ...(await issueReport(q, site.timezone, data.selected, data)),
      }
    return { enabled, ...(await performanceReport(q, site.timezone)) }
  })

const detailQuery = sharedSearch.extend({
  siteId: z.uuid(),
  at: z
    .int()
    .nonnegative()
    .refine((at) => at <= Date.now()),
})

export const getPerformanceRanking = createServerFn({ method: 'POST' })
  .validator(detailQuery.extend({ breakdown: z.enum(breakdowns) }))
  .handler(async ({ data }) => {
    const user = await requireAdmin(data.siteId)
    const site = user.sites.find((s) => s.id === data.siteId)!
    return performanceRanking(
      requestSchema.parse(data),
      site.timezone,
      data.breakdown,
      data.at,
    )
  })

export const getHeatmapDetails = createServerFn({ method: 'POST' })
  .validator(detailQuery.extend({ selected: z.string().regex(/^\d{1,20}$/) }))
  .handler(async ({ data }) => {
    const user = await requireAdmin(data.siteId)
    const site = user.sites.find((s) => s.id === data.siteId)!
    return heatmapDetails(
      requestSchema.parse(data),
      site.timezone,
      data.selected,
      data.at,
    )
  })

export const setIssueStatus = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      siteId: z.uuid(),
      key: z.string().regex(/^\d{1,20}$/),
      status: issueStatus,
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await changeIssue(data.siteId, data.key, data.status)
  })
