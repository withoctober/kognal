import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { hashPassword } from '../../scripts/password.mjs'
import { logError } from './logger.server'
import {
  isHttpsRequest,
  requestClientKey,
  safeEqualString,
  sharePasswordLimiter,
  withScryptLimit,
} from './security.server'
import {
  guestQuery,
  lockedFilters,
  type Section,
  type createShareSchema,
} from '../lib/shares'
import { requestSchema, type GoalRule, type Filters } from '../model'
import { readBody } from './http.server'
import { windows } from './storage.server'
import { scope } from './analytics/scope.server'
import {
  overview,
  rankings,
  goalStats,
  eventRows,
} from './analytics/report.server'
import { clickhouseFunnel } from './analytics/clickhouse.server'
import { formatFunnel } from './analytics/funnel.server'

export async function createLink(data: z.infer<typeof createShareSchema>) {
  if (data.expires && Date.parse(data.expires) <= Date.now())
    throw Error('有效期已过')
  const hash = data.password ? await hashPassword(data.password) : null
  const conditions = lockedFilters(data.conditions)
  const [row] =
    await sql`INSERT INTO report_shares(site_id,label,reports,conditions,password_hash,expires_at)
    VALUES(${data.siteId},${data.label},${data.reports},${sql.json(conditions)},${hash},${data.expires ?? null}) RETURNING id`
  return String(row.id)
}

type Share = {
  site_id: string
  host: string
  timezone: string
  label: string
  reports: Section[]
  conditions: Partial<Filters>
  password_hash: string | null
  expires_at: Date | null
}
async function publicReport(share: Share, input: z.infer<typeof guestQuery>) {
  const { site_id: siteId, timezone, conditions, reports } = share
  const q = requestSchema.parse({ ...input, ...conditions, siteId })
  const { current, interval } = await windows(q, timezone)
  const goals = await sql<
    GoalRule[]
  >`SELECT id,label,kind,value,props FROM goals WHERE site_id=${siteId} ORDER BY label,id`
  const s = scope(q, timezone, goals, current)
  const { trend, baseVisits } = await overview(s, q, current, interval, false)
  const keys = (['source', 'path'] as const).filter((key) =>
    reports.includes(key),
  )
  // Keep public links scoped to the fields selected for each shared report.
  const rows = keys.length ? await rankings(s, keys, 100) : {}
  for (const key of keys)
    rows[key] = rows[key]!.map(({ label, visitors, count }) => ({
      label, visitors, count,
    }))
  const events = reports.includes('events')
    ? (await eventRows(s, 100)).map(({ name, hits }) => ({ name, hits }))
    : undefined
  // Count conversions only in the shared visits, using the dashboard denominator.
  const conversions = reports.includes('goals')
    ? (await goalStats(s, goals, interval, trend.series.length, false, 'hits')).map(
        ({ label, converted, hits }) => ({
          label,
          converted,
          hits,
          visits: baseVisits,
        }),
      )
    : undefined
  let funnel
  if (reports.includes('funnel')) {
    const [item] =
      await sql`SELECT label,steps FROM funnels WHERE site_id=${siteId} AND (${q.funnel ?? null}::uuid IS NULL OR id=${q.funnel ?? null}) ORDER BY label,id LIMIT 1`
    if (item)
      funnel = {
        label: String(item.label),
        windows: formatFunnel(
          await clickhouseFunnel(s, item.steps),
          item.steps.length,
        ).map(({ window, totals }) => ({ window, totals })),
      }
  }
  const { uv, visits, pv, depth, bounce, duration } = trend.totals
  return {
    label: share.label,
    host: share.host,
    timezone,
    caption: trend.caption,
    reports,
    locked: Object.keys(conditions),
    expires: share.expires_at?.getTime(),
    totals: reports.includes('overview')
      ? { uv, visits, pv, depth, bounce, duration }
      : undefined,
    series: reports.includes('trend')
      ? trend.series.map(({ label, uv }) => ({ label, uv }))
      : undefined,
    rows,
    events,
    conversions,
    funnel,
  }
}
export type PublicReport = Awaited<ReturnType<typeof publicReport>>

const input = z
  .object({ filters: guestQuery, password: z.string().max(128).optional() })
  .strict()
export async function readShare(id: string, request: Request) {
  const headers = new Headers({
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
  })
  const deny = (status: number) => new Response(null, { status, headers })
  if (!z.uuid().safeParse(id).success) return deny(404)
  const [share] = await sql<
    Share[]
  >`SELECT r.*,s.host,s.timezone FROM report_shares r JOIN sites s ON s.id=r.site_id
    WHERE r.id=${id} AND (expires_at IS NULL OR expires_at>now())`
  if (!share) return deny(404)
  const body = await readBody(request, 16384)
  if (!body) return deny(413)
  let raw
  try {
    raw = JSON.parse(body.toString())
  } catch {
    return deny(400)
  }
  const parsed = input.safeParse(raw)
  if (!parsed.success) return deny(400)
  const { password, filters } = parsed.data
  const hash = share.password_hash
  if (hash) {
    const cookie = 'kg_share_' + id
    const sign = (until: string) =>
      createHmac('sha256', hash)
        .update(id + ':' + until)
        .digest('hex')
    const credential = request.headers
      .get('cookie')
      ?.split(/; */)
      .find((c) => c.startsWith(cookie + '='))
      ?.slice(cookie.length + 1)
    const [until, signature] = credential?.split('.') ?? []
    if (
      !until ||
      !(Number(until) > Date.now()) ||
      !safeEqualString(signature, sign(until))
    ) {
      if (!password) return deny(401)
      const rateKey = requestClientKey(request) + ':' + id
      const limit = sharePasswordLimiter.check(rateKey)
      if (!limit.allowed) {
        headers.set('Retry-After', String(limit.retryAfterSec))
        return deny(429)
      }
      const actual = await withScryptLimit(() =>
        hashPassword(password, hash.split(':')[0]),
      )
      if (!timingSafeEqual(Buffer.from(hash), Buffer.from(actual)))
        return deny(401)
      sharePasswordLimiter.reset(rateKey)
      const expiry = String(Date.now() + 3600000)
      const secure = isHttpsRequest(request)
      headers.set(
        'Set-Cookie',
        cookie +
          '=' +
          expiry +
          '.' +
          sign(expiry) +
          '; HttpOnly; SameSite=Lax; Max-Age=3600; Path=/api/v1/share/' +
          id +
          (secure ? '; Secure' : ''),
      )
    }
  }
  if (Object.keys(filters).some((k) => Object.hasOwn(share.conditions, k)))
    return deny(400)
  try {
    const data = await publicReport(share, filters)
    if (
      !(
        await sql`SELECT 1 FROM report_shares WHERE id=${id} AND (expires_at IS NULL OR expires_at>now())`
      ).length
    )
      return deny(404)
    return Response.json(data, { headers })
  } catch (e) {
    if (e instanceof Error && e.message === '无效的日期范围') return deny(400)
    logError('share.read_failed', e, { shareId: id })
    return deny(503)
  }
}
