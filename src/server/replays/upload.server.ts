import { normalize, clampTime } from '../collect.server'
import { browserFields } from '../analytics/write.server'
import {
  dateTime,
  engagementFields,
  parentPage,
} from '../../../scripts/wide.mjs'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import { sql } from '../../../scripts/database.mjs'
import { insert, query } from '../../../scripts/clickhouse.mjs'
import { excludedPath, optionsSchema } from '../../lib/collection'
import { replayChunkSchema } from '../../lib/collect-protocol'
import { clientIP, collectionSite } from '../collection.server'
import { localDay } from '../storage.server'
import { botCategory } from '../quality.server'
import { validOrigin, readBody, reply } from '../http.server'
import { verifyGrant } from './grant.server'
import { blobs } from './blob.server'
import { sanitizeReplayEvents } from '../security.server'
import type { CollectionSample } from '../diagnostics.server'

export async function upload(
  request: Request,
  sample: CollectionSample = { excluded: 0 },
) {
  const compressed = request.headers.get('content-encoding') === 'gzip'
  const body = await readBody(request, compressed ? 524288 : 49152)
  if (!body) return reply(413)
  let raw
  try {
    const decoded = compressed
      ? await promisify(gunzip)(body, { maxOutputLength: 4194304 })
      : body
    raw = JSON.parse(decoded.toString())
  } catch (e) {
    return reply(
      (e as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 413 : 400,
    )
  }
  sample.site = raw?.site
  const result = replayChunkSchema.safeParse(raw)
  if (!result.success) return reply(400)
  const { site, grant, events, page, ...c } = result.data
  const full = events.some((e) => e.type === 2 && e.data.node)
  if (
    (!c.seq && (!full || !events.some((e) => e.type === 4))) ||
    c.started_ms !== events[0].timestamp ||
    c.ended_ms !== events.at(-1)!.timestamp ||
    c.ended_ms < c.started_ms
  )
    return reply(400)
  if (!validOrigin(request, c.host)) return reply(403)
  const s = await collectionSite(site)
  if (!s) return reply(403)
  const { site: rules, replay } = optionsSchema.parse(s.options)
  const visit = verifyGrant(
    s.visitor_secret,
    s.id,
    c.host,
    c.path,
    c.page_id,
    grant,
  )
  if (page && page.session_id !== visit) return reply(403)
  if (!visit || !replay.enabled || ![s.host, ...rules.hosts].includes(c.host))
    return reply(403)
  const ip = clientIP(s, rules)
  if (
    botCategory(request.headers.get('user-agent') || '') ||
    excludedPath(c.path, [...rules.paths, ...replay.excludePaths]) ||
    ip === null
  ) {
    sample.excluded++
    return reply(204)
  }
  const parent = page
    ? {
        ...browserFields(
          normalize(
            {
              ...page,
              user_id: c.user_id,
              host: c.host,
              page_id: c.page_id,
              event_id: c.page_id,
              type: 'pageview',
              path: c.path,
              title: '',
              sdk_version: '',
              automatic: false,
              common: {},
              props: {},
              event_ms: page.page_time,
            },
            s,
            ip,
            request.headers.get('user-agent') || '',
            c.path,
            null,
          ),
        ),
        page_time: dateTime(clampTime(page.page_time)),
      }
    : await parentPage(s.id, c.page_id, c.host, c.path)
  if (!parent) return reply(403)
  const sanitized = sanitizeReplayEvents(events)
  const data = await promisify(gzip)(JSON.stringify(sanitized))
  if (data.length > 524288) return reply(413)
  const date = localDay(new Date(), s.timezone)
  const key = [s.id, date, c.page_id, c.seq + '.json.gz'].join('/')
  const status = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${s.id},1))`
    if (
      (
        await tx`SELECT 1 FROM deleted_replays WHERE site_id=${s.id} AND visit_id=${visit}`
      ).length
    )
      return 403
    const [stats] = await query(
      `SELECT countIf(page_id={page:UUID} AND seq={seq:UInt32}) AS duplicate,
     sumIf(bytes,page_id={page:UUID}) AS page_bytes,sumIf(bytes,local_date={day:Date}) AS daily_bytes
     FROM replay_chunks FINAL
     PREWHERE site_id={site:UUID} AND event_date>=toDate({day:Date})-2 AND event_date<=toDate({day:Date})+1
     WHERE local_date={day:Date} OR page_id={page:UUID}`,
      { page: c.page_id, seq: c.seq, site: s.id, day: date },
    )
    if (stats.duplicate) return 204
    if (
      stats.page_bytes + data.length > 4194304 ||
      stats.daily_bytes + data.length > 1073741824
    )
      return 429
    await blobs.put(key, data)
    await insert('replay_chunks', [
      {
        ...engagementFields(parent),
        session_id: visit,
        seq: c.seq,
        viewport_width: c.viewport_width,
        viewport_height: c.viewport_height,
        timestamp: dateTime(clampTime(c.started_ms)),
        ended_at: dateTime(clampTime(c.ended_ms)),
        local_date: date,
        event_count: events.length,
        has_full_snapshot: Number(full),
        bytes: data.length,
        storage_key: key,
      },
    ])
    return 204
  })
  return reply(status)
}
