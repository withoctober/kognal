import { z } from 'zod'
import { reportWindows } from './ranges.server'
import { searchSchema, statsInput } from '../model'
import { readBody } from './http.server'
import { windows } from './storage.server'

export type QuerySite = { id: string; host: string; timezone: string }
export type QueryInput = Record<string, unknown>
export const recordSchema = z.record(z.string(), z.unknown())

export class QueryError extends Error {
  status: number
  code: string
  details?: unknown
  source?: string
  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    source?: string,
  ) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
    this.source = source
  }
}

// Resolve explicit API dates before the dashboard's default period is applied.
export function resolvePeriod<T extends string>(
  period: T | undefined,
  from?: string,
  to?: string,
  comparison = false,
) {
  if (!from && !to && period !== 'custom') return period
  if (!comparison && (period === 'month' || period === 'year') && !to)
    return period
  if (from && to && (!period || period === 'custom')) return 'custom' as const
  throw new QueryError(
    400,
    'INVALID_RANGE',
    comparison
      ? '请同时提供 compareFrom 和 compareTo，并省略 compare 或使用 custom'
      : '请同时提供 from 和 to，并省略 period 或使用 custom。month/year 可单独指定 from',
    undefined,
    'kognal',
  )
}

export async function queryWindow(
  site: QuerySite | undefined,
  input: QueryInput,
) {
  const { period, from, to } = statsInput.shape
  const range = z.object({ period, from, to }).parse(input)
  const selected = resolvePeriod(range.period, range.from, range.to)
  if (selected === 'all' && !site)
    throw new QueryError(
      400,
      'INVALID_RANGE',
      'period=all 需要指定站点',
      undefined,
      'kognal',
    )
  const q = searchSchema.parse({ ...range, period: selected })
  try {
    if (!site) return reportWindows(q, 'UTC').current
    return (await windows({ ...q, siteId: site.id }, site.timezone)).current
  } catch (error) {
    if (error instanceof RangeError)
      throw new QueryError(
        400,
        'INVALID_RANGE',
        '请检查 from 和 to 的日期范围',
        undefined,
        'kognal',
      )
    throw error
  }
}

export async function queryResponse(
  url: URL | string,
  init: RequestInit,
  onTextError?: (
    status: number,
    statusText: string,
    text: string,
  ) => QueryError,
) {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(30000),
    redirect: 'error',
  })
  const bytes = await readBody(res, 16 * 1024 * 1024)
  if (!bytes) {
    if (!res.bodyUsed) await res.body?.cancel()
    throw new QueryError(
      413,
      'RESPONSE_TOO_LARGE',
      '响应超过 16 MiB，请缩小查询范围',
    )
  }
  const text = bytes.toString()
  if (!res.ok && !text.trimStart().startsWith('{')) {
    throw (
      onTextError?.(res.status, res.statusText, text) ??
      new QueryError(res.status, 'UPSTREAM_ERROR', res.statusText)
    )
  }
  try {
    // Preserve exact database IDs that cannot be represented by a JS number.
    const data = JSON.parse(
      text,
      (_key, value, context?: { source?: string }) =>
        typeof value === 'number' &&
        Number.isInteger(value) &&
        !Number.isSafeInteger(value)
          ? context?.source
          : value,
    )
    return { data, status: res.status }
  } catch {
    throw new QueryError(502, 'INVALID_RESPONSE', '上游未返回有效 JSON')
  }
}
