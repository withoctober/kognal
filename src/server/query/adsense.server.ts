import { z } from 'zod'
import { adsenseReportUrl } from '../adsense.server'
import type { QueryInput, QuerySite } from '../query-common.server'
import { googleRequest, requireGoogleConnection } from './upstream.server'

const adDimensions = [
  'DATE',
  'DOMAIN_CODE',
  'COUNTRY_CODE',
  'PLATFORM_TYPE_CODE',
  'PAGE_URL',
]
const adMetrics = [
  'ESTIMATED_EARNINGS',
  'PAGE_VIEWS',
  'PAGE_VIEWS_RPM',
  'IMPRESSIONS',
  'CLICKS',
]
const adParams = z.strictObject({
  startDate: z.iso.date().optional(),
  endDate: z.iso.date().optional(),
  dateRange: z.string().optional(),
  metrics: z.array(z.string()).min(1),
  dimensions: z.array(z.string()).optional(),
  filters: z.array(z.string()).default([]),
  orderBy: z.array(z.string()).optional(),
  limit: z.number().int().positive().optional(),
  languageCode: z.string().optional(),
  currencyCode: z.string().optional(),
  reportingTimeZone: z.string().default('ACCOUNT_TIME_ZONE'),
})

async function runAdSense(
  site: QuerySite,
  input: QueryInput,
  metadata: boolean,
) {
  const c = await requireGoogleConnection(site.id, 'adsense', 'adsense')
  const scope = z.enum(['site', 'account']).default('site').parse(input.scope)
  const { startDate, endDate, dateRange, filters, ...params } = adParams.parse(
    metadata
      ? { dateRange: 'TODAY', metrics: ['ESTIMATED_EARNINGS'] }
      : input.params,
  )
  const account = c.resource.split('/sites/')[0]
  const appliedFilters = scope === 'account' ? [] : ['DOMAIN_CODE==' + c.host]
  const url = adsenseReportUrl(account, {
    dateRange,
    startDate,
    endDate,
    params,
    filters: [...filters, ...appliedFilters],
  })
  const data = await googleRequest(c, url.href)
  const currency =
    data.headers?.find((h: { currencyCode?: string }) => h.currencyCode)
      ?.currencyCode ?? null
  const info = { account, timezone: c.timezone, currency }
  if (metadata)
    return {
      data: {
        ...info,
        resource: c.resource,
        dimensions: adDimensions,
        metrics: adMetrics,
        limits: { PAGE_URL: { days: 30 } },
      },
      meta: { resource: c.resource },
    }
  const rowCount = data.rows?.length ?? 0
  return {
    data,
    meta: {
      resource: c.resource,
      ...info,
      scope,
      appliedFilters,
      rowCount,
      reportingTimeZone: params.reportingTimeZone,
      truncated:
        data.totalMatchedRows == null
          ? null
          : Number(data.totalMatchedRows) > rowCount,
    },
  }
}

export const adsenseActions = {
  report: {
    method: 'POST' as const,
    run: (site: QuerySite, input: QueryInput) => runAdSense(site, input, false),
  },
  metadata: {
    method: 'GET' as const,
    run: (site: QuerySite, input: QueryInput) => runAdSense(site, input, true),
  },
}
