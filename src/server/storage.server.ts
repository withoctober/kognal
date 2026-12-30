import { getCloudflare } from './cloudflare.server'
import { sql } from '../../scripts/database.mjs'
import { query } from '../../scripts/clickhouse.mjs'
import { exactFilterValue, previewDimensions } from '../model'
import type {
  AnalyticsStore,
  BehaviorQuery,
  ChartAnnotation,
  GoalRule,
  BehaviorResult,
  Report,
  StatsQuery,
  Segment,
  HitSample,
} from '../model'
import type { CohortCount, JourneyColumn } from '../lib/behavior'
import type { Funnel } from '../lib/collection'
import {
  bucketLabelFor,
  futureLabels,
  reportWindows,
  type Window,
} from './ranges.server'
import { listAnnotations } from './annotations.server'
import {
  acceptEvent,
  snapshot,
  acceptBot,
  acceptBots,
} from './analytics/write.server'
import { dateBounds, scope, utcDate } from './analytics/scope.server'
import { overview, goalStats, details, dashboardRankings, baseline } from './analytics/report.server'
import { clickhouseFunnel } from './analytics/clickhouse.server'
import { formatFunnel } from './analytics/funnel.server'

const dayFormatters = new Map<string, Intl.DateTimeFormat>()
export function localDay(at: Date, timezone: string) {
  let fmt = dayFormatters.get(timezone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: timezone })
    dayFormatters.set(timezone, fmt)
  }
  return fmt.format(at)
}

export async function windows(
  q: StatsQuery,
  tz: string,
  at?: number,
  includeStart = false,
) {
  let earliest
  if (q.period === 'all' || includeStart) {
    const [r] = await query(
      `SELECT minOrNull(t) AS first FROM (
      SELECT event_ms AS t FROM pageviews WHERE site_id={site:UUID} ORDER BY event_date ASC, event_ms ASC LIMIT 1
      UNION ALL
      SELECT event_ms AS t FROM bot_requests WHERE site_id={site:UUID} ORDER BY event_date ASC, event_ms ASC LIMIT 1)`,
      { site: q.siteId },
    )
    if (r.first) earliest = localDay(new Date(r.first), tz)
  }
  return reportWindows(q, tz, earliest, at)
}

function siteFlags(siteId: string) {
  return sql`SELECT bot_key_hash IS NOT NULL AS configured,bot_connected_at IS NOT NULL AS connected,
      EXISTS(SELECT FROM integration_connections WHERE site_id=sites.id AND provider='cloudflare') AS cf,
      EXISTS(SELECT FROM integration_connections WHERE site_id=sites.id AND provider='google' AND resource IS NOT NULL) AS search,
      EXISTS(SELECT FROM integration_connections WHERE site_id=sites.id AND provider='adsense') AS adsense
      FROM sites WHERE id=${siteId}`
}

function siteFunnels(siteId: string) {
  return sql<
    Funnel[]
  >`SELECT id,label,steps FROM funnels WHERE site_id=${siteId} ORDER BY label`
}

// Only site configuration and the snapshot clock are shared by dashboard cards.
export async function dashboardSetup(siteId: string) {
  const at = Date.now()
  const [[site], funnels] = await Promise.all([
    siteFlags(siteId),
    siteFunnels(siteId),
  ])
  return {
    at,
    hasSearch: Boolean(site.search),
    hasCloudflare: Boolean(site.cf),
    hasAdSense: Boolean(site.adsense),
    funnels: Array.from(funnels),
  }
}

