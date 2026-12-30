import { z } from 'zod'
import { optionsSchema } from '../../lib/collection'
import { api } from '../google.server'
import { siteSearchFilters } from '../search-report.server'
import {
  QueryError,
  recordSchema,
  type QueryInput,
  type QuerySite,
} from '../query-common.server'
import {
  googleRequest,
  requireGoogleConnection,
  type GoogleQueryConnection,
} from './upstream.server'

const scopeSchema = z.enum(['site', 'property']).default('site')

export function allowedSiteHosts(host: string, options: unknown) {
  const { site } = optionsSchema.parse(options)
  return new Set([host, ...site.hosts].map((h) => h.toLowerCase()))
}

export function validateInspectUrl(
  c: Pick<GoogleQueryConnection, 'host' | 'options'>,
  rawUrl: unknown,
  scope: 'site' | 'property',
) {
  const url = z.url({ protocol: /^https?$/ }).parse(rawUrl)
  if (
    scope === 'site' &&
    !allowedSiteHosts(c.host, c.options).has(
      new URL(url).hostname.toLowerCase(),
    )
  )
    throw new QueryError(400, 'INVALID_HOST', '请检查索引网址的主机名')
  return url
}

async function withGsc(
  site: QuerySite,
  run: (
    c: GoogleQueryConnection,
    root: string,
  ) => Promise<{ data: unknown; meta?: Record<string, unknown> }>,
) {
  const c = await requireGoogleConnection(site.id, 'google', 'gsc')
  const result = await run(c, api + '/' + encodeURIComponent(c.resource))
  return {
    data: result.data,
    meta: { resource: c.resource, ...result.meta },
  }
}

export const gscActions = {
  sitemaps: {
    method: 'GET' as const,
    run: (site: QuerySite) =>
      withGsc(site, async (c, root) => ({
        data: await googleRequest(c, root + '/sitemaps'),
      })),
  },
  inspect: {
    method: 'POST' as const,
    run: (site: QuerySite, input: QueryInput) =>
      withGsc(site, async (c) => {
        const params = recordSchema.parse(input.params)
        const scope = scopeSchema.parse(input.scope)
        validateInspectUrl(c, params.inspectionUrl, scope)
        return {
          data: await googleRequest(
            c,
            'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
            { ...params, siteUrl: c.resource },
          ),
        }
      }),
  },
  query: {
    method: 'POST' as const,
    run: (site: QuerySite, input: QueryInput) =>
      withGsc(site, async (c, root) => {
        const params = recordSchema.parse(input.params)
        const scope = scopeSchema.parse(input.scope)
        const appliedFilters =
          scope === 'site' ? (siteSearchFilters(c.resource, c.host) ?? []) : []
        if (appliedFilters.length) {
          const groups = z
            .array(recordSchema)
            .default([])
            .parse(params.dimensionFilterGroups)
          params.dimensionFilterGroups = [...groups, ...appliedFilters]
          params.aggregationType = 'byPage'
        }
        const data = await googleRequest(
          c,
          root + '/searchAnalytics/query',
          params,
        )
        const rowCount = data.rows?.length ?? 0
        return {
          data,
          meta: {
            scope,
            appliedFilters,
            rowCount,
            timezone: 'America/Los_Angeles',
            nextStartRow:
              rowCount && rowCount >= Number(params.rowLimit ?? 1000)
                ? Number(params.startRow ?? 0) + rowCount
                : undefined,
          },
        }
      }),
  },
}
