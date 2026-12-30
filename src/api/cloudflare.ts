import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requestSchema, type StatsQuery } from '../model'
import { requireAdmin } from '../server/auth.server'
import { cloudflareForSite } from '../server/cloudflare.server'
import {
  edgeLimits,
  edgeOverview,
  edgeDetails,
} from '../server/cloudflare-panel.server'
import { windows } from '../server/storage.server'

async function context(query: StatsQuery, at: number) {
  const user = await requireAdmin(query.siteId)
  const site = user.sites.find((s) => s.id === query.siteId)!
  const cf = await cloudflareForSite(site.id)
  if (!cf) throw Error('Cloudflare not connected')
  const [limits, range] = await Promise.all([
    edgeLimits(cf),
    windows(query, site.timezone, at),
  ])
  return { cf, limits, ...range }
}

export const getEdgeOverview = createServerFn({ method: 'POST' })
  .validator(requestSchema)
  .handler(async ({ data }) => {
    const at = Date.now()
    const { cf, limits, current, comparison } = await context(data, at)
    const [overview, prior] = await Promise.all([
      edgeOverview(cf, current, limits),
      comparison
        ? edgeOverview(cf, comparison, limits)
            .then((r) => r.totals)
            .catch(() => null)
        : undefined,
    ])
    return { ...overview, prior, at }
  })

export const getEdgeDetails = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      query: requestSchema,
      at: z
        .int()
        .nonnegative()
        .refine((at) => at <= Date.now()),
      tab: z.enum(['errors', 'paths', 'top']),
      agent: z.string().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { cf, limits, current } = await context(data.query, data.at)
    return edgeDetails(cf, current, limits, data.tab, data.agent)
  })