const dashboard: AnalyticsStore['dashboard'] = async (
  q,
  tz,
  goals,
  mode = 'dashboard',
  at = Date.now(),
) => {
  const settingsOnly = mode === 'settings'
  const [[site], cf] = await Promise.all([
    siteFlags(q.siteId),
    getCloudflare(q),
  ])
  const separate = q.view === 'bots' || q.view === 'quality'
  // Remote reports may predate local tracking.
  const remoteHistory = separate
    ? site.cf
    : (q.view ?? 'all') === 'all' && (site.cf || site.search || site.adsense)
  const {
    current,
    comparison,
    baseline: previous,
    interval,
    ...controls
  } = await windows(
    q,
    tz,
    at,
    !remoteHistory && !settingsOnly && q.period !== 'realtime',
  )
  const s = scope(q, tz, goals, current)
  const before = comparison && scope(q, tz, goals, comparison)
  const annotationEnv = exactFilterValue(q.environment)
  const [funnels, segments, alerts, main, prior, changes, rawAnnotations, info] =
    await Promise.all([
      siteFunnels(q.siteId),
      sql<
        Segment[]
      >`SELECT id,label,conditions FROM segments WHERE site_id=${q.siteId} ORDER BY label`,
      sql<
        Report['alerts']
      >`SELECT kind,message,to_char(sent_at AT TIME ZONE ${tz},'MM-DD HH24:MI') AS time
      FROM quality_alerts WHERE site_id=${q.siteId} AND NOT dismissed
        AND (active OR kind NOT LIKE 'anomaly:%') ORDER BY sent_at DESC`,
      overview(s, q, current, interval, true, cf),
      before && comparison && overview(before, q, comparison, interval, false, cf),
      previous && !separate && !settingsOnly
        ? baseline(scope(q, tz, goals, previous), previous, q.period === '24h')
        : undefined,
      !separate && !settingsOnly
        ? listAnnotations(q.siteId, {
            from: current.start.toInstant().toString(),
            to: current.end.toInstant().toString(),
            ...(annotationEnv ? { environment: annotationEnv } : {}),
          })
        : [],
      Promise.all([
        query(
          `SELECT count()>0 AS installed FROM (
            SELECT 1 FROM pageviews WHERE site_id={site:UUID} LIMIT 1
          )`,
          { site: q.siteId },
        ),
        query(
          `SELECT count() AS bots FROM pageviews
          PREWHERE site_id={site:UUID}
            AND event_date>={startDate:Date} AND event_date<={endDate:Date}
            AND event_ms>={start:Int64} AND event_ms<{end:Int64}
          WHERE bot_category!=''`,
          s.params,
        ),
        query(
          `SELECT count() AS requests FROM bot_requests FINAL
          PREWHERE site_id={site:UUID}
            AND event_date>={startDate:Date} AND event_date<={endDate:Date}
            AND event_ms>={start:Int64} AND event_ms<{end:Int64}`,
          s.params,
        ),
        query(
          `SELECT groupUniqArray(500)(name) AS names FROM events
          PREWHERE site_id={site:UUID} WHERE name!='' AND bot_category=''`,
          { site: q.siteId },
        ),
      ]).then(([[inst], [bot], [req], [evt]]) => ({
        installed: inst.installed,
        bots: bot.bots,
        requests: req.requests,
        names: evt.names,
      })),
    ])
  const funnel = funnels.find((f) => f.id === q.funnel) ?? funnels[0]
  const size = main.trend.series.length
  const seriesLabels = main.trend.series.map((p) => p.label)
  const annotations: ChartAnnotation[] = rawAnnotations.flatMap((ann) => {
    const bucket = bucketLabelFor(ann.at, tz, interval, seriesLabels)
    return bucket ? [{ ...ann, bucket }] : []
  })
  async function loadDetails() {
    const empty = { rows: {}, pages: [], eventStats: [] }
    if (separate || mode === 'overview') return { ...empty, goals: [] }
    // Keep the large ranking and funnel queries apart on small ClickHouse instances.
    const [result, currentGoals] = await Promise.all([
      settingsOnly || !info.installed
        ? empty
        : details(s, interval, size, q, before, mode === 'full'),
      goalStats(s, goals, interval, size, true),
    ])
    const [priorGoals, aggregate] = await Promise.all([
      before && prior
        ? goalStats(before, goals, interval, prior.trend.series.length, false)
        : [],
      !settingsOnly && info.installed && funnel
        ? clickhouseFunnel(s, funnel.steps)
        : undefined,
    ])
    return {
      ...result,
      goals: currentGoals.map((g, i) => ({ ...g, previous: priorGoals[i] })),
      funnelResult: aggregate && {
        id: funnel.id,
        windows: formatFunnel(aggregate, funnel.steps.length),
      },
    }
  }
  const head = {
    at,
    ...main.trend,
    ...controls,
    earliest: remoteHistory ? undefined : controls.earliest,
    futureLabels: futureLabels(q.period, current, interval, size),
    goals,
    interval,
    comparison: prior?.trend,
    baseline: changes,
    active: main.active,
    traffic: main.traffic,
    priorTraffic: prior?.traffic,
    segments: Array.from(segments),
    funnels: Array.from(funnels),
    alerts: Array.from(alerts),
    annotations,
    baseVisits: main.baseVisits,
    priorVisits: prior?.baseVisits,
    events: info.names,
    bots: info.bots,
    requests: !site.cf
      ? info.requests
      : main.traffic?.machine
        ? main.traffic.counts.total.reduce((n, v) => n + v, 0)
        : 0,
    hasCloudflare: site.cf,
    hasSearch: site.search,
    hasAdSense: site.adsense,
    installed: Boolean(info.installed),
    botConfigured: site.configured,
    botConnected: site.connected,
  }
  return { overview: head, details: loadDetails() }
}

