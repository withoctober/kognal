import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import {
  exactFilterValue,
  statsInput,
  statsReports,
  requestSchema,
  type GoalRule,
} from '../model'
import { QueryError, resolvePeriod } from './query-common.server'
import { readBody } from './http.server'
import { listRules } from './management.server'
import { authenticate, authorizedSites, json } from './tokens.server'
import { behaviorReport, windows } from './storage.server'
import { scope } from './analytics/scope.server'
import {
  rankings,
  goalStats,
  overview,
  eventRows,
  formatEventRow,
} from './analytics/report.server'
import { formatFunnel } from './analytics/funnel.server'
import { clickhouseFunnel } from './analytics/clickhouse.server'
import { describeWindow, type Window } from './ranges.server'
import { searchReport } from './search-report.server'
import { adReport, adTraffic, adTodayWindow } from './adsense.server'
import { googleConnection, Revoked } from './google.server'
import { cloudflareForSite, getCloudflare } from './cloudflare.server'
import {
  edgeDetails,
  edgeLimits,
  edgeOverview,
} from './cloudflare-panel.server'
import { agents } from '../../scripts/kognal-bots.mjs'
import { breakdowns } from '../lib/vitals'
import { performanceSeries, performanceRows } from './performance.server'
import { signalReport } from './signals.server'
import { replaySummary } from './replays/read.server'
import { listAnnotations } from './annotations.server'
import { logError } from './logger.server'

const schema = statsInput.extend({
  report: z.enum(Object.keys(statsReports) as (keyof typeof statsReports)[]),
})
const adTabs = z.enum(['trend', 'page', 'country', 'device', 'traffic'])
const edgeTabs = z.enum(['overview', 'bots', 'cache', 'errors', 'paths', 'top'])

