import { z } from 'zod'
import { query } from '../../scripts/clickhouse.mjs'
import { sql } from '../../scripts/database.mjs'
import { dateBounds } from './analytics/scope.server'
import { issueKey } from './errors.server'
import {
  annotationsForVersions,
  type AnnotationRecord,
} from './annotations.server'
import {
  QueryError,
  queryWindow,
  type QueryInput,
  type QuerySite,
} from './query-common.server'

const listSchema = z.object({
  environment: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
})

const compareSchema = z.object({
  fromVersion: z.string().trim().min(1).max(64),
  toVersion: z.string().trim().min(1).max(64),
  environment: z.string().trim().min(1).max(64).optional(),
})

export type ReleaseTraffic = {
  pv: number
  visits: number
  visitors: number
}

export type ReleaseVitalMetric = {
  samples: number
  p75: number | null
  poorRatePct: number | null
}

export type ReleaseErrorIssue = {
  issueKey: string
  kind: string
  message: string
  script: string
  line: number
  col: number
  occurrences: number
  visits: number
}

export type ReleaseEventStat = {
  name: string
  label: string
  hits: number
  convertedVisits: number
}

function round(n: number, digits = 2) {
  const factor = 10 ** digits
  return Math.round(n * factor) / factor
}

function pctChange(from: number, to: number): number | null {
  if (from === 0) return to === 0 ? 0 : null
  return round(((to - from) / from) * 100, 1)
}

export function buildReleaseComparison(input: {
  fromVersion: string
  toVersion: string
  traffic: { from: ReleaseTraffic; to: ReleaseTraffic }
  vitals: Record<string, { from: ReleaseVitalMetric; to: ReleaseVitalMetric }>
  errors: { from: ReleaseErrorIssue[]; to: ReleaseErrorIssue[] }
  events: { from: ReleaseEventStat[]; to: ReleaseEventStat[] }
  annotations: { from: AnnotationRecord[]; to: AnnotationRecord[] }
}) {
  const { fromVersion, toVersion, traffic, vitals, errors, events, annotations } =
    input
  const warnings: string[] = []
  if (traffic.from.visits < 30)
    warnings.push(
      `基线版本 ${fromVersion} 访问样本偏少（${traffic.from.visits} visits），变化幅度可能存在噪声`,
    )
  if (traffic.to.visits < 30)
    warnings.push(
      `目标版本 ${toVersion} 访问样本偏少（${traffic.to.visits} visits），变化幅度可能存在噪声`,
    )

  const vitalsOut: Record<
    string,
    {
      from: ReleaseVitalMetric
      to: ReleaseVitalMetric
      deltaP75: number | null
      deltaPoorRatePp: number | null
    }
  > = {}
  for (const [metric, pair] of Object.entries(vitals)) {
    const digits = metric === 'CLS' ? 3 : 1
    const deltaP75 =
      pair.from.p75 != null && pair.to.p75 != null
        ? round(pair.to.p75 - pair.from.p75, digits)
        : null
    const deltaPoorRatePp =
      pair.from.poorRatePct != null && pair.to.poorRatePct != null
        ? round(pair.to.poorRatePct - pair.from.poorRatePct, 2)
        : null
    vitalsOut[metric] = { ...pair, deltaP75, deltaPoorRatePp }
    if (
      (pair.from.samples > 0 && pair.from.samples < 20) ||
      (pair.to.samples > 0 && pair.to.samples < 20)
    ) {
      warnings.push(
        `${metric} 样本数偏少（${fromVersion}: ${pair.from.samples}, ${toVersion}: ${pair.to.samples}）`,
      )
    }
  }

  const fromErrMap = new Map(errors.from.map((e) => [e.issueKey, e]))
  const toErrMap = new Map(errors.to.map((e) => [e.issueKey, e]))
  const newIssues = errors.to
    .filter((e) => !fromErrMap.has(e.issueKey))
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 20)
  const resolvedIssues = errors.from
    .filter((e) => !toErrMap.has(e.issueKey))
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 20)
  const regressedIssues = errors.to
    .filter((e) => {
      const prev = fromErrMap.get(e.issueKey)
      if (!prev) return false
      const prevRate =
        traffic.from.visits > 0 ? prev.occurrences / traffic.from.visits : 0
      const curRate =
        traffic.to.visits > 0 ? e.occurrences / traffic.to.visits : 0
      return curRate > prevRate * 1.25 && e.occurrences >= 3
    })
    .map((e) => {
      const prev = fromErrMap.get(e.issueKey)!
      return {
        ...e,
        fromOccurrences: prev.occurrences,
        fromVisits: prev.visits,
      }
    })
    .sort((a, b) => b.occurrences - a.occurrences)
    .slice(0, 20)

  const fromOccurrences = errors.from.reduce((n, e) => n + e.occurrences, 0)
  const toOccurrences = errors.to.reduce((n, e) => n + e.occurrences, 0)
  const fromRatePer1kVisits =
    traffic.from.visits > 0
      ? round((fromOccurrences / traffic.from.visits) * 1000, 2)
      : null
  const toRatePer1kVisits =
    traffic.to.visits > 0
      ? round((toOccurrences / traffic.to.visits) * 1000, 2)
      : null

  const fromEventsMap = new Map(events.from.map((e) => [e.name, e]))
  const toEventsMap = new Map(events.to.map((e) => [e.name, e]))
  const eventNames = Array.from(
    new Set([...fromEventsMap.keys(), ...toEventsMap.keys()]),
  )
  const eventsOut = eventNames
    .map((name) => {
      const f = fromEventsMap.get(name)
      const t = toEventsMap.get(name)
      const fromHits = f?.hits ?? 0
      const toHits = t?.hits ?? 0
      const fromConverted = f?.convertedVisits ?? 0
      const toConverted = t?.convertedVisits ?? 0
      const fromRatePct =
        traffic.from.visits > 0
          ? round((fromConverted / traffic.from.visits) * 100, 2)
          : null
      const toRatePct =
        traffic.to.visits > 0
          ? round((toConverted / traffic.to.visits) * 100, 2)
          : null
      return {
        name,
        label: t?.label || f?.label || name,
        fromHits,
        toHits,
        fromConvertedVisits: fromConverted,
        toConvertedVisits: toConverted,
        fromRatePct,
        toRatePct,
        deltaRatePp:
          fromRatePct != null && toRatePct != null
            ? round(toRatePct - fromRatePct, 2)
            : null,
      }
    })
    .sort((a, b) => b.toHits + b.fromHits - (a.toHits + a.fromHits))

  return {
    fromVersion,
    toVersion,
    traffic: {
      from: traffic.from,
      to: traffic.to,
      delta: {
        pv: traffic.to.pv - traffic.from.pv,
        pvPct: pctChange(traffic.from.pv, traffic.to.pv),
        visits: traffic.to.visits - traffic.from.visits,
        visitsPct: pctChange(traffic.from.visits, traffic.to.visits),
        visitors: traffic.to.visitors - traffic.from.visitors,
        visitorsPct: pctChange(traffic.from.visitors, traffic.to.visitors),
      },
    },
    vitals: vitalsOut,
    errors: {
      summary: {
        fromOccurrences,
        toOccurrences,
        fromIssues: errors.from.length,
        toIssues: errors.to.length,
        fromRatePer1kVisits,
        toRatePer1kVisits,
        deltaRatePer1kVisits:
          fromRatePer1kVisits != null && toRatePer1kVisits != null
            ? round(toRatePer1kVisits - fromRatePer1kVisits, 2)
            : null,
      },
      newIssues,
      resolvedIssues,
      regressedIssues,
    },
    events: eventsOut,
    annotations,
    warnings,
  }
}

