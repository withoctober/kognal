import { createServerFn } from '@tanstack/react-start'
import { Temporal } from '@js-temporal/polyfill'
import { bindingsSchema, choice } from './integration-accounts'
import { applyBindings } from '../server/site-bindings.server'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { requireAdmin } from '../server/auth.server'
import { keyReady, seal } from '../server/credentials.server'
import { errors } from '../server/cloudflare.server'
import { googleReady } from '../server/google.server'
import { startGoogle } from '../server/oauth.server'
import { selectProperty } from '../server/search-access.server'
import { issueToken } from '../server/tokens.server'

export const getIntegrations = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data: id }) => {
    await requireAdmin(id)
    const rows = await sql<
      {
        provider: string
        resource: string | null
        account_id: string | null
        properties: string[]
      }[]
    >`
      SELECT provider,resource,account_id,coalesce(config->'properties','[]') AS properties
      FROM integration_connections WHERE site_id=${id}`
    const cloud = rows.find((r) => r.provider === 'cloudflare')
    const google = rows.find((r) => r.provider === 'google')
    const adsense = rows.find((r) => r.provider === 'adsense')
    const tokens = await sql<
      {
        id: string
        name: string
        scope: 'site' | 'annotations'
        expires: Date | null
        used: Date | null
      }[]
    >`SELECT id,name,scope,expires_at AS expires,last_used_at AS used FROM stats_tokens WHERE site_id=${id} ORDER BY name,id`
    return {
      cloud: cloud?.resource,
      cloudAccount: cloud?.account_id,
      search: google && { ...google, property: google.resource },
      adsense,
      tokens: Array.from(tokens),
      ready: keyReady(),
      google: googleReady(),
    }
  })
export const changeIntegration = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      siteId: z.uuid(),
      action: z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('cloud'),
          zone: z
            .string()
            .trim()
            .regex(/^[a-f0-9]{32}$/i),
          token: z.string().trim().min(1).max(1024),
        }),
        z.object({
          kind: z.literal('disconnect'),
          service: z.enum(['cloud', 'google', 'adsense']),
        }),
        z.object({ kind: z.literal('google') }),
        z.object({
          kind: z.literal('bind'),
          bindings: bindingsSchema.extend({ adsense: choice.optional() }),
        }),
        z.object({ kind: z.literal('select'), property: z.string().min(1) }),
        z.object({
          kind: z.literal('issue'),
          name: z.string().trim().min(1).max(64),
          scope: z.enum(['site', 'annotations']).default('site'),
          expires: z.iso.datetime().optional(),
        }),
        z.object({ kind: z.literal('revoke'), id: z.uuid() }),
      ]),
    }),
  )
  .handler(async ({ data: { siteId, action: a } }) => {
    const user = await requireAdmin(siteId)
    switch (a.kind) {
      case 'bind': {
        const host = user.sites.find((s) => s.id === siteId)!.host
        await applyBindings([{ host, bindings: a.bindings }], 'replace')
        break
      }
      case 'cloud': {
        const host = user.sites.find((s) => s.id === siteId)!.host
        const end = Temporal.Now.zonedDateTimeISO('UTC')
        await errors({ ...a, host }, { start: end.subtract({ hours: 1 }), end })
        await sql`INSERT INTO integration_connections(site_id,provider,resource,token) VALUES(${siteId},'cloudflare',${a.zone},${seal('cf:' + siteId, a.token)})
        ON CONFLICT(site_id,provider) DO UPDATE SET account_id=NULL,resource=excluded.resource,token=excluded.token`
        break
      }
      case 'disconnect':
        await sql`DELETE FROM integration_connections WHERE site_id=${siteId}
          AND provider=${a.service === 'cloud' ? 'cloudflare' : a.service}`
        break
      case 'google':
        return { url: startGoogle(siteId) }
      case 'select':
        await selectProperty(siteId, a.property)
        break
      case 'issue':
        return { token: await issueToken(siteId, a.name, a.expires, a.scope) }
      case 'revoke':
        await sql`DELETE FROM stats_tokens WHERE site_id=${siteId} AND id=${a.id}`
        break
    }
    return {}
  })

export const getAccountTokens = createServerFn({ method: 'POST' }).handler(
  async () => {
    await requireAdmin()
    const rows = await sql<
      {
        id: string
        name: string
        scope: 'read' | 'manage'
        expires: Date | null
        used: Date | null
      }[]
    >`SELECT id,name,scope,expires_at AS expires,last_used_at AS used
    FROM stats_tokens WHERE site_id IS NULL ORDER BY name,id`
    return Array.from(rows)
  },
)

export const changeAccountToken = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('issue'),
        name: z.string().trim().min(1).max(64),
        scope: z.enum(['read', 'manage']),
        expires: z.iso.datetime().optional(),
      }),
      z.object({ kind: z.literal('revoke'), id: z.uuid() }),
    ]),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    if (data.kind === 'issue')
      return {
        token: await issueToken(null, data.name, data.expires, data.scope),
      }
    await sql`DELETE FROM stats_tokens WHERE site_id IS NULL AND id=${data.id}`
    return {}
  })
