import { sql } from '../../scripts/database.mjs'
import {
  providers,
  resourceIndex,
  siteHost,
  type IntegrationAccount,
  type Bindings,
  type Provider,
} from '../lib/integration-accounts'

type Row = { host: string; bindings: Bindings }

export async function autoBindSite(
  siteId: string,
  host: string,
  options: { providers?: Provider[]; replace?: boolean } = {},
) {
  const targetProviders = options.providers?.length
    ? Array.from(new Set(options.providers))
    : [...providers]
  const [accounts, existing] = await Promise.all([
    sql<IntegrationAccount[]>`SELECT id,name,provider,resources,synced_at,error
      FROM integration_accounts`,
    sql<{ provider: Provider; resource: string | null }[]>`
      SELECT provider,resource FROM integration_connections WHERE site_id=${siteId}`,
  ])
  const connected = new Set(existing.map((r) => r.provider))
  const matches = resourceIndex(accounts)(host)
  const bindings: Bindings = {}
  const bound: Partial<Record<Provider, string>> = {}
  const alreadyConnected: Provider[] = []
  const skipped: Partial<Record<Provider, 'no_match' | 'ambiguous'>> = {}

  for (const provider of targetProviders) {
    if (connected.has(provider) && !options.replace) {
      alreadyConnected.push(provider)
      continue
    }
    const candidates = matches[provider].filter((c) => c.automatic)
    if (candidates.length === 1) {
      bindings[provider] = {
        accountId: candidates[0].accountId,
        resource: candidates[0].resource,
      }
      bound[provider] = candidates[0].resource
    } else {
      skipped[provider] = candidates.length === 0 ? 'no_match' : 'ambiguous'
    }
  }

  if (Object.keys(bindings).length) {
    await applyBindings(
      [{ host, bindings }],
      options.replace ? 'replace' : 'match',
    )
  }
  return { siteId, host, bound, alreadyConnected, skipped }
}

export async function applyBindings(
  rows: Row[],
  mode: 'create' | 'match' | 'replace',
  timezone?: string,
) {
  if (mode === 'create') new Intl.DateTimeFormat('en', { timeZone: timezone })
  return sql.begin(async (tx) => {
    const ids = rows.flatMap(({ bindings }) =>
      Object.values(bindings).map((c) => c.accountId),
    )
    const accounts = ids.length
      ? await tx<
          IntegrationAccount[]
        >`SELECT id,name,provider,resources,synced_at,error
      FROM integration_accounts WHERE id IN ${tx([...new Set(ids)])} FOR SHARE`
      : []
    const lookup = resourceIndex(accounts)
    let count = 0
    let siteId = ''
    for (const row of rows) {
      const host = siteHost(row.host)
      if (!host) throw Error('Invalid domain')
      const matches = lookup(host)
      for (const provider of providers) {
        const selected = row.bindings[provider]
        if (
          selected &&
          !matches[provider].some(
            (c) =>
              c.accountId === selected.accountId &&
              c.resource === selected.resource,
          )
        )
          throw Error('Resource unavailable')
      }
      if (mode === 'create') {
        const [created] =
          await tx`INSERT INTO sites(host,timezone) VALUES(${host},${timezone!})
          ON CONFLICT(host) DO NOTHING RETURNING id`
        if (!created) {
          const [existing] = await tx`SELECT id FROM sites WHERE host=${host}`
          siteId = existing.id
          continue
        }
        siteId = created.id
      } else {
        const [site] =
          await tx`SELECT id FROM sites WHERE host=${host} FOR UPDATE`
        if (!site) continue
        siteId = site.id
      }
      let changed = mode === 'create'
      for (const provider of providers) {
        const choice = row.bindings[provider]
        if (!choice) continue
        const { accountId, resource } = choice
        // Keep the connection ID (and any GSC archive) when only the credentials change.
        if (mode === 'replace')
          await tx`DELETE FROM integration_connections
            WHERE site_id=${siteId} AND provider=${provider} AND resource IS DISTINCT FROM ${resource}`
        const result =
          await tx`INSERT INTO integration_connections(site_id,provider,resource,account_id)
          VALUES(${siteId},${provider},${resource},${accountId})
          ON CONFLICT(site_id,provider) DO UPDATE SET token=NULL,config='{}',account_id=excluded.account_id
          WHERE ${mode === 'replace'}`
        if (result.count) changed = true
      }
      if (changed) count++
    }
    return { count, siteId }
  })
}
