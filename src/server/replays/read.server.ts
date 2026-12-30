import { query, execute } from '../../../scripts/clickhouse.mjs'
import { sql } from '../../../scripts/database.mjs'
import { scope, type Scope } from '../analytics/scope.server'
import { windows } from '../storage.server'
import type { StatsQuery } from '../../model'
import { blobs } from './blob.server'
import { Readable } from 'node:stream'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'

// After the first gap, seq is always greater than the zero-based row number.
export function pages(where: string) {
  return `SELECT page_id,visit_id,argMin(started_ms,seq) AS start_ms,maxIf(ended_ms,seq=pos) AS end_ms,
   argMin(viewport_width,seq) AS width,argMin(viewport_height,seq) AS height,
   argMin(path,seq) AS url_path, max(seq!=pos) AS incomplete
   FROM (SELECT *,visit_id,started_ms,ended_ms,row_number() OVER (PARTITION BY page_id ORDER BY seq)-1 AS pos
     FROM replay_chunks FINAL WHERE site_id={site:UUID} ${where})
   GROUP BY page_id,visit_id HAVING countIf(seq=0 AND has_full_snapshot)=1`
}
export type ReplayRow = {
  id: string
  started: number
  duration: number
  entry: string
  exit: string
  last_event: string
  source: string
  count: number
  browser: string
  os: string
  device: string
  country: string
  incomplete: number
  total: number
}
const recordedPages = pages(
  'AND event_date>={startDate:Date} AND event_date<=toDate({endDate:Date})+1',
)

export async function replaySummary(
  s: Scope,
  minDuration: number,
  limit: number,
  offset: number,
) {
  const rows = await query(
    `WITH ${s.cte}, recorded AS (${recordedPages}), visits AS (
       SELECT visit_id,argMin(url_path,visit_seq) AS entry,
         sum(greatest(end_ms-start_ms,0)) AS duration
       FROM hits INNER JOIN recorded USING(visit_id,page_id)
       WHERE type='pageview' GROUP BY visit_id HAVING duration>={minimum:Int64}
     )
     SELECT entry,count() AS visits,sum(duration) AS duration,count() OVER () AS total
     FROM visits GROUP BY entry ORDER BY visits DESC,entry
     LIMIT {limit:UInt32} OFFSET {offset:UInt32}`,
    { ...s.params, minimum: minDuration * 1000, limit, offset },
  )
  return { rows, total: rows[0]?.total ?? 0 }
}

