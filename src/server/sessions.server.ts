import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { z } from 'zod'
import { query } from '../../scripts/clickhouse.mjs'
import { blobs } from './replays/blob.server'
import { dateBounds } from './analytics/scope.server'
import { issueKey } from './errors.server'
import {
  QueryError,
  queryWindow,
  type QueryInput,
  type QuerySite,
} from './query-common.server'
import {
  formatTimelineLine,
  summarizeReplayEvents,
  type TimelineEntry,
} from '../lib/replay-summary'

const unzip = promisify(gunzip)
const MAX_REPLAY_PAGES = 5
const MAX_REPLAY_BYTES = 8 * 1024 * 1024
const MAX_TIMELINE_ENTRIES = 300

const boolParam = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .transform((v) => (typeof v === 'boolean' ? v : v === 'true'))

const listInputSchema = z.object({
  issueKey: z.string().regex(/^\d{1,20}$/).optional(),
  path: z.string().trim().min(1).max(512).optional(),
  event: z.string().trim().min(1).max(128).optional(),
  environment: z.string().trim().min(1).max(64).optional(),
  appVersion: z.string().trim().min(1).max(64).optional(),
  hasReplay: boolParam.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
})

type SessionListRow = {
  visit_id: string
  started_ms: number
  ended_ms: number
  entry_path: string
  exit_path: string
  pageviews: number
  events: number
  errors: number
  has_replay: number
  app_version: string
  environment: string
  device: string
  browser: string
  os: string
  country: string
  source: string
}

