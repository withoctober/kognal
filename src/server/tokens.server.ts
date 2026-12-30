import { createHash, randomBytes } from 'node:crypto'
import { sql } from '../../scripts/database.mjs'
import { requestClientKey, statsApiLimiter } from './security.server'

const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex')

export type TokenScope = 'site' | 'annotations' | 'read' | 'manage'

export async function issueToken(
  siteId: string | null,
  name: string,
  expires?: string,
  scope: TokenScope = 'site',
) {
  if (expires && Date.parse(expires) <= Date.now())
    throw Error('到期时间须晚于当前时间')
  const token = 'kg_' + randomBytes(32).toString('hex')
  await sql`INSERT INTO stats_tokens(site_id,name,digest,expires_at,scope) VALUES(${siteId},${name},${digest(token)},${expires ?? null},${scope})`
  return token
}

export async function listSiteTokens(siteId: string) {
  const rows = await sql<
    {
      id: string
      name: string
      scope: 'site' | 'annotations'
      expires_at: Date | string | null
      last_used_at: Date | string | null
    }[]
  >`SELECT id,name,scope,expires_at,last_used_at
    FROM stats_tokens
    WHERE site_id=${siteId}
    ORDER BY name,id`
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    scope: row.scope,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    lastUsedAt: row.last_used_at
      ? new Date(row.last_used_at).toISOString()
      : null,
  }))
}

export async function createSiteToken(
  siteId: string,
  name: string,
  scope: 'site' | 'annotations' = 'site',
  expires?: string,
) {
  if (expires && Date.parse(expires) <= Date.now())
    throw Error('到期时间须晚于当前时间')
  const token = 'kg_' + randomBytes(32).toString('hex')
  const [row] = await sql<
    {
      id: string
      name: string
      scope: 'site' | 'annotations'
      expires_at: Date | string | null
    }[]
  >`INSERT INTO stats_tokens(site_id,name,digest,expires_at,scope)
    VALUES(${siteId},${name},${digest(token)},${expires ?? null},${scope})
    RETURNING id,name,scope,expires_at`
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    token,
  }
}

export async function revokeSiteToken(siteId: string, id: string) {
  const deleted = await sql`
    DELETE FROM stats_tokens WHERE site_id=${siteId} AND id=${id} RETURNING id
  `
  return deleted.length > 0
}

export function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export function authorizedSites(siteId: string | null) {
  return sql<{ id: string; host: string; timezone: string }[]>`
    SELECT id,host,timezone FROM sites WHERE ${siteId}::uuid IS NULL OR id=${siteId} ORDER BY host`
}

export async function authenticate(request: Request) {
  const limit = statsApiLimiter.check(requestClientKey(request))
  if (!limit.allowed) {
    const res = json({ error: '请求过于频繁，请稍后再试' }, 429)
    res.headers.set('Retry-After', String(limit.retryAfterSec))
    return res
  }
  const token = request.headers
    .get('authorization')
    ?.match(/^Bearer (kg_[a-f0-9]{64})$/i)?.[1]
  const [row] = token
    ? await sql<
        {
          id: string
          siteId: string | null
          scope: TokenScope
          stale: boolean
        }[]
      >`SELECT id, site_id AS "siteId", scope,
      (last_used_at IS NULL OR last_used_at < now() - interval '5 minutes') AS stale
    FROM stats_tokens
    WHERE digest = ${digest(token)}
      AND (expires_at IS NULL OR expires_at > now())`
    : []
  if (!row) return json({ error: '令牌无效或已过期' }, 401)
  if (row.stale) {
    await sql`UPDATE stats_tokens SET last_used_at=now()
      WHERE id=${row.id}
        AND (last_used_at IS NULL OR last_used_at < now() - interval '5 minutes')`
  }
  return row
}
