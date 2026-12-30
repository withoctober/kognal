import { blockedControl, cleanError, clickTarget, errorFrames, scriptPath } from '../lib/signals'
import { inspectProps, type PropertyDrop } from '../lib/properties'
import { excludedPath } from '../lib/excluded-path'
import { cleanPath } from '../lib/page-path'
import { isExcludedReferrer } from '../lib/source'
import type { Options } from '../lib/collection'
import type { RecorderConfig } from './recorder'

declare const __LITE__: boolean
type Props = Record<string, unknown>
type Session = { id: string; at: number; started: number; seq: number; entry: Props }
type Identity = { visitor?: string; first?: number; count?: number; session?: Session }
type Config = {
  hosts?: string[]
  analytics?: {
    performance?: boolean
    heatmaps?: boolean
    retention?: boolean
    query_keys?: string[]
    property_mode?: Options['analytics']['propertyMode']
    allowed_prop_keys?: string[]
    blocked_prop_keys?: string[]
    first_touch?: boolean
    excluded_referrers?: string[]
    auto_outbound?: boolean
    auto_download?: boolean
    auto_form?: boolean
  }
  replay?: RecorderConfig
}
declare global {
  interface Window {
    kognal?: {
      track: (name: string, props?: Props) => void
      identify: (value: unknown) => void
      reset: () => void
      register: (props: Props) => void
      notFound: () => void
    }
  }
}
;(() => {
  const script = document.currentScript as HTMLScriptElement | null
  if (!script?.dataset.site || window.kognal?.track) return
  const apiBase = (script.dataset.api || '/api/v1/collect').replace(/\/+$/, '')
  const apiOriginUrl = new URL(apiBase, script.src).href.replace(/\/+$/, '')
  const endpoint = new URL(apiOriginUrl + '/events')
  let queue = Promise.resolve()

  function deliverBeacon(body: string) {
    if (!body) return false
    try {
      if (typeof navigator !== 'undefined' && navigator.sendBeacon?.(endpoint, body))
        return true
    } catch {}
    return false
  }

  async function deliver(body: string) {
    if (!body) return
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          body,
          credentials: 'omit',
          keepalive: true,
          referrerPolicy: 'no-referrer',
        })
        if (res.status === 200) return await res.json()
        if (res.status < 500) return
      } catch {}
    }
  }
  // Insecure HTTP origins have getRandomValues but may lack randomUUID.
  function fallbackId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 15) | 64
    bytes[8] = (bytes[8] & 63) | 128
    const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join(
      '',
    )
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join('-')
  }
  const site = script.dataset.site
  endpoint.searchParams.set('site', site)
  const dataset = script.dataset
  const host = location.hostname
  const sender = {
    site,
    host,
    sdk_version: '4.0.0',
    sdk_variant: __LITE__ ? 'lite' : 'full',
  }
  const visitorKey = 'kognal.visitor.' + site
  const firstKey = 'kognal.first.' + site
  const lastKey = 'kognal.last.' + site
  const ignoreKey = 'kognal.ignore.' + site
  const SESSION_TIMEOUT_MS = 1800000
  const HEARTBEATS = [10000, 30000, 60000]
  const CLICK_IDS = [
    'gclid',
    'gbraid',
    'wbraid',
    'fbclid',
    'msclkid',
    'ttclid',
  ] as const
  function storage(key: string, value?: string | null) {
    try {
      if (value === undefined) return localStorage.getItem(key) ?? undefined
      if (value === null) localStorage.removeItem(key)
      else localStorage.setItem(key, value)
    } catch {}
  }
  const action = location.hash.slice(1)
  if (
    action === 'kognal-ignore=' + site ||
    action === 'kognal-restore=' + site
  ) {
    storage(ignoreKey, action.startsWith('kognal-ignore') ? '1' : null)
    try {
      history.replaceState(history.state, '', location.pathname + location.search)
    } catch {}
  }
  if (storage(ignoreKey)) return
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : fallbackId())
  const userKey = 'kognal.user.' + site
  const propsKey = 'kognal.props.' + site
  const anonymousKey = 'kognal.anonymous.' + site
  let timezone = ''
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {}
  let userId = storage(userKey) || undefined
  let registered: Props = {}
  try {
    registered = JSON.parse(storage(propsKey) || '{}') || {}
  } catch {}
  let browser: Identity = {}
  const emptyView = { id: '', url: '', previous: '', carryMs: 0, carryDepth: 0, visible: 0, fields: {} as Props }
  let view = { ...emptyView }
  if (document.referrer) {
    try {
      const url = new URL(document.referrer)
      if (url.hostname === host) view.previous = url.pathname
    } catch {}
  }

  function allowed(props: Props, drops?: PropertyDrop[]) {
    const a = options.analytics
    // Older configs only provide an allowlist. A failed request allows no keys.
    const result = inspectProps(props || {}, {
      propertyMode: a?.property_mode ?? 'allowlist',
      keys: a?.allowed_prop_keys ?? [],
      blockedKeys: a?.blocked_prop_keys ?? [],
    })
    if (drops) {
      for (const drop of result.dropped) {
        if (drops.length >= 50) break
        // Invalid keys may contain free text. Never send rejected values.
        drops.push(drop.reason === 'invalid_key' ? { ...drop, key: '' } : drop)
      }
    }
    return result.props
  }
  function saveProps() {
    const safe = allowed(registered)
    for (const k of ['app_version', 'environment']) {
      if (typeof registered[k] === 'string')
        safe[k] = registered[k].slice(0, 64)
    }
    registered = safe
    storage(propsKey, Object.keys(safe).length ? JSON.stringify(safe) : null)
  }
  function stored<T>(key: string): T | undefined {
    try {
      return JSON.parse(storage(key) || 'null') ?? undefined
    } catch {}
  }
  function openPage(identity: Identity, at: number, entry: Props) {
    const saved = stored<Session>(anonymousKey) ?? identity.session
    const active = saved?.started && at - saved.at < SESSION_TIMEOUT_MS
    const session = active ? saved : { id: uuid(), at, started: at, entry, seq: 0 }
    session.at = Math.max(session.at, at)
    session.seq++
    identity.session = session
    if (identity === browser) storage(anonymousKey, JSON.stringify(session))
    if (options.analytics?.retention) {
      const prior = stored<Identity>(visitorKey)
      identity.visitor = prior?.visitor ?? identity.visitor ?? uuid()
      identity.first = prior?.first ?? identity.first ?? at
      identity.count = (prior?.count ?? identity.count ?? 0) + (active && (prior || identity.count) ? 0 : 1)
      if (identity === browser) {
        const { visitor, first, count } = identity
        storage(visitorKey, JSON.stringify({ visitor, first, count }))
      }
    }
    return {
      ...session.entry, session_id: session.id, session_start: session.started,
      session_seq: session.seq, page_time: at, visitor_id: identity.visitor,
      first_seen_at: identity.first, visit_count: identity.count,
      anonymous_id: identity.visitor || session.id,
      screen_width: screen.width, screen_height: screen.height, language: navigator.language,
      timezone, automated: navigator.webdriver === true,
    }
  }
  function renew(fields: Props, at: number) {
    const saved = stored<Session>(anonymousKey) ?? browser.session
    if (!saved || saved.id !== fields.session_id || at - saved.at >= SESSION_TIMEOUT_MS) return
    saved.at = Math.max(at, saved.at)
    saved.seq++
    browser.session = saved
    storage(anonymousKey, JSON.stringify(saved))
    return saved.seq
  }
  function envelope(fields: Props, events: Props[]) {
    const encode = (page: Props) => JSON.stringify({ ...sender, page, events })
    let body = encode(fields)
    const size = () => new TextEncoder().encode(body).length
    if (events.length !== 1 || size() <= 16384) return body
    if (events[0].dropped_props) {
      delete events[0].dropped_props
      body = encode(fields)
      if (size() <= 16384) return body
    }
    // Keep identity, paths and attribution intact. Drop optional payload first.
    const {common,title,previous_path,...event}=events[0]
    const single = (page:Props) => JSON.stringify({...sender,page,events:[event]})
    body = single(fields)
    if (size()>16384) {
      delete event.props
      body = single(fields)
    }
    if (size()>16384) body=single({...fields,referrer:undefined})
    if (size()>16384) return ''
    return body
  }
  const config = new URL(apiOriginUrl + '/config')
  config.searchParams.set('site', site)
  config.searchParams.set('host', host)
  let options: Config = {}
  let configReady = false
  const ready = fetch(config, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
    .then((res) => res.json())
    .then((value) => {
      options = value
      if (options.analytics && storage(propsKey)) saveProps()
      storage('kognal.fp.' + site, null)
      if (!options.analytics?.retention) storage(visitorKey, null)
      if (!options.analytics?.first_touch) {
        storage(firstKey, null)
        storage(lastKey, null)
      }
    })
    .catch(() => {})
    .finally(() => {
      configReady = true
    })
  let shown: number | null,
    elapsed: number,
    depth: number,
    missing: boolean,
    lastSnap = '',
    focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true,
    beatStep = 0,
    beatTimer: ReturnType<typeof setTimeout> | undefined
  function unref(timer: ReturnType<typeof setTimeout>) {
    ;(timer as unknown as { unref?: () => void })?.unref?.()
    return timer
  }
  function isActive() {
    return !document.hidden && focused
  }
  function clearBeat() {
    if (beatTimer !== undefined) {
      clearTimeout(beatTimer)
      beatTimer = undefined
    }
  }
  function accumulate() {
    if (shown !== null) {
      const now = performance.now()
      elapsed += Math.max(0, now - shown)
      shown = isActive() ? now : null
    }
  }
  function scheduleBeat() {
    clearBeat()
    if (!view.id || !isActive()) return
    const delay = HEARTBEATS[Math.min(beatStep, HEARTBEATS.length - 1)]
    beatTimer = unref(
      setTimeout(() => {
        beatTimer = undefined
        if (!view.id || !isActive()) return
        beatStep++
        snapshot(false)
        scheduleBeat()
      }, delay),
    )
  }
  function resumeTimer() {
    if (!view.id || !isActive()) return
    if (shown === null) shown = performance.now()
    if (beatTimer === undefined) scheduleBeat()
  }
  function pagePath(url: string) {
    return cleanPath(url, options.analytics?.query_keys ?? [])
  }
  function clickSource(query: URLSearchParams) {
    for (const key of CLICK_IDS) if (query.get(key)) return key
    return undefined
  }
  function hasTouch(t?: {
    utm?: Record<string, string>
    referrer_host?: string
    click_source?: string
  }) {
    return !!(t?.utm?.source || t?.referrer_host || t?.click_source)
  }
  function referrer() {
    if (!document.referrer) return ''
    let url
    try {
      url = new URL(document.referrer)
    } catch {
      return ''
    }
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      options.hosts?.includes(url.hostname) ||
      isExcludedReferrer(url.hostname, options.analytics?.excluded_referrers ?? [])
    )
      return ''
    const params = new URLSearchParams()
    for (const key of options.analytics?.query_keys || [])
      if (url.searchParams.has(key))
        params.set(key, url.searchParams.get(key)!.slice(0, 200))
    return (
      url.origin +
      url.pathname +
      (params.size ? '?' + params : '')
    ).slice(0, 1024)
  }
  let idleUntil = 0
  let stop: (() => void) | undefined
  let vitalsStopped = false
  const earlyPaths: string[] = []
  let confirmedView: string | undefined
  let pendingView: Props | undefined
  let pendingInitialView: Props | undefined
  let retryVitals: (() => void) | undefined
  function excluded(path: string) {
    return excludedPath(path, options.replay?.exclude_paths ?? [])
  }
  function stopReplay() {
    stop?.()
    stop = undefined
  }
  function replayOff() {
    return (
      storage(ignoreKey) ||
      document.querySelector<HTMLMetaElement>('meta[name="kognal-replay"]')
        ?.content === 'off'
    )
  }
  async function startReplay(ticket: {
    grant: string
    page_id: string
    remaining_ms: number
  }) {
    const r = options.replay
    if (
      !r?.enabled ||
      view.id !== ticket.page_id ||
      replayOff() ||
      !('CompressionStream' in window)
    )
      return
    const until = Date.now() + ticket.remaining_ms
    const { startRecording } = await import('./recorder')
    if (view.id !== ticket.page_id || replayOff() || until <= Date.now()) return
    stop = startRecording(
      { ...sender, page: view.fields, get user_id() {return userId}, host, path: pagePath(view.url), page_id: view.id, grant: ticket.grant },
      r,
      options.analytics?.query_keys ?? [],
      apiOriginUrl,
      until,
      () => idleUntil,
    )
  }
  function send(type: string, extra: Props = {}, nextUrl?: string) {
    if (type === 'event' && !extra.automatic && view.id && configReady) {
      const saved=stored<Session>(anonymousKey) ?? browser.session
      if (saved && saved.id===view.fields.session_id && Date.now()-saved.at>=SESSION_TIMEOUT_MS) {
        stopReplay()
        snapshot()
        view=emptyView
      }
    }
    if (type === 'event' && !view.id) page()
    if (
      !__LITE__ &&
      (type === 'pageview' || (type === 'event' && !extra.automatic))
    ) {
      if (Date.now() >= idleUntil) stopReplay()
      idleUntil = Date.now() + SESSION_TIMEOUT_MS
    }
    const identity = browser
    const common = registered
    // Capture the route now, but apply the allowlist only after config arrives.
    const route = view
    const query = new URLSearchParams(location.search)
    const utm: Record<string, string> = {}
    for (const key of ['source', 'medium', 'campaign', 'term', 'content']) {
      const value = query.get('utm_' + key)
      if (value) utm[key] = value.slice(0, 200)
    }
    const adClick = clickSource(query)
    const version = common.app_version ?? dataset.appVersion
    const environment = common.environment ?? dataset.environment
    const msg: Record<string, any> = {
      event_id: type === 'pageview' ? route.id : uuid(),
      type,

      user_id: userId,
      event_ms: Date.now(),
      timezone,
      title: document.title.slice(0, 512),
      viewport_width: innerWidth,
      viewport_height: innerHeight,
      app_version:
        typeof version === 'string' ? version.slice(0, 64) : undefined,
      environment:
        typeof environment === 'string' ? environment.slice(0, 64) : undefined,
      automated: navigator.webdriver === true,
      ...extra,
    }
    queue = queue
      .then(async () => {
        await ready
        if (storage(ignoreKey)) return
        if (type === 'pageview' && msg.event_id !== route.id) return
        const drops: PropertyDrop[] = []
        msg.page_id = route.id
        msg.path = pagePath(route.url)
        msg.previous_path = pagePath(route.previous)
        if (type === 'snapshot') {
          if (nextUrl && msg.path === pagePath(nextUrl)) return
          msg.visible_ms += route.carryMs
          msg.scroll_pct = Math.max(msg.scroll_pct, route.carryDepth)
        } else {
          if (type === 'event' && !msg.automatic && identity === browser)
            msg.session_seq = renew(route.fields, msg.event_ms)
          msg.common = allowed(common, drops)
        }
        if (type === 'pageview') {
          const url = msg.page_id === initial.page_id ? referrer() : ''
          const refHost = url ? new URL(url).hostname : ''
          msg.title = (document.title || '').slice(0, 512)
          Object.assign(route.fields, openPage(identity, msg.event_ms, {
            entry_path: msg.path, utm, click_source: adClick,
            referrer: url, referrer_host: refHost,
          }), {app_version: msg.app_version, environment: msg.environment,
            viewport_width: msg.viewport_width, viewport_height: msg.viewport_height})
          if (options.analytics?.first_touch) {
            const currentTouch = {
              utm,
              referrer_host: refHost,
              ...(adClick ? { click_source: adClick } : {}),
            }
            let first
            try {
              first = JSON.parse(storage(firstKey) || 'null')
            } catch {}
            if (!hasTouch(first) && hasTouch(currentTouch)) {
              first = currentTouch
              if (identity === browser) storage(firstKey, JSON.stringify(first))
            }
            route.fields.first = hasTouch(first)
              ? first
              : { utm: {}, referrer_host: '' }
            let last
            try {
              last = JSON.parse(storage(lastKey) || 'null')
            } catch {}
            if (hasTouch(currentTouch)) {
              route.fields.last_non_direct = currentTouch
              if (identity === browser)
                storage(
                  lastKey,
                  JSON.stringify({ ...currentTouch, at: Date.now() }),
                )
            } else if (
              hasTouch(last) &&
              typeof last.at === 'number' &&
              Date.now() - last.at <= 30 * 86400000
            ) {
              route.fields.last_non_direct = {
                utm: last.utm || {},
                referrer_host: last.referrer_host || '',
                ...(last.click_source ? { click_source: last.click_source } : {}),
              }
            }
          }
        }
        if (type === 'event') {
          if (msg.automatic) {
            if (
              !options.analytics?.[
                ('auto_' + msg.name) as
                  'auto_form' | 'auto_download' | 'auto_outbound'
              ]
            )
              return
            if (
              msg.name === 'outbound' &&
              options.hosts?.includes(msg.props.domain)
            )
              return
          } else {
            msg.props = allowed(msg.props, drops)
          }
        }
        if (drops.length) msg.dropped_props = drops
        if (type === 'pageview' && msg.page_id === view.id) pendingView = msg
        const checkView =
          !__LITE__ && type === 'pageview' && options.analytics?.performance
        if (checkView && msg.page_id === initial.page_id) pendingInitialView = msg
        const result = await deliver(
          envelope(route.fields, [msg]),
        )
        if (type === 'pageview' && pendingView?.page_id === msg.page_id)
          pendingView = undefined
        if (checkView) {
          pendingInitialView = undefined
          if (result?.performance_allowed !== true) vitalsStopped = true
          else if (msg.page_id === view.id && !vitalsStopped) {
            confirmedView = view.id
            retryVitals?.()
          }
        }
        if (!__LITE__ && type === 'pageview' && result?.replays?.[0])
          void startReplay(result.replays[0]).catch(() => {})
      })
      .catch(() => {
        if (!__LITE__ && type === 'pageview') vitalsStopped = true
      })
  }
  let reach = 0,
    reachAt = 0,
    sentReach = 0,
    clicks = 0,
    failures = 0
  function allowedSignal() {
    return view.id && !replayOff()
  }
  function signal(data: Props, eventMs = Date.now(), leaving = false) {
    const route = view
    const event = {
      user_id:userId,
      event_id: uuid(),
      type: 'signal',
      event_ms: eventMs,
      signal: data,
    }
    const allowedByConfig = () => {
      const enabled =
        data.kind === 'click' || data.kind === 'scroll'
          ? options.analytics?.heatmaps
          : options.analytics?.performance
      return enabled && !replayOff() && !excluded(route.url)
    }
    const body = () => envelope(route.fields, [
      { ...event, page_id: route.id, path: pagePath(route.url) },
    ])
    if (leaving && configReady && route.fields.session_id && allowedByConfig() && deliverBeacon(body()))
      return
    // Await the parent page view, without delaying navigation or later analytics.
    void queue
      .then(async () => {
        await ready
        if (!allowedByConfig()) return
        await deliver(body())
      })
      .catch(() => {})
  }
  function failure(
    kind: string,
    message: string,
    stack: unknown,
    file = '',
    line = 0,
    col = 0,
  ) {
    if (
      options.analytics?.performance === false ||
      !allowedSignal() ||
      failures >= 20
    )
      return
    failures++
    const frames = errorFrames(stack)
    const first = frames[0]
    signal({
      kind,
      message: cleanError(message) || 'Error',
      script: scriptPath(file) || first?.script || '',
      line: line || first?.line || 0,
      col: col || first?.col || 0,
      frames,
    })
  }
  if (!__LITE__) {
    addEventListener('error', (e) => {
      try {
        failure(
          'error',
          e.message || 'Script error',
          e.error?.stack,
          e.filename,
          e.lineno,
          e.colno,
        )
      } catch {}
    })
    addEventListener('unhandledrejection', (e) => {
      try {
        const reason = e.reason
        failure(
          'rejection',
          typeof reason === 'string'
            ? reason
            : typeof reason?.message === 'string'
              ? reason.message
              : 'Unhandled rejection',
          reason?.stack,
        )
      } catch {}
    })
  }
  function measureReach() {
    const height = Math.max(document.documentElement.scrollHeight, innerHeight)
    const value = Math.min(
      100,
      Math.floor(((scrollY + innerHeight) * 100) / height),
    )
    if (value > reach) {
      reach = value
      reachAt = Date.now()
    }
  }
  function scroll() {
    if (document.hidden) return
    if (!__LITE__ && options.analytics?.heatmaps) measureReach()
    const range = document.documentElement.scrollHeight - innerHeight
    depth = Math.max(
      depth,
      range > 0 ? Math.min(100, Math.round((scrollY * 100) / range)) : 100,
    )
  }
  function snapshot(leaving = false, nextUrl?: string) {
    if (!view.id) return
    const wasCounting = shown !== null
    accumulate()
    if (leaving) {
      shown = null
      clearBeat()
    }
    if (!__LITE__ && options.analytics?.heatmaps && allowedSignal()) {
      measureReach()
      if (reach > sentReach) {
        sentReach = reach
        signal({ kind: 'scroll', y: reach }, reachAt, leaving)
      }
    }
    const visibleMs = Math.round(elapsed)
    const snapKey = `${visibleMs}:${depth}:${missing ? 1 : 0}`
    if (snapKey === lastSnap) return
    lastSnap = snapKey
    if (wasCounting && configReady && visibleMs > Number(view.visible || 0)) {
      renew(view.fields, Date.now())
      view.visible = visibleMs
    }
    const extra: Props = {
      visible_ms: visibleMs,
      scroll_pct: depth,
      ...(missing ? { status: 404 } : {}),
    }
    if (leaving && configReady && view.fields.session_id && !storage(ignoreKey)) {
      const snapEvent = {
        path: pagePath(view.url),
        event_id: uuid(),
        page_id: view.id,
        type: 'snapshot',
        user_id: userId,
        event_ms: Date.now(),
        ...extra,
      }
      const events =
        pendingView && pendingView.page_id === view.id
          ? [pendingView, snapEvent]
          : [snapEvent]
      let body = envelope(view.fields, events)
      if (events.length > 1 && new TextEncoder().encode(body).length > 16384)
        body = envelope(view.fields, [snapEvent])
      if (deliverBeacon(body)) return
    }
    send('snapshot', extra, nextUrl)
  }
  function page() {
    const nextUrl = location.pathname + location.search
    const prior = view
    if (prior.id && (configReady
      ? pagePath(prior.url) === pagePath(nextUrl)
      : prior.url === nextUrl)) return
    stopReplay()
    clearBeat()
    if (prior.id) snapshot(false, nextUrl)
    const next = {
      ...emptyView,
      id: uuid(),
      fields: {} as Props,
      url: nextUrl,
      previous: prior.url || prior.previous,
    }
    view = next
    if (!configReady && prior.id) {
      // Resolve provisional query changes in navigation order before sending.
      const ms = Math.round(elapsed)
      const scroll = depth
      void ready.then(() => {
        if (pagePath(prior.url) !== pagePath(nextUrl)) return
        next.id = prior.id
        next.fields = prior.fields
        next.previous = prior.previous
        next.carryMs = prior.carryMs + ms
        next.carryDepth = Math.max(prior.carryDepth, scroll)
        if (view === next) {
          elapsed += next.carryMs
          depth = Math.max(depth, next.carryDepth)
          view = { ...next, carryMs: 0, carryDepth: 0 }
        }
      })
    }
    if (!__LITE__) {
      if (!configReady) earlyPaths.push(location.pathname)
      if (replayOff() || excluded(view.url)) vitalsStopped = true
    }
    pendingView = undefined
    lastSnap = ''
    beatStep = 0
    focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true
    shown = isActive() ? performance.now() : null
    sentReach = reach = clicks = failures = 0
    elapsed = depth = 0
    missing =
      document.querySelector<HTMLMetaElement>('meta[name="kognal-status"]')
        ?.content === '404'
    send('pageview', missing ? { status: 404 } : {})
    scheduleBeat()
  }
  function reset() {
    vitalsStopped = true
    stopReplay()
    clearBeat()
    snapshot()
    view = emptyView
    pendingView = undefined
    lastSnap = ''
    userId = undefined
    browser = {}
    registered = {}
    storage(userKey, null)
    storage(propsKey, null)
    storage(visitorKey, null)
    storage(firstKey, null)
    storage(lastKey, null)
    storage(anonymousKey, null)
  }
  window.kognal = {
    register(props) {
      registered = { ...registered, ...props }
      ready.then(saveProps)
    },
    identify(value) {
      if (typeof value !== 'string' && !Number.isFinite(value)) return
      const next = String(value).trim()
      if (!next || next.length > 128 || next === userId) return
      if (userId) reset()
      userId = next
      storage(userKey, next)
      if (view.id) send('identify')
    },
    reset,
    track(name, props) {
      send('event', { name, props })
    },
    notFound() {
      missing = true
      snapshot()
    },
  }
  addEventListener('storage', (e) => {
    if (e.key === ignoreKey && e.newValue) {
      vitalsStopped = true
      stopReplay()
      clearBeat()
    }
    if (e.key === propsKey || e.key === null) {
      try {
        registered = JSON.parse(e.newValue || '{}') || {}
      } catch {}
    }
    if (
      e.key === userKey ||
      (e.key === visitorKey && !e.newValue) ||
      e.key === null
    ) {
      vitalsStopped = true
      stopReplay()
      clearBeat()
      view = emptyView
      pendingView = undefined
      lastSnap = ''
      userId = storage(userKey) || undefined
      browser = {}
    }
  })
  addEventListener('scroll', scroll, { passive: true })
  addEventListener('blur', () => {
    focused = false
    snapshot(true)
  })
  addEventListener('focus', () => {
    focused = true
    resumeTimer()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      snapshot(true)
    } else {
      focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true
      resumeTimer()
    }
  })
  addEventListener('pagehide', () => snapshot(true))
  addEventListener('pageshow', (e) => {
    if (e.persisted && !document.hidden) {
      focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true
      resumeTimer()
    }
  })
  document.addEventListener(
    'click',
    (e) => {
      try {
      if (
        !__LITE__ &&
        options.analytics?.heatmaps &&
        allowedSignal() &&
        clicks < 100 &&
        e.detail > 0
      ) {
        const target = e.target as Element
        const block = options.replay?.block_selector
        if (!blockedControl(target, block)) {
          const root = document.documentElement
          const percent = (n: number, size: number) =>
            Math.max(0, Math.min(99, Math.floor((n * 100) / size)))
          clicks++
          signal({
            kind: 'click',
            target: clickTarget(target),
            x: percent(e.pageX, Math.max(innerWidth, root.scrollWidth)),
            y: percent(e.pageY, Math.max(innerHeight, root.scrollHeight)),
          })
        }
      }
      const a = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]')
      if (!a) return
      let url
      try {
        url = new URL(a.href, location.href)
      } catch {
        return
      }
      if (!['http:', 'https:'].includes(url.protocol)) return
      const extension =
        url.pathname.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() || ''
      const file =
        a.hasAttribute('download') ||
        /^(pdf|zip|csv|docx?|xlsx?|pptx?|rar|7z|gz|dmg|exe|mp3|mp4|epub|tar)$/.test(
          extension,
        )
      if (!file && url.hostname === host) return
      const props: Record<string, string> = {
        domain: url.hostname,
        path: url.pathname.slice(0, 512),
      }
      if (file)
        props.extension = /^[a-z0-9]{1,12}$/.test(extension) ? extension : ''
      send('event', {
        automatic: true,
        name: file ? 'download' : 'outbound',
        props,
      })
      } catch {}
    },
    true,
  )
  document.addEventListener(
    'submit',
    (e) => {
      try {
        const form = e.target as HTMLFormElement | null
        const form_id = (
          form?.dataset?.kognalForm ||
          form?.id ||
          'anonymous'
        ).slice(0, 128)
        send('event', { automatic: true, name: 'form', props: { form_id } })
      } catch {}
    },
    true,
  )
  for (const method of ['pushState', 'replaceState'] as const) {
    const change = history[method]
    history[method] = function (...args) {
      const result = change.apply(this, args)
      try {
        page()
      } catch {}
      return result
    }
  }
  addEventListener('popstate', () => {
    try {
      page()
    } catch {}
  })
  page()
  const initial = { page_id: view.id, url: view.url, fields: view.fields }
  if (!__LITE__) {
    void ready
      .then(async () => {
        if (earlyPaths.some(excluded)) vitalsStopped = true
        earlyPaths.length = 0
        if (!options.analytics?.performance || vitalsStopped || replayOff())
          return
        const { observeVitals } = await import('./vitals')
        retryVitals = observeVitals((signal) => {
          if (vitalsStopped || replayOff()) return
          const leaving = document.hidden
          if (confirmedView !== view.id) {
            if (!leaving) return false
            // An unconfirmed SPA route could be excluded by private site rules.
            if (view.id !== initial.page_id || !pendingInitialView) return
          }
          const event = {
            event_id: uuid(),
            page_id: initial.page_id,
            user_id:userId,
            path: pagePath(initial.url),
            type: 'signal',
            event_ms: Date.now(),
            signal,
          }
          // Reuse the exact pending PV so the server validates and deduplicates it.
          const events = pendingInitialView ? [pendingInitialView, event] : [event]
          const body = envelope(initial.fields, events)
          if (events.length > 1 && new TextEncoder().encode(body).length > 16384)
            return
          if (!leaving || !deliverBeacon(body)) void deliver(body)
        }, options.replay?.block_selector)
      })
      .catch(() => {})
  }
})()