export async function listSessions(site: QuerySite, input: QueryInput) {
  const filters = listInputSchema.parse(input)
  const window = await queryWindow(site, input)
  const start = window.start.epochMilliseconds
  const end = window.end.epochMilliseconds
  const bounds = dateBounds(start, end)
  const limit = filters.limit ?? 10
  const params: Record<string, unknown> = {
    site: site.id,
    startDate: bounds.startDate,
    endDate: bounds.endDate,
    start,
    end,
    limit,
  }
  const inWindow = `site_id={site:UUID} AND event_date BETWEEN {startDate:Date} AND {endDate:Date}
    AND event_ms>={start:Int64} AND event_ms<{end:Int64}`
  const where = [`bot_category = ''`]
  if (filters.environment) {
    params.environment = filters.environment
    where.push(`environment = {environment:String}`)
  }
  if (filters.appVersion) {
    params.appVersion = filters.appVersion
    where.push(`app_version = {appVersion:String}`)
  }
  if (filters.path) {
    params.path = filters.path
    where.push(
      `session_id IN (SELECT DISTINCT session_id FROM pageviews PREWHERE ${inWindow} WHERE bot_category='' AND path={path:String})`,
    )
  }
  if (filters.event) {
    params.event = filters.event
    where.push(
      `session_id IN (SELECT DISTINCT session_id FROM events PREWHERE ${inWindow} WHERE bot_category='' AND name={event:String})`,
    )
  }
  if (filters.issueKey) {
    params.issueKey = filters.issueKey
    where.push(
      `session_id IN (SELECT DISTINCT session_id FROM page_signals FINAL PREWHERE ${inWindow} WHERE kind IN ('error','rejection') AND ${issueKey}={issueKey:String})`,
    )
  }
  if (filters.hasReplay !== undefined) {
    where.push(
      `session_id ${filters.hasReplay ? 'IN' : 'NOT IN'} (SELECT DISTINCT session_id FROM replay_chunks FINAL PREWHERE ${inWindow} WHERE seq=0 AND has_full_snapshot=1)`,
    )
  }

  const rows = (await query(
    `WITH matched AS (
       SELECT session_id,
         toString(session_id) AS visit_id,
         min(event_ms) AS started_ms,
         max(event_ms) AS last_page_ms,
         argMin(path, tuple(event_ms, session_seq)) AS entry_path,
         argMax(path, tuple(event_ms, session_seq)) AS exit_path,
         count() AS pageviews,
         argMax(app_version, tuple(event_ms, session_seq)) AS last_version,
         argMax(environment, tuple(event_ms, session_seq)) AS last_environment,
         any(device) AS device,
         any(browser) AS browser,
         any(os) AS os,
         any(country) AS country,
         any(source) AS source
       FROM pageviews
       PREWHERE ${inWindow}
       WHERE ${where.join(' AND ')}
       GROUP BY session_id
       ORDER BY started_ms DESC
       LIMIT {limit:UInt32}
     ),
     ev AS (
       SELECT session_id, count() AS events, max(event_ms) AS last_event_ms
       FROM events
       PREWHERE ${inWindow}
       WHERE session_id IN (SELECT session_id FROM matched) AND bot_category=''
       GROUP BY session_id
     ),
     err AS (
       SELECT session_id, countIf(kind IN ('error','rejection')) AS errors, max(event_ms) AS last_signal_ms
       FROM page_signals FINAL
       PREWHERE ${inWindow}
       WHERE session_id IN (SELECT session_id FROM matched) AND kind IN ('error','rejection','vitals')
       GROUP BY session_id
     ),
     activity AS (
       SELECT session_id, max(event_ms) AS last_activity_ms
       FROM page_engagements
       PREWHERE ${inWindow}
       WHERE session_id IN (SELECT session_id FROM matched)
       GROUP BY session_id
     ),
     rep AS (
       SELECT session_id, max(seq=0 AND has_full_snapshot=1) AS has_replay,
         max(least(ended_ms, {end:Int64})) AS last_replay_ms
       FROM replay_chunks FINAL
       PREWHERE ${inWindow}
       WHERE session_id IN (SELECT session_id FROM matched)
       GROUP BY session_id
     )
     SELECT m.visit_id, m.started_ms,
       greatest(m.last_page_ms, ev.last_event_ms, err.last_signal_ms, activity.last_activity_ms, rep.last_replay_ms) AS ended_ms,
       m.entry_path, m.exit_path,
       m.pageviews, coalesce(ev.events, 0) AS events, coalesce(err.errors, 0) AS errors,
       coalesce(rep.has_replay, 0) AS has_replay,
       m.last_version AS app_version, m.last_environment AS environment, m.device, m.browser, m.os, m.country, m.source
     FROM matched m
     LEFT JOIN ev USING (session_id)
     LEFT JOIN err USING (session_id)
     LEFT JOIN activity USING (session_id)
     LEFT JOIN rep USING (session_id)
     ORDER BY m.started_ms DESC`,
    params,
  )) as SessionListRow[]

  return {
    siteId: site.id,
    timezone: site.timezone,
    from: window.start.toInstant().toString(),
    to: window.end.toInstant().toString(),
    sessions: rows.map((row) => ({
      visitId: row.visit_id,
      startedAt: new Date(Number(row.started_ms)).toISOString(),
      endedAt: new Date(Number(row.ended_ms)).toISOString(),
      durationMs: Math.max(0, Number(row.ended_ms) - Number(row.started_ms)),
      entryPath: row.entry_path,
      exitPath: row.exit_path,
      pageviews: Number(row.pageviews),
      events: Number(row.events),
      errors: Number(row.errors),
      hasReplay: Boolean(row.has_replay),
      appVersion: row.app_version,
      environment: row.environment,
      device: row.device,
      browser: row.browser,
      os: row.os,
      country: row.country,
      source: row.source,
    })),
  }
}

type PageRow = {
  page_id: string
  event_ms: number
  session_seq: number
  host: string
  path: string
  title: string
  status: number | null
  app_version: string
  environment: string
  source: string
  channel: string
  device: string
  browser: string
  os: string
  country: string
  user_id: string
}

type EventRow = {
  page_id: string
  event_ms: number
  session_seq: number
  name: string
  automatic: number
  path: string
  props: string
}