const samples: AnalyticsStore['samples'] = async (q, tz, goals) => {
  const { current } = await windows(q, tz)
  const s = scope(q, tz, goals, current)
  const rows =
    await s.run(`SELECT event_id AS id,name,type,host,path,title AS page_title,
    event_ms,context,common_props,props,anonymous_id,user_id,first_ms,visit_count,is_first_visit
    FROM hits WHERE context_match AND (event_match ${!q.event_name && !q.property ? "OR type='pageview'" : ''})
    ORDER BY event_ms DESC,visit_seq DESC LIMIT 30`)
  return rows.map((r): HitSample => ({
    id: r.id,
    name: r.name || null,
    type: r.type,
    host: r.host,
    path: r.path,
    page_title: r.page_title,
    received_at: new Date(r.event_ms).toISOString(),
    context: JSON.parse(r.context),
    props: JSON.parse(r.props),
    common: JSON.parse(r.common_props),
    anonymous_id: r.anonymous_id || null,
    linked_user_id: r.user_id || null,
    first_seen_at: r.first_ms ? new Date(r.first_ms).toISOString() : null,
    visit_count: r.visit_count || null,
    is_new_visitor: r.is_first_visit ? true : r.visit_count > 1 ? false : null,
    is_returning: r.is_first_visit ? false : r.visit_count > 1 ? true : null,
  }))
}

const behavior: AnalyticsStore['behavior'] = async (q, tz, goals) => {
  const { current, today } = await windows(q, tz)
  return behaviorReport(q, tz, goals, current, today)
}

export async function behaviorReport(
  q: BehaviorQuery,
  tz: string,
  goals: GoalRule[],
  current: Window,
  today: string,
): Promise<BehaviorResult> {
  const s = scope(q, tz, goals, current)
  if (q.options.kind === 'retention') {
    const granularity = q.options.granularity ?? 'day'
    const [config] =
      await sql`SELECT options->'analytics'->>'retention'='true' AS enabled FROM sites WHERE id=${q.siteId}`
    const bucket =
      granularity === 'week'
        ? 'toMonday(local_date)'
        : granularity === 'month'
          ? 'toStartOfMonth(local_date)'
          : 'local_date'
    const todayBucket =
      granularity === 'week'
        ? `toMonday(toDate(${s.bind(today)}))`
        : granularity === 'month'
          ? `toStartOfMonth(toDate(${s.bind(today)}))`
          : `toDate(${s.bind(today)})`
    const ages =
      granularity === 'week'
        ? '0,1,2,3,4,5,6,7,8,10,12'
        : granularity === 'month'
          ? '0,1,2,3,4,5,6'
          : '0,1,2,3,4,5,6,7,14,21,28'
    // The final cohort can start on the first day of a partial reporting month.
    const retentionEndDate = utcDate(
      granularity === 'month'
        ? current.end.subtract({ milliseconds: 1 }).with({ day: 1 }).startOfDay()
            .add({ months: 7 }).epochMilliseconds - 1
        : Number(s.params.end) + (granularity === 'week' ? 91 : 29) * 86400000,
    )
    const counts = await s.run<CohortCount>(`, people AS (
      SELECT visitor_id AS visitor_key,min(${bucket}) AS first_day,min(event_ms) AS first_time,
        argMin(visit_id,(event_ms,page_id)) AS first_visit,
        argMin(channel,(event_ms,page_id)) AS origin,groupUniqArray(${bucket}) AS days
      FROM pageviews
      PREWHERE site_id={site:UUID} AND event_date<=toDate(${s.bind(retentionEndDate)})
      WHERE retain=1 AND bot_category=''
      GROUP BY visitor_id
      HAVING first_time>={start:Int64} AND first_time<{end:Int64} AND first_visit IN (SELECT visit_id FROM hits)
    ) SELECT toString(first_day) AS day,dateDiff('${granularity}',first_day,returned) AS age,
      dateDiff('${granularity}',first_day,${todayBucket}) AS elapsed,origin AS channel,count() AS count
      FROM people ARRAY JOIN days AS returned WHERE age IN (${ages})
      GROUP BY first_day,age,origin`)
    return { kind: 'retention', enabled: !!config.enabled, granularity, counts }
  }
  const { reverse, fold, anchor, trail } = q.options
  const path = fold
    ? "replaceRegexpOne(path,'^(/[^/]+)/.+$', '\\\\1/*')"
    : 'path'
  const paths = `, paths AS (
    SELECT visit_id,arrayMap(x->x.2,arraySort(groupArray((${reverse ? '-toInt64(visit_seq)' : 'visit_seq'},
      if(type='event',concat('e',name),concat('p',${path})))))) AS full_path,
      ${anchor ? `indexOf(full_path,${s.bind(anchor)})` : '1'} AS pos,
      arraySlice(full_path,pos,${(trail?.length ?? 2) + 1}) AS nodes
    FROM hits GROUP BY visit_id HAVING pos>0
  )`
  const branch = trail
    ? `CAST([${trail.map(s.bind)}] AS Array(String))`
    : `arrayFilter(x->x!='',[
    (SELECT nodes[1] FROM paths GROUP BY nodes[1] ORDER BY count() DESC,nodes[1] LIMIT 1),
    (SELECT nodes[2] FROM paths WHERE length(nodes)>1 AND nodes[1]=(
      SELECT nodes[1] FROM paths GROUP BY nodes[1] ORDER BY count() DESC,nodes[1] LIMIT 1)
      GROUP BY nodes[2] ORDER BY count() DESC,nodes[2] LIMIT 1)])`
  const ranked = await s.run(`${paths}, ${branch} AS branch,
    counts AS (SELECT i,nodes[i] AS node,count() AS n FROM paths
      ARRAY JOIN range(1,length(branch)+2) AS i
      WHERE arraySlice(nodes,1,i-1)=arraySlice(branch,1,i-1)
      GROUP BY i,node)
    SELECT i,node,n,sum(n) OVER (PARTITION BY i) AS total,
      maxIf(node,node=branch[i]) OVER (PARTITION BY i) AS active
    FROM counts ORDER BY i,n DESC,node LIMIT 100 BY i`)
  const columns: JourneyColumn[] = []
  for (const { i, node, n, total, active } of ranked) {
    columns[i - 1] ??= { total, active: active || null, rows: [] }
    columns[i - 1].rows.push({ node, count: n })
  }
  return { kind: 'journeys', columns }
}

