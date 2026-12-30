import { Temporal } from '@js-temporal/polyfill'
import { sql } from '../../scripts/database.mjs'
import { query } from '../../scripts/clickhouse.mjs'
import { scope } from './analytics/scope.server'
import type { GoalRule } from '../model'
import type { Options } from '../lib/collection'

type Traffic = {
  source: string
  pv: number
  visits: number
  converted: number
  missing: number
}
async function readHour(
  siteId: string,
  end: Temporal.ZonedDateTime,
  goals: GoalRule[],
  errors: boolean,
) {
  const s = scope(
    { siteId, period: 'realtime', metric: 'uv' },
    end.timeZoneId,
    goals,
    { start: end.subtract({ hours: 1 }), end },
  )
  const traffic = await s.run<Traffic>(`
    SELECT attr_source AS source,countIf(type='pageview') AS pv,
      countIf(visit_seq=first_seq) AS visits,
      countIf(visit_seq=first_seq AND notEmpty(conversions)) AS converted,
      countIf(type='pageview' AND status=404) AS missing
    FROM hits GROUP BY attr_source`)
  const [signals] = errors
    ? await query(
        `SELECT count() AS n FROM page_signals FINAL
    PREWHERE site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
      AND event_ms>={start:Int64} AND event_ms<{end:Int64}
    WHERE kind IN ('error','rejection')`,
        s.params,
      )
    : []
  const sum = (key: keyof Omit<Traffic, 'source'>) =>
    traffic.reduce((n, row) => n + row[key], 0)
  return {
    pv: sum('pv'),
    visits: sum('visits'),
    converted: sum('converted'),
    missing: sum('missing'),
    errors: Number(signals?.n ?? 0),
    sources: new Map(traffic.map((row) => [row.source, row.pv])),
  }
}

type Hour = Awaited<ReturnType<typeof readHour>>
export function detectAnomalies(
  current: Hour,
  history: Hour[],
  minimum: number,
) {
  const alerts = new Map<string, Record<string, string | number | boolean>>()
  const reference = history.filter((h) => h.pv > 0)
  if (reference.length < 2) return alerts
  const average = (value: (h: Hour) => number) =>
    reference.reduce((n, h) => n + value(h), 0) / reference.length
  const pv = average((h) => h.pv)
  if (pv < minimum) return alerts
  if (!current.pv) {
    alerts.set('anomaly:offline', { baseline: Math.round(pv) })
    return alerts
  }
  if (current.pv >= pv * 2 || current.pv <= pv * 0.5) {
    const change = Math.round(100 * (current.pv / pv - 1))
    alerts.set('anomaly:traffic', {
      pv: current.pv,
      baseline: Math.round(pv),
      up: change > 0,
      change: Math.abs(change),
    })
  }
  const sources = new Set(reference.flatMap((h) => [...h.sources.keys()]))
  let lost = ''
  let largest = 0
  for (const source of sources) {
    if (!source || current.sources.get(source)) continue
    const baseline = average((h) => h.sources.get(source) ?? 0)
    if (
      baseline >= minimum &&
      baseline > largest &&
      reference.filter((h) => h.sources.get(source)).length >= 2
    ) {
      lost = source
      largest = baseline
    }
  }
  if (lost)
    alerts.set('anomaly:source', {
      source: lost,
      baseline: Math.round(largest),
    })
  const expected = average((h) => h.converted) / average((h) => h.visits)
  const actual = current.converted / current.visits
  if (
    current.visits >= minimum &&
    expected * current.visits >= 5 &&
    actual <= expected / 2
  )
    alerts.set('anomaly:conversion', {
      expected: (expected * 100).toFixed(1),
      actual: (actual * 100).toFixed(1),
      converted: current.converted,
      visits: current.visits,
    })
  for (const key of ['missing', 'errors'] as const) {
    const baseline = average((h) => h[key])
    if (current[key] >= Math.max(10, baseline * 2))
      alerts.set('anomaly:' + key, {
        total: current[key],
        baseline: baseline.toFixed(1),
      })
  }
  return alerts
}

export async function checkAnomalies(
  siteId: string,
  zone: string,
  options: Options,
  now = Date.now(),
) {
  const end = Temporal.Instant.fromEpochMilliseconds(
    Math.floor(now / 900000) * 900000,
  ).toZonedDateTimeISO(zone)
  const goals = await sql<
    GoalRule[]
  >`SELECT id,label,kind,value,props FROM goals WHERE site_id=${siteId}`
  const hours = []
  for (let weeks = 0; weeks <= 4; weeks++)
    hours.push(
      await readHour(
        siteId,
        end.subtract({ weeks }),
        goals,
        options.analytics.performance,
      ),
    )
  const [current, ...history] = hours
  const alerts = detectAnomalies(current, history, options.alerts.minimum)
  const clock = (at: Temporal.ZonedDateTime) =>
    at.toPlainTime().toString({ smallestUnit: 'minute' })
  const period = clock(end.subtract({ hours: 1 })) + '–' + clock(end)
  await sql.begin(async (tx) => {
    const [site] =
      await tx`SELECT options FROM sites WHERE id=${siteId} FOR UPDATE`
    if (!site?.options?.alerts?.anomalies) return
    await tx`UPDATE quality_alerts SET active=false
      WHERE site_id=${siteId} AND kind LIKE 'anomaly:%' AND active
      AND NOT (kind=ANY(${[...alerts.keys()]}::text[]))`
    for (const [kind, args] of alerts) {
      const message = JSON.stringify({ period, ...args })
      await tx`INSERT INTO quality_alerts AS a(site_id,kind,message,active,sent_at)
        VALUES(${siteId},${kind},${message},true,now())
        ON CONFLICT(site_id,kind) DO UPDATE SET active=true,message=excluded.message,
          dismissed=CASE WHEN a.active THEN a.dismissed ELSE false END,
          sent_at=CASE WHEN a.active THEN a.sent_at ELSE now() END
        WHERE a.active OR a.sent_at<=now()-${options.alerts.cooldown}::int*interval '1 minute'`
    }
  })
}
