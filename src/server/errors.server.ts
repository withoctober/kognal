import { sql } from '../../scripts/database.mjs'
import { query } from '../../scripts/clickhouse.mjs'
import {
  issuePageSize,
  type IssueStatus,
  type IssueSearch,
} from '../lib/issues'
import type { Scope } from './analytics/scope.server'
import type { ErrorFrame } from '../lib/signals'
import type { ReplayPoint } from './signals.server'

export const issueKey = 'toString(cityHash64(kind,message,script,line,col))'

// A resolution covers all occurrences already seen on the site, even when
// the administrator is looking at just one device or time range.
async function lastSeen(site: string, keys: string[]) {
  const rows: { key: string; latest: number }[] = await query(
    `SELECT ${issueKey} AS key,max(event_ms) AS latest FROM page_signals FINAL
     WHERE site_id={site:UUID} AND kind IN ('error','rejection')
       AND key IN (SELECT arrayJoin(JSONExtract({keys:String},'Array(String)')))
     GROUP BY key`,
    { site, keys: JSON.stringify(keys) },
  )
  return new Map(rows.map((row) => [row.key, row.latest]))
}

export async function changeIssue(
  site: string,
  key: string,
  status: IssueStatus,
) {
  if (status === 'active') {
    await sql`DELETE FROM error_issue_states WHERE site_id=${site} AND issue_key=${key}`
    return
  }
  const latest = (await lastSeen(site, [key])).get(key)
  if (latest === undefined) throw Error('未找到错误记录')
  await sql`INSERT INTO error_issue_states(site_id,issue_key,status,last_ms)
    VALUES(${site},${key},${status},${latest})
    ON CONFLICT(site_id,issue_key) DO UPDATE SET status=excluded.status,last_ms=excluded.last_ms`
}

async function statesFor(site: string) {
  const rows = await sql<
    { issue_key: string; status: IssueStatus; last_ms: string }[]
  >`
    SELECT issue_key,status,last_ms FROM error_issue_states WHERE site_id=${site}`
  const resolved = rows
    .filter((r) => r.status === 'resolved')
    .map((r) => r.issue_key)
  const latest = resolved.length
    ? await lastSeen(site, resolved)
    : new Map<string, number>()
  const states = new Map<string, IssueStatus>()
  for (const row of rows) {
    if (
      row.status === 'resolved' &&
      (latest.get(row.issue_key) ?? 0) > Number(row.last_ms)
    )
      continue
    states.set(row.issue_key, row.status)
  }
  return states
}

type Counts = {
  occurrences: number
  visitors: number
  visits: number
  trend: [number[], number[]]
}
type Issue = Counts & {
  key: string
  kind: string
  message: string
  script: string
  line: number
  col: number
  first: number
  latest: number
}
type Occurrence = ReplayPoint & {
  id: string
  host: string
  path: string
  browser: string
  device: string
  os: string
  version: string
  environment: string
  at: number
  stack: string
}

function series(row: Counts) {
  const values = Array<number>(24).fill(0)
  row.trend[0].forEach((bin, i) => (values[bin] = row.trend[1][i]))
  return values
}

export async function errorReport(
  site: string,
  s: Scope,
  source: string,
  recordings: string,
  selected: string | undefined,
  options: IssueSearch,
) {
  const states = await statesFor(site)
  const state = options.state ?? 'active'
  const conditions = ['1']
  if (selected) conditions.push('key=' + s.bind(selected))
  else if (state !== 'all' && (states.size || state !== 'active')) {
    const keys = Array.from(states)
      .filter(([, v]) => state === 'active' || v === state)
      .map(([k]) => k)
    conditions.push(
      `key ${state === 'active' ? 'NOT IN' : 'IN'} (SELECT arrayJoin(JSONExtract(${s.bind(JSON.stringify(keys))},'Array(String)')))`,
    )
  }
  if (options.keyword) {
    const tokens = options.keyword.split(/\s+/).filter(Boolean)
    const frames = `arrayStringConcat(arrayMap(f -> concat(JSONExtractString(f,'name'),' ',JSONExtractString(f,'script')),JSONExtractArrayRaw(stack)),' ')`
    conditions.push(
      `arrayAll(word -> positionCaseInsensitiveUTF8(concat(message,' ',script,' ',${frames}),word)>0,
        JSONExtract(${s.bind(JSON.stringify(tokens))},'Array(String)'))`,
    )
  }
  const where = conditions.join(' AND ')
  const counts = `count() AS occurrences,uniqExact(visit_id) AS visits,
      uniqExactIf(visitor_key,notEmpty(visitor_key)) AS visitors,
      sumMap([toUInt8(clamp(intDiv((event_ms-{start:Int64})*24,greatest({end:Int64}-{start:Int64},1)),0,23))],[toUInt64(1)]) AS trend`
  const order = {
    latest: 'latest DESC',
    first: 'first ASC',
    visits: 'visits DESC,latest DESC',
    visitors: 'visitors DESC,latest DESC',
    occurrences: 'occurrences DESC,latest DESC',
  }[options.order ?? 'occurrences']
  const offset = selected ? 0 : (options.pageIndex ?? 0) * issuePageSize
  const rows = await s.run<Issue>(
    source +
      `
    SELECT key,kind,message,script,line,col,min(event_ms) AS first,max(event_ms) AS latest,${counts}
      FROM signals WHERE ${where}
      GROUP BY key,kind,message,script,line,col
      ORDER BY ${order},key LIMIT ${issuePageSize} OFFSET ${offset}`,
  )
  const issues = rows.map((r) => ({
    ...r,
    trend: series(r),
    status: states.get(r.key) ?? ('active' as const),
  }))
  const active = selected ? issues[0] : undefined
  const [totals] = selected
    ? []
    : await s.run<Counts & { total: number }>(
        source +
          `
    SELECT uniqExact(key) AS total,${counts} FROM signals WHERE ${where}`,
      )
  const occurrences = active
    ? await s.run<Occurrence>(
        source +
          recordings +
          `
    SELECT toString(event_id) AS id, event_ms AS at,host,path,attr_browser AS browser,attr_device AS device,attr_os AS os,
      app_version AS version,environment,
      stack,visit,page_id AS page,ms
    FROM matched WHERE ${where} ORDER BY event_ms DESC,event_id LIMIT 50`,
      )
    : []
  return {
    mode: 'errors' as const,
    issues,
    active,
    start: Number(s.params.start),
    end: Number(s.params.end),
    summary: totals ? { ...totals, trend: series(totals) } : undefined,
    occurrences: occurrences.map(({ stack, ...r }) => ({
      ...r,
      frames: JSON.parse(stack) as ErrorFrame[],
    })),
  }
}