export const store: AnalyticsStore = {
  acceptEvent,
  snapshot,
  acceptBot,
  acceptBots,
  dashboard,
  async ranking(q, tz, goals, dimension, at, preview) {
    if (dimension === 'user_id') return []
    const { current, comparison } = await windows(q, tz, at)
    const s = scope(q, tz, goals, current)
    const rows = await dashboardRankings(
      s,
      [dimension],
      comparison && scope(q, tz, goals, comparison),
      preview && !!s.rankFilter && previewDimensions.includes(dimension),
    )
    return rows[dimension]!
  },
  async report(q, tz, goals) {
    const { overview, details } = await dashboard(q, tz, goals, 'full')
    return { ...overview, ...(await details) }
  },
  samples,
  behavior,
  async online(siteId) {
    const since = Date.now() - 300000
    const [r] = await query(
      `SELECT uniqExact(visitor_id) AS n FROM pageviews
      PREWHERE site_id={site:UUID} AND event_date>={startDate:Date} AND event_ms>{since:Int64}
      WHERE bot_category=''`,
      { site: siteId, since, startDate: utcDate(since - 60000) },
    )
    return r.n
  },
  async quality(siteId) {
    const since = Date.now() - 900000
    const [r] = await query(
      `SELECT count() AS n,countIf(reason!='') AS suspicious,countIf(bot_category!='') AS bots
      FROM (SELECT bot_category,max(quality_reason) OVER (PARTITION BY visit_id) AS reason FROM pageviews
        PREWHERE site_id={site:UUID} AND event_date>={startDate:Date} AND event_ms>{since:Int64}
         )`,
      { site: siteId, since, startDate: utcDate(since - 60000) },
    )
    return r
  },
  async summary(siteIds) {
    if (!siteIds.length) return []
    const end = Date.now()
    const { startDate, endDate } = dateBounds(end - 2 * 86400000, end)
    return query(
      `WITH {end:Int64} - 86400000 AS cutoff, event_ms >= cutoff AS recent
      SELECT site_id AS id,
        uniqExactIf(visitor_id,recent) AS uv,
        uniqExactIf(visitor_id,NOT recent) AS previousUv,
        uniqExactResample(0,24,1)(visitor_id,
          if(recent,intDiv(event_ms-cutoff,3600000),24)) AS hourly
      FROM pageviews
      PREWHERE site_id IN {sites:Array(UUID)}
        AND event_date>={startDate:Date} AND event_date<={endDate:Date}
        AND event_ms>=cutoff-86400000 AND event_ms<{end:Int64}
      WHERE bot_category=''
      GROUP BY site_id`,
      { sites: `['${siteIds.join("','")}']`, end, startDate, endDate },
    )
  },
}