export async function list(
  q: StatsQuery,
  timezone: string,
  cursor = 0,
  minDuration = 0,
  countOnly = false,
) {
  const recent = await query(
    'SELECT 1 FROM replay_chunks WHERE site_id={site:UUID} AND seq=0 LIMIT 1',
    { site: q.siteId },
  )
  if (!recent.length) return { rows: [] as ReplayRow[], total: 0 }
  const { current } = await windows(q, timezone)
  const { cte, params } = scope(q, timezone, [], current)
  if (countOnly) {
    const [result] = await query(
      `WITH ${cte}
     SELECT uniqExact(visit_id) AS total FROM hits WHERE type='pageview' AND page_id IN
       (SELECT page_id FROM replay_chunks FINAL
        PREWHERE site_id={site:UUID} AND event_date>={startDate:Date} AND event_date<=toDate({endDate:Date})+1
        WHERE seq=0 AND has_full_snapshot)`,
      params,
    )
    return { rows: [] as ReplayRow[], total: Number(result.total) }
  }
  const rows: ReplayRow[] = await query(
    `WITH ${cte}, recorded AS (${recordedPages})
  SELECT visit_id AS id,minIf(event_ms,type='pageview') AS started,
    sumIf(greatest(end_ms-start_ms,0),type='pageview') AS duration,
    argMinIf(url_path,visit_seq,type='pageview') AS entry,argMaxIf(url_path,visit_seq,type='pageview') AS exit,
    countIf(type='pageview') AS count,argMaxIf(name,visit_seq,type='event') AS last_event,
    any(attr_source) AS source,any(attr_browser) AS browser,any(attr_os) AS os,any(attr_country) AS country,any(attr_device) AS device,
    max(recorded.incomplete) AS incomplete,count() OVER () AS total
  FROM hits INNER JOIN recorded USING(visit_id,page_id)
  GROUP BY visit_id HAVING count>0 AND duration>={minimum:Int64}
  ORDER BY started DESC,id LIMIT 25 OFFSET {offset:UInt32}`,
    { ...params, offset: cursor, minimum: minDuration * 1000 },
  )
  return { rows, total: rows[0]?.total ?? 0 }
}
export type ReplayPage = {
  page_id: string
  start_ms: number
  end_ms: number
  url_path: string
  host: string
  title: string
  started: number
  browser: string
  os: string
  device: string
  country: string
  width: number
  height: number
  incomplete: number
}
export type TimelineEvent = { page_id: string; name: string; at: number }
export async function detail(site: string, visit: string) {
  const params = { site, visit }
  const [recorded, events]: [ReplayPage[], TimelineEvent[]] = await Promise.all(
    [
      query(
        `SELECT page_id,start_ms,end_ms,url_path,width,height,incomplete,
      host,title,event_ms AS started,attr_browser AS browser,attr_os AS os,attr_device AS device,attr_country AS country FROM (${pages('AND visit_id={visit:String}')}) AS recorded
    INNER JOIN (SELECT page_id,session_seq,host,title,event_ms,browser AS attr_browser,os AS attr_os,device AS attr_device,country AS attr_country FROM pageviews WHERE site_id={site:UUID} AND visit_id={visit:String}) AS pv USING(page_id)
    ORDER BY event_ms,page_id,session_seq`,
        params,
      ),
      query(
        `SELECT page_id,name,event_ms AS at
   FROM events WHERE site_id={site:UUID} AND visit_id={visit:String} ORDER BY event_ms,page_id,session_seq`,
        params,
      ),
    ],
  )
  if (recorded.length) {
    const errors: TimelineEvent[] = await query(
      `SELECT page_id, concat('前端错误 · ',message) AS name, event_ms AS at
       FROM page_signals FINAL WHERE site_id={site:UUID} AND kind IN ('error','rejection')
       AND page_id IN (SELECT page_id FROM replay_chunks WHERE site_id={site:UUID} AND visit_id={visit:String})`,
      params,
    )
    const byPage = new Map(recorded.map(p => [p.page_id, p]))
    for (const error of errors) {
      const page = byPage.get(error.page_id)
      if (page && error.at >= page.start_ms && error.at <= page.end_ms)
        events.push(error)
    }
  }
  return { pages: recorded, events }
}
export async function streamPage(
  site: string,
  page: string,
  gzip: boolean,
  firstChunk = false,
) {
  const rows: {
    seq: number
    storage_key: string
    has_full_snapshot: number
  }[] = await query(
    `SELECT seq,storage_key,has_full_snapshot FROM replay_chunks FINAL WHERE site_id={site:UUID} AND page_id={page:UUID} ORDER BY seq ${firstChunk ? 'LIMIT 1' : ''}`,
    { site, page },
  )
  if (!rows[0]?.has_full_snapshot || rows[0].seq !== 0)
    return new Response(null, { status: 404 })
  async function* stream() {
    yield '['
    for (const [i, row] of rows.entries()) {
      if (row.seq !== i) break
      const blob = await blobs.get(row.storage_key)
      if (!blob) throw Error('回放文件缺失')
      const json = await promisify(gunzip)(blob)
      if (i) yield ','
      yield json.subarray(1, -1)
    }
    yield ']'
  }
  const body = Readable.toWeb(
    Readable.from(stream(), { objectMode: false }),
  ) as ReadableStream<Uint8Array<ArrayBuffer>>
  return new Response(
    gzip ? body.pipeThrough(new CompressionStream('gzip')) : body,
    {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, no-store',
        Vary: 'Accept-Encoding',
        ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      },
    },
  )
}
export async function remove(site: string, visit: string) {
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${site},1))`
    await tx`INSERT INTO deleted_replays(site_id,visit_id) VALUES(${site},${visit}) ON CONFLICT DO NOTHING`
    const where = 'site_id={site:UUID} AND visit_id={visit:String}'
    const rows = await query(
      'SELECT storage_key FROM replay_chunks WHERE ' + where,
      { site, visit },
    )
    await blobs.deleteKeys(
      rows.map((r: { storage_key: string }) => r.storage_key),
    )
    await execute(
      'ALTER TABLE replay_chunks DELETE WHERE ' +
        where +
        ' SETTINGS mutations_sync=1',
      { site, visit },
    )
  })
}
