import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requestSchema, type StatsQuery } from '../model'
import { requireAdmin } from '../server/auth.server'
import { adReport, adTraffic, adTodayWindow } from '../server/adsense.server'
import { windows } from '../server/storage.server'
import { googleConnection, Revoked } from '../server/google.server'

async function range(q: StatsQuery) {
  const user = await requireAdmin(q.siteId)
  const site = user.sites.find((s) => s.id === q.siteId)!
  if (q.period === 'today' || q.period === '24h') {
    const connection = await googleConnection(q.siteId, 'adsense')
    if (!connection?.timezone) throw Error('AdSense resource unavailable')
    return adTodayWindow(q, connection.timezone)
  }
  return windows(q, site.timezone)
}

export const getAdOverview = createServerFn({ method: 'POST' })
  .validator(requestSchema)
  .handler(async ({ data }) => {
    const { current, comparison } = await range(data)
    try {
      const [report, prior] = await Promise.all([
        adReport(data.siteId, current, 'trend'),
        comparison
          ? adReport(data.siteId, comparison, 'trend').catch(() => null)
          : undefined,
      ])
      return { report, prior, error: null }
    } catch (error) {
      return {
        report: null,
        prior: null,
        error: error instanceof Revoked ? 'revoked' : 'failed',
      }
    }
  })
export const getAdDetails = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      query: requestSchema,
      tab: z.enum(['page', 'country', 'device']),
    }),
  )
  .handler(async ({ data: { query, tab } }) => {
    const { current } = await range(query)
    return adReport(query.siteId, current, tab)
  })
export const getAdTraffic = createServerFn({ method: 'POST' })
  .validator(requestSchema)
  .handler(async ({ data }) => {
    const { current } = await range(data)
    return adTraffic(data.siteId, current)
  })
