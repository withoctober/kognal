import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Options } from '../../lib/collection'

function sign(
  secret: string,
  site: string,
  host: string,
  path: string,
  page: string,
  token: string,
) {
  return createHmac('sha256', secret)
    .update(JSON.stringify(['replay', site, host, path, page, token]))
    .digest('hex')
}
export function issueGrant(
  secret: string,
  site: string,
  host: string,
  path: string,
  page: string,
  visit: { id: string; started: number },
  options: Options['replay'],
) {
  if (parseInt(visit.id.slice(0, 8), 16) / 2 ** 32 >= options.sampleRate) return
  const expires = visit.started + options.maxDurationMin * 60000
  const remaining_ms = expires - Date.now()
  if (remaining_ms <= 0) return
  const token = visit.id + '.' + expires
  return {
    page_id: page,
    remaining_ms,
    grant: token + '.' + sign(secret, site, host, path, page, token),
  }
}
export function verifyGrant(
  secret: string,
  site: string,
  host: string,
  path: string,
  page: string,
  grant: string,
) {
  const [id, expires, mac] = grant.split('.')
  if (!/^[0-9a-f]{64}$/.test(mac) || Number(expires) + 15000 < Date.now())
    return
  if (
    timingSafeEqual(
      Buffer.from(mac),
      Buffer.from(sign(secret, site, host, path, page, id + '.' + expires)),
    )
  )
    return id
}
