import { Temporal } from '@js-temporal/polyfill'
import { query } from '../../scripts/clickhouse.mjs'
import { dateBounds } from './analytics/scope.server'
import { google, googleConnection, googleReport } from './google.server'
import type { StatsQuery } from '../model'
import { describeWindow, reportWindows, type Window } from './ranges.server'

const dimensions = {
  trend: 'DATE',
  page: 'PAGE_URL',
  country: 'COUNTRY_CODE',
  device: 'PLATFORM_TYPE_CODE',
}
type Tab = keyof typeof dimensions
type Values = {
  revenue: number
  views: number
  impressions: number
  clicks: number
}
const empty = (): Values => ({
  revenue: 0,
  views: 0,
  impressions: 0,
  clicks: 0,
})
function add(target: Values, row: Values) {
  target.revenue += row.revenue
  target.views += row.views
  target.impressions += row.impressions
  target.clicks += row.clicks
}
function adMetrics(row: Values) {
  return {
    ...row,
    rpm: row.views ? (row.revenue * 1000) / row.views : null,
    ctr: row.impressions ? (row.clicks * 100) / row.impressions : null,
  }
}

export function adsenseReportUrl(
  account: string,
  options: {
    dateRange?: string
    startDate?: string
    endDate?: string
    params?: Record<string, string | number | string[] | undefined>
    filters?: string[]
  },
) {
  const url = new URL(
    'https://adsense.googleapis.com/v2/' + account + '/reports:generate',
  )
  const p = url.searchParams
  p.set('dateRange', options.dateRange ?? 'CUSTOM')
  for (const [name, value] of Object.entries({
    startDate: options.startDate,
    endDate: options.endDate,
  })) {
    if (!value) continue
    const { year, month, day } = Temporal.PlainDate.from(value)
    p.set(name + '.year', String(year))
    p.set(name + '.month', String(month))
    p.set(name + '.day', String(day))
  }
  for (const [name, value] of Object.entries(options.params ?? {})) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value])
      p.append(name, String(item))
  }
  for (const f of options.filters ?? []) p.append('filters', f)
  return url
}

export async function fetchAds(
  access: string,
  resource: string,
  host: string,
  tab: Tab,
  from: string,
  to: string,
) {
  const account = resource.split('/sites/')[0]
  const metrics =
    tab === 'trend'
      ? ['ESTIMATED_EARNINGS', 'PAGE_VIEWS', 'IMPRESSIONS', 'CLICKS']
      : ['ESTIMATED_EARNINGS', 'PAGE_VIEWS']
  const url = adsenseReportUrl(account, {
    startDate: from,
    endDate: to,
    params: {
      reportingTimeZone: 'ACCOUNT_TIME_ZONE',
      dimensions: dimensions[tab],
      metrics,
    },
    filters: ['DOMAIN_CODE==' + host],
  })
  const result = await google(url.href, {
    headers: { Authorization: 'Bearer ' + access },
  })
  const headers: { name: string; currencyCode?: string }[] =
    result.headers ?? []
  const index = Object.fromEntries(headers.map((h, i) => [h.name, i]))
  const currency = headers[index.ESTIMATED_EARNINGS]?.currencyCode
  if (
    !currency ||
    [dimensions[tab], ...metrics].some((k) => index[k] === undefined)
  )
    throw Error('Incomplete AdSense columns')
  const rows = result.rows ?? []
  const truncated = Number(result.totalMatchedRows) > rows.length
  if (tab === 'trend' && truncated) throw Error('Incomplete AdSense trend')
  const groups = new Map<string, Values>()
  for (const { cells } of rows) {
    let key: string = cells[index[dimensions[tab]]].value
    if (tab === 'page') {
      if (!URL.canParse(key)) continue
      const page = new URL(key)
      if (
        !['https:', 'http:'].includes(page.protocol) ||
        page.hostname !== host
      )
        continue
      key = page.pathname
    }
    const target = groups.get(key) ?? empty()
    add(target, {
      revenue: Number(cells[index.ESTIMATED_EARNINGS].value),
      views: Number(cells[index.PAGE_VIEWS].value),
      impressions: tab === 'trend' ? Number(cells[index.IMPRESSIONS].value) : 0,
      clicks: tab === 'trend' ? Number(cells[index.CLICKS].value) : 0,
    })
    groups.set(key, target)
  }
  const totals = empty()
  const items = Array.from(groups, ([label, row]) => {
    add(totals, row)
    return { label, ...adMetrics(row) }
  })
  return {
    currency,
    fetchedAt: Date.now(),
    items,
    totals: adMetrics(totals),
    partial: truncated || !!result.warnings?.length,
  }
}

// AdSense has no hourly dimension. A rolling view shows only the account's current day.
export function adTodayWindow(
  q: StatsQuery,
  timezone: string,
  at = Date.now(),
) {
  return reportWindows(
    q.period === '24h' ? { ...q, period: 'today', compare: 'off' } : q,
    timezone,
    undefined,
    at,
  )
}

export async function adReport(siteId: string, window: Window, tab: Tab) {
  const c = await googleConnection(siteId, 'adsense')
  if (!c?.timezone) throw Error('AdSense resource unavailable')
  const { from, to, labels } = describeWindow(window, 'day', false)
  const today = Temporal.Now.plainDateISO(c.timezone)
  const first = tab === 'page' ? today.subtract({ days: 29 }).toString() : from
  const start = from < first ? first : from
  const end = to > today.toString() ? today.toString() : to
  if (start > end) return null
  const report = await googleReport(c, [tab, start, end], end, (token) =>
    fetchAds(token, c.resource, c.host, tab, start, end),
  )
  const days = labels.filter((d) => d >= start && d <= end)
  return {
    ...report,
    days,
    from: start,
    to: end,
    timezone: c.timezone,
    host: c.host,
    partial: report.partial || start !== from || end !== to,
  }
}

export async function adTraffic(siteId: string, window: Window) {
  const c = await googleConnection(siteId, 'adsense')
  if (!c?.timezone) throw Error('AdSense resource unavailable')
  const { from, to } = describeWindow(window, 'day', false)
  const start = Temporal.PlainDate.from(from).toZonedDateTime(
    c.timezone,
  ).epochMilliseconds
  const end = Temporal.PlainDate.from(to)
    .add({ days: 1 })
    .toZonedDateTime(c.timezone).epochMilliseconds
  const rows = await query(
    `SELECT toString(toDate(fromUnixTimestamp64Milli(event_ms),{timezone:String})) AS day,count() AS views
    FROM pageviews PREWHERE site_id={site:UUID}
      AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
      AND event_ms>={start:Int64} AND event_ms<{end:Int64}
    WHERE bot_category='' AND host={host:String} GROUP BY day`,
    {
      site: siteId,
      host: c.host,
      timezone: c.timezone,
      start,
      end,
      ...dateBounds(start, end),
    },
  )
  return Object.fromEntries(
    rows.map((r: { day: string; views: number }) => [r.day, r.views]),
  ) as Record<string, number>
}
