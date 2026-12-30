import { googleConnection, refreshGoogle } from '../google.server'
import { QueryError, queryResponse } from '../query-common.server'

export type GoogleQueryConnection = NonNullable<
  Awaited<ReturnType<typeof googleConnection>>
>

export async function upstream(url: string, init: RequestInit) {
  const { data, status } = await queryResponse(url, init)
  if (status >= 400 || data.error || data.errors?.length) {
    const error = data.error
    const expired =
      status === 401 ||
      error === 'invalid_grant' ||
      error?.errors?.[0]?.reason === 'forbidden'
    throw new QueryError(
      status >= 400 ? status : 400,
      expired
        ? 'AUTH_EXPIRED'
        : (error?.status ??
            data.errors?.[0]?.code?.toString() ??
            'UPSTREAM_ERROR'),
      error?.message ??
        data.errors?.[0]?.message ??
        data.error_description ??
        error ??
        '上游查询失败',
      data.errors ?? error?.errors,
    )
  }
  return data
}

const tokens = new Map<
  string,
  { token: string; encrypted: string; expires: number }
>()

export async function googleRequest(
  c: GoogleQueryConnection,
  url: string,
  body?: unknown,
) {
  let hit = tokens.get(c.id)
  if (!hit || hit.encrypted !== c.token || hit.expires <= Date.now()) {
    const credentials = await refreshGoogle(c, upstream)
    const seconds = Math.min(3000, (credentials.expires_in ?? 3600) - 60)
    hit = {
      token: credentials.access_token,
      encrypted: c.token,
      expires: Date.now() + 1000 * seconds,
    }
    if (tokens.size >= 200) tokens.delete(tokens.keys().next().value!)
    tokens.set(c.id, hit)
  }
  try {
    return await upstream(url, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + hit.token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
  } catch (error) {
    if (error instanceof QueryError && error.code === 'AUTH_EXPIRED')
      tokens.delete(c.id)
    throw error
  }
}

export async function requireGoogleConnection(
  siteId: string,
  binding: 'google' | 'adsense',
  provider: string,
) {
  const c = await googleConnection(siteId, binding)
  if (!c) throw new QueryError(404, 'NOT_CONNECTED', '未绑定 ' + provider)
  return c
}
