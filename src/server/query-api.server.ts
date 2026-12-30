import { z } from 'zod'
import { authenticate, authorizedSites, json } from './tokens.server'
import { readBody } from './http.server'
import { diagnostics } from './diagnostics.server'
import { connectionList, nativeQuery } from './query-connections.server'
import { listSessions, sessionTimeline } from './sessions.server'
import { compareReleases, listReleases } from './releases.server'
import {
  QueryError,
  recordSchema,
  type QueryInput,
} from './query-common.server'
import { runSQL, schemaInfo } from './analytics/sql.server'
import { logError } from './logger.server'

export type QueryRoute =
  | { kind: 'sql' }
  | { kind: 'diagnostics' }
  | { kind: 'schema'; table?: string }
  | { kind: 'connections'; provider?: string; action?: string }
  | { kind: 'sessions'; visitId?: string }
  | { kind: 'releases'; action?: 'compare' }

const diagnosticsInputSchema = z.object({
  event: z.string().trim().min(1).max(128).optional(),
  environment: z.string().trim().min(1).max(64).optional(),
  minutes: z.coerce.number().int().min(1).max(1440).optional(),
})

async function authError(res: Response) {
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  const code = res.status === 429 ? 'RATE_LIMITED' : 'UNAUTHORIZED'
  return Response.json(
    { source: 'kognal', code, error: body.error ?? res.statusText },
    { status: res.status, headers: new Headers(res.headers) },
  )
}

export async function queryApi(request: Request, route: QueryRoute) {
  const url = new URL(request.url)
  const source =
    route.kind === 'sql' || route.kind === 'schema'
      ? 'clickhouse'
      : route.kind === 'connections'
        ? (route.provider ?? 'connections')
        : route.kind
  try {
    const access = await authenticate(request)
    if (access instanceof Response) return await authError(access)
    if (access.scope === 'annotations')
      throw new QueryError(
        403,
        'FORBIDDEN',
        '令牌无此权限',
        undefined,
        'kognal',
      )
    const single = access.scope === 'site'
    const listConnections = route.kind === 'connections' && !route.provider
    if (single && route.kind !== 'diagnostics' && !listConnections)
      throw new QueryError(
        403,
        'FORBIDDEN',
        '令牌无此权限',
        undefined,
        'kognal',
      )
    if (route.kind === 'schema') return json(await schemaInfo(route.table))
    let input: QueryInput = Object.fromEntries(url.searchParams)
    if (request.method === 'POST') {
      const body = await readBody(request, 65536)
      if (!body)
        throw new QueryError(
          413,
          'BODY_TOO_LARGE',
          '请求过大',
          undefined,
          'kognal',
        )
      input = recordSchema.parse(JSON.parse(body.toString()))
    }
    const id =
      route.kind === 'sql' && input.siteId === undefined
        ? undefined
        : z.uuid().parse(input.siteId)
    if (single && access.siteId !== id)
      throw new QueryError(403, 'FORBIDDEN', '站点未授权', undefined, 'kognal')
    const site = id ? (await authorizedSites(id))[0] : undefined
    if (id && !site)
      throw new QueryError(
        404,
        'SITE_NOT_FOUND',
        '站点不存在',
        undefined,
        'kognal',
      )
    if (route.kind === 'sql') return json(await runSQL(site, input))
    if (!site)
      throw new QueryError(
        400,
        'INVALID_INPUT',
        '需要站点',
        undefined,
        'kognal',
      )
    if (route.kind === 'diagnostics')
      return json(
        await diagnostics(site.id, diagnosticsInputSchema.parse(input), !single),
      )
    if (route.kind === 'sessions')
      return json(
        route.visitId
          ? await sessionTimeline(site, route.visitId, input)
          : await listSessions(site, input),
      )
    if (route.kind === 'releases')
      return json(
        route.action === 'compare'
          ? await compareReleases(site, input)
          : await listReleases(site, input),
      )
    if (listConnections) return json(await connectionList(site, single))
    return json(
      await nativeQuery(
        site,
        route.provider ?? '',
        route.action ?? '',
        request.method,
        input,
      ),
    )
  } catch (error) {
    if (error instanceof QueryError)
      return json(
        {
          source: error.source ?? source,
          code: error.code,
          error: error.message,
          details: error.details,
        },
        error.status,
      )
    if (error instanceof z.ZodError || error instanceof SyntaxError)
      return json(
        { source: 'kognal', code: 'INVALID_INPUT', error: error.message },
        400,
      )
    if (error instanceof Error && error.name === 'TimeoutError')
      return json({ source, code: 'TIMEOUT', error: '查询超时' }, 504)
    logError('query.failed', error, { source })
    return json({ source, code: 'QUERY_FAILED', error: '查询失败' }, 502)
  }
}
