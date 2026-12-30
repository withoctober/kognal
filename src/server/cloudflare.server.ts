import { createHash } from 'node:crypto'
import { sql } from '../../scripts/database.mjs'
import { agents, identifyAgent } from '../../scripts/kognal-bots.mjs'
import { optionsSchema } from '../lib/collection'
import type { Interval, StatsQuery, Traffic, WebsiteErrors } from '../model'
import { hourStart, type Window } from './ranges.server'
import { unseal } from './credentials.server'
import { logError } from './logger.server'

export type Cloudflare = {
  zone: string
  token: string
  host: string
  hosts?: string[]
  accountId?: string
}

const CACHE_MAX = 200
const cfCache = new Map<string, { expiresAt: number; value: unknown }>()

export function clearCloudflareCache() {
  cfCache.clear()
}

export async function getCloudflare(q: StatsQuery) {
  if (q.view !== 'bots' && q.view !== 'quality') return
  return siteConnection(q.siteId)
}

async function siteConnection(siteId: string) {
  const [connection] = await sql<
    {
      host: string
      zone: string
      token: string
      account_id: string | null
      options: unknown
    }[]
  >`SELECT s.host,s.options,c.resource AS zone,c.account_id,coalesce(a.token,c.token) AS token
    FROM integration_connections c JOIN sites s ON s.id=c.site_id
    LEFT JOIN integration_accounts a ON a.id=c.account_id WHERE c.site_id=${siteId} AND c.provider='cloudflare'`
  if (!connection) return
  const { site: rules } = optionsSchema.parse(connection.options)
  const hosts = Array.from(new Set([connection.host, ...rules.hosts]))
  return {
    accountId: connection.account_id ?? undefined,
    zone: connection.zone,
    token: connection.token,
    host: connection.host,
    hosts,
  }
}

function decrypt(connection: Cloudflare, siteId: string) {
  const name = connection.accountId
    ? 'cloudflare:' + connection.accountId
    : 'cf:' + siteId
  return { ...connection, token: unseal(name, connection.token) }
}

export async function cloudflareForSite(siteId: string) {
  const connection = await siteConnection(siteId)
  if (!connection) return
  return decrypt(connection, siteId)
}

type Group = {
  count: number
  dimensions: {
    time: string
    userAgent: string
    clientRequestPath: string
    edgeResponseStatus: number
  }
}

export async function groups<T = Group>(
  cf: Cloudflare,
  window: Window,
  fields: string,
) {
  const start = window.start.toInstant().toString({ smallestUnit: 'second' })
  const end = window.end.toInstant().toString({ smallestUnit: 'second' })
  const hosts = Array.from(new Set(cf.hosts?.length ? cf.hosts : [cf.host]))
  const hostFilter =
    hosts.length > 1
      ? `clientRequestHTTPHost_in:${JSON.stringify(hosts)}`
      : `clientRequestHTTPHost:${JSON.stringify(hosts[0])}`
  const filter = `datetime_geq:"${start}" datetime_lt:"${end}" requestSource:"eyeball" ${hostFilter}`
  const live = window.end.epochMilliseconds >= Date.now() - 300000
  return zoneData<Record<string, T[]>>(
    cf,
    fields.replaceAll('FILTER', () => filter),
    live ? 30000 : 300000,
  )
}

export async function zoneData<T>(
  cf: Cloudflare,
  fields: string,
  ttl: number,
): Promise<T> {
  const query = `{viewer{zones(filter:{zoneTag:${JSON.stringify(cf.zone)}}){${fields}}}}`
  const cacheKey = createHash('sha256').update(cf.token).digest('hex') + query
  const now = Date.now()
  const cached = cfCache.get(cacheKey)
  if (cached && cached.expiresAt > now) return cached.value as T

  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + cf.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error('Cloudflare unavailable')
  const result = await response.json()
  const zone = result.data?.viewer?.zones?.[0]
  if (result.errors?.length || !zone) throw Error('Cloudflare query failed')
  const value = zone as T
  if (cfCache.size >= CACHE_MAX) {
    const first = cfCache.keys().next().value
    if (first !== undefined) cfCache.delete(first)
  }
  cfCache.set(cacheKey, { expiresAt: now + ttl, value })
  return value
}