export async function listReleases(site: QuerySite, input: QueryInput) {
  const filters = listSchema.parse(input)
  const window = await queryWindow(site, input)
  const start = window.start.epochMilliseconds
  const end = window.end.epochMilliseconds
  const bounds = dateBounds(start, end)
  const limit = filters.limit ?? 20
  const params: Record<string, unknown> = {
    site: site.id,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    start,
    end,
    limit,
    ...(filters.environment ? { environment: filters.environment } : {}),
  }
  const envCond = filters.environment
    ? `AND environment = {environment:String}`
    : ''

  type VersionRow = {
    app_version: string
    pv: number
    visits: number
    visitors: number
    first_ms: number
    last_ms: number
  }
  type VersionErrRow = {
    app_version: string
    errors: number
    issues: number
  }

  const [versions, errRows] = (await Promise.all([
    query(
      `SELECT app_version,
         count() AS pv,
         uniqExact(session_id) AS visits,
         uniqExact(visitor_id) AS visitors,
         min(event_ms) AS first_ms,
         max(event_ms) AS last_ms
       FROM pageviews
       PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
         AND event_ms>={start:Int64} AND event_ms<{end:Int64}
       WHERE bot_category='' AND app_version != '' ${envCond}
       GROUP BY app_version
       ORDER BY last_ms DESC
       LIMIT {limit:UInt32}`,
      params,
    ),
    query(
      `SELECT app_version,
         count() AS errors,
         uniqExact(${issueKey}) AS issues
       FROM page_signals FINAL
       PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
         AND event_ms>={start:Int64} AND event_ms<{end:Int64}
       WHERE kind IN ('error','rejection') AND app_version != '' ${envCond}
       GROUP BY app_version`,
      params,
    ),
  ])) as [VersionRow[], VersionErrRow[]]

  const versionNames = versions.map((v) => v.app_version)
  const annotations = await annotationsForVersions(site.id, versionNames, filters.environment)
  const errByVer = new Map(errRows.map((r) => [r.app_version, r]))
  const annByVer = new Map<string, AnnotationRecord[]>()
  for (const ann of annotations) {
    const list = annByVer.get(ann.appVersion) ?? []
    list.push(ann)
    annByVer.set(ann.appVersion, list)
  }

  return {
    siteId: site.id,
    timezone: site.timezone,
    from: window.start.toInstant().toString(),
    to: window.end.toInstant().toString(),
    ...(filters.environment ? { environment: filters.environment } : {}),
    releases: versions.map((row) => {
      const err = errByVer.get(row.app_version)
      return {
        appVersion: row.app_version,
        pv: Number(row.pv),
        visits: Number(row.visits),
        visitors: Number(row.visitors),
        errors: Number(err?.errors ?? 0),
        errorIssues: Number(err?.issues ?? 0),
        firstSeenAt: new Date(Number(row.first_ms)).toISOString(),
        lastSeenAt: new Date(Number(row.last_ms)).toISOString(),
        annotations: annByVer.get(row.app_version) ?? [],
      }
    }),
  }
}

