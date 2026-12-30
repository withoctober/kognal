import { cloudTraffic, type Cloudflare } from '../cloudflare.server'
import { query } from '../../../scripts/clickhouse.mjs'
import {
  machineFields,
  previewDimensions,
  type Conversion,
  type Dimension,
  type EventStats,
  type GoalRule,
  type Interval,
  type MachineField,
  type Report,
  type Stats,
  type StatsQuery,
  type Traffic,
} from '../../model'
import { describeWindow, describeRange, type Window } from '../ranges.server'
import {
  dimensionSQL,
  isVisitDimension,
  properties,
  slot,
  type Scope,
} from './scope.server'

function stats(row?: Record<string, number>): Stats {
  const {
    uv = 0,
    visits = 0,
    pv = 0,
    bounces = 0,
    engaged_visits = 0,
    active_users = 0,
    new_users = 0,
    tracked_visits = 0,
    seconds = 0,
  } = row ?? {}
  return {
    uv,
    visits,
    pv,
    depth: visits ? pv / visits : 0,
    bounce: visits ? (100 * bounces) / visits : 0,
    duration: visits ? seconds / visits : 0,
    engagement: visits ? (100 * engaged_visits) / visits : 0,
    engagedVisits: engaged_visits,
    activeUsers: active_users,
    ...(tracked_visits > 0 ? { newUsers: new_users } : {}),
  }
}

async function trafficReport(
  s: Scope,
  q: StatsQuery,
  interval: Interval,
  size: number,
  details: boolean,
  complete: boolean,
): Promise<Traffic> {
  const machine = q.view === 'bots'
  const filters = (Object.keys(machineFields) as MachineField[]).flatMap((k) =>
    q.machine?.[k] ? [`toString(${k})=${s.bind(q.machine[k])}`] : [],
  )
  const records = machine
    ? `SELECT ${slot('event_ms', interval)} AS bucket,verification AS category,
    [('platform',platform),('agent',agent),('purpose',purpose),('verification',verification),('path',path),('status',toString(status))] AS dims
    FROM bot_requests FINAL PREWHERE site_id={site:UUID}
      AND event_date>={startDate:Date} AND event_date<={endDate:Date}
      AND event_ms>={start:Int64} AND event_ms<{end:Int64}
    ${filters.length ? ' WHERE ' + filters.join(' AND ') : ''}`
    : `SELECT ${slot('event_ms', interval)} AS bucket,
       multiIf(bot_category='known','机器人',bot_category!='','爬虫',reason!='','可疑',attr_identity) AS category,
       [('bot',if(bot_category='known','其他已知机器人',bot_category)),('reason',reason),
        ('source',if(category='可疑',attr_source,''))] AS dims
     FROM (SELECT event_ms,bot_category,identity_type AS attr_identity,source AS attr_source,
       max(quality_reason) OVER (PARTITION BY visit_id) AS reason FROM pageviews
       PREWHERE site_id={site:UUID}
         AND event_date>={startDate:Date} AND event_date<={endDate:Date}
         AND event_ms>={start:Int64} AND event_ms<{end:Int64}
       )`
  const trends = await query(
    `SELECT bucket,category,count() AS n FROM (${records}) GROUP BY bucket,category`,
    s.params,
  )
  const rankings = details
    ? await query(
        `SELECT d.1 AS key,d.2 AS label,count() AS count FROM (${records})
      ARRAY JOIN dims AS d WHERE d.2!='' GROUP BY key,label ORDER BY count DESC,label ${complete ? '' : 'LIMIT 100 BY key'}`,
        s.params,
      )
    : []
  const counts: Traffic['counts'] = { total: Array(size).fill(0) }
  for (const { category, bucket, n } of trends) {
    counts[category] ??= Array(size).fill(0)
    counts[category][bucket] = n
    counts.total[bucket] += n
  }
  return { machine, counts, rankings }
}

const totalsSQL = `countIf(chosen AND type='pageview') AS pv,uniqExactIf(visitor_key,chosen AND type='pageview') AS uv,
    countIf(visit_seq=first_seq) AS base_visits,
    countIf(chosen AND visit_seq=first_seq) AS visits,
    countIf(chosen AND visit_seq=first_seq AND NOT engaged) AS bounces,
    countIf(chosen AND visit_seq=first_seq AND engaged) AS engaged_visits,
    sumIf(active_ms,chosen AND visit_seq=first_seq)/1000 AS seconds`

export async function baseline(s: Scope, window: Window, timed: boolean) {
  const [row] = await s.totals(`SELECT ${totalsSQL} FROM base`)
  const { caption } = describeRange(window, timed)
  const { uv, visits, pv, bounce, depth, duration } = stats(row)
  return { caption, totals: { uv, visits, pv, bounce, depth, duration } }
}

