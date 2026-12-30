import { formatRange } from '../i18n/format'
import { createI18n, type Locale } from '../i18n/index'
import { labelFor } from '../lib/country'
import { strToU8, zipSync } from 'fflate'
import { sql } from '../../scripts/database.mjs'
import {
  dimensionKeys,
  trafficMetrics,
  machineFields,
  intervals,
  dimensions,
  metrics,
  type GoalRule,
  type StatsQuery,
  type Stats,
} from '../model'
import type { Funnel } from '../lib/collection'
import { windows } from './storage.server'
import { scope, properties, slot } from './analytics/scope.server'
import {
  eventRows,
  goalStats,
  overview,
  pageRows,
  rankings,
} from './analytics/report.server'
import { clickhouseFunnel } from './analytics/clickhouse.server'
import { formatFunnel } from './analytics/funnel.server'
import { searchReport } from './search-report.server'
import { getCloudflare } from './cloudflare.server'

type Cell = string | number | null | undefined
function cell(value: Cell) {
  if (typeof value === 'number') return String(value)
  const text = value ?? ''
  const prefix = /^\s*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text) ? "'" : ''
  return '"' + prefix + text.replaceAll('"', '""') + '"'
}
function table(...header: string[]) {
  const lines = [header.map(cell).join(',')]
  return {
    add(...row: Cell[]) {
      lines.push(row.map(cell).join(','))
    },
    bytes() {
      return strToU8('\uFEFF' + lines.join('\r\n') + '\r\n')
    },
  }
}
export async function exportReports(
  input: StatsQuery,
  timezone: string,
  locale: Locale = 'en',
) {
  const i18n = createI18n(locale)
  const tr = i18n.t
  const { siteId } = input
  const { current, comparison, interval } = await windows(input, timezone)
  const q = {
    ...input,
    view:
      input.view === 'bots' || input.view === 'quality'
        ? ('all' as const)
        : input.view,
  }
  const goals = await sql<
    GoalRule[]
  >`SELECT id,label,kind,value,props FROM goals WHERE site_id=${siteId} ORDER BY label,id`
  const funnels = await sql<
    Funnel[]
  >`SELECT id,label,steps FROM funnels WHERE site_id=${siteId} AND (${q.funnel ?? null}::uuid IS NULL OR id=${q.funnel ?? null}) ORDER BY label,id`
  const cf = await getCloudflare({ ...q, view: 'bots' })
  const notes = table(tr('exports.item'), tr('exports.definition'))
  notes.add(tr('exports.site'), siteId)
  notes.add(tr('common.timeZone'), timezone)
  notes.add(tr('exports.interval'), tr(intervals[interval]))
  notes.add(tr('exports.query'), JSON.stringify(input))
  notes.add(tr('exports.visitReports'), tr('exports.visitScope'))
  notes.add(tr('metrics.aiReferrals'), tr('exports.aiScope'))
  notes.add(tr('exports.crawlersAndQuality'), tr('exports.crawlerScope'))
  notes.add(tr('common.search'), tr('exports.searchScope'))
  const headings = [
    tr('metrics.visitors'),
    tr('metrics.visits'),
    tr('metrics.pageviews'),
    tr('metrics.viewsPerVisit'),
    tr('exports.bounceRate'),
    tr('exports.visitDurationSeconds'),
  ]
  const values = (s: Stats) =>
    Object.keys(metrics).map((k) => s[k as keyof Stats])
  const tables = {
    说明: notes,
    概览: table(
      tr('analytics.period'),
      tr('exports.startDate'),
      tr('exports.endDate'),
      ...headings,
    ),
    趋势: table(tr('analytics.period'), tr('analytics.time'), ...headings),
    排行: table(
      tr('analytics.period'),
      tr('exports.dimension'),
      tr('exports.name'),
      tr('metrics.visitors'),
      tr('common.count'),
      tr('exports.bounceRate'),
      tr('exports.visitDurationSeconds'),
      tr('behavior.convertedVisits'),
    ),
    页面: table(
      tr('analytics.period'),
      tr('exports.host'),
      tr('exports.path'),
      tr('exports.title'),
      tr('metrics.pageviews'),
      tr('analytics.exits'),
      tr('exports.timeOnPageSeconds'),
      tr('exports.scrollPercentage'),
      '404',
    ),
    事件: table(
      tr('analytics.period'),
      tr('metrics.events'),
      tr('common.count'),
      tr('metrics.visitors'),
      tr('analytics.visits'),
      tr('analytics.totalValue'),
    ),
    事件明细: table(
      tr('analytics.period'),
      tr('metrics.events'),
      tr('exports.dimension'),
      tr('exports.value'),
      tr('common.count'),
    ),
    目标: table(
      tr('analytics.period'),
      tr('behavior.goal'),
      tr('exports.baseVisits'),
      tr('behavior.convertedVisits'),
      tr('analytics.convertedVisitors'),
      tr('behavior.completionsLabel'),
      tr('exports.conversionRate'),
      tr('analytics.totalValue'),
    ),
    目标趋势: table(
      tr('analytics.period'),
      tr('analytics.time'),
      tr('behavior.goal'),
      tr('behavior.convertedVisits'),
    ),
    目标来源: table(
      tr('analytics.period'),
      tr('behavior.goal'),
      tr('exports.dimension'),
      tr('exports.name'),
      tr('analytics.visits'),
      tr('behavior.convertedVisits'),
    ),
    漏斗: table(
      tr('analytics.period'),
      tr('metrics.funnel'),
      tr('exports.window'),
      tr('behavior.step'),
      tr('exports.condition'),
      tr('exports.visitors'),
      tr('behavior.dropOff'),
      tr('exports.medianStepSeconds'),
      tr('exports.medianTotalSeconds'),
    ),
    漏斗明细: table(
      tr('analytics.period'),
      tr('metrics.funnel'),
      tr('exports.window'),
      tr('exports.dimension'),
      tr('exports.name'),
      tr('behavior.step'),
      tr('exports.visitors'),
    ),
    AI推荐: table(
      tr('analytics.period'),
      tr('metrics.source'),
      tr('metrics.visitors'),
      tr('analytics.visits'),
      tr('metrics.pageviews'),
    ),
    AI爬虫: table(
      tr('analytics.period'),
      tr('exports.dataSource'),
      tr('exports.category'),
      tr('exports.timeOrName'),
      tr('analytics.requests'),
    ),
    流量质量: table(
      tr('analytics.period'),
      tr('exports.dataSource'),
      tr('exports.category'),
      tr('exports.timeOrName'),
      tr('common.count'),
    ),
  }
  const search = table(
    tr('analytics.period'),
    tr('exports.type'),
    tr('exports.name'),
    tr('analytics.clicks'),
    tr('analytics.impressions'),
    'CTR',
    tr('exports.averagePosition'),
    tr('analytics.entryVisits'),
    tr('behavior.convertedVisits'),
  )
  let connected = false
  for (const [period, window] of [
    [tr('analytics.current'), current],
    [tr('common.comparison'), comparison],
  ] as const) {
    if (!window) continue
    const s = scope(q, timezone, goals, window)
    const { trend, baseVisits } = await overview(s, q, window, interval, false)
    notes.add(period, formatRange(i18n, trend.caption))
    tables.概览.add(period, trend.from, trend.to, ...values(trend.totals))
    for (const point of trend.series)
      tables.趋势.add(period, point.label, ...values(point))
    const dims = dimensionKeys.filter((k) => k !== 'user_id')
    for (let i = 0; i < dims.length; i += 8) {
      const keys = dims.slice(i, i + 8)
      const ranks = await rankings(s, keys, null)
      for (const key of keys)
        for (const r of ranks[key]!)
          tables.排行.add(
            period,
            tr(dimensions[key]),
            labelFor(i18n, key, r.label),
            r.visitors,
            r.count,
            r.bounce != null ? Math.round(r.bounce * 100) / 100 : '',
            r.duration != null ? Math.round(r.duration * 10) / 10 : '',
            r.conversions ?? '',
          )
    }
    for (const r of await pageRows(s, true))
      tables.页面.add(
        period,
        r.host,
        r.path,
        r.title,
        r.pv,
        r.exits,
        r.time,
        r.scroll,
        r.errors,
      )
    for (const r of await eventRows(s, null))
      tables.事件.add(
        period,
        r.name,
        r.hits,
        r.visitors,
        r.visits,
        r.value_count > 0 ? Math.round(r.total_value * 100) / 100 : '',
      )
    const eventDetails =
      await s.run(`SELECT name,d.1 AS dim,d.2 AS label,count() AS n FROM hits
       ARRAY JOIN arrayConcat([('页面',path),('时间',toString(${slot('event_ms', interval)}))],arrayMap(x->('属性',x),${properties})) AS d
       WHERE event_match GROUP BY name,dim,label ORDER BY name,dim,n DESC,label`)
    for (const r of eventDetails)
      tables.事件明细.add(
        period,
        r.name,
        tr(
          r.dim === '时间'
            ? 'analytics.time'
            : r.dim === '页面'
              ? 'metrics.pages'
              : 'exports.property',
        ),
        r.dim === '时间' ? trend.series[Number(r.label)].label : r.label,
        r.n,
      )
    for (const g of await goalStats(
      s,
      goals,
      interval,
      trend.series.length,
      true,
    )) {
      tables.目标.add(
        period,
        g.label,
        baseVisits,
        g.converted,
        g.convertedVisitors ?? '',
        g.hits,
        baseVisits ? (100 * g.converted) / baseVisits : null,
        g.totalValue ?? '',
      )
      g.series.forEach((n, i) =>
        tables.目标趋势.add(period, trend.series[i].label, g.label, n),
      )
      for (const [key, rows] of [
        ['source', g.sources],
        ['channel', g.channels],
      ] as const)
        for (const r of rows)
          tables.目标来源.add(
            period,
            g.label,
            tr(dimensions[key]),
            labelFor(i18n, key, r.source),
            r.visits,
            r.converted,
          )
    }
    for (const funnel of funnels) {
      const result = await clickhouseFunnel(s, funnel.steps, true)
      for (const w of formatFunnel(result, funnel.steps.length)) {
        w.totals.forEach((n, i) =>
          tables.漏斗.add(
            period,
            funnel.label,
            w.window,
            i + 1,
            funnel.steps[i].value,
            n,
            w.losses[i],
            w.stepSeconds[i],
            w.totalSeconds,
          ),
        )
        for (const d of w.breakdown)
          for (const r of d.rows)
            r.counts.forEach((n, i) =>
              tables.漏斗明细.add(
                period,
                funnel.label,
                w.window,
                tr(dimensions[d.dim]),
                labelFor(i18n, d.dim, r.label),
                i + 1,
                n,
              ),
            )
      }
    }
    const ai = await s.run(
      `SELECT attr_source AS source,uniqExact(visitor_key) AS visitors,uniqExact(visit_id) AS visits,count() AS pv FROM hits WHERE type='pageview' AND attr_channel='AI 推荐' GROUP BY source ORDER BY visits DESC,source`,
    )
    for (const r of ai)
      tables.AI推荐.add(period, r.source, r.visitors, r.visits, r.pv)
    for (const view of ['bots', 'quality'] as const) {
      const { traffic } = await overview(
        s,
        { ...q, view },
        window,
        interval,
        true,
        cf,
        true,
      )
      if (!traffic) continue
      const out = traffic.machine ? tables.AI爬虫 : tables.流量质量
      const source = traffic.machine
        ? cf
          ? 'Cloudflare'
          : 'Node'
        : tr('exports.script')
      if (traffic.cloudflare === 'unavailable')
        notes.add(period + ' ' + view, tr('exports.cloudflareDataUnavailable'))
      const categories = trafficMetrics(traffic.machine)
      const fields: Record<string, string> = {
        ...machineFields,
        source: 'analytics.suspiciousSources',
        reason: 'analytics.suspiciousReasons',
        bot: 'analytics.botAndCrawlerTypes',
      }
      for (const [key, counts] of Object.entries(traffic.counts))
        counts.forEach((n, i) =>
          out.add(
            period,
            source,
            tr(categories[key] ?? key),
            trend.series[i].label,
            n,
          ),
        )
      for (const r of traffic.rankings)
        out.add(
          period,
          source,
          tr(fields[r.key] ?? r.key),
          labelFor(i18n, r.key, r.label),
          r.count,
        )
      for (const [key, row] of Object.entries(traffic.websiteErrors ?? {})) {
        out.add(period, 'Cloudflare', key, tr('exports.total'), row.total)
        for (const r of row.paths)
          out.add(period, 'Cloudflare', key, r.label, r.count)
      }
    }
    if (q.period === 'realtime') continue
    for (let offset = 0; ; offset += 500) {
      const data = await searchReport(q, timezone, goals, window, 500, offset)
      if (!data) break
      connected = true
      if (data.error) {
        notes.add(period + tr('exports.search'), data.error)
        break
      }
      if (!offset) {
        if (data.partial) notes.add(period + tr('exports.search'), tr('analytics.searchPartial'))
        const r = data.totals
        if (r)
          search.add(
            period,
            tr('exports.site'),
            data.property,
            r.clicks,
            r.impressions,
            r.ctr,
            r.position,
            null,
            null,
          )
      }
      for (const r of data.queries)
        search.add(
          period,
          tr('metrics.keyword'),
          r.label,
          r.clicks,
          r.impressions,
          r.ctr,
          r.position,
          null,
          null,
        )
      for (const r of data.pages)
        search.add(
          period,
          tr('metrics.pages'),
          r.label,
          r.clicks,
          r.impressions,
          r.ctr,
          r.position,
          r.entries,
          r.converted,
        )
      if (data.pages.length < 500 && data.queries.length < 500) break
    }
  }
  const filenames: Record<string, string> = {
    说明: 'exports.notes',
    概览: 'metrics.overview',
    趋势: 'metrics.trend',
    排行: 'metrics.rankings',
    页面: 'metrics.pages',
    事件: 'metrics.events',
    事件明细: 'exports.eventDetails',
    目标: 'exports.goals',
    目标趋势: 'exports.goalTrend',
    目标来源: 'exports.goalSources',
    漏斗: 'metrics.funnel',
    漏斗明细: 'exports.funnelDetails',
    AI推荐: 'exports.aiReferrals',
    AI爬虫: 'exports.aiCrawlers',
    流量质量: 'metrics.trafficQuality',
  }
  const files = Object.fromEntries(
    Object.entries(tables).map(([name, t]) => [
      tr(filenames[name]) + '.csv',
      t.bytes(),
    ]),
  )
  if (connected) files[tr('exports.searchFile')] = search.bytes()
  return zipSync(files, { level: 3 })
}