export async function errors(
  cf: Cloudflare,
  window: Window,
): Promise<WebsiteErrors> {
  const fields = (key: string, status: string) => `
    ${key}:httpRequestsAdaptiveGroups(limit:1 filter:{FILTER ${status}}){count}
    ${key}Paths:httpRequestsAdaptiveGroups(limit:5 orderBy:[count_DESC] filter:{FILTER ${status}}){count dimensions{clientRequestPath}}`
  const result = await groups(
    cf,
    window,
    fields('missing', 'edgeResponseStatus:404') +
      fields('failed', 'edgeResponseStatus_geq:500 edgeResponseStatus_lt:600'),
  )
  function summary(key: string) {
    return {
      total: result[key][0]?.count ?? 0,
      paths: result[key + 'Paths'].map((r) => ({
        label: r.dimensions.clientRequestPath,
        count: r.count,
      })),
    }
  }
  return { '404': summary('missing'), '5xx': summary('failed') }
}

async function crawlers(
  cf: Cloudflare,
  window: Window,
  interval: Interval,
  size: number,
  q: StatsQuery,
  complete: boolean,
): Promise<Traffic> {
  const match = agents.map((a) => `{userAgent_like:"%${a.name}%"}`).join(' ')
  const start = interval === 'hour' ? hourStart(window.start) : window.start
  const time =
    interval === 'minute' ||
    start.minute !== 0 ||
    start.offsetNanoseconds % 3600000000000 !== 0
      ? 'datetimeMinute'
      : 'datetimeHour'
  const { bots } = await groups(
    cf,
    window,
    `bots:httpRequestsAdaptiveGroups(limit:10000 filter:{FILTER OR:[${match}]}){
    count dimensions{time:${time} userAgent clientRequestPath edgeResponseStatus}}`,
  )
  if (bots.length >= 10000) throw Error('Shorter date range required')
  const totals = Array<number>(size).fill(0)
  const ranks = new Map<string, Map<string, number>>()
  for (const { count, dimensions: d } of bots) {
    const agent = identifyAgent(d.userAgent)
    if (!agent) continue
    const labels = {
      agent: agent.name,
      platform: agent.platform,
      purpose: agent.purpose,
      verification: 'declared',
      path: d.clientRequestPath,
      status: String(d.edgeResponseStatus),
    }
    if (
      Object.entries(q.machine ?? {}).some(
        ([k, v]) => v && labels[k as keyof typeof labels] !== v,
      )
    )
      continue
    const ms = Math.max(0, Date.parse(d.time) - start.epochMilliseconds)
    const date = start.add({ milliseconds: ms }).toPlainDate()
    const days = start.toPlainDate().until(date).days
    const slot =
      interval === 'month'
        ? (date.year - start.year) * 12 + date.month - start.month
        : interval === 'day'
          ? days
          : interval === 'week'
            ? Math.floor(days / 7)
            : Math.floor(ms / (interval === 'hour' ? 3600000 : 60000))
    if (!Number.isInteger(slot) || slot >= size)
      throw Error('Invalid Cloudflare time bucket')
    totals[slot] += count
    for (const [key, label] of Object.entries(labels)) {
      const values = ranks.get(key) ?? new Map()
      values.set(label, (values.get(label) ?? 0) + count)
      ranks.set(key, values)
    }
  }
  const rankings = [...ranks].flatMap(([key, values]) =>
    [...values]
      .map(([label, count]) => ({ key, label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .slice(0, complete ? undefined : 100),
  )
  return {
    machine: true,
    counts: { total: totals, declared: totals },
    rankings,
  }
}

export async function cloudTraffic(
  connection: Cloudflare,
  window: Window,
  interval: Interval,
  size: number,
  q: StatsQuery,
  local?: Traffic,
  complete = false,
): Promise<Traffic> {
  try {
    const cf = decrypt(connection, q.siteId)
    if (!local)
      return {
        ...(await crawlers(cf, window, interval, size, q, complete)),
        cloudflare: 'ready',
      }
    return {
      ...local,
      websiteErrors: await errors(cf, window),
      cloudflare: 'ready',
    }
  } catch (error) {
    logError('cloudflare.query_failed', error, { siteId: q.siteId })
    return {
      ...(local ?? { machine: true, counts: { total: [] }, rankings: [] }),
      cloudflare: 'unavailable',
    }
  }
}
