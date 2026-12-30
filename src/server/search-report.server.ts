import { Temporal } from '@js-temporal/polyfill'
import {
  api,
  google,
  googleConnection,
  googleReport,
  Revoked,
} from './google.server'
import { optionsSchema } from '../lib/collection'
import { searchSchema, type GoalRule, type StatsQuery } from '../model'
import { scope } from './analytics/scope.server'
import { describeWindow, type Window } from './ranges.server'

type Row = {
  label: string
  clicks: number
  impressions: number
  ctr: number | null
  position: number | null
}

export function matchSiteUrl(label: string, hosts: string[]) {
  if (!URL.canParse(label)) return null
  const url = new URL(label)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.search ||
    url.hash ||
    !hosts.includes(url.hostname)
  )
    return null
  return { host: url.hostname, path: url.pathname }
}

const pacific = 'America/Los_Angeles'
const hour = 3600000

// Google groups hours by their start instant, including the UTC offset at DST changes.
export function searchHours(window: Window, now = Date.now()) {
  const start = Math.ceil(window.start.epochMilliseconds / hour) * hour
  const end = Math.ceil(window.end.epochMilliseconds / hour) * hour
  const date = (ms: number) =>
    Temporal.Instant.fromEpochMilliseconds(ms)
      .toZonedDateTimeISO(pacific)
      .toPlainDate()
  if (
    window.end.epochMilliseconds >
      window.start.add({ days: 7 }).epochMilliseconds ||
    Temporal.PlainDate.compare(date(start), date(now).subtract({ days: 9 })) < 0
  )
    return
  return {
    start,
    end,
    from: date(start).toString(),
    to: date(end - 1).toString(),
  }
}

type GoogleRow = {
  keys?: string[]
  clicks: number
  impressions: number
  position: number
}

function hourlyRows(rows: GoogleRow[], range: { start: number; end: number }) {
  const grouped = new Map<
    string,
    {
      label: string
      clicks: number
      impressions: number
      weightedPosition: number
    }
  >()
  let latest: number | null = null
  for (const row of rows) {
    const [stamp, label = ''] = row.keys!
    const time = Date.parse(stamp)
    if (!(time >= range.start && time < range.end)) continue
    latest = Math.max(latest ?? time, time)
    const sum = grouped.get(label) ?? {
      label,
      clicks: 0,
      impressions: 0,
      weightedPosition: 0,
    }
    sum.clicks += row.clicks
    sum.impressions += row.impressions
    sum.weightedPosition += row.position * row.impressions
    grouped.set(label, sum)
  }
  const result = [...grouped.values()].map(
    ({ label, clicks, impressions, weightedPosition }) => ({
      label,
      clicks,
      impressions,
      ctr: impressions ? clicks / impressions : null,
      position: impressions ? weightedPosition / impressions : null,
    }),
  )
  result.sort(
    (a, b) =>
      b.clicks - a.clicks ||
      b.impressions - a.impressions ||
      a.label.localeCompare(b.label),
  )
  return { latest, rows: result }
}

export function siteSearchFilters(property: string, host: string) {
  const parent =
    host &&
    property.startsWith('sc-domain:') &&
    property !== 'sc-domain:' + host
  return parent
    ? [
        {
          filters: [
            {
              dimension: 'page',
              operator: 'includingRegex',
              expression:
                '^https?://' +
                host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') +
                '(:[0-9]+)?/',
            },
          ],
        },
      ]
    : undefined
}

