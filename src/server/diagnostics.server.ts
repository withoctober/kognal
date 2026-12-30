import { sql } from '../../scripts/database.mjs'
import { query } from '../../scripts/clickhouse.mjs'
import { uuidSchema } from '../lib/collect-protocol'
import { optionsSchema } from '../lib/collection'
import type { PropertyDrop } from '../lib/properties'
import { logError } from './logger.server'

export type CollectionSample = { site?: unknown; excluded: number }
type Counter = {
  site: string
  minute: string
  endpoint: string
  status: number
  requests: number
  excluded: number
}

const pending = new Map<string, Counter>()
let timer: NodeJS.Timeout | undefined

// Batch counters off the ingestion path. Never retain request bodies, IPs or URLs.
export function recordCollection(
  request: Request,
  sample: CollectionSample,
  status: number,
) {
  const url = new URL(request.url)
  const endpoint = url.pathname.split('/').at(-1)
  if (endpoint !== 'events' && endpoint !== 'replays') return
  const key = uuidSchema.safeParse(sample.site ?? url.searchParams.get('site'))
  if (!key.success) return
  const site = key.data.toLowerCase()
  const minute = new Date(Math.floor(Date.now() / 60000) * 60000).toISOString()
  const id = [site, minute, endpoint, status].join('/')
  const row = pending.get(id) ?? {
    site,
    minute,
    endpoint,
    status,
    requests: 0,
    excluded: 0,
  }
  row.requests++
  row.excluded += sample.excluded
  pending.set(id, row)
  timer ??= setTimeout(() => {
    timer = undefined
    void flushCounts().catch((error) =>
      logError('diagnostics.flush_failed', error),
    )
  }, 5000).unref()
}

async function flushCounts() {
  const rows = Array.from(pending.values())
  pending.clear()
  await sql`INSERT INTO collection_counts AS c
    SELECT s.id, r.minute, r.endpoint, r.status, r.requests, r.excluded
    FROM jsonb_to_recordset(${sql.json(rows)}::jsonb)
      AS r(site uuid, minute timestamptz, endpoint text, status int, requests int, excluded int)
    JOIN sites s ON s.public_key=r.site
    ON CONFLICT(site_id,minute,endpoint,status) DO UPDATE
      SET requests=c.requests+excluded.requests, excluded=c.excluded+excluded.excluded`
}

type EventCheck = { name: string; hits: number; latest: number; keys: string[] }

export async function managedEvents(site: string) {
  const [events, goals] = await Promise.all([
    query(
      `SELECT name,count() AS hits,toUnixTimestamp64Milli(max(received_at)) AS latest,
        arraySort(groupUniqArrayArray(JSONExtractKeys(props))) AS keys
      FROM events PREWHERE site_id={site:UUID} WHERE bot_category=''
      GROUP BY name ORDER BY latest DESC,name`,
      { site },
    ) as Promise<EventCheck[]>,
    sql<{ id: string; label: string; value: string }[]>`
      SELECT id,label,value FROM goals
      WHERE site_id=${site} AND kind='event' AND props='{}' ORDER BY value`,
  ])
  const byName = new Map(goals.map((goal) => [goal.value, goal]))
  const rows = events.map((event) => {
    const goal = byName.get(event.name)
    byName.delete(event.name)
    return { ...event, goal }
  })
  // Keep configured goals manageable before the first hit or after data expires.
  for (const goal of byName.values())
    rows.push({ name: goal.value, keys: [], hits: 0, latest: 0, goal })
  return rows
}

type DropCounter<T> = T & {
  minutes: Map<number, number>
  latest: number
}
type EventDropEntry = DropCounter<{ reason: string; name: string }>
type PropDropEntry = DropCounter<{ reason: string; event: string; key: string }>
type SiteDrops = {
  events: Map<string, EventDropEntry>
  properties: Map<string, PropDropEntry>
}

const MAX_DROP_SITES = 256
const MAX_DROP_ENTRIES = 50
const DROP_WINDOW_MINUTES = 24 * 60
const siteDrops = new Map<string, SiteDrops>()

