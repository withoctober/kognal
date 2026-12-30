import { createHash } from 'node:crypto'
import { sql } from '../../scripts/database.mjs'
import { keyReady, unseal } from './credentials.server'
import {
  googleResource,
  siteHost,
  type Resource,
} from '../lib/integration-accounts'

export const api = 'https://www.googleapis.com/webmasters/v3/sites'
export const googleReady = () =>
  Boolean(
    keyReady() &&
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REDIRECT_URI,
  )

export class Revoked extends Error {}
export class MissingLinkedResources extends Error {}
export async function google(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) })
  const data = await res.json()
  if (
    res.status === 401 ||
    data.error === 'invalid_grant' ||
    (res.status === 403 && data.error?.errors?.[0]?.reason === 'forbidden')
  )
    throw new Revoked()
  if (!res.ok || data.error) throw Error('Google request failed')
  return data
}
export function exchange(fields: Record<string, string>, request = google) {
  return request('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      ...fields,
    }),
  })
}

export async function googleAuthorization(
  code: string,
  provider: 'google' | 'adsense' = 'google',
) {
  const tokens = await exchange({
    grant_type: 'authorization_code',
    code,
    redirect_uri: process.env.GOOGLE_REDIRECT_URI!,
  })
  if (!tokens.refresh_token) throw Error('Google refresh token missing')
  return {
    token: tokens.refresh_token as string,
    resources: await (provider === 'adsense' ? listAdSites : listProperties)(
      tokens.access_token,
    ),
  }
}

export async function listProperties(access: string) {
  const sites = await google(api, {
    headers: { Authorization: 'Bearer ' + access },
  })
  const resources: Resource[] = []
  for (const site of sites.siteEntry ?? []) {
    if (site.permissionLevel === 'siteUnverifiedUser') continue
    const resource = googleResource(site.siteUrl)
    if (resource) resources.push(resource)
  }
  return resources
}

const root = 'https://adsense.googleapis.com/v2/'
export async function listAdSites(access: string) {
  const resources: Resource[] = []
  const headers = { Authorization: 'Bearer ' + access }
  let page = ''
  do {
    const accounts = await google(
      root + 'accounts?pageToken=' + encodeURIComponent(page),
      { headers },
    )
    for (const account of accounts.accounts ?? []) {
      let next = ''
      do {
        const sites = await google(
          root + account.name + '/sites?pageToken=' + encodeURIComponent(next),
          { headers },
        )
        for (const site of sites.sites ?? []) {
          const host = siteHost(site.domain)
          if (host)
            resources.push({
              host,
              key: site.name,
              timezone: account.timeZone.id,
            })
        }
        next = sites.nextPageToken
      } while (next)
    }
    page = accounts.nextPageToken
  } while (page)
  return resources
}

type GoogleConnection = {
  id: string
  provider: 'google' | 'adsense'
  account_id: string | null
  token: string
  host: string
  options: unknown
  resource: string
  timezone: string | null
}

export async function googleConnection(
  siteId: string,
  provider: GoogleConnection['provider'],
) {
  const [c] = await sql<
    GoogleConnection[]
  >`SELECT c.id,c.provider,c.account_id,c.resource,s.host,s.options,
    coalesce(a.token,c.token) AS token,
    (SELECT item->>'timezone' FROM jsonb_array_elements(a.resources) item WHERE item->>'key'=c.resource) AS timezone
    FROM integration_connections c JOIN sites s ON s.id=c.site_id
    LEFT JOIN integration_accounts a ON a.id=c.account_id
    WHERE c.site_id=${siteId} AND c.provider=${provider} AND c.resource IS NOT NULL`
  if (!c) return
  return { ...c, siteId }
}

// Share concurrent reads. Token rotation, rebinding and a new date range each invalidate the key.
const reports = new Map<string, { expires: number; value: Promise<unknown> }>()
export async function googleReport<T>(
  c: GoogleConnection & { siteId: string },
  params: unknown[],
  to: string,
  load: (access: string) => Promise<T>,
): Promise<T> {
  const key = createHash('sha256')
    .update(
      JSON.stringify([c.id, c.token, c.resource, c.host, c.timezone, params]),
    )
    .digest('hex')
  const now = Date.now()
  const hit = reports.get(key)
  if (hit && hit.expires > now) return hit.value as Promise<T>
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: c.timezone ?? 'America/Los_Angeles',
  }).format(now)
  const minutes =
    to >= today || params[0] === 'hour'
      ? 10
      : c.provider === 'adsense'
        ? 60
        : 360
  const value = refreshGoogle(c).then((tokens) => load(tokens.access_token))
  if (reports.size >= 200) reports.delete(reports.keys().next().value!)
  reports.set(key, { expires: now + minutes * 60000, value })
  try {
    return await value
  } catch (error) {
    if (reports.get(key)?.value === value) reports.delete(key)
    throw error
  }
}

export function refreshGoogle(
  c: GoogleConnection & { siteId: string },
  request = google,
) {
  const name = c.account_id
    ? c.provider + ':' + c.account_id
    : 'gsc:' + c.siteId
  return exchange(
    {
      grant_type: 'refresh_token',
      refresh_token: unseal(name, c.token),
    },
    request,
  )
}
