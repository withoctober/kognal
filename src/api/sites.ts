import { optionsSchema } from '../lib/collection'
import { bindingsSchema } from './integration-accounts'
import { applyBindings } from '../server/site-bindings.server'
import { newSite, siteChanges } from '../lib/management'
import { addSite, updateOptions } from '../server/management.server'
import { issueBotKey as issueKey } from '../server/bots.server'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { requireAdmin } from '../server/auth.server'
import { store } from '../server/storage.server'

export const createSite = createServerFn({ method: 'POST' })
  .validator(newSite.extend({ bindings: bindingsSchema.optional() }))
  .handler(async ({ data }) => {
    await requireAdmin()
    if (data.bindings?.cloudflare || data.bindings?.google) {
      const result = await applyBindings(
        [{ host: data.host, bindings: data.bindings }],
        'create',
        data.timezone,
      )
      return { id: result.siteId }
    }
    return addSite(data)
  })
export const listSiteSummaries = createServerFn().handler(async () => {
  const user = await requireAdmin()
  return store.summary(user.sites.map((s) => s.id))
})
export const issueBotKey = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAdmin(data)
    return issueKey(data)
  })

export const getSiteOptions = createServerFn()
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAdmin(data)
    const [site] = await sql`SELECT options FROM sites WHERE id=${data}`
    return optionsSchema.parse(site.options)
  })

export const updateSiteOptions = createServerFn({ method: 'POST' })
  .validator(z.object({ siteId: z.uuid(), changes: siteChanges }))
  .handler(async ({ data: { siteId, changes } }) => {
    const account = await requireAdmin(siteId)
    const host = account.sites.find((s) => s.id === siteId)!.host
    return updateOptions(siteId, host, changes)
  })

export const dismissAlert = createServerFn({ method: 'POST' })
  .validator(z.object({ siteId: z.uuid(), kind: z.string() }))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await sql`UPDATE quality_alerts SET dismissed=true WHERE site_id=${data.siteId} AND kind=${data.kind}`
  })