function bucketFor(siteId: string): SiteDrops {
  let bucket = siteDrops.get(siteId)
  if (bucket) {
    siteDrops.delete(siteId)
    siteDrops.set(siteId, bucket)
    return bucket
  }
  if (siteDrops.size >= MAX_DROP_SITES) {
    const oldest = siteDrops.keys().next().value
    if (oldest !== undefined) siteDrops.delete(oldest)
  }
  bucket = { events: new Map(), properties: new Map() }
  siteDrops.set(siteId, bucket)
  return bucket
}

// Match collection_counts' minute resolution without retaining individual hits.
function increment<T>(
  map: Map<string, DropCounter<T>>,
  id: string,
  entry: T,
  now: number,
  count: number,
) {
  const item = map.get(id) ?? {
    ...entry, latest: now, minutes: new Map<number, number>(),
  }
  const minute = Math.floor(now / 60000)
  for (const key of item.minutes.keys()) {
    if (key > minute - DROP_WINDOW_MINUTES) break
    item.minutes.delete(key)
  }
  item.minutes.set(minute, (item.minutes.get(minute) ?? 0) + count)
  item.latest = now
  map.delete(id)
  map.set(id, item)
  if (map.size > MAX_DROP_ENTRIES) map.delete(map.keys().next().value!)
}

function recentDrops<T>(map: Map<string, DropCounter<T>>, now: number) {
  const cutoff = Math.floor(now / 60000) - DROP_WINDOW_MINUTES
  return Array.from(map.values())
    .filter(({ latest }) => Math.floor(latest / 60000) > cutoff)
    .map(({ minutes, ...entry }) => {
      let count = 0
      for (const [minute, hits] of minutes) if (minute > cutoff) count += hits
      return { ...entry, count }
    })
    .sort((a, b) => b.latest - a.latest)
}

export function recordEventDrop(
  siteId: string,
  reason: string,
  name = '',
  count = 1,
  now = Date.now(),
) {
  if (!count) return
  const bucket = bucketFor(siteId)
  const cleanName = name.slice(0, 128)
  const id = reason + '\0' + cleanName
  increment(bucket.events, id, { reason, name: cleanName }, now, count)
}

export function recordPropertyDrops(
  siteId: string,
  eventName: string,
  drops: PropertyDrop[],
  now = Date.now(),
) {
  if (!drops.length) return
  const bucket = bucketFor(siteId)
  const cleanEvent = eventName.slice(0, 128)
  for (const drop of drops) {
    const id = drop.reason + '\0' + cleanEvent + '\0' + drop.key
    increment(bucket.properties, id, { ...drop, event: cleanEvent }, now, 1)
  }
}

export function getDiagnosticsDrops(
  siteId: string,
  event?: string,
  now = Date.now(),
) {
  const bucket = siteDrops.get(siteId)
  if (!bucket) return { events: [], properties: [] }
  const events = recentDrops(bucket.events, now)
    .filter((entry) => !event || entry.name === event)
  const properties = recentDrops(bucket.properties, now)
    .filter((entry) => !event || entry.event === event)
  return { events, properties }
}

export function resetDiagnosticsDrops(siteId?: string) {
  if (siteId) siteDrops.delete(siteId)
  else siteDrops.clear()
}

type StatusCount = {
  endpoint: string
  status: number
  requests: number
  excluded: number
  latest: Date
}

export type DiagnosticsOptions = {
  event?: string
  environment?: string
  minutes?: number
}

type RecentEventRow = {
  name: string
  automatic: number
  path: string
  host: string
  event_ms: number
  app_version: string
  environment: string
  props: string
}

