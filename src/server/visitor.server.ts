import { createHmac } from 'node:crypto'

// Stable only within the site. Browser versions, dates and IPs change frequently.
export function visitorKey(
  secret: string,
  siteId: string,
  day: string,
  ip: string,
  ua: string,
  fingerprint?: { signals: string; browser?: string; os?: string },
) {
  const input = fingerprint
    ? [siteId, 'fp1', fingerprint.browser, fingerprint.os, fingerprint.signals]
    : [siteId, day, ip, ua]
  return createHmac('sha256', secret)
    .update(JSON.stringify(input))
    .digest('hex')
}

export function accountKey(secret: string, siteId: string, userId: string) {
  return createHmac('sha256', secret)
    .update(JSON.stringify([siteId, 'account', userId]))
    .digest('hex')
}