const VITAL_COLS = [
  ['LCP', 'v.1', 4000],
  ['INP', 'v.2', 500],
  ['CLS', 'v.3', 0.25],
  ['FCP', 'v.4', 3000],
  ['TTFB', 'v.5', 1800],
] as const

export async function compareReleases(site: QuerySite, input: QueryInput) {
  const parsed = compareSchema.parse(input)
  if (parsed.fromVersion === parsed.toVersion) {
    throw new QueryError(
      400,
      'INVALID_INPUT',
      'fromVersion 与 toVersion 不能相同',
      undefined,
      'kognal',
    )
  }
  const window = await queryWindow(site, input)
  const start = window.start.epochMilliseconds
  const end = window.end.epochMilliseconds
  const bounds = dateBounds(start, end)
  const params: Record<string, unknown> = {
    site: site.id,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    start,
    end,
    fromVersion: parsed.fromVersion,
    toVersion: parsed.toVersion,
    ...(parsed.environment ? { environment: parsed.environment } : {}),
  }
  const envCond = parsed.environment
    ? `AND environment = {environment:String}`
    : ''
  const verFilter = `app_version IN ({fromVersion:String}, {toVersion:String})`

  type TrafficRow = {
    app_version: string
    pv: number
    visits: number
    visitors: number
  }
  type VitalRow = {
    app_version: string
    metric: string
    samples: number
    p75: number
    poor: number
  }
  type ErrorRow = {
    app_version: string
    issue_key: string
    kind: string
    message: string
    script: string
    line: number
    col: number
    occurrences: number
    visits: number
  }
  type EventRow = {
    name: string
    from_hits: number
    to_hits: number
    from_visits: number
    to_visits: number
  }
  const goalRows = await sql<{ label: string; value: string }[]>`
    SELECT label, value FROM goals
    WHERE site_id=${site.id} AND kind='event' AND props='{}'`
  const goalLabelByName = new Map(goalRows.map((g) => [g.value, g.label]))
  const eventFilter = goalRows.length
    ? "name IN (SELECT arrayJoin(JSONExtract({goals:String},'Array(String)')))"
    : 'NOT automatic'

  const vitalTuples = VITAL_COLS.map(
    ([name, col, poor]) => `('${name}', ${col}, ${poor})`,
  ).join(', ')

  const [trafficRows, vitalRows, errorRows, eventRows, annotations] =
    await Promise.all([
      query(
        `SELECT app_version,
           count() AS pv,
           uniqExact(session_id) AS visits,
           uniqExact(visitor_id) AS visitors
         FROM pageviews
         PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
           AND event_ms>={start:Int64} AND event_ms<{end:Int64}
         WHERE bot_category='' AND ${verFilter} ${envCond}
         GROUP BY app_version`,
        params,
      ) as Promise<TrafficRow[]>,
      query(
        `WITH latest AS (
           SELECT page_id,
             argMax(app_version, (vital_seq, event_id)) AS version,
             argMax((vital_lcp, vital_inp, vital_cls, vital_fcp, vital_ttfb), (vital_seq, event_id)) AS v
           FROM page_signals FINAL
           PREWHERE site_id={site:UUID} AND kind='vitals'
             AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
             AND toUnixTimestamp64Milli(page_time)>={start:Int64}
             AND toUnixTimestamp64Milli(page_time)<{end:Int64}
           WHERE bot_category='' AND ${verFilter} ${envCond}
           GROUP BY page_id
         ), measurements AS (
           SELECT version AS app_version, arrayJoin([${vitalTuples}]) AS m
           FROM latest
         )
         SELECT app_version, m.1 AS metric,
           count() AS samples,
           quantileExact(0.75)(m.2) AS p75,
           countIf(m.2 > m.3) AS poor
         FROM measurements
         WHERE isNotNull(m.2)
         GROUP BY app_version, metric`,
        params,
      ) as Promise<VitalRow[]>,
      query(
        `SELECT app_version, ${issueKey} AS issue_key,
           kind, message, script, line, col,
           count() AS occurrences, uniqExact(session_id) AS visits
         FROM page_signals FINAL
         PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
           AND event_ms>={start:Int64} AND event_ms<{end:Int64}
         WHERE kind IN ('error','rejection') AND ${verFilter} ${envCond}
         GROUP BY app_version, kind, message, script, line, col`,
        params,
      ) as Promise<ErrorRow[]>,
      query(
        `SELECT name,
           countIf(app_version={fromVersion:String}) AS from_hits,
           countIf(app_version={toVersion:String}) AS to_hits,
           uniqExactIf(session_id, app_version={fromVersion:String}) AS from_visits,
           uniqExactIf(session_id, app_version={toVersion:String}) AS to_visits
         FROM events
         PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
           AND event_ms>={start:Int64} AND event_ms<{end:Int64}
         WHERE bot_category='' AND ${eventFilter} AND ${verFilter} ${envCond}
         GROUP BY name
         ${goalRows.length ? '' : 'ORDER BY from_hits + to_hits DESC, name LIMIT 15'}`,
        { ...params, goals: JSON.stringify([...goalLabelByName.keys()]) },
      ) as Promise<EventRow[]>,
      annotationsForVersions(site.id, [parsed.fromVersion, parsed.toVersion], parsed.environment),
    ])

  const emptyTraffic = (): ReleaseTraffic => ({ pv: 0, visits: 0, visitors: 0 })
  const trafficByVer = new Map(
    trafficRows.map((r) => [
      r.app_version,
      { pv: Number(r.pv), visits: Number(r.visits), visitors: Number(r.visitors) },
    ]),
  )

  const vitalMap = new Map(
    vitalRows.map((r) => [`${r.app_version}\0${r.metric}`, r]),
  )
  const extractVital = (
    ver: string,
    metric: string,
    digits: number,
  ): ReleaseVitalMetric => {
    const row = vitalMap.get(`${ver}\0${metric}`)
    const samples = Number(row?.samples ?? 0)
    if (!samples) return { samples: 0, p75: null, poorRatePct: null }
    const rawP75 = Number(row?.p75)
    const poor = Number(row?.poor ?? 0)
    return {
      samples,
      p75: Number.isFinite(rawP75) ? round(rawP75, digits) : null,
      poorRatePct: round((poor / samples) * 100, 2),
    }
  }

  const vitals: Record<
    string,
    { from: ReleaseVitalMetric; to: ReleaseVitalMetric }
  > = {}
  for (const [metric] of VITAL_COLS) {
    const digits = metric === 'CLS' ? 3 : 1
    vitals[metric] = {
      from: extractVital(parsed.fromVersion, metric, digits),
      to: extractVital(parsed.toVersion, metric, digits),
    }
  }

  const mapErrors = (ver: string): ReleaseErrorIssue[] =>
    errorRows
      .filter((r) => r.app_version === ver)
      .map((r) => ({
        issueKey: r.issue_key,
        kind: r.kind,
        message: r.message,
        script: r.script,
        line: Number(r.line),
        col: Number(r.col),
        occurrences: Number(r.occurrences),
        visits: Number(r.visits),
      }))

  const mapEvents = (side: 'from' | 'to'): ReleaseEventStat[] =>
    eventRows.map((row) => ({
      name: row.name,
      label: goalLabelByName.get(row.name) ?? row.name,
      hits: Number(row[`${side}_hits`]),
      convertedVisits: Number(row[`${side}_visits`]),
    }))

  const comparison = buildReleaseComparison({
    fromVersion: parsed.fromVersion,
    toVersion: parsed.toVersion,
    traffic: {
      from: trafficByVer.get(parsed.fromVersion) ?? emptyTraffic(),
      to: trafficByVer.get(parsed.toVersion) ?? emptyTraffic(),
    },
    vitals,
    errors: {
      from: mapErrors(parsed.fromVersion),
      to: mapErrors(parsed.toVersion),
    },
    events: {
      from: mapEvents('from'),
      to: mapEvents('to'),
    },
    annotations: {
      from: annotations.filter((a) => a.appVersion === parsed.fromVersion),
      to: annotations.filter((a) => a.appVersion === parsed.toVersion),
    },
  })

  return {
    siteId: site.id,
    timezone: site.timezone,
    from: window.start.toInstant().toString(),
    to: window.end.toInstant().toString(),
    ...(parsed.environment ? { environment: parsed.environment } : {}),
    ...comparison,
  }
}
