import { logError } from './logger.server'
import { collectLimiter, requestClientKey } from './security.server'
import { recordCollection, type CollectionSample } from './diagnostics.server'

export const reply = (status: number) => new Response(null, { status })
export async function collect(
  fn: (request: Request, sample: CollectionSample) => Promise<Response>,
  request: Request,
) {
  let res
  const sample: CollectionSample = { excluded: 0 }
  try {
    if (request.method === 'OPTIONS') {
      res = reply(204)
    } else {
      const limit = collectLimiter.check(requestClientKey(request))
      if (!limit.allowed) {
        res = new Response(null, {
          status: 429,
          headers: { 'Retry-After': String(limit.retryAfterSec) },
        })
      } else {
        res = await fn(request, sample)
      }
    }
  } catch (error) {
    logError('collect.failed', error, {
      method: request.method,
      path: new URL(request.url).pathname,
    })
    res = reply(503)
  }
  if (request.method === 'POST') recordCollection(request, sample, res.status)
  for (const [key, value] of Object.entries({
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Content-Encoding, Authorization',
    'Access-Control-Max-Age': '86400',
  }))
    res.headers.set(key, value)
  return res
}
export function validOrigin(request: Request, host: string) {
  const origin = request.headers.get('origin')
  return !origin || (URL.canParse(origin) && new URL(origin).hostname === host)
}
export async function readBody(request: Request | Response, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) return null
  const reader = request.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const parts: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(parts, length)
    if ((length += value.length) > limit) {
      await reader.cancel()
      return null
    }
    parts.push(value)
  }
}