export async function overview(
  s: Scope,
  q: StatsQuery,
  window: Window,
  interval: Interval,
  details: boolean,
  cf?: Cloudflare,
  complete = false,
) {
  const { labels, ...description } = describeWindow(
    window,
    interval,
    q.period === '24h' || q.period === 'realtime',
  )
  const separate = q.view === 'bots' || q.view === 'quality'
  let traffic = separate && !(cf && q.view === 'bots')
    ? await trafficReport(s, q, interval, labels.length, details, complete)
    : undefined
  if (separate && cf)
    traffic = await cloudTraffic(cf, window, interval, labels.length, q, traffic, complete)
  const series = separate
    ? []
    : await s.totals(`SELECT bucket,
    ${totalsSQL},
    uniqExactIf(visitor_key,chosen AND visit_seq=first_seq AND (engaged OR active_ms>0 OR is_first_visit)) AS active_users,
    uniqExactIf(visitor_key,chosen AND visit_seq=first_seq AND is_first_visit) AS new_users,
    countIf(chosen AND visit_seq=first_seq AND (visit_count>0 OR is_first_visit)) AS tracked_visits,
    uniqExactIf(visitor_key,chosen AND type='pageview' AND event_ms>={end:Int64}-300000) AS active
    FROM base ARRAY JOIN [-1,${slot('event_ms', interval)}] AS bucket GROUP BY bucket`)
  const buckets = new Map(series.map((r) => [r.bucket, r]))
  const trend = {
    ...description,
    totals: stats(buckets.get(-1)),
    series: labels.map((label, i) => ({ label, ...stats(buckets.get(i)) })),
  }
  return {
    trend,
    traffic,
    baseVisits: buckets.get(-1)?.base_visits ?? 0,
    active:
      q.period === 'realtime' ? (buckets.get(-1)?.active ?? 0) : undefined,
  }
}

export async function goalStats(...args: Parameters<typeof goalSummary>) {
  return (await goalSummary(...args)).goals
}

export async function goalSummary(
  s: Scope,
  goals: GoalRule[],
  interval: Interval,
  size: number,
  details: boolean,
  source: 'base' | 'hits' = 'base',
) {
  if (!goals.length) return { goals: [], baseVisits: 0 }
  const data =
    await s.run(`SELECT g AS id,d.1 AS dim,d.2 AS label,count() AS visits,
    countIf(has(conversions,g)) AS converted,
    uniqExactIf(visitor_key,has(conversions,g)) AS converted_visitors,
    sum(arrayCount(x->x=g,conversions)) AS hits,
    sum(arraySum(x->if(x.1=g,x.2,0.),conversion_values)) AS total_value,
    sum(arrayCount(x->x.1=g,conversion_values)) AS value_count
    FROM (SELECT *,arrayJoin([${goals.map((g) => s.bind(g.id))}]) AS g FROM ${source} WHERE first_seq=visit_seq)
    ARRAY JOIN [('total',''),('slot',toString(${slot('started', interval)}))
      ${details ? ",('source',attr_source),('channel',attr_channel)" : ''}] AS d
    GROUP BY id,dim,label ORDER BY visits DESC,label`)
  const results = goals.map((g) => {
    const summary: Conversion = {
      converted: 0,
      hits: 0,
      series: Array(size).fill(0),
    }
    const sources: Report['goals'][number]['sources'] = [],
      channels: typeof sources = []
    for (const row of data) {
      if (row.id !== g.id) continue
      if (row.dim === 'total') {
        summary.converted = row.converted
        summary.convertedVisitors = row.converted_visitors
        summary.hits = row.hits
        if (row.value_count > 0)
          summary.totalValue = Math.round(row.total_value * 100) / 100
      } else if (row.dim === 'slot')
        summary.series[Number(row.label)] = row.converted
      else
        (row.dim === 'source' ? sources : channels).push({
          source: row.label,
          visits: row.visits,
          converted: row.converted,
        })
    }
    return { ...g, ...summary, sources, channels }
  })
  return { goals: results, baseVisits: Number(data.find(row => row.dim === 'total')?.visits ?? 0) }
}

const initialDimensions: Dimension[] = [...previewDimensions, 'goal']

function rankingQuery(s: Scope, keys: Dimension[]) {
  const run = keys.every((key) => initialDimensions.includes(key)) ? s.runPages : s.run
  // Multiple filtered cards can run together. Keep each join within a small memory budget.
  return (statement: string) => run(keys.length === 1
    ? statement + " SETTINGS max_threads=1, max_block_size=4096, join_algorithm='hash'"
    : statement)
}

