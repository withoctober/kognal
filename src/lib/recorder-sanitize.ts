import type { eventWithTime } from '@rrweb/types'

export type RecorderSanitizeConfig = {
  mask_all_inputs: boolean
}

export function cleanURL(
  value: string,
  keys: string[] = [],
  baseHref = typeof location !== 'undefined' ? location.href : 'https://example.invalid/',
) {
  try {
    const url = new URL(value, baseHref)
    if (!['https:', 'http:'].includes(url.protocol)) return ''
    const query = new URLSearchParams()
    for (const k of keys)
      if (url.searchParams.has(k)) query.set(k, url.searchParams.get(k)!)
    return url.origin + url.pathname + (query.size ? '?' + query : '')
  } catch {
    return ''
  }
}

export function cleanCSS(
  s: string,
  baseHref = typeof location !== 'undefined' ? location.href : 'https://example.invalid/',
) {
  return s
    .replace(/@import\s+(?:url\([^)]*\)|['"][^'"]*['"])[^;]*;?/gi, '')
    .replace(/url\((['"]?)(.*?)\1\)/gi, (_, _q, raw) => {
      const trimmed = String(raw).trim()
      if (/^#[a-zA-Z0-9_-]+$/.test(trimmed)) return 'url("' + trimmed + '")'
      return 'url("' + cleanURL(trimmed, [], baseHref) + '")'
    })
}

// Apply the same policy to the first snapshot, newly inserted nodes and mutations.
export function sanitizeRecorderEvent(
  event: eventWithTime,
  config: RecorderSanitizeConfig,
  keys: string[],
  baseHref = typeof location !== 'undefined' ? location.href : 'https://example.invalid/',
) {
  function attrs(a: Record<string, unknown>) {
    for (const k in a) {
      const v = a[k]
      if (typeof v !== 'string') continue
      if (
        /^(on|data-|aria-|title$|placeholder$|alt$|nonce$|rr_src$|srcdoc$|srcset$|imagesrcset$|integrity$|content$|ping$|cite$|referrerpolicy$)/i.test(
          k,
        ) ||
        (config.mask_all_inputs && k === 'value')
      )
        delete a[k]
      else if (
        /^(href|src|poster|action|formaction|xlink:href|background|data)$/i.test(
          k,
        )
      )
        a[k] = cleanURL(v, [], baseHref)
    }
  }
  function node(n: any) {
    if (n?.attributes) attrs(n.attributes)
    n?.childNodes?.forEach(node)
  }
  if (event.type === 4) event.data.href = cleanURL(event.data.href, keys, baseHref)
  if (event.type === 2) node(event.data.node)
  if (event.type === 3 && event.data.source === 0) {
    for (const item of event.data.adds) node(item.node)
    for (const item of event.data.attributes) attrs(item.attributes)
  }
  return event
}
