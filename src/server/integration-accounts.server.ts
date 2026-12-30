import { logError } from './logger.server'
import { randomUUID } from 'node:crypto'
import { Temporal } from '@js-temporal/polyfill'
import { sql } from '../../scripts/database.mjs'
import {
  type IntegrationAccount,
  type Provider,
  type Resource,
  siteHost,
} from '../lib/integration-accounts'
import { errors } from './cloudflare.server'
import { keyReady, seal, unseal } from './credentials.server'
import {
  exchange,
  googleReady,
  listProperties,
  listAdSites,
  MissingLinkedResources,
} from './google.server'

export async function listZones(token: string) {
  const resources: Resource[] = []
  for (let page = 1; ; page++) {
    const response = await fetch(
      'https://api.cloudflare.com/client/v4/zones?per_page=50&page=' + page,
      {
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(12000),
      },
    )
    const data = await response.json()
    if (!response.ok || !data.success)
      throw Error('Cloudflare zones unavailable')
    for (const zone of data.result) {
      const host = siteHost(zone.name)
      if (host) resources.push({ host, key: zone.id })
    }
    if (page >= (data.result_info?.total_pages ?? 1)) break
  }
  const first = resources[0]
  if (first) {
    const end = Temporal.Now.zonedDateTimeISO('UTC')
    await errors(
      { zone: first.key, host: first.host, token },
      { start: end.subtract({ hours: 1 }), end },
    )
  }
  return resources
}

export async function integrationLibrary() {
  const accounts = await sql<
    IntegrationAccount[]
  >`SELECT id,name,provider,resources,synced_at,error
    FROM integration_accounts ORDER BY provider,name`
  const sites = await sql<
    {
      id: string
      host: string
      connections: Partial<
        Record<Provider, { accountId: string | null; resource: string | null }>
      >
    }[]
  >`SELECT s.id,s.host, coalesce(jsonb_object_agg(c.provider,
      jsonb_build_object('accountId',c.account_id,'resource',c.resource))
      FILTER (WHERE c.provider IS NOT NULL),'{}') AS connections
    FROM sites s LEFT JOIN integration_connections c ON c.site_id=s.id
    GROUP BY s.id ORDER BY s.host`
  return { accounts: Array.from(accounts), sites: Array.from(sites) }
}

export async function accountNameTaken(
  provider: Provider,
  name: string,
  id?: string,
) {
  const [existing] = await sql`SELECT id FROM integration_accounts
    WHERE provider=${provider} AND name=${name}`
  return !!existing && existing.id !== id
}

export async function saveAccount(
  provider: IntegrationAccount['provider'],
  name: string,
  token: string,
  resources: Resource[],
  id?: string,
) {
  if (!resources.length) throw Error('No accessible resources')
  const accountId = id ?? randomUUID()
  const encrypted = seal(provider + ':' + accountId, token)
  await sql.begin(async (tx) => {
    if (!id) {
      await tx`INSERT INTO integration_accounts(id,provider,name,token,resources)
        VALUES(${accountId},${provider},${name},${encrypted},${tx.json(resources)})`
      return
    }
    const [existing] =
      await tx`SELECT id FROM integration_accounts WHERE id=${id} AND provider=${provider} FOR UPDATE`
    if (!existing) throw Error('Account not found')
    const linked =
      await tx`SELECT resource AS key FROM integration_connections WHERE account_id=${id}`
    const keys = new Set(resources.map((r) => r.key))
    if (linked.some((row) => !keys.has(row.key)))
      throw new MissingLinkedResources('Missing linked resources')
    await tx`UPDATE integration_accounts SET name=${name},token=${encrypted},resources=${tx.json(resources)},synced_at=now(),error=NULL WHERE id=${id}`
  })
  return accountId
}

export async function refreshAccount(id: string) {
  const [account] =
    await sql`SELECT provider,token FROM integration_accounts WHERE id=${id}`
  if (!account) return false
  try {
    const token = unseal(account.provider + ':' + id, account.token)
    const resources =
      account.provider === 'cloudflare'
        ? await listZones(token)
        : await (account.provider === 'adsense' ? listAdSites : listProperties)(
            (
              await exchange({
                grant_type: 'refresh_token',
                refresh_token: token,
              })
            ).access_token,
          )
    await sql`UPDATE integration_accounts SET resources=${sql.json(resources)},synced_at=now(),error=NULL WHERE id=${id} AND token=${account.token}`
    return true
  } catch {
    await sql`UPDATE integration_accounts SET error='failed' WHERE id=${id} AND token=${account.token}`
    return false
  }
}

export async function refreshDueAccounts() {
  const due =
    await sql`SELECT id FROM integration_accounts WHERE synced_at < now()-interval '1 day'
    AND (provider='cloudflare' OR ${googleReady()})`
  for (const row of due) await refreshAccount(row.id)
}

export default function schedule() {
  if (!keyReady()) return
  const tick = () =>
    refreshDueAccounts().catch((error) =>
      logError('accounts.refresh_failed', error),
    )
  tick()
  setInterval(tick, 3600000).unref()
}
