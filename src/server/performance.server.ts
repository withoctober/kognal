import { thresholds, vitals, type Breakdown, type Vital } from '../lib/vitals'
import type { Interval, StatsQuery } from '../model'
import { scope, slot, type Scope } from './analytics/scope.server'
import { describeWindow } from './ranges.server'
import { windows } from './storage.server'

type Stats = {
  metric: Vital
  samples: number
  good: number
  poor: number
  p75: number
}
type Row = Stats & {
  section: 'summary' | 'trend'
  bucket: number
  parts: number[]
}
type Ranking = Stats & {
  label: string
  domain: string
}

const fields = {
  path: 'path',
  device: 'attr_device',
  browser: 'attr_browser',
  country: 'attr_country',
}
// Positions in the argMax tuple are independent of the dashboard's card order.
const columns: Record<Vital, string> = {
  LCP: 'v.1',
  INP: 'v.2',
  CLS: 'v.3',
  FCP: 'v.4',
  TTFB: 'v.5',
}
// Keep in sync with collect-protocol.ts and page_vitals_latest in db/clickhouse.sql.
const cleanInpParts =
  'if(length(v.7)=3 AND arrayMin(v.7)>=0 AND arraySum(v.7)<=60000 AND abs(arraySum(v.7)-v.2)<=8,v.7,emptyArrayFloat64())'

function measurements(s: Scope, fields: string, vital?: Vital) {
  const metrics = (vital ? [vital] : vitals).map((metric) => {
    const [good, poor] = thresholds[metric]
    const parts =
      metric === 'LCP'
        ? 'v.6'
        : metric === 'INP'
          ? cleanInpParts
          : 'emptyArrayFloat64()'
    return `('${metric}',${columns[metric]},${good},${poor},${parts})`
  })
  // Filter before page_id deduplication so single-path/short-window reports avoid scanning all day vitals.
  return `, latest AS (
      SELECT page_id,
        argMax((visit_id,toUnixTimestamp64Milli(page_time),host,path,browser,country,device),
          (vital_seq,event_id)) AS d,
        argMax((vital_lcp,vital_inp,vital_cls,vital_fcp,vital_ttfb,lcp_parts,inp_parts),
          (vital_seq,event_id)) AS v
      FROM page_signals FINAL PREWHERE site_id={site:UUID} AND kind='vitals'
        AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
        AND toUnixTimestamp64Milli(page_time)>={start:Int64} AND toUnixTimestamp64Milli(page_time)<{end:Int64}
      WHERE ${s.signalFilter ?? `page_id IN (SELECT page_id FROM hits WHERE ${s.matchingPage})`}
      GROUP BY page_id
    ), measurements AS (
      SELECT ${fields}, arrayJoin([${metrics.join(',')}]) AS m
      FROM (SELECT page_id,v,d.1 AS visit_id,d.2 AS event_ms,d.3 AS host,d.4 AS path,
        d.5 AS attr_browser,d.6 AS attr_country,d.7 AS attr_device FROM latest)
    )`
}

const stats = `m.1 AS metric,count() AS samples,countIf(m.2<=m.3) AS good,
    countIf(m.2>m.4) AS poor,quantileExact(0.75)(m.2) AS p75`

export async function performanceSeries(
  s: Scope,
  interval: Interval,
  vital?: Vital,
) {
  const source = measurements(
    s,
    slot('event_ms', interval) + ' AS bucket',
    vital,
  )
  const rows = await s.run<Row>(`${source}
    SELECT ${stats},if(grouping(bucket)=0,'trend','summary') AS section,
      bucket,avgForEach(m.5) AS parts
    FROM measurements WHERE isNotNull(m.2)
    GROUP BY GROUPING SETS ((m.1),(m.1,bucket))
    ORDER BY metric,section,bucket`)
  return {
    summary: rows.filter((r) => r.section === 'summary'),
    trend: rows.filter((r) => r.section === 'trend'),
  }
}

export async function performanceReport(q: StatsQuery, zone: string) {
  const at = Date.now()
  const { current, interval } = await windows(q, zone, at)
  const { labels } = describeWindow(current, interval, false)
  const s = scope(q, zone, [], current)
  const series = await performanceSeries(s, interval)
  const hasSamples =
    series.summary.length > 0 ||
    (
      await s.run(`SELECT 1 FROM page_signals
      WHERE site_id={site:UUID} AND kind='vitals'
        AND local_date >= toDate(now(),{zone:String}) - 89 LIMIT 1`)
    ).length > 0
  return {
    mode: 'performance' as const,
    hasSamples,
    at,
    labels,
    interval,
    ...series,
  }
}

function rankingQuery(
  s: Scope,
  breakdown: Breakdown,
  {
    limit,
    offset,
    vital,
    includeReplay,
  }: {
    limit: number
    offset: number
    vital?: Vital
    includeReplay?: boolean
  },
) {
  // Only the dashboard may look up individual recordings.
  const recording = includeReplay
    ? `,event_ms,page_id,visit_id,
    (page_id,visit_id) IN (SELECT page_id,visit_id FROM replay_chunks FINAL
      WHERE site_id={site:UUID} AND seq=0 AND has_full_snapshot) AS recorded`
    : ''
  const replay = includeReplay
    ? ',argMaxIf((visit_id,toString(page_id)),event_ms,recorded AND m.2>m.4) AS replay'
    : ''
  const source = measurements(
    s,
    `${fields[breakdown]} AS label,${breakdown === 'path' ? 'host' : "''"} AS domain${recording}`,
    vital,
  )
  return `${source}
    SELECT ${stats},label,domain${replay}
    FROM measurements WHERE isNotNull(m.2)
    GROUP BY m.1,label,domain
    ORDER BY poor DESC,samples DESC,domain,label
    LIMIT ${offset},${limit} BY metric`
}

export function performanceRows(
  s: Scope,
  breakdown: Breakdown,
  limit: number,
  offset: number,
  vital?: Vital,
) {
  return s.run<Ranking>(rankingQuery(s, breakdown, { limit, offset, vital }))
}

export async function performanceRanking(
  q: StatsQuery,
  zone: string,
  breakdown: Breakdown,
  at: number,
) {
  const { current } = await windows(q, zone, at)
  const s = scope(q, zone, [], current)
  return s.run<Ranking & { replay: [string, string] }>(
    rankingQuery(s, breakdown, { limit: 100, offset: 0, includeReplay: true }),
  )
}
