import { timingSafeEqual } from 'node:crypto'

export type RateLimitOptions = {
  windowMs: number
  max: number
  maxKeys?: number
}

export function createRateLimiter({
  windowMs,
  max,
  maxKeys = 10000,
}: RateLimitOptions) {
  const buckets = new Map<string, { count: number; resetAt: number }>()
  return {
    check(key: string, now = Date.now()) {
      const existing = buckets.get(key)
      if (!existing || existing.resetAt <= now) {
        if (buckets.size >= maxKeys) {
          for (const [k, v] of buckets) {
            if (v.resetAt <= now) buckets.delete(k)
          }
          if (buckets.size >= maxKeys) {
            const oldest = buckets.keys().next().value
            if (oldest !== undefined) buckets.delete(oldest)
          }
        }
        buckets.set(key, { count: 1, resetAt: now + windowMs })
        return { allowed: true, retryAfterSec: 0 }
      }
      if (existing.count >= max) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
        }
      }
      existing.count += 1
      return { allowed: true, retryAfterSec: 0 }
    },
    reset(key?: string) {
      if (key) buckets.delete(key)
      else buckets.clear()
    },
  }
}

export const loginLimiter = createRateLimiter({ windowMs: 300000, max: 10 })
export const sharePasswordLimiter = createRateLimiter({
  windowMs: 300000,
  max: 15,
})
export const collectLimiter = createRateLimiter({ windowMs: 60000, max: 600 })
export const statsApiLimiter = createRateLimiter({ windowMs: 60000, max: 120 })

// Bound concurrent scrypt calls (~16MB RAM each) to prevent memory DoS.
const MAX_SCRYPT_CONCURRENCY = 4
let activeScrypt = 0
const scryptQueue: Array<() => void> = []

export async function withScryptLimit<T>(fn: () => Promise<T>): Promise<T> {
  if (activeScrypt >= MAX_SCRYPT_CONCURRENCY) {
    await new Promise<void>((resolve) => scryptQueue.push(resolve))
  }
  activeScrypt++
  try {
    return await fn()
  } finally {
    activeScrypt--
    scryptQueue.shift()?.()
  }
}

