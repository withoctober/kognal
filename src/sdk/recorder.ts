import { record } from '@rrweb/record'
import type { eventWithTime } from '@rrweb/types'
import { cleanCSS, sanitizeRecorderEvent } from '../lib/recorder-sanitize'
import { excludedPath } from '../lib/excluded-path'
import { cleanPath } from '../lib/page-path'

export type RecorderConfig = {
  enabled: boolean
  mask_all_inputs: boolean
  mask_all_text: boolean
  block_selector: string
  exclude_paths: string[]
  max_bytes_per_page: number
}
type Page = {
  site: string
  host: string
  path: string
  page_id: string
  page: Record<string, unknown>
  user_id?: string
  grant: string
}
export function startRecording(
  page: Page,
  config: RecorderConfig,
  keys: string[],
  apiUrl: string,
  until: number,
  idleUntil: () => number,
) {
  if (excludedPath(page.path, config.exclude_paths)) return () => {}
  let selector = '.kognal-block'
  if (config.block_selector) {
    try {
      document.querySelector(config.block_selector)
      selector = config.block_selector
    } catch {}
  }
  const endpoint = new URL(apiUrl.replace(/\/+$/, '') + '/replays')
  endpoint.searchParams.set('site', page.site)
  const encoder = new TextEncoder()
  let events: eventWithTime[] = [],
    size = 0,
    seq = 0,
    bytes = 0,
    ready = false,
    closed = false
  let unrecord: ReturnType<typeof record>
  const timer = setInterval(
    () => (Date.now() >= idleUntil() ? stop() : flush(false)),
    8000,
  )
  const deadline = setTimeout(stop, until - Date.now())
  // Static pages may have no DOM events after the initial snapshot.
  let lastMarker = 0
  function markEnd() {
    const timestamp = Math.min(Date.now(), until, idleUntil())
    if (!ready || timestamp <= lastMarker + 100) return
    lastMarker = timestamp
    events.push({ type: 5, timestamp, data: { tag: 'end', payload: {} } })
  }
  const leave = () => {
    markEnd()
    flush(true)
  }
  const hidden = () => {
    if (document.hidden) leave()
  }
  function stop() {
    if (closed) return
    closed = true
    clearInterval(timer)
    clearTimeout(deadline)
    document.removeEventListener('visibilitychange', hidden)
    removeEventListener('pagehide', leave)
    unrecord?.()
    markEnd()
    flush(false)
  }
  async function upload(json: string, leaving: boolean) {
    const raw = encoder.encode(json)
    const tail = leaving && raw.length < 48 * 1024
    if (raw.length > 4194304) {
      stop()
      return
    }
    const body = tail
      ? json
      : await new Response(
          new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip')),
        ).blob()
    const length = typeof body === 'string' ? raw.length : body.size
    bytes += length
    if (length > 524288 || bytes > config.max_bytes_per_page) {
      stop()
      return
    }
    if (tail) {
      try {
        if (navigator.sendBeacon?.(endpoint, json)) return
      } catch {}
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          keepalive: tail,
          headers: tail
            ? undefined
            : {
                'Content-Type': 'application/json',
                'Content-Encoding': 'gzip',
              },
          body,
        })
        if (res.status === 503) continue
        if (!res.ok) stop()
        return
      } catch {}
    }
    stop()
  }
  function flush(leaving: boolean) {
    if (!ready || !events.length) return
    const batch = events
    events = []
    size = 0
    const json = JSON.stringify(
      {
        ...page,
        seq: seq++,
        event_ms: Date.now(),
        started_ms: batch[0].timestamp,
        ended_ms: batch[batch.length - 1].timestamp,
        viewport_width: innerWidth,
        viewport_height: innerHeight,
        has_full_snapshot: batch.some((e) => e.type === 2),
        events: batch,
      },
      (key, value) =>
        typeof value === 'string' && /url\(/i.test(value)
          ? cleanCSS(value)
          : value,
    )
    void upload(json, leaving).catch(stop)
  }
  document.addEventListener('visibilitychange', hidden)
  addEventListener('pagehide', leave)
  try {
    unrecord = record({
      recordAfter: 'DOMContentLoaded',
      blockClass: 'kognal-block',
      blockSelector: selector,
      maskAllInputs: config.mask_all_inputs,
      maskTextSelector: config.mask_all_text
        ? 'body, title'
        : '[contenteditable], [contenteditable="true"]',
      sampling: {
        mousemove: 60,
        mouseInteraction: true,
        scroll: 150,
        input: 'last',
      },
      slimDOMOptions: true,
      inlineStylesheet: true,
      collectFonts: false,
      recordCanvas: false,
      recordCrossOriginIframes: false,
      emit(event: eventWithTime) {
        if (closed) return
        if (
          document.querySelector<HTMLMetaElement>('meta[name="kognal-replay"]')
            ?.content === 'off' ||
          Date.now() >= Math.min(until, idleUntil()) ||
          cleanPath(location.pathname + location.search, keys) !== page.path
        ) {
          queueMicrotask(stop)
          return
        }
        const safe = sanitizeRecorderEvent(event, config, keys)
        events.push(safe)
        size += encoder.encode(JSON.stringify(safe)).length
        if (event.type === 2) ready = true
        if ((event.type === 2 || size >= 32768) && ready) flush(false)
      },
    })
  } catch {
    stop()
  }
  return stop
}