export async function fetchSearch(
  access: string,
  property: string,
  host: string,
  from: string,
  to: string,
  limit: number,
  offset: number,
  hours?: ReturnType<typeof searchHours>,
) {
  const dimensionFilterGroups = siteSearchFilters(property, host)
  const parent = !!dimensionFilterGroups
  async function metrics(kind: 'site' | 'query' | 'page') {
    const dimensions = kind === 'site' ? [] : [kind]
    const data = await google(
      api + '/' + encodeURIComponent(property) + '/searchAnalytics/query',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + access,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          startDate: from,
          endDate: to,
          dimensions: hours ? ['hour', ...dimensions] : dimensions,
          dimensionFilterGroups,
          aggregationType: parent || kind === 'page' ? 'byPage' : 'byProperty',
          dataState: hours ? 'hourly_all' : 'all',
          rowLimit: hours ? 25000 : kind === 'site' ? 1 : limit,
          startRow: hours || kind === 'site' ? 0 : offset,
        }),
      },
    )
    const rows: GoogleRow[] = data.rows ?? []
    if (hours)
      return { ...hourlyRows(rows, hours), partial: rows.length === 25000 }
    return {
      latest: null,
      partial: false,
      rows: rows.map((r): Row => ({
        label: r.keys?.[0] ?? '',
        clicks: r.clicks,
        impressions: r.impressions,
        ctr: r.impressions ? r.clicks / r.impressions : null,
        position: r.position,
      })),
    }
  }
  const [site, queries, pages] = await Promise.all([
    metrics('site'),
    metrics('query'),
    metrics('page'),
  ])
  return {
    totals: site.rows[0],
    through: site.latest,
    fetchedAt: Date.now(),
    partial: queries.partial || pages.partial,
    queries: queries.rows,
    pages: pages.rows,
  }
}

export async function searchReport(
  q: StatsQuery,
  timezone: string,
  goals: GoalRule[],
  window: Window,
  limit = 50,
  offset = 0,
) {
  const c = await googleConnection(q.siteId, 'google')
  if (!c) return null
  const { site: rules } = optionsSchema.parse(c.options)
  const hosts = Array.from(new Set([c.host, ...rules.hosts]))
  const { from, to } = describeWindow(window, 'day', false)
  const hours = searchHours(window)
  const base = {
    property: c.resource,
    from,
    to,
    hourly: !!hours,
    through: null,
    fetchedAt: null,
    partial: false,
  }
  if (hours && hours.start >= hours.end)
    return { ...base, error: null, totals: undefined, queries: [], pages: [] }
  if (q.period === '24h' && !hours)
    return {
      ...base,
      error: 'hourlyUnavailable',
      totals: undefined,
      queries: [],
      pages: [],
    }
  const result = await googleReport(
    c,
    hours ? ['hour', hours.start, hours.end] : [from, to, limit, offset],
    hours?.to ?? to,
    (access) =>
      fetchSearch(
        access,
        c.resource,
        c.host,
        hours?.from ?? from,
        hours?.to ?? to,
        limit,
        offset,
        hours,
      ),
  ).catch((error) => ({
    error: error instanceof Revoked ? 'revoked' : 'failed',
  }))
  if ('error' in result)
    return {
      ...base,
      error: result.error,
      totals: undefined,
      queries: [],
      pages: [],
    }
  const { totals, through, partial, fetchedAt } = result
  // Hourly rankings must be aggregated before pagination.
  const slice = (rows: Row[]) =>
    hours ? rows.slice(offset, offset + limit) : rows
  const queries = slice(result.queries)
  const pages = slice(result.pages)
  const targets = pages.map(({ label }) => matchSiteUrl(label, hosts))
  const s = scope(
    { ...searchSchema.parse({}), siteId: q.siteId },
    timezone,
    goals,
    window,
  )
  const mapped = targets.filter((t) => t !== null)
  const uniqueHosts = Array.from(new Set(mapped.map((m) => m.host)))
  const uniquePaths = Array.from(new Set(mapped.map((m) => m.path)))
  const entries = mapped.length
    ? await s.run<{
        host: string
        path: string
        entries: number
        converted: number
      }>(`SELECT host,path,count() AS entries,countIf(notEmpty(conversions)) AS converted
    FROM hits WHERE visit_seq=first_seq AND type='pageview'
      AND host IN (${uniqueHosts.map(s.bind).join(',')})
      AND path IN (${uniquePaths.map(s.bind).join(',')})
    GROUP BY host,path`)
    : []
  const byTarget = new Map(entries.map((e) => [e.host + '\0' + e.path, e]))
  return {
    ...base,
    error: null,
    through,
    partial,
    fetchedAt,
    totals,
    queries,
    pages: pages.map((p, i) => {
      const target = targets[i]
      const entry = target
        ? byTarget.get(target.host + '\0' + target.path)
        : undefined
      return {
        ...p,
        entries: target ? (entry?.entries ?? 0) : null,
        converted: target ? (entry?.converted ?? 0) : null,
      }
    }),
  }
}
