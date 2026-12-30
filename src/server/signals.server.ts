import { scope } from './analytics/scope.server'
import { windows } from './storage.server'
import { pages } from './replays/read.server'
import type { StatsQuery } from '../model'

import { insert } from '../../scripts/clickhouse.mjs'
import { dateTime,parentPage } from '../../scripts/wide.mjs'
import { once } from './analytics/write.server'
import type { IssueSearch } from '../lib/issues'
import { errorReport, issueKey } from './errors.server'
import { cleanError, cleanFrame, scriptPath } from '../lib/signals'
import type { SignalPayload } from '../lib/collect-protocol'

export async function saveSignal(
  site: string,
  host: string,
  path: string,
  page: string,
  id: string,
  eventMs: number,
  signal: SignalPayload,
  fields?: Record<string,unknown>,
) {
  await once(site+id,async () => {
    const parent=fields ?? await parentPage(site,page,host,path)
    if (!parent) return
    const err = 'message' in signal ? signal : undefined
    const v = signal.kind==='vitals'? signal:undefined
    await insert('page_signals',[{
      ...parent, event_id:id, timestamp:dateTime(eventMs),kind:signal.kind,
      vital_seq:v?.seq, vital_lcp:v?.LCP,vital_inp:v?.INP,vital_cls:v?.CLS,vital_fcp:v?.FCP,
      vital_ttfb:v?.TTFB,lcp_parts:v?.lcpParts,inp_parts:v?.inpParts,
      inp_target: v?.inpTarget,
      stack: JSON.stringify(err?.frames.map(cleanFrame).filter((f) => f.script) ?? []),
      message: err ? cleanError(err.message) : '',
      script: err ? scriptPath(err.script) : '',
      line: err?.line ?? 0,
      col: err?.col ?? 0,
      target: signal.kind === 'click' ? (signal.target ?? '') : '',
      x: signal.kind === 'click' ? signal.x : 0,
      y: 'y' in signal ? signal.y : 0,
    }])
  })
}

export type ReplayPoint = { visit: string; page: string; ms: number }
export type PageRow = {
  key: string
  host: string
  path: string
  clicks: number
  samples: number
}
export type Cell = ReplayPoint & {
  x: number
  y: number
  n: number
  target: string
}
export type Snapshot = {
  page: string
  width: number
  height: number
  device: string
}
async function signalContext(
  q: StatsQuery,
  tz: string,
  error: boolean,
  at?: number,
) {
  const { current } = await windows(q, tz, at)
  const signalSource = `FROM page_signals FINAL PREWHERE site_id={site:UUID}
    AND event_date>={startDate:Date} AND event_date<={endDate:Date}
    AND event_ms>={start:Int64} AND event_ms<{end:Int64}
    AND kind IN (${error ? "'error','rejection'" : "'click','scroll'"})`
  const s = scope(q, tz, [], current, `
    SELECT visit_id ${signalSource}`)
  const key = error ? issueKey : 'toString(cityHash64(host,path))'
  const source = `, signals AS (
      SELECT host,path,visit_id,page_id,toString(visitor_id) AS visitor_key,
        browser AS attr_browser,device AS attr_device,os AS attr_os,app_version,environment,
        event_id,kind,event_ms,message,script,line,col,stack,x,y,target,${key} AS key
      ${signalSource}
      WHERE ${s.signalFilter ?? `page_id IN (SELECT page_id FROM hits WHERE ${s.matchingPage})`}
    )`
  const recordings = `, recorded AS (${pages('AND page_id IN (SELECT page_id FROM signals)')}),
    matched AS (
      SELECT *,if(event_ms BETWEEN start_ms AND end_ms AND start_ms>0,visit_id,'') AS visit,
        if(visit='',0,event_ms-start_ms) AS ms
      FROM signals LEFT JOIN recorded USING (page_id,visit_id)
    )`
  return { s, source, recordings }
}

export async function issueReport(
  q: StatsQuery,
  tz: string,
  selected?: string,
  options: IssueSearch = {},
) {
  const { s, source, recordings } = await signalContext(q, tz, true)
  return errorReport(q.siteId, s, source, recordings, selected, options)
}

export async function heatmapPages(q: StatsQuery, tz: string) {
  const at = Date.now()
  const { s, source } = await signalContext(q, tz, false, at)
  const list = await s.run<PageRow>(
    source +
      `
    SELECT key,host,path,countIf(kind='click') AS clicks,uniqExactIf(page_id,kind='scroll') AS samples
    FROM signals GROUP BY key,host,path ORDER BY clicks DESC,samples DESC,key LIMIT 100`,
  )
  return { mode: 'heatmaps' as const, list, at }
}

export async function heatmapDetails(
  q: StatsQuery,
  tz: string,
  selected: string,
  at: number,
) {
  const { s, source, recordings } = await signalContext(q, tz, false, at)
  const key = s.bind(selected)
  // One row per 1% click coordinate, reading depth (-1) or element (-2).
  // Only the element bucket can have more than one group at a coordinate.
  const [points, previews] = await Promise.all([
    s.run<Cell>(
      source +
        recordings +
        `,
      buckets AS (
        SELECT bucket.1 AS bx,bucket.2 AS by,bucket.3 AS element,visit,page_id,ms,event_ms
        FROM matched ARRAY JOIN if(empty(target),[(toInt16(x),y,'')],
          [(toInt16(x),y,''),(-2,0,target)]) AS bucket
        WHERE key=${key} AND kind='click'
        UNION ALL
        SELECT -1,peak,'',point.1,page_id,point.2,point.3 FROM (
          SELECT page_id,max(y) AS peak,argMax((visit,ms,event_ms),(y,notEmpty(visit),event_ms)) AS point
          FROM matched WHERE key=${key} AND kind='scroll' GROUP BY page_id
        )
      )
      SELECT bx AS x,by AS y,element AS target,n,sample.1 AS visit,sample.2 AS page,sample.3 AS ms FROM (
        SELECT bx,by,element,count() AS n,
          argMax((visit,page_id,ms),(notEmpty(visit),event_ms,page_id)) AS sample
        FROM buckets GROUP BY bx,by,element ORDER BY n DESC,bx,by,element LIMIT 100 BY bx,by)`,
    ),
    s.run<Snapshot>(source + `
      SELECT page_id AS page,viewport_width AS width,viewport_height AS height,
        attr_device AS device
      FROM (SELECT *,visit_id,started_ms FROM replay_chunks FINAL PREWHERE site_id={site:UUID}
        WHERE seq=0 AND has_full_snapshot AND viewport_width>0 AND viewport_height>0) AS rec
      INNER JOIN (SELECT DISTINCT page_id,visit_id,attr_device FROM signals WHERE key=${key}) AS pv USING (page_id,visit_id)
      ORDER BY started_ms DESC LIMIT 1`),
  ])
  return { cells: points, snapshot: previews[0] }
}

export async function signalReport(
  q: StatsQuery,
  tz: string,
  mode: 'errors' | 'heatmaps',
  selected?: string,
  options: IssueSearch = {},
) {
  if (mode === 'errors') return issueReport(q, tz, selected, options)
  const pages = await heatmapPages(q, tz)
  const active = pages.list.find((r) => r.key === selected) ?? pages.list[0]
  const details = active
    ? await heatmapDetails(q, tz, active.key, pages.at)
    : { cells: [], snapshot: undefined }
  return { ...pages, active, ...details }
}