export async function rankings(
  s: Scope,
  keys: Dimension[],
  limit: number | null = 500,
  offset = 0,
) {
  const rows: Report['rows'] = {}
  for (const key of keys) rows[key] = []
  const dims = keys.map(dimensionSQL)
  const ranked =
    await rankingQuery(s, keys)(`SELECT d.1 AS key,d.2 AS label,uniqExact(visitor_key) AS visitors,count() AS count,
    countIf(visit_seq=first_seq) AS visits,
    countIf(visit_seq=first_seq AND NOT engaged) AS bounces,
    sumIf(active_ms,visit_seq=first_seq)/1000 AS seconds,
    countIf(visit_seq=first_seq AND notEmpty(conversions)) AS converted_visits
    FROM base ARRAY JOIN ${dims.length === 1 ? dims[0] : 'arrayConcat(' + dims.join(',') + ')'} AS d WHERE d.2!=''
    GROUP BY key,label ORDER BY if(key IN ('entry_path','exit_path','not_found'),count,visitors) DESC,label
    ${limit === null ? '' : `LIMIT ${offset},${limit}${keys.length === 1 ? '' : ' BY key'}`}`)
  for (const {
    key,
    label,
    visitors,
    count,
    visits,
    bounces,
    seconds,
    converted_visits,
  } of ranked) {
    const dim = key as Dimension
    rows[dim]!.push(
      isVisitDimension(dim)
        ? {
            label,
            visitors,
            count,
            visits,
            bounce: visits ? (100 * bounces) / visits : 0,
            engagement: visits ? (100 * (visits - bounces)) / visits : 0,
            duration: visits ? seconds / visits : 0,
            conversions: converted_visits,
          }
        : { label, visitors, count },
    )
  }
  return rows
}

// Page ranks count every view. Visit ranks use the first page in the
// selected window, even if the visitor changed country or device later.
function summaryRanks(
  s: Scope,
  keys: Dimension[],
  previousFilter?: string,
): Promise<{ key: Dimension; label: string; visitors: number; count: number }[]> {
  // A single dashboard card needs neither event joins nor the other dimensions.
  const key = keys[0]
  const label = key === 'exit_path'
    ? 'argMax(path,(event_ms,page_id,session_seq))'
    : `argMin(${key},(event_ms,page_id,session_seq))`
  const single = key === 'path'
    ? `SELECT visitor_id AS visitor_key,[('path',path)] AS dims FROM pageviews ${s.rankFilter}`
    : `SELECT argMin(visitor_id,(event_ms,page_id,session_seq)) AS visitor_key,
        [('${key}',${label})] AS dims
       FROM pageviews ${s.rankFilter} GROUP BY session_id`
  const all = `SELECT visitor_id AS visitor_key,[('path',path)] AS dims
      FROM pageviews ${s.pageFilter}
      UNION ALL
      SELECT first_page.1 AS visitor_key,
        [('source',first_page.2),('channel',first_page.3),('country',first_page.4),
         ('browser',first_page.5),('os',first_page.6),('device',first_page.7),('exit_path',last_path)] AS dims
      FROM (
        SELECT argMin((visitor_id,source,channel,country,browser,os,device),(event_ms,page_id,session_seq)) AS first_page,
          argMax(path,(event_ms,page_id,session_seq)) AS last_path
        FROM pageviews ${s.pageFilter} GROUP BY session_id
      )`
  return query(`SELECT d.1 AS key,d.2 AS label,uniqExact(visitor_key) AS visitors,count() AS count
    FROM (${keys.length === 1 ? single : all}) ARRAY JOIN dims AS d
    WHERE ${previousFilter ?? "d.2!=''"} GROUP BY key,label
    ${previousFilter ? '' : "ORDER BY if(key='exit_path',count,visitors) DESC,label LIMIT 500 BY key"}`, s.params)
}

export async function dashboardRankings(
  s: Scope,
  keys: Dimension[],
  before?: Scope,
  summary = false,
) {
  let rows: Report['rows']
  if (summary) {
    rows = {}
    for (const key of keys) rows[key] = []
    for (const { key, label, visitors, count } of await summaryRanks(s, keys))
      rows[key]!.push({ label, visitors, count })
  } else {
    rows = await rankings(s, keys)
  }
  if (!before) return rows
  // Look up the current labels directly. A row can fall outside the prior top 500.
  const filters = keys
    .filter((key) => rows[key]?.length)
    .map((key) => {
      const labels = rows[key]!.map((row) => row.label)
      return `(d.1=${before.bind(key)} AND has(JSONExtract(${before.bind(JSON.stringify(labels))},'Array(String)'),d.2))`
    })
  if (!filters.length) return rows
  const dims = keys.map(dimensionSQL)
  const previous = summary
    ? await summaryRanks(before, keys, filters.join(' OR '))
    : await rankingQuery(before, keys)(
        `SELECT d.1 AS key,d.2 AS label,uniqExact(visitor_key) AS visitors,count() AS count
     FROM base ARRAY JOIN ${dims.length === 1 ? dims[0] : 'arrayConcat(' + dims.join(',') + ')'} AS d
     WHERE ${filters.join(' OR ')} GROUP BY key,label`,
      )
  const lookup = new Map(
    previous.map(({ key, label, visitors, count }) => [
      key + ':' + label,
      { visitors, count },
    ]),
  )
  for (const key of keys)
    for (const row of rows[key]!)
      row.previous = lookup.get(key + ':' + row.label) ?? {
        visitors: 0,
        count: 0,
      }
  return rows
}

