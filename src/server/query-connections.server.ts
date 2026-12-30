import { sql } from '../../scripts/database.mjs'
import { keyReady } from './credentials.server'
import { googleReady } from './google.server'
import {
  QueryError,
  type QueryInput,
  type QuerySite,
} from './query-common.server'
import { adsenseActions } from './query/adsense.server'
import { cloudflareActions } from './query/cloudflare.server'
import { gscActions } from './query/gsc.server'

type ActionMethod = 'GET' | 'POST'
type ConnectionRow = {
  provider: string
  resource: string
  host: string | null
}
type ActionSpec = {
  method: ActionMethod
  run: (
    site: QuerySite,
    input: QueryInput,
  ) => Promise<{ data: unknown; meta?: Record<string, unknown> }>
}
type ProviderSpec = {
  binding: 'google' | 'cloudflare' | 'adsense'
  configured: () => boolean
  resource: (row: ConnectionRow, site: QuerySite) => string
  actions: Record<string, ActionSpec>
}

export const providers = {
  gsc: {
    binding: 'google',
    configured: googleReady,
    resource: (row) => row.resource,
    actions: gscActions,
  },
  cf: {
    binding: 'cloudflare',
    configured: keyReady,
    resource: (row, site) => row.host ?? site.host,
    actions: cloudflareActions,
  },
  adsense: {
    binding: 'adsense',
    configured: googleReady,
    resource: (row) => row.resource,
    actions: adsenseActions,
  },
} satisfies Record<string, ProviderSpec>

export type ProviderName = keyof typeof providers

export function formatConnections(
  site: QuerySite,
  rows: ConnectionRow[],
  single: boolean,
) {
  return {
    site: site.host,
    connections: (
      Object.entries(providers) as [ProviderName, ProviderSpec][]
    ).map(([name, spec]) => {
      const row = rows.find((r) => r.provider === spec.binding)
      return {
        provider: name,
        connected: !!row,
        resource: single || !row ? undefined : spec.resource(row, site),
        actions:
          !single && row && spec.configured() ? Object.keys(spec.actions) : [],
      }
    }),
  }
}

export async function connectionList(site: QuerySite, single: boolean) {
  const rows = await sql<ConnectionRow[]>`SELECT c.provider,c.resource,
   (SELECT item->>'host' FROM jsonb_array_elements(a.resources) item WHERE item->>'key'=c.resource) AS host
   FROM integration_connections c LEFT JOIN integration_accounts a ON c.account_id=a.id
   WHERE c.site_id=${site.id} AND c.resource IS NOT NULL`
  return formatConnections(site, rows, single)
}

function isProvider(name: string): name is ProviderName {
  return Object.hasOwn(providers, name)
}

export async function nativeQuery(
  site: QuerySite,
  provider: string,
  action: string,
  method: string,
  input: QueryInput,
) {
  if (!isProvider(provider))
    throw new QueryError(404, 'UNKNOWN_ACTION', '未知操作')
  const spec = providers[provider]
  const handler = Object.hasOwn(spec.actions, action)
    ? (spec.actions as Record<string, ActionSpec>)[action]
    : undefined
  if (!handler) throw new QueryError(404, 'UNKNOWN_ACTION', '未知操作')
  if (method !== handler.method)
    throw new QueryError(405, 'METHOD_NOT_ALLOWED', '请求方法错误')
  if (!spec.configured())
    throw new QueryError(503, 'NOT_CONFIGURED', '服务端缺少集成配置')
  const result = await handler.run(site, input)
  return {
    site: site.host,
    provider,
    data: result.data,
    meta: { truncated: null, ...result.meta },
  }
}
