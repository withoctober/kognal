import { getRequestIP } from '@tanstack/react-start/server'
import { validOrigin, reply } from './http.server'
import { store } from './storage.server'
import { createHmac } from 'node:crypto'
import { isIP } from 'node:net'
import { publicIP } from './public-ip.server.ts'
import { sql } from '../../scripts/database.mjs'
import { optionsSchema, type Options } from '../lib/collection'
import { uuidSchema } from '../lib/collect-protocol'

export { publicIP }

export function ipHash(secret: string, site: string, ip: string) {
  const address = new URL(
    isIP(ip) === 6 ? 'http://[' + ip + ']' : 'http://' + ip,
  ).hostname
  return createHmac('sha256', secret)
    .update(site + '|' + address)
    .digest('hex')
}
type CollectionSite = {
  id: string
  visitor_secret: string
  global_ip_hashes: string[]
  host: string
  timezone: string
  options: unknown
}
export async function collectionSite(key: string) {
  if (!uuidSchema.safeParse(key).success) return undefined
  const [site] = await sql<CollectionSite[]>`
    SELECT s.id,s.host,s.timezone,s.options,a.visitor_secret,a.global_ip_hashes
    FROM sites s CROSS JOIN admin a WHERE s.public_key=${key}
  `
  return site
}
export function clientIP(site: CollectionSite, rules: Options['site']) {
  const ip = (
    getRequestIP({ xForwardedFor: process.env.TRUST_PROXY === '1' }) ?? ''
  ).replace(/^::ffff:/i, '')
  if (
    (rules.ipHashes.length || site.global_ip_hashes.length) &&
    publicIP(ip) &&
    (rules.ipHashes.includes(ipHash(site.visitor_secret, site.id, ip)) ||
      site.global_ip_hashes.includes(ipHash(site.visitor_secret, 'global', ip)))
  )
    return null
  return ip
}
export async function config(request: Request) {
  const params = new URL(request.url).searchParams
  const site = params.get('site'),
    host = params.get('host')
  if (!host || !site || !uuidSchema.safeParse(site).success || !validOrigin(request, host))
    return reply(403)
  const [row] =
    await sql`SELECT host,options FROM sites WHERE public_key=${site}`
  if (!row) return reply(403)
  const {
    site: rules,
    analytics: a,
    replay: r,
  } = optionsSchema.parse(row.options)
  const hosts = [row.host, ...rules.hosts]
  if (!hosts.includes(host)) return reply(403)
  return Response.json({
    version: 1,
    hosts,
    analytics: {
      query_keys: a.queryKeys,
      property_mode: a.propertyMode,
      allowed_prop_keys: a.propertyMode === 'allowlist' ? a.keys : [],
      blocked_prop_keys: a.propertyMode === 'blocklist' ? a.blockedKeys : [],
      first_touch: a.first,
      excluded_referrers: a.first ? rules.excludedReferrers : [],
      performance: a.performance,
      heatmaps: a.heatmaps,
      retention: a.retention,
      auto_outbound: a.outbound,
      auto_download: a.download,
      auto_form: a.form,
    },
    replay: {
      enabled: r.enabled,
      sample_rate: r.sampleRate,
      mask_all_inputs: r.maskAllInputs,
      mask_all_text: r.maskAllText,
      block_selector: r.blockSelector,
      exclude_paths: r.excludePaths,
      max_duration_ms: r.maxDurationMin * 60000,
      max_bytes_per_page: 4194304,
    },
  })
}

let lastIgnoredPrune = 0

// Retain only the visitor HMAC during the 30-minute inactivity window.
export async function ignored(
  site: string,
  visitor: string,
  source: string,
  ref: string,
  options: Options['site'],
) {
  const match = options.sources.some((term) =>
    [source, ref].some((s) => s.toLowerCase() === term.toLowerCase()),
  )
  if (match) {
    const now = Date.now()
    if (now - lastIgnoredPrune > 300000) {
      lastIgnoredPrune = now
      await sql`DELETE FROM ignored_visits WHERE until_at<=now()`
    }
    await sql`INSERT INTO ignored_visits VALUES(${site},${visitor},now()+interval '30 minutes')
      ON CONFLICT(site_id,visitor_key) DO UPDATE SET until_at=excluded.until_at`
    return true
  }
  if (!options.sources.length) return false
  const result =
    await sql`UPDATE ignored_visits SET until_at=now()+interval '30 minutes'
    WHERE site_id=${site} AND visitor_key=${visitor} AND until_at>now()`
  return !!result.count
}

export async function checkAlerts(site: string, o: Options['alerts']) {
  if (!o.bots && !o.suspicious) return
  const r = await store.quality(site)
  const pct = (100 * r.suspicious) / (r.n || 1)
  for (const kind of ['suspicious', 'bots'] as const) {
    if (!o[kind]) continue
    const active =
      r.n >= o.minimum &&
      (kind === 'bots' ? r.bots >= o.botCount : pct >= o.suspiciousPct)
    const message = JSON.stringify({
      pv: r.n,
      value: kind === 'bots' ? r.bots : pct.toFixed(1),
    })
    if (!active) {
      await sql`UPDATE quality_alerts SET active=false WHERE site_id=${site} AND kind=${kind} AND active`
      continue
    }
    await sql`INSERT INTO quality_alerts AS a(site_id,kind,active,message,sent_at)
      VALUES(${site},${kind},true,${message},now()) ON CONFLICT(site_id,kind)
      DO UPDATE SET active=true,message=excluded.message,sent_at=now(),dismissed=false
      WHERE (NOT a.active OR (${r.n}::int=1 AND a.sent_at<now()-interval '15 minutes')) AND a.sent_at <= now()-${o.cooldown}::int*interval '1 minute'`
  }
}