export function formatEventRow(e: Record<string, any>) {
  return {
    name: e.name as string,
    hits: e.hits as number,
    visitors: e.visitors as number,
    visits: e.visits as number,
    ...(e.value_count > 0
      ? {
          totalValue: Math.round(e.total_value * 100) / 100,
          avgValue: Math.round((e.total_value / e.value_count) * 100) / 100,
        }
      : {}),
  }
}

export function eventRows(s: Scope, limit: number | null = 500, offset = 0) {
  return s.runEvents(`SELECT name,count() AS hits,uniqExact(visitor_key) AS visitors,uniqExact(visit_id) AS visits,
    sumIf(JSONExtractFloat(props,'value'),JSONType(props,'value') IN ('Int64','UInt64','Double')) AS total_value,
    countIf(JSONType(props,'value') IN ('Int64','UInt64','Double')) AS value_count
    FROM hits WHERE event_match GROUP BY name ORDER BY hits DESC,name ${limit === null ? '' : `LIMIT ${limit} OFFSET ${offset}`}`)
}

export function pageRows(s: Scope, complete = false) {
  return s.runPages<
    Report['pages'][number]
  >(`SELECT host,path,count() AS pv,countIf(visit_seq=last_seq) AS exits,
    round(avgOrNull(visible_ms)/1000,1) AS time,round(avgOrNull(scroll_pct)) AS scroll,
    max(title) AS title,countIf(status=404) AS errors
    FROM hits WHERE type='pageview' GROUP BY host,path ORDER BY pv DESC,host,path ${complete ? '' : 'LIMIT 500'}`)
}

export async function details(
  s: Scope,
  interval: Interval,
  size: number,
  q: StatsQuery,
  before?: Scope,
  full = false,
) {
  if (s.pageFilter && !full) {
    // The funnel and journey picker need titles and paths, not page engagement.
    const [rows, pageOptions, eventStats] = await Promise.all([
      dashboardRankings(s, initialDimensions, before, true),
      query(`SELECT path,max(title) AS title FROM pageviews ${s.pageFilter}
        GROUP BY host,path ORDER BY count() DESC,host,path LIMIT 500`, s.params),
      eventDetails(s, interval, size),
    ])
    return { rows, pages: [], pageOptions, eventStats }
  }
  // Keep the heavier filtered queries sequential on small ClickHouse instances.
  const rows = await dashboardRankings(s, initialDimensions, before)
  const [pages, eventStats] = await Promise.all([
    pageRows(s),
    eventDetails(s, interval, size),
  ])
  const sourceViews = await aiViews(s, q)
  return { rows, pages, eventStats, sourceViews }
}

export async function aiViews(s: Scope, q: StatsQuery) {
  return q.view === 'ai'
    ? Object.fromEntries(
        (
          await s.run(
            "SELECT attr_source AS source,count() AS n FROM hits WHERE type='pageview' GROUP BY source",
          )
        ).map((r) => [r.source, r.n]),
      )
    : undefined
}

export async function eventDetails(s: Scope, interval: Interval, size: number) {
  const events = await eventRows(s)
  const eventStats: EventStats[] = events.map((e) => ({
    ...formatEventRow(e),
    pages: {},
    properties: {},
    series: Array(size).fill(0),
  }))
  if (eventStats.length) {
    const byName = new Map(eventStats.map((e) => [e.name, e]))
    const counts =
      await s.runEvents(`SELECT name,d.1 AS dim,d.2 AS label,count() AS n FROM hits
      ARRAY JOIN arrayConcat([('pages',path),('series',toString(${slot('event_ms', interval)}))],
        arrayMap(x->('properties',x),${properties})) AS d
      WHERE event_match AND has(JSONExtract(${s.bind(JSON.stringify(events.map((e) => e.name)))},'Array(String)'),name)
      GROUP BY name,dim,label QUALIFY dim='series' OR row_number() OVER (PARTITION BY name,dim ORDER BY n DESC,label)<=100
      ORDER BY n DESC,label`)
    for (const { name, dim, label, n } of counts) {
      const event = byName.get(name)!
      if (dim === 'series') event.series[Number(label)] = n
      else event[dim as 'pages' | 'properties'][label] = n
    }
  }
  return eventStats
}