type EngagementRow = {
  page_id: string
  visible_ms: number
  scroll_pct: number
  reported_status: number | null
  last_ms: number
}

type SignalRow = {
  page_id: string
  event_ms: number
  kind: string
  issue_key: string
  message: string
  script: string
  line: number
  col: number
  stack: string
  vital_seq: number
  vital_lcp: number | null
  vital_inp: number | null
  vital_cls: number | null
  vital_fcp: number | null
  vital_ttfb: number | null
}

type ChunkRow = {
  page_id: string
  seq: number
  storage_key: string
  has_full_snapshot: number
  started_ms: number
  ended_ms: number
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

export async function sessionTimeline(
  site: QuerySite,
  visitId: string,
  input: QueryInput = {},
) {
  const validVisit = z.uuid().parse(visitId)
  const { includeReplay = true } = z
    .object({ includeReplay: boolParam.optional() })
    .parse(input)

  const params = { site: site.id, visit: validVisit }
  const [pages, events, engagements, signals, chunks] = (await Promise.all([
    query(
      `SELECT toString(page_id) AS page_id, event_ms, session_seq, host, path, title, status,
         app_version, environment, source, channel, device, browser, os, country, user_id
       FROM pageviews
       WHERE site_id={site:UUID} AND session_id={visit:UUID}
       ORDER BY event_ms, session_seq`,
      params,
    ),
    query(
      `SELECT toString(page_id) AS page_id, event_ms, session_seq, name, automatic, path, props
       FROM events
       WHERE site_id={site:UUID} AND session_id={visit:UUID}
       ORDER BY event_ms, session_seq`,
      params,
    ),
    query(
      `SELECT toString(page_id) AS page_id,
         max(coalesce(visible_ms, 0)) AS visible_ms,
         max(coalesce(scroll_pct, 0)) AS scroll_pct,
         max(status) AS reported_status, max(event_ms) AS last_ms
       FROM page_engagements
       WHERE site_id={site:UUID} AND session_id={visit:UUID}
       GROUP BY page_id`,
      params,
    ),
    query(
      `SELECT toString(page_id) AS page_id, event_ms, kind,
         if(kind IN ('error','rejection'), ${issueKey}, '') AS issue_key,
         message, script, line, col, stack,
         vital_seq, vital_lcp, vital_inp, vital_cls, vital_fcp, vital_ttfb
       FROM page_signals FINAL
       WHERE site_id={site:UUID} AND session_id={visit:UUID}
         AND kind IN ('error','rejection','vitals')
       ORDER BY event_ms, vital_seq`,
      params,
    ),
    query(
      `SELECT toString(page_id) AS page_id, seq, storage_key, has_full_snapshot, started_ms, ended_ms
       FROM replay_chunks FINAL
       WHERE site_id={site:UUID} AND session_id={visit:UUID}
       ORDER BY page_id, seq`,
      params,
    ),
  ])) as [PageRow[], EventRow[], EngagementRow[], SignalRow[], ChunkRow[]]

  if (!pages.length && !events.length) {
    throw new QueryError(404, 'SESSION_NOT_FOUND', '未找到该会话', undefined, 'kognal')
  }

  const engagementByPage = new Map(engagements.map((e) => [e.page_id, e]))
  const chunksByPage = new Map<string, ChunkRow[]>()
  for (const chunk of chunks) {
    const list = chunksByPage.get(chunk.page_id) ?? []
    list.push(chunk)
    chunksByPage.set(chunk.page_id, list)
  }

  const recordedPages = new Set(
    chunks.filter((c) => c.seq === 0 && c.has_full_snapshot).map((c) => c.page_id),
  )

  // Keep latest vitals snapshot per page.
  const latestVitals = new Map<string, SignalRow>()
  const errorSignals: SignalRow[] = []
  for (const sig of signals) {
    if (sig.kind === 'vitals') {
      const prev = latestVitals.get(sig.page_id)
      if (!prev || sig.vital_seq >= prev.vital_seq) latestVitals.set(sig.page_id, sig)
    } else {
      errorSignals.push(sig)
    }
  }

  const allTimes: number[] = []
  for (const p of pages) allTimes.push(Number(p.event_ms))
  for (const e of events) allTimes.push(Number(e.event_ms))
  for (const s of signals) allTimes.push(Number(s.event_ms))
  for (const g of engagements) allTimes.push(Number(g.last_ms))
  for (const c of chunks) {
    allTimes.push(Number(c.started_ms))
    allTimes.push(Number(c.ended_ms))
  }
  const startedMs = Math.min(...allTimes)
  const endedMs = Math.max(...allTimes)

  const timeline: TimelineEntry[] = []
  for (const p of pages) {
    const at = Number(p.event_ms)
    timeline.push({
      at,
      offsetMs: at - startedMs,
      type: 'pageview',
      pageId: p.page_id,
      path: p.path,
      title: p.title,
      status: p.status ?? engagementByPage.get(p.page_id)?.reported_status ?? null,
    })
  }
  for (const e of events) {
    const at = Number(e.event_ms)
    timeline.push({
      at,
      offsetMs: at - startedMs,
      type: 'event',
      pageId: e.page_id,
      name: e.name,
      automatic: Boolean(e.automatic),
      path: e.path,
      props: parseJsonObject(e.props),
    })
  }
  for (const err of errorSignals) {
    const at = Number(err.event_ms)
    timeline.push({
      at,
      offsetMs: at - startedMs,
      type: 'error',
      pageId: err.page_id,
      kind: err.kind,
      issueKey: err.issue_key,
      message: err.message,
      script: err.script,
      line: Number(err.line),
      col: Number(err.col),
      stack: err.stack,
    })
  }
  for (const [pageId, vit] of latestVitals) {
    const vitals: Record<string, number> = {}
    if (vit.vital_lcp != null) vitals.LCP = Number(vit.vital_lcp)
    if (vit.vital_inp != null) vitals.INP = Number(vit.vital_inp)
    if (vit.vital_cls != null) vitals.CLS = Number(vit.vital_cls)
    if (vit.vital_fcp != null) vitals.FCP = Number(vit.vital_fcp)
    if (vit.vital_ttfb != null) vitals.TTFB = Number(vit.vital_ttfb)
    if (Object.keys(vitals).length) {
      const at = Number(vit.event_ms)
      timeline.push({
        at,
        offsetMs: at - startedMs,
        type: 'vitals',
        pageId,
        vitals,
      })
    }
  }

  // Extract summarized interactions from recorded replay blobs (if enabled & present).
  let replayPagesIncluded = 0
  let replayTruncated = false
  if (includeReplay && chunksByPage.size) {
    let totalBytes = 0
    const orderedPageIds = pages.length
      ? pages.map((p) => p.page_id).filter((id) => chunksByPage.has(id))
      : Array.from(chunksByPage.keys())

    for (const pageId of orderedPageIds) {
      if (replayPagesIncluded >= MAX_REPLAY_PAGES) {
        replayTruncated = true
        break
      }
      const list = chunksByPage.get(pageId)
      if (!list?.length || !recordedPages.has(pageId)) {
        replayTruncated = true
        continue
      }
      const rrwebEvents: unknown[] = []
      let loadedAny = false
      for (let i = 0; i < list.length; i++) {
        const chunk = list[i]
        const blob = chunk.seq === i ? await blobs.get(chunk.storage_key) : null
        if (!blob) {
          replayTruncated = true
          break
        }
        try {
          const raw = await unzip(blob)
          totalBytes += raw.byteLength
          if (totalBytes > MAX_REPLAY_BYTES) {
            replayTruncated = true
            break
          }
          const parsed = JSON.parse(raw.toString('utf8'))
          if (!Array.isArray(parsed)) {
            replayTruncated = true
            break
          }
          rrwebEvents.push(...parsed)
          loadedAny = true
        } catch {
          replayTruncated = true
          break
        }
      }
      if (loadedAny) {
        replayPagesIncluded++
        const { interactions, truncated } = summarizeReplayEvents(rrwebEvents)
        if (truncated) replayTruncated = true
        for (const action of interactions) {
          if (action.kind === 'rage_click') {
            timeline.push({
              at: action.at,
              offsetMs: action.at - startedMs,
              type: 'rage_click',
              pageId,
              target: action.target,
              count: action.count,
              durationMs: action.durationMs,
            })
          } else {
            timeline.push({
              at: action.at,
              offsetMs: action.at - startedMs,
              type: 'interaction',
              pageId,
              kind: action.kind,
              ...('target' in action ? { target: action.target } : {}),
              ...('x' in action && action.x !== undefined ? { x: action.x } : {}),
              ...('y' in action && action.y !== undefined ? { y: action.y } : {}),
              ...('width' in action ? { width: action.width, height: action.height } : {}),
              ...('masked' in action ? { masked: action.masked } : {}),
            })
          }
        }
      }
      if (totalBytes > MAX_REPLAY_BYTES) break
    }
  }

  timeline.sort((a, b) => a.at - b.at)
  const timelineTruncated = timeline.length > MAX_TIMELINE_ENTRIES
  const boundedTimeline = timelineTruncated
    ? timeline.slice(0, MAX_TIMELINE_ENTRIES)
    : timeline

  const first = pages[0]
  const last = pages[pages.length - 1]
  return {
    siteId: site.id,
    timezone: site.timezone,
    visitId: validVisit,
    session: {
      startedAt: new Date(startedMs).toISOString(),
      endedAt: new Date(endedMs).toISOString(),
      durationMs: Math.max(0, endedMs - startedMs),
      entryPath: first?.path ?? events[0]?.path ?? '',
      exitPath: last?.path ?? events[events.length - 1]?.path ?? '',
      pageviews: pages.length,
      events: events.length,
      errors: errorSignals.length,
      hasReplay: recordedPages.size > 0,
      replayPagesIncluded,
      appVersion: last?.app_version ?? '',
      environment: last?.environment ?? '',
      source: first?.source ?? '',
      channel: first?.channel ?? '',
      device: first?.device ?? '',
      browser: first?.browser ?? '',
      os: first?.os ?? '',
      country: first?.country ?? '',
      userId: last?.user_id || first?.user_id || '',
    },
    pages: pages.map((p) => {
      const eng = engagementByPage.get(p.page_id)
      const vit = latestVitals.get(p.page_id)
      const vitals: Record<string, number> = {}
      if (vit?.vital_lcp != null) vitals.LCP = Number(vit.vital_lcp)
      if (vit?.vital_inp != null) vitals.INP = Number(vit.vital_inp)
      if (vit?.vital_cls != null) vitals.CLS = Number(vit.vital_cls)
      if (vit?.vital_fcp != null) vitals.FCP = Number(vit.vital_fcp)
      if (vit?.vital_ttfb != null) vitals.TTFB = Number(vit.vital_ttfb)
      return {
        pageId: p.page_id,
        startedAt: new Date(Number(p.event_ms)).toISOString(),
        host: p.host,
        path: p.path,
        title: p.title,
        status: p.status ?? eng?.reported_status ?? null,
        visibleMs: eng ? Number(eng.visible_ms) : 0,
        scrollPct: eng ? Number(eng.scroll_pct) : 0,
        vitals: Object.keys(vitals).length ? vitals : null,
        recorded: recordedPages.has(p.page_id),
      }
    }),
    timeline: boundedTimeline,
    transcript: boundedTimeline.map(formatTimelineLine),
    truncated: timelineTruncated || replayTruncated,
  }
}