export function safeEqualString(a: string | undefined, b: string) {
  if (!a || a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export function requestClientKey(
  request: Request & { context?: { clientAddress?: string }; ip?: string },
) {
  const forwarded = process.env.TRUST_PROXY === '1'
    ? request.headers.get('x-forwarded-for')?.split(',', 1)[0]?.trim()
    : undefined
  const ip = forwarded || request.context?.clientAddress || request.ip || 'unknown'
  return ip.replace(/^::ffff:/i, '')
}

export function isHttpsRequest(request: Request) {
  if (request.url.startsWith('https:')) return true
  if (process.env.TRUST_PROXY !== '1') return false
  const proto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase()
  return proto === 'https'
}

export function sameOriginRequest(request: Request) {
  const secFetchSite = request.headers.get('sec-fetch-site')
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none')
    return false
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    const reqUrl = new URL(request.url)
    const originUrl = new URL(origin)
    const expectedHost =
      (process.env.TRUST_PROXY === '1'
        ? request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
        : null) ||
      request.headers.get('host') ||
      reqUrl.host
    return originUrl.host === expectedHost
  } catch {
    return false
  }
}

// Server-side sanitization for rrweb replay events to prevent external tracking
// beacons or credentialed same-origin subresource loads inside allow-same-origin iframes.
const BLOCKED_TAGS = new Set([
  'script',
  'noscript',
  'object',
  'embed',
  'applet',
  'base',
  'iframe',
  'frame',
  'frameset',
])

const URL_ATTRS = new Set([
  'src',
  'href',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'data',
  'srcset',
  'imagesrcset',
  'ping',
  'cite',
])

function stripCssResources(css: string) {
  return css
    .replace(/@import\s+(?:url\([^)]*\)|['"][^'"]*['"])[^;]*;?/gi, '')
    .replace(/url\(\s*(['"]?)(?!data:image\/|data:font\/)[^)]*\1\s*\)/gi, 'none')
}

function sanitizeAttributes(
  tag: string,
  attrs: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [rawKey, value] of Object.entries(attrs)) {
    const key = rawKey.toLowerCase()
    if (key.startsWith('on')) continue
    if (tag === 'meta' && key === 'http-equiv') continue
    if (tag === 'link' && key === 'href') continue
    if (typeof value === 'string') {
      if (key === 'style') {
        out[rawKey] = stripCssResources(value)
        continue
      }
      if (URL_ATTRS.has(key)) {
        const trimmed = value.trim()
        if (
          /^(?:javascript|vbscript):/i.test(trimmed) ||
          /^data:\s*text\/html/i.test(trimmed)
        )
          continue
        // Strip external/relative subresource URLs on active resource tags while keeping safe data:image URIs.
        if (
          (key === 'src' ||
            key === 'srcset' ||
            key === 'imagesrcset' ||
            key === 'poster' ||
            key === 'data' ||
            key === 'ping') &&
          trimmed &&
          !/^data:image\//i.test(trimmed)
        )
          continue
      }
    }
    out[rawKey] = value
  }
  return out
}

function sanitizeNode(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node
  const n = node as Record<string, unknown>
  const tag = typeof n.tagName === 'string' ? n.tagName.toLowerCase() : ''
  if (tag && BLOCKED_TAGS.has(tag)) return null
  if (
    tag === 'meta' &&
    n.attributes &&
    typeof n.attributes === 'object' &&
    Object.keys(n.attributes as Record<string, unknown>).some(
      (k) => k.toLowerCase() === 'http-equiv',
    )
  )
    return null
  const copy: Record<string, unknown> = { ...n }
  if (copy.attributes && typeof copy.attributes === 'object') {
    copy.attributes = sanitizeAttributes(
      tag,
      copy.attributes as Record<string, unknown>,
    )
  }
  if (tag === 'style' && Array.isArray(copy.childNodes)) {
    copy.childNodes = copy.childNodes.map((child) => {
      if (
        child &&
        typeof child === 'object' &&
        typeof (child as Record<string, unknown>).textContent === 'string'
      ) {
        return {
          ...(child as Record<string, unknown>),
          textContent: stripCssResources(
            (child as Record<string, unknown>).textContent as string,
          ),
        }
      }
      return sanitizeNode(child)
    })
  } else if (Array.isArray(copy.childNodes)) {
    copy.childNodes = copy.childNodes
      .map(sanitizeNode)
      .filter((child) => child !== null)
  }
  return copy
}

export function sanitizeReplayEvents<
  T extends { type: number; timestamp: number; data: Record<string, unknown> },
>(events: T[]): T[] {
  return events.map((event) => {
    const data = event.data
    if (!data || typeof data !== 'object') return event
    const next: Record<string, unknown> = { ...data }
    if (next.node && typeof next.node === 'object') {
      next.node = sanitizeNode(next.node) ?? next.node
    }
    if (Array.isArray(next.adds)) {
      next.adds = next.adds
        .map((item) => {
          if (!item || typeof item !== 'object') return item
          const entry = item as Record<string, unknown>
          if (!entry.node) return item
          const cleaned = sanitizeNode(entry.node)
          return cleaned ? { ...entry, node: cleaned } : null
        })
        .filter((item) => item !== null)
    }
    if (Array.isArray(next.attributes)) {
      next.attributes = next.attributes.map((item) => {
        if (!item || typeof item !== 'object') return item
        const entry = item as Record<string, unknown>
        if (!entry.attributes || typeof entry.attributes !== 'object')
          return item
        return {
          ...entry,
          attributes: sanitizeAttributes(
            '',
            entry.attributes as Record<string, unknown>,
          ),
        }
      })
    }
    if (typeof next.cssText === 'string') {
      next.cssText = stripCssResources(next.cssText)
    }
    if (typeof next.style === 'string') {
      next.style = stripCssResources(next.style)
    }
    return { ...event, data: next }
  })
}
