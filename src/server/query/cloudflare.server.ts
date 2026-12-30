import { z } from 'zod'
import { cloudflareForSite } from '../cloudflare.server'
import {
  QueryError,
  queryWindow,
  recordSchema,
  type QueryInput,
  type QuerySite,
} from '../query-common.server'
import { upstream } from './upstream.server'

const SCHEMA_QUERY =
  'query Settings($zoneTag:string!){viewer{zones(filter:{zoneTag:$zoneTag}){settings{httpRequestsAdaptiveGroups{maxDuration maxPageSize notOlderThan availableFields}}}}}'

async function runCloudflare(
  site: QuerySite,
  input: QueryInput,
  schema: boolean,
) {
  const cf = await cloudflareForSite(site.id)
  if (!cf) throw new QueryError(404, 'NOT_CONNECTED', '未绑定 Cloudflare')
  const query = schema
    ? SCHEMA_QUERY
    : z
        .string()
        .trim()
        .regex(/^(?:#[^\n]*\n\s*)*(?:query\b|\{)/)
        .parse(input.query)
  const variables: QueryInput = {
    ...recordSchema.optional().parse(input.variables),
    zoneTag: cf.zone,
    hosts: cf.hosts,
  }
  if (input.period || input.from || input.to) {
    const range = await queryWindow(site, input)
    for (const key of ['start', 'end'] as const)
      variables[key] = range[key]
        .toInstant()
        .toString({ smallestUnit: 'second' })
  }
  const data = await upstream('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + cf.token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  })
  return { data, meta: { resource: cf.zone, variables } }
}

export const cloudflareActions = {
  graphql: {
    method: 'POST' as const,
    run: (site: QuerySite, input: QueryInput) =>
      runCloudflare(site, input, false),
  },
  schema: {
    method: 'GET' as const,
    run: (site: QuerySite, input: QueryInput) =>
      runCloudflare(site, input, true),
  },
}
