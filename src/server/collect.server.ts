import type { NormalizedEvent } from '../model'
import type { z } from 'zod'
import { browserFields } from './analytics/write.server'
import { dateTime, parentPage, uuid } from '../../scripts/wide.mjs'
import { channelFor } from '../lib/source'
import { saveSignal } from './signals.server'
import {
  recordEventDrop,
  recordPropertyDrops,
  type CollectionSample,
} from './diagnostics.server'
import { readBody, reply as respond, validOrigin } from './http.server'
import { issueGrant } from './replays/grant.server'
import {
  optionsSchema,
  cleanPath,
  cleanReferrer,
  excludedPath,
} from '../lib/collection'
import { inspectProps, type PropertyDrop } from '../lib/properties'
import { eventsEnvelopeSchema } from '../lib/collect-protocol'
import { ignored, clientIP, collectionSite } from './collection.server'
import { visitorKey } from './visitor.server'
import { existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import { Reader } from 'mmdb-lib'
import Bowser from 'bowser'
import { botCategory } from './quality.server'
import {
  clickSourceAttribution,
  isExcludedReferrer,
  sourceFor,
} from '../lib/source'
import { store, localDay } from './storage.server'

const COUNTRY_MMDB =
  'node_modules/@ip-location-db/dbip-country-mmdb/dbip-country.mmdb'
const cityMmdbPath = (version: number) =>
  'node_modules/@ip-location-db/dbip-city-mmdb/dbip-city-ipv' +
  version +
  '.mmdb'

let geo: Reader<any> | undefined
const cities = new Map<number, Reader<any> | null>()

// Preload GeoIP databases asynchronously at startup to avoid blocking the event loop on first request.
void readFile(COUNTRY_MMDB)
  .then((buf) => {
    geo ??= new Reader(buf)
  })
  .catch(() => {})
for (const version of [4, 6]) {
  const file = cityMmdbPath(version)
  if (existsSync(file)) {
    void readFile(file)
      .then((buf) => {
        if (!cities.has(version)) cities.set(version, new Reader(buf))
      })
      .catch(() => {})
  } else {
    cities.set(version, null)
  }
}

const UA_CACHE_MAX = 2000
const uaCache = new Map<string, ReturnType<typeof Bowser.parse>>()
function parseUA(ua: string) {
  const key = ua || 'unknown'
  const hit = uaCache.get(key)
  if (hit) return hit
  const parsed = Bowser.parse(key)
  if (uaCache.size >= UA_CACHE_MAX) {
    const first = uaCache.keys().next().value
    if (first !== undefined) uaCache.delete(first)
  }
  uaCache.set(key, parsed)
  return parsed
}

function country(ip: string) {
  if (!isIP(ip)) return 'ZZ'
  geo ??= new Reader(readFileSync(COUNTRY_MMDB))
  return geo.get(ip)?.country_code ?? 'ZZ'
}

function locate(ip: string) {
  const version = isIP(ip)
  if (!version) return { country: 'ZZ', city: '', region: '' }
  let reader = cities.get(version)
  if (reader === undefined) {
    const file = cityMmdbPath(version)
    reader = existsSync(file) ? new Reader(readFileSync(file)) : null
    cities.set(version, reader)
  }
  const place = reader?.get(ip),
    code = place?.country_code || country(ip)
  const region = place?.state1 ? code + ' · ' + place.state1 : ''
  return {
    country: code,
    region,
    city: place?.city ? (region || code) + ' · ' + place.city : '',
  }
}
export async function ingest(
  request: Request,
  sample: CollectionSample = { excluded: 0 },
) {
  const body = await readBody(request, 16384)
  if (!body) return respond(413)
  let json
  try {
    json = JSON.parse(body.toString())
  } catch {
    return respond(400)
  }
  sample.site = json?.site
  const parsed = eventsEnvelopeSchema.safeParse(json)
  if (!parsed.success) return respond(400)
  const { events, page, ...sender } = parsed.data
  if (!validOrigin(request, sender.host)) return respond(403)
  const site = await collectionSite(sender.site)
  if (!site) return respond(403)
  const {
    analytics: options,
    site: rules,
    replay,
  } = optionsSchema.parse(site.options)
  const hosts = [site.host, ...rules.hosts]
  if (!hosts.includes(sender.host)) {
    recordEventDrop(site.id, 'host_not_allowed', sender.host, events.length)
    return respond(403)
  }
  // A full tracker sends one pageview per request, optionally with its last vitals.
  const checkPerformance =
    sender.sdk_variant === 'full' &&
    options.performance &&
    events.filter((e) => e.type === 'pageview').length === 1
  let performanceAllowed = false
  const ip = clientIP(site, rules)
  if (ip === null) {
    sample.excluded = events.length
    recordEventDrop(site.id, 'ip_excluded', '', events.length)
    return checkPerformance
      ? Response.json({ performance_allowed: false })
      : respond(204)
  }
  const ua = request.headers.get('user-agent') || ''
  const bot = botCategory(ua)
  const replays = []
  const pageTimes = new Map<string, string>()
  for (const event of events) {
    const e = {
      ...sender,
      ...event,
      ...page,
      session_seq: event.session_seq ?? page?.session_seq,
      app_version: event.app_version ?? page?.app_version,
      environment: event.environment ?? page?.environment,
    }
    if (e.type === 'identify') continue
    const path = cleanPath(e.path, options.queryKeys)
    if (e.automatic && !options[e.name as 'form' | 'download' | 'outbound']) {
      sample.excluded++
      recordEventDrop(site.id, 'automatic_disabled', e.name ?? '')
      continue
    }
    const droppedProps: PropertyDrop[] = e.dropped_props ?? []
    const hit = normalize(e, site, ip, ua, path, bot, (drops) =>
      droppedProps.push(...drops),
    )
    const { at, source, referrer_host: ref, visitor: browserKey } = hit
    const isIgnored = await ignored(site.id, browserKey, source, ref, rules)
    const isPathExcluded = !isIgnored && excludedPath(path, rules.paths)
    if (isIgnored || isPathExcluded) {
      sample.excluded++
      recordEventDrop(
        site.id,
        isPathExcluded ? 'path_excluded' : 'visitor_or_source_excluded',
        e.type === 'event' ? (e.name ?? '') : e.type,
      )
      continue
    }
    if (droppedProps.length) {
      recordPropertyDrops(
        site.id,
        e.type === 'event' ? (e.name ?? '') : e.type,
        droppedProps,
      )
    }
    const pageId = e.type === 'pageview' ? e.event_id : e.page_id
    const pageFields = async () => {
      if (!page) return undefined
      let pageTime = pageId ? pageTimes.get(pageId) : undefined
      if (!pageTime) {
        const now = Date.now()
        const clamped = clampTime(page.page_time, now)
        let resolved: string = dateTime(clamped)
        if (clamped !== page.page_time && pageId) {
          // Keep page_time pinned to the original pageview when a tab stays open >24h or the client clock is skewed.
          const existing = await parentPage(site.id, pageId, e.host, path)
          if (typeof existing?.page_time === 'string') resolved = existing.page_time
        }
        pageTime = resolved
        if (pageId) pageTimes.set(pageId, resolved)
      }
      return {
        ...browserFields(hit),
        page_time: pageTime,
        app_version: e.app_version,
        environment: e.environment,
        viewport_width: e.viewport_width,
        viewport_height: e.viewport_height,
      }
    }
    const diagnosticsAllowed =
      e.sdk_variant === 'full' &&
      !bot &&
      !excludedPath(path, replay.excludePaths)
    if (e.type === 'signal') {
      const signal = e.signal!
      const enabled =
        signal.kind === 'click' || signal.kind === 'scroll'
          ? options.heatmaps
          : options.performance
      if (enabled && diagnosticsAllowed) {
        await saveSignal(
          site.id,
          e.host,
          path,
          e.page_id,
          e.event_id,
          at.getTime(),
          signal,
          await pageFields(),
        )
      } else {
        sample.excluded++
        recordEventDrop(site.id, 'signal_disabled', signal.kind)
      }
      continue
    }
    if (e.type === 'snapshot') {
      if (bot) continue
      await store.snapshot({
        site: site.id,
        id: e.page_id,
        page: await pageFields(),
        eventId: e.event_id,
        at,
        host: e.host,
        path,
        visible: e.visible_ms,
        depth: e.scroll_pct,
        status: e.status,
      })
      continue
    }
    const visit = await store.acceptEvent(hit)
    if (e.type === 'pageview') {
      pageTimes.set(e.event_id, dateTime(at))
      performanceAllowed = diagnosticsAllowed
      if (visit && replay.enabled && diagnosticsAllowed) {
        const grant = issueGrant(
          site.visitor_secret,
          site.id,
          e.host,
          path,
          e.page_id,
          visit,
          replay,
        )
        if (grant) replays.push(grant)
      }
    }
  }
  if (checkPerformance)
    return Response.json({ performance_allowed: performanceAllowed, replays })
  return replays.length ? Response.json({ replays }) : respond(204)
}

export function clampTime(ms?: number, now = Date.now()) {
  return ms && ms >= now - 86400000 && ms <= now + 60000 ? ms : now
}

type Envelope = z.infer<typeof eventsEnvelopeSchema>
type Site = NonNullable<Awaited<ReturnType<typeof collectionSite>>>
export function normalize(
  e: Envelope['events'][number] &
    Partial<NonNullable<Envelope['page']>> &
    Pick<Envelope, 'host' | 'sdk_version' | 'sdk_variant'>,
  site: Site,
  ip: string,
  ua: string,
  path: string,
  bot: string | null,
  onPropDrops?: (drops: PropertyDrop[]) => void,
): NormalizedEvent {
  const { analytics: options, site: rules } = optionsSchema.parse(site.options)
  const hosts = [site.host, ...rules.hosts]
  const agent = parseUA(ua)
  const at = new Date(clampTime(e.event_ms)),
    date = localDay(at, site.timezone)
  const fingerprint =
    !e.session_id && options.retention && e.fingerprint
      ? {
          signals: e.fingerprint,
          browser: agent.browser.name,
          os: agent.os.name,
        }
      : undefined
  const browserKey = visitorKey(
    site.visitor_secret,
    site.id,
    date,
    ip,
    ua,
    fingerprint,
  )
  const visitor = (options.retention && e.visitor_id) || browserKey
  const rawRef = cleanReferrer(e.referrer, options.queryKeys)
  const refHost = rawRef
    ? new URL(rawRef).hostname
    : e.referrer_host.toLowerCase()
  const ref =
    hosts.includes(refHost) ||
    isExcludedReferrer(refHost, rules.excludedReferrers)
      ? ''
      : refHost
  const ad = clickSourceAttribution(e.click_source)
  const utmSource = e.utm?.source || ''
  const utmMedium = e.utm?.medium || (ad ? ad.medium : '')
  const utmCampaign = e.utm?.campaign || ''
  const source = sourceFor(utmSource || ad?.source || ref)
  function history(touch: typeof e.first) {
    if (!options.first || !touch) return
    const host = touch.referrer_host.toLowerCase()
    const ref =
      hosts.includes(host) || isExcludedReferrer(host, rules.excludedReferrers)
        ? ''
        : host
    const ad = clickSourceAttribution(touch.click_source)
    const value = touch.utm.source || ad?.source || ref
    if (!value) return
    const source = sourceFor(value)
    const medium = touch.utm.medium || ad?.medium || ''
    return {
      source,
      medium,
      channel: channelFor(source, medium),
      campaign: touch.utm.campaign || '',
    }
  }
  const first = history(e.first)
  const last = history(e.last_non_direct)
  const width = e.screen_width || 0
  const place = bot ? { country: 'ZZ', region: '', city: '' } : locate(ip)
  const version = (name?: string, v?: string) =>
    name && v ? name + ' ' + v.split('.')[0] : ''
  const attribution = {
    region: place.region,
    city: place.city,
    referrer_url: ref ? rawRef : '',
    browser_version: version(agent.browser.name, agent.browser.version),
    os_version: version(agent.os.name, agent.os.version),
    language: e.language,
    first_source: first?.source ?? '',
    first_medium: first?.medium ?? '',
    first_campaign: first?.campaign ?? '',
    first_channel: first?.channel ?? '',
    last_source: last?.source ?? '',
    last_medium: last?.medium ?? '',
    last_campaign: last?.campaign ?? '',
    last_channel: last?.channel ?? '',
    click_source: e.click_source ?? '',
  }
  const device = agent.platform.type
  const eventResult =
    e.type === 'event'
      ? inspectProps(e.props, options, e.automatic ? e.name : undefined)
      : { props: {}, dropped: [] }
  const commonResult = inspectProps(e.common, options)
  if (onPropDrops && (eventResult.dropped.length || commonResult.dropped.length))
    onPropDrops([...commonResult.dropped, ...eventResult.dropped])
  const eventProps = eventResult.props
  const common = commonResult.props
  const context = {
    user_id: e.user_id,
    event_ms: e.event_ms,
    timezone: e.timezone,
    previous_path: e.previous_path?.startsWith('/')
      ? cleanPath(e.previous_path, options.queryKeys)
      : undefined,
    viewport_width: e.viewport_width,
    viewport_height: e.viewport_height,
    sdk_version: e.sdk_version,
    sdk_variant: e.sdk_variant,
    app_version: e.app_version,
    environment: e.environment,
  }
  const retained = options.retention && !!(e.visitor_id || fingerprint)
  return {
    sessionId:
      e.session_id ??
      (fingerprint
        ? uuid(browserKey + Math.floor(at.getTime() / 1800000))
        : undefined),
    sessionStart: e.session_start
      ? Math.min(Date.now(), clampTime(e.session_start))
      : undefined,
    sessionSeq: e.session_seq,
    entryPath: e.entry_path ? cleanPath(e.entry_path, options.queryKeys) : path,
    screenWidth: Math.min(65535, width),
    screenHeight: Math.min(65535, e.screen_height || 0),
    firstSeen:
      retained && e.first_seen_at && e.first_seen_at <= Date.now()
        ? e.first_seen_at
        : undefined,
    visitCount: retained ? e.visit_count : 0,
    siteId: site.id,
    eventId: e.event_id,
    type: e.type === 'pageview' ? 'pageview' : 'event',
    name: e.type === 'event' ? e.name! : null,
    path,
    host: e.host,
    title: e.title,
    automatic: e.automatic,
    status: e.status ?? null,
    pageId: e.type === 'pageview' ? e.event_id : (e.page_id ?? null),
    attribution,
    anonymousId: e.anonymous_id ?? null,
    userId: e.user_id ?? null,
    context: Object.fromEntries(
      Object.entries(context).filter(
        (p): p is [string, string | number] => p[1] !== undefined,
      ),
    ),
    common,
    props: { ...common, ...eventProps },
    visitor,
    retained,
    automated: e.automated,
    identified: !!agent.browser.name && !!ua,
    bot,
    at,
    localDate: date,
    referrer_host: ref,
    source,
    utm_source: utmSource,
    utm_term: e.utm?.term || '',
    utm_content: e.utm?.content || '',
    utm_medium: utmMedium,
    campaign: utmCampaign,
    device:
      device === 'mobile'
        ? '手机'
        : device === 'tablet'
          ? '平板'
          : device === 'desktop'
            ? '桌面端'
            : '其他',
    browser: agent.browser.name || '未知',
    os: agent.os.name || '未知',
    country: place.country,
  }
}