function parsePropsJson(raw: string) {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export async function diagnostics(
  site: string,
  options: DiagnosticsOptions = {},
  includeSamples = true,
) {
  const now = Date.now()
  const since = now - 86400000
  const recentMinutes = Math.min(1440, Math.max(1, options.minutes ?? 15))
  const recentSince = now - recentMinutes * 60000
  const params = {
    site,
    since,
    day: new Date(since).toISOString().slice(0, 10),
    recentSince,
    recentDay: new Date(recentSince).toISOString().slice(0, 10),
    ...(options.event ? { event: options.event } : {}),
    ...(options.environment ? { environment: options.environment } : {}),
  }
  const recent = `site_id={site:UUID} AND event_date>={day:Date} AND event_ms>={since:Int64}`
  const recentSampleWhere = [
    `bot_category=''`,
    ...(options.event ? [`name={event:String}`] : []),
    ...(options.environment ? [`environment={environment:String}`] : []),
  ].join(' AND ')
  const [counts, [settings], [last], events, [coverage], recentRows] =
    await Promise.all([
      sql<
        StatusCount[]
      >`SELECT endpoint,status,sum(requests)::int AS requests,sum(excluded)::int AS excluded,max(minute) AS latest
      FROM collection_counts WHERE site_id=${site} AND minute>now()-interval '24 hours'
      GROUP BY endpoint,status ORDER BY endpoint,status`,
      sql`SELECT s.options, c.site_id IS NOT NULL AS cloud, g.resource AS property, a.site_id IS NOT NULL AS adsense
      FROM sites s LEFT JOIN integration_connections c ON c.site_id=s.id AND c.provider='cloudflare'
      LEFT JOIN integration_connections g ON g.site_id=s.id AND g.provider='google'
      LEFT JOIN integration_connections a ON a.site_id=s.id AND a.provider='adsense' WHERE s.id=${site}`,
      query(
        `SELECT event_ms,sdk_version AS sdk,sdk_variant AS variant
      FROM pageviews WHERE site_id={site:UUID} AND bot_category=''
      ORDER BY event_date DESC,event_ms DESC LIMIT 1`,
        params,
      ),
      query(
        `SELECT name,count() AS hits,max(event_ms) AS latest,
        arraySort(groupUniqArrayArray(JSONExtractKeys(props))) AS keys
      FROM events PREWHERE ${recent}
      WHERE NOT automatic AND bot_category=''
      GROUP BY name ORDER BY latest DESC,name LIMIT 50`,
        params,
      ),
      query(
        `SELECT count() AS pv, countIf(page_id IN (
        SELECT page_id FROM replay_chunks FINAL PREWHERE ${recent} WHERE seq=0 AND has_full_snapshot
      )) AS recorded FROM pageviews PREWHERE ${recent}
      WHERE bot_category=''`,
        params,
      ),
      includeSamples
        ? (query(
            `SELECT name,automatic,path,host,event_ms,app_version,environment,props
      FROM events PREWHERE site_id={site:UUID} AND event_date>={recentDay:Date} AND event_ms>={recentSince:Int64}
      WHERE ${recentSampleWhere}
      ORDER BY event_ms DESC LIMIT 20`,
            params,
          ) as Promise<RecentEventRow[]>)
        : [],
    ])
  const { replay, analytics } = optionsSchema.parse(settings.options)
  return {
    counts: Array.from(counts),
    sdk: String(last?.sdk ?? ''),
    variant: String(last?.variant ?? ''),
    lastPage: last ? Number(last.event_ms) : null,
    events: events as EventCheck[],
    pv: Number(coverage.pv),
    recorded: Number(coverage.recorded),
    sampling: replay.enabled ? replay.sampleRate : null,
    adsense: Boolean(settings.adsense),
    performance: analytics.performance,
    cloud: Boolean(settings.cloud),
    search: Boolean(settings.property),
    propertyPolicy: {
      mode: analytics.propertyMode,
      keys: analytics.keys,
      blockedKeys: analytics.blockedKeys,
    },
    recentWindowMinutes: recentMinutes,
    recentEvents: recentRows.map((row) => ({
      name: row.name,
      automatic: Boolean(row.automatic),
      path: row.path,
      host: row.host,
      eventMs: Number(row.event_ms),
      appVersion: row.app_version,
      environment: row.environment,
      props: parsePropsJson(row.props),
    })),
    drops: getDiagnosticsDrops(site, options.event, now),
  }
}
