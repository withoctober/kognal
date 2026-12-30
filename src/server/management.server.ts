import type { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { optionsSchema, type Options } from '../lib/collection'
import type {
  newSite,
  siteChanges,
  goalSchema,
  funnelSchema,
  segmentSchema,
} from '../lib/management'
import { siteHost } from '../lib/integration-accounts'
import { dimensionKeys } from '../model'
import { ipHash, publicIP } from './collection.server'

export async function addSite(data: z.infer<typeof newSite>) {
  const host = siteHost(data.host)
  if (!host) return { error: 'INVALID_SITE_CONFIG' }
  try {
    new Intl.DateTimeFormat('en', { timeZone: data.timezone })
  } catch {
    return { error: 'INVALID_SITE_CONFIG' }
  }
  const [site] =
    await sql`INSERT INTO sites(host,timezone) VALUES(${host},${data.timezone})
 ON CONFLICT (host) DO UPDATE SET host=excluded.host RETURNING id`
  return { id: String(site.id) }
}
type GeneralPatch = {
  section: 'general'
  site: { hosts?: string[]; excludedReferrers?: string[] }
  analytics: Partial<Options['analytics']>
  replay?: Partial<Options['replay']>
}
export async function updateOptions(
  siteId: string,
  host: string,
  changes: z.infer<typeof siteChanges> | GeneralPatch,
) {
  return sql.begin(async (tx) => {
    // Serialize section updates so each one merges into the latest saved options.
    const [row] =
      await tx`SELECT options,(SELECT visitor_secret FROM admin) AS visitor_secret FROM sites WHERE id=${siteId} FOR UPDATE`
    const options = optionsSchema.parse(row.options)
    switch (changes.section) {
      case 'feature':
        if (changes.feature === 'replay') options.replay.enabled = changes.enabled
        else options.analytics[changes.feature] = changes.enabled
        break
      case 'general':
        if (
          changes.site.hosts?.some(
            (h) =>
              !h.endsWith('.' + host) || !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(h),
          )
        )
          return 'INVALID_SUBDOMAIN'
        if (changes.site.hosts) options.site.hosts = changes.site.hosts
        if ('excludedReferrers' in changes.site && changes.site.excludedReferrers)
          options.site.excludedReferrers = changes.site.excludedReferrers
        Object.assign(options.analytics, changes.analytics)
        if ('replay' in changes) Object.assign(options.replay, changes.replay)
        break
      case 'exclusions': {
        if (!changes.ips.every(publicIP)) return 'INVALID_PUBLIC_IP'
        const ipHashes = Array.from(
          new Set([
            ...changes.site.ipHashes.filter((h) =>
              options.site.ipHashes.includes(h),
            ),
            ...changes.ips.map((ip) => ipHash(row.visitor_secret, siteId, ip)),
          ]),
        )
        if (ipHashes.length > 100) return 'IP_LIMIT'
        options.site = {
          ...options.site,
          ...changes.site,
          excludedReferrers:
            changes.site.excludedReferrers ?? options.site.excludedReferrers,
          ipHashes,
        }
        break
      }
      case 'alerts':
        options.alerts = changes.alerts
        break
      case 'replay':
        Object.assign(options.replay, changes.replay)
        break
    }
    if (
      [...options.site.paths, ...options.replay.excludePaths].some(
        (p) => !p.startsWith('/'),
      )
    )
      return 'INVALID_PATH'
    await tx`UPDATE sites SET options=${tx.json(options)} WHERE id=${siteId}`
    if (changes.section === 'alerts')
      await tx`DELETE FROM quality_alerts WHERE site_id=${siteId}
          AND ((kind='bots' AND NOT ${options.alerts.bots}) OR (kind='suspicious' AND NOT ${options.alerts.suspicious})
            OR (kind LIKE 'anomaly:%' AND NOT ${options.alerts.anomalies}))`
    return options
  })
}

export type RuleKind = 'goals' | 'segments' | 'funnels'

export async function listRules(siteId: string, kind: RuleKind) {
  switch (kind) {
    case 'goals':
      return sql`SELECT id,label,kind,value,props FROM goals WHERE site_id=${siteId} ORDER BY label,id`
    case 'funnels':
      return sql`SELECT id,label,steps FROM funnels WHERE site_id=${siteId} ORDER BY label,id`
    case 'segments':
      return sql`SELECT id,label,conditions FROM segments WHERE site_id=${siteId} AND NOT (conditions ? 'user_id') ORDER BY label,id`
  }
}

export async function ensureEventGoal(siteId: string, name: string) {
  await sql`INSERT INTO goals(site_id,kind,value,label) VALUES (${siteId},'event',${name},${name.slice(0, 64)})
    ON CONFLICT(site_id,kind,value,props) DO NOTHING`
}

export async function removeEventGoal(siteId: string, name: string, id?: string) {
  // A goal may have been edited or replaced while the confirmation was open.
  await sql`DELETE FROM goals WHERE site_id=${siteId} AND kind='event'
    AND value=${name} AND props='{}' ${id ? sql`AND id=${id}` : sql``}`
}

export async function writeGoal(
  siteId: string,
  g: z.infer<typeof goalSchema>,
  id?: string,
) {
  const [saved] = id
    ? await sql`UPDATE goals SET label=${g.label},kind=${g.kind},value=${g.value},props=${sql.json(g.props)}
      WHERE site_id=${siteId} AND id=${id} RETURNING id`
    : await sql`INSERT INTO goals(site_id,kind,value,label,props) VALUES (${siteId},${g.kind},${g.value},${g.label},${sql.json(g.props)})
      ON CONFLICT(site_id,kind,value,props) DO UPDATE SET label=excluded.label RETURNING id`
  return saved?.id as string | undefined
}

export async function writeFunnel(
  siteId: string,
  { label, steps }: z.infer<typeof funnelSchema>,
  id?: string,
) {
  const [saved] = id
    ? await sql`UPDATE funnels SET label=${label},steps=${sql.json(steps)} WHERE id=${id} AND site_id=${siteId} RETURNING id`
    : await sql`INSERT INTO funnels(site_id,label,steps) VALUES(${siteId},${label},${sql.json(steps)}) RETURNING id`
  return saved?.id as string | undefined
}

export async function writeSegment(
  siteId: string,
  { label, conditions }: z.infer<typeof segmentSchema>,
  id?: string,
  publicOnly = false,
) {
  const rules = sql.json(
    Object.fromEntries(
      dimensionKeys
        .filter((k) => conditions[k])
        .map((k) => [k, conditions[k]!]),
    ),
  )
  const [saved] = id
    ? await sql`UPDATE segments SET label=${label},conditions=${rules} WHERE id=${id} AND site_id=${siteId}
        AND (NOT ${publicOnly} OR NOT (conditions ? 'user_id')) RETURNING id`
    : await sql`INSERT INTO segments(site_id,label,conditions) VALUES(${siteId},${label},${rules}) RETURNING id`
  return saved?.id as string | undefined
}

export async function removeRule(
  siteId: string,
  kind: RuleKind,
  id: string,
  publicOnly = false,
) {
  const guard =
    publicOnly && kind === 'segments'
      ? sql`AND NOT (conditions ? 'user_id')`
      : sql``
  const result =
    await sql`DELETE FROM ${sql(kind)} WHERE id=${id} AND site_id=${siteId} ${guard}`
  return result.count > 0
}
