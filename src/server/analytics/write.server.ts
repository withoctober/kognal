import { randomUUID } from 'node:crypto'
import { insert } from '../../../scripts/clickhouse.mjs'
import {
  botRow,
  dateTime,
  engagementFields,
  parentPage,
  uuid,
} from '../../../scripts/wide.mjs'
import type { AnalyticsStore, NormalizedEvent } from '../../model'
import { suspiciousReason } from '../quality.server'
import { channelFor } from '../../lib/source'

const recent = new Map<string, { at: number; done?: Promise<void> }>()
const activity = new Map<string, { at: number; path: string }[]>()

// Share in-flight writes. A failed insert is immediately retryable.
export async function once(key: string, write: () => Promise<void>) {
  const now = Date.now()
  const prev = recent.get(key)
  if (prev && now - prev.at < 180000) {
    recent.delete(key)
    recent.set(key, prev)
    return prev.done
  }
  if (recent.size >= 16000) recent.delete(recent.keys().next().value!)
  const done = write()
  recent.set(key, { at: now, done })
  try {
    await done
    // Release the request's async context as soon as the write completes.
    if (recent.get(key)?.done === done) recent.set(key, { at: now })
  } catch (err) {
    if (recent.get(key)?.done === done) recent.delete(key)
    throw err
  }
}

function quality(e: NormalizedEvent, session: string) {
  if (e.type !== 'pageview' || e.bot)
    return suspiciousReason(e.automated, 0, 0) ?? ''
  const key = e.siteId + session
  const now = Date.now()
  const hits = (activity.get(key) ?? [])
    .filter((h) => now - h.at <= 60000)
    .slice(-29)
  hits.push({ at: now, path: e.path })
  activity.delete(key)
  if (activity.size >= 4000) activity.delete(activity.keys().next().value!)
  activity.set(key, hits)
  return (
    suspiciousReason(
      e.automated,
      hits.length,
      hits.filter((h) => now - h.at <= 10000 && h.path === e.path).length,
    ) ?? ''
  )
}

export function browserFields(e: NormalizedEvent) {
  return {
    site_id: e.siteId,
    visitor_id: uuid(e.visitor),
    session_id: e.sessionId ?? e.anonymousId ?? uuid(e.visitor),
    page_id: e.pageId || e.eventId,
    user_id: e.userId ?? '',
    local_date: e.localDate,
    host: e.host,
    path: e.path,
    entry_path: e.entryPath ?? e.path,
    ...e.attribution,
    source: e.source,
    channel: channelFor(e.source, e.utm_medium),
    referrer_host: e.referrer_host,
    utm_source: e.utm_source,
    utm_medium: e.utm_medium,
    utm_campaign: e.campaign,
    utm_term: e.utm_term,
    utm_content: e.utm_content,
    device: e.device,
    country: e.country,
    browser: e.browser,
    os: e.os,
    screen_width: e.screenWidth,
    screen_height: e.screenHeight,
    timezone: e.context?.timezone,
    identity_type: e.identified ? '推定真人' : '未知',
    bot_category: e.bot ?? '',
    quality_reason: e.automated ? suspiciousReason(true, 0, 0) : '',
  }
}

export const acceptEvent: AnalyticsStore['acceptEvent'] = async (e) => {
  const page = browserFields(e)
  const id = page.session_id
  const started = e.sessionStart ?? e.at.getTime()
  await once(e.siteId + e.eventId, async () => {
    const row = {
      ...page,
      timestamp: dateTime(e.at),
      session_seq: e.sessionSeq ?? 1,
      quality_reason: quality(e, id),
      title: e.title,
      props: JSON.stringify(e.props),
      common_props: JSON.stringify(e.common ?? {}),
      context: JSON.stringify(e.context ?? {}),
      ...Object.fromEntries(
        [
          'app_version',
          'environment',
          'previous_path',
          'sdk_version',
          'sdk_variant',
          'viewport_width',
          'viewport_height',
        ].map((k) => [k, e.context?.[k]]),
      ),
      retain: Number(!!e.retained),
      first_seen_at: e.firstSeen ? dateTime(e.firstSeen) : null,
      visit_count: e.visitCount ?? 0,
    }
    if (e.type === 'pageview')
      await insert('pageviews', [{ ...row, status: e.status }])
    else
      await insert('events', [
        {
          ...row,
          event_id: e.eventId,
          name: e.name,
          automatic: Number(e.automatic),
        },
      ])
  })
  return e.bot ? undefined : { id, started }
}

export const snapshot: AnalyticsStore['snapshot'] = async (e) => {
  const event_id = e.eventId ?? randomUUID()
  await once(e.site + event_id, async () => {
    const page = e.page ?? (await parentPage(e.site, e.id, e.host, e.path))
    if (!page) return
    const age = e.at.getTime() - Date.parse(page.page_time + 'Z')
    await insert('page_engagements', [
      {
        ...engagementFields(page),
        timestamp: dateTime(e.at),
        event_id,
        visible_ms:
          e.visible !== undefined && e.visible <= age + 5000 ? e.visible : null,
        scroll_pct: e.depth,
        status: e.status,
      },
    ])
  })
}

export const acceptBot: AnalyticsStore['acceptBot'] = async (request) =>
  acceptBots([request])
export const acceptBots: AnalyticsStore['acceptBots'] = async (requests) => {
  const batch: ReturnType<typeof botRow>[] = []
  let flush: Promise<void> | undefined
  const writes = requests.map((r) =>
    once('bot' + r.site_id + r.event_id, () => {
      batch.push(botRow(r))
      return (flush ??= Promise.resolve().then(async () => {
        await insert('bot_requests', batch)
      }))
    }),
  )
  await Promise.all(writes)
}