export async function stats(request: Request) {
  try {
    const access = await authenticate(request)
    if (access instanceof Response) return access
    if (request.method === 'GET')
      return json({ sites: await authorizedSites(access.siteId) })
    if (access.scope === 'annotations')
      return json({ error: '令牌无此权限' }, 403)
    const body = await readBody(request, 65536)
    if (!body) return json({ error: '请求过大' }, 413)
    const parsed = schema.safeParse(JSON.parse(body.toString()))
    if (!parsed.success)
      return json(
        {
          error: '参数无效',
          fields: parsed.error.issues.map((i) => i.path.join('.')),
        },
        400,
      )
    const {
      siteId,
      report,
      tab,
      agent,
      dimension,
      vital,
      filters,
      selected,
      keyword,
      issueState,
      issueOrder,
      minDuration,
      anchor,
      reverse,
      fold,
      trail,
      funnelScope,
      funnelMode,
      funnelStrict,
      granularity,
      page = 1,
      limit = 50,
      ...options
    } = parsed.data
    if (access.siteId && access.siteId !== siteId)
      return json({ error: '站点未授权' }, 403)
    const [site] = await authorizedSites(siteId)
    if (!site) return json({ error: '站点不存在' }, 404)
    if ((page - 1) * limit > 100000)
      return json({ error: '分页偏移量超出上限' }, 400)
    if (vital && report !== 'performance')
      return json({ error: 'vital 仅适用于性能报表' }, 400)
    const adTab =
      report === 'adsense' ? adTabs.safeParse(tab ?? 'trend').data : undefined
    const edgeTab =
      report === 'cloudflare'
        ? edgeTabs.safeParse(tab ?? 'overview').data
        : undefined
    if (tab !== undefined && !adTab && !edgeTab) {
      const tabs = report === 'adsense' ? adTabs : report === 'cloudflare' ? edgeTabs : null
      const error = tabs
        ? `${report} 的 tab 可选值为 ${tabs.options.join(', ')}`
        : `${report} 不支持 tab，请移除此参数`
      return json({ error }, 400)
    }
    if (agent && (edgeTab !== 'paths' || !agents.some((a) => a.name === agent)))
      return json({ error: 'agent 仅支持 cloudflare 的 paths 报表，请检查爬虫名称' }, 400)
    options.period = resolvePeriod(options.period, options.from, options.to)
    options.compare = resolvePeriod(options.compare, options.compareFrom, options.compareTo, true)
    if (options.compare === 'custom' && (
      options.period === 'all' || options.period === 'realtime' ||
      ['errors', 'heatmaps', 'replays', 'funnels', 'segments'].includes(report)
    ))
      return json({ error: '此报表或时间范围不支持自定义对比日期' }, 400)
    if (report === 'funnels' || report === 'segments') {
      return json({
        siteId,
        timezone: site.timezone,
        report,
        current: { [report]: await listRules(siteId, report) },
      })
    }
    const external = !!adTab || !!edgeTab
    const separate =
      external ||
      report === 'bots' ||
      report === 'quality' ||
      report === 'search'
    if (
      (report === 'ranking' && !dimension) ||
      (report === 'ai' && options.view === 'human') ||
      (separate &&
        (Object.keys(filters ?? {}).length ||
          (options.view && options.view !== 'all'))) ||
      (options.machine && report !== 'bots') ||
      ((external || report === 'search') && dimension) ||
      ((report === 'search' || report === 'adsense') &&
        options.period === 'realtime') ||
      (report === 'adsense' &&
        options.period === '24h' &&
        (options.offset ||
          (options.compare && options.compare !== 'off') ||
          adTab !== 'trend'))
    )
      return json({ error: '报表不支持此条件或缺少排行维度' }, 400)
    const breakdown = report === 'performance' && dimension
      ? breakdowns.find((key) => key === dimension)
      : undefined
    if (report === 'performance' && dimension && !breakdown)
      return json({ error: '性能排行仅支持 path、device、browser、country' }, 400)
    const view =
      report === 'ai' || report === 'bots' || report === 'quality'
        ? report
        : options.view
    const q = requestSchema.parse({ siteId, ...options, ...filters, view })
    const single = access.scope === 'site'
    const tz = site.timezone
    const ads = adTab ? await googleConnection(siteId, 'adsense') : undefined
    const { current, comparison, interval, today } =
      ads?.timezone && (q.period === 'today' || q.period === '24h')
        ? adTodayWindow(q, ads.timezone)
        : await windows(q, tz)
    const edge = edgeTab ? await cloudflareForSite(siteId) : undefined
    const limits = edge && (await edgeLimits(edge))
    const goals = external
      ? []
      : await sql<
          GoalRule[]
        >`SELECT id,label,kind,value,props FROM goals WHERE site_id=${siteId} ORDER BY label,id`
    const cf = await getCloudflare(q)
    const offset = (page - 1) * limit
    async function run(window: Window) {
      const { from, to, caption, labels } = describeWindow(
        window,
        interval,
        (q.period === '24h' && report !== 'adsense') || q.period === 'realtime',
      )
      const dates = { from, to, caption }
      if (edgeTab) {
        const base = { ...dates, tab: edgeTab }
        if (!edge || !limits) return { ...base, data: null }
        if (
          limits.notOlderThan &&
          window.start.epochMilliseconds <
            Date.now() - limits.notOlderThan * 1000
        )
          return { ...base, data: null, error: 'rangeUnavailable' }
        if (
          edgeTab === 'paths' &&
          !limits.availableFields.includes('dimensions_userAgent')
        )
          return { ...base, data: null, error: 'unsupported' }
        if (
          edgeTab === 'overview' ||
          edgeTab === 'bots' ||
          edgeTab === 'cache'
        ) {
          const data = await edgeOverview(edge, window, limits)
          if (edgeTab === 'overview') return { ...base, data }
          const rows = data[edgeTab]
          return {
            ...base,
            data: {
              totals: data.totals,
              rows:
                rows
                  ?.sort((a, b) => b.count - a.count)
                  .slice(offset, offset + limit) ?? null,
              capped: edgeTab === 'bots' && data.capped,
            },
          }
        }
        const { items, capped } = await edgeDetails(
          edge,
          window,
          limits,
          edgeTab,
          agent,
        )
        const rows = items
          .sort((a, b) => b.count - a.count)
          .slice(offset, offset + limit)
        return { ...base, data: { rows, capped } }
      }
      if (adTab) {
        const base = {
          ...dates,
          tab: adTab,
          timezone: ads?.timezone,
          ...(q.period === '24h' && {
            requestedPeriod: '24h',
            period: 'today',
          }),
        }
        if (!ads) return { ...base, data: null }
        try {
          const trend = adTab === 'trend' || adTab === 'traffic'
          const data = await adReport(siteId, window, trend ? 'trend' : adTab)
          if (!data) return { ...base, data: null, error: 'rangeUnavailable' }
          if (trend) {
            const traffic =
              adTab === 'traffic' ? await adTraffic(siteId, window) : undefined
            return { ...base, data: { ...data, traffic } }
          }
          // Detail reports only supply earnings and views. Do not report missing clicks as zero.
          const { items, totals, ...meta } = data
          const rows = [...items]
            .sort((a, b) => b.revenue - a.revenue)
            .slice(offset, offset + limit)
            .map(({ label, revenue, views, rpm }) => ({
              label,
              revenue,
              views,
              rpm,
            }))
          return { ...base, data: { ...meta, rows } }
        } catch (error) {
          return {
            ...base,
            data: null,
            error: error instanceof Revoked ? 'revoked' : 'failed',
          }
        }
      }
      const s = scope(q, tz, goals, window)
      switch (report) {
        case 'ranking':
          return {
            ...dates,
            dimension,
            rows: (await rankings(s, [dimension!], limit, offset))[dimension!],
          }
        case 'events':
          return {
            ...dates,
            rows: (await eventRows(s, limit, offset)).map(formatEventRow),
          }
        case 'conversions': {
          const rows = await goalStats(
            s,
            goals.slice(offset, offset + limit),
            interval,
            labels.length,
            false,
          )
          const { baseVisits } = await overview(s, q, window, interval, false)
          return {
            ...dates,
            baseVisits,
            labels,
            rows: rows.map(
              ({
                id,
                label,
                hits,
                converted,
                convertedVisitors,
                totalValue,
                series,
              }) => ({
                id,
                label,
                hits,
                converted,
                ...(convertedVisitors != null ? { convertedVisitors } : {}),
                ...(totalValue != null ? { totalValue } : {}),
                series,
              }),
            ),
          }
        }
        case 'funnel': {
          const [item] =
            await sql`SELECT id,label,steps FROM funnels WHERE site_id=${siteId}
            AND (${q.funnel ?? null}::uuid IS NULL OR id=${q.funnel ?? null}) ORDER BY label,id LIMIT 1`
          return {
            ...dates,
            funnel: item
              ? {
                  id: item.id,
                  label: item.label,
                  windows: formatFunnel(
                    await clickhouseFunnel(s, item.steps, false, {
                      scope: funnelScope,
                      mode: funnelMode,
                      strict: funnelStrict,
                    }),
                    item.steps.length,
                  ),
                }
              : null,
          }
        }
        case 'journeys':
        case 'retention': {
          const behaviorOptions =
            report === 'journeys'
              ? {
                  kind: 'journeys' as const,
                  anchor: anchor ?? '',
                  reverse: reverse ?? false,
                  fold: fold ?? false,
                  ...(trail?.length ? { trail } : {}),
                }
              : ({
                  kind: 'retention',
                  granularity: granularity ?? 'day',
                } as const)
          const result = await behaviorReport(
            { ...q, options: behaviorOptions },
            tz,
            goals,
            window,
            today,
          )
          if (result.kind === 'retention' && !result.enabled)
            return { ...dates, enabled: false }
          return { ...dates, ...result }
        }
        case 'performance':
          if (breakdown)
            return {
              ...dates,
              dimension: breakdown,
              rows: await performanceRows(s, breakdown, limit, offset, vital),
            }
          return { ...dates, labels, ...(await performanceSeries(s, interval, vital)) }
        case 'errors':
        case 'heatmaps': {
          const result = await signalReport(q, tz, report, selected, {
            keyword,
            state: issueState,
            order: issueOrder,
            pageIndex: page - 1,
          })
          if (result.mode === 'errors') {
            const { mode, issues, active, start, end, summary } = result
            return { ...dates, mode, issues, active, start, end, summary }
          }
          return {
            ...dates,
            mode: result.mode,
            list: result.list,
            active: result.active,
            cells: result.cells.map(({ x, y, n, target }) => ({ x, y, n, target })),
          }
        }
        case 'replays':
          return {
            ...dates,
            ...(await replaySummary(s, minDuration ?? 0, limit, offset)),
          }
        case 'search': {
          const data = await searchReport(q, tz, goals, window, limit, offset)
          return { ...dates, timezone: data?.hourly ? tz : 'America/Los_Angeles', data }
        }
        default: {
          const { trend, traffic, active } = await overview(
            s,
            q,
            window,
            interval,
            true,
            cf,
          )
          if (traffic)
            return {
              ...dates,
              labels,
              source: traffic.machine ? (cf ? 'Cloudflare' : 'Node') : 'script',
              ...traffic,
            }
          if (report === 'ai')
            return {
              ...trend,
              sources: (await rankings(s, ['source'], limit, offset)).source,
            }
          if (report === 'overview')
            return { ...dates, totals: trend.totals, active }
          if (single) return trend
          const annotationEnv = exactFilterValue(q.environment)
          const annotations = await listAnnotations(siteId, {
            from: window.start.toInstant().toString(),
            to: window.end.toInstant().toString(),
            ...(annotationEnv ? { environment: annotationEnv } : {}),
          })
          return { ...trend, annotations }
        }
      }
    }
    const [currentData, comparisonData] = await Promise.all([
      run(current),
      comparison &&
      !['errors', 'heatmaps', 'replays'].includes(report)
        ? run(comparison)
        : Promise.resolve(undefined),
    ])
    return json({
      siteId,
      timezone: tz,
      report,
      interval: report === 'adsense' ? 'day' : interval,
      current: currentData,
      comparison: comparisonData,
    })
  } catch (e) {
    if (e instanceof QueryError) return json({ error: e.message }, e.status)
    if (
      e instanceof SyntaxError ||
      e instanceof RangeError ||
      (e instanceof Error && e.message === '无效的日期范围')
    )
      return json({ error: '请求格式或日期范围无效' }, 400)
    logError('stats.api_failed', e)
    return json({ error: '统计暂不可用' }, 503)
  }
}
