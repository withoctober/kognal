import { z } from 'zod'
import { clickhouseUrl } from '../../../scripts/clickhouse.mjs'
import {
  queryUser,
  querySettings,
  rowLimit,
} from '../../../scripts/query-user.mjs'
import { dateBounds } from './scope.server'
import {
  QueryError,
  queryResponse,
  queryWindow,
  type QueryInput,
  type QuerySite,
} from '../query-common.server'

const SQL_KEYWORDS = new Set([
  'ALL',
  'AND',
  'ANY',
  'ARRAY',
  'AS',
  'ASC',
  'BETWEEN',
  'BY',
  'CASE',
  'CROSS',
  'DESC',
  'ELSE',
  'END',
  'EXCEPT',
  'FROM',
  'FULL',
  'GLOBAL',
  'GROUP',
  'HAVING',
  'ILIKE',
  'IN',
  'INNER',
  'INTERSECT',
  'INTO',
  'IS',
  'JOIN',
  'LEFT',
  'LIKE',
  'LIMIT',
  'NOT',
  'NULLS',
  'OFFSET',
  'ON',
  'OR',
  'ORDER',
  'OUTER',
  'PREWHERE',
  'QUALIFY',
  'RIGHT',
  'SELECT',
  'SETTINGS',
  'THEN',
  'UNION',
  'USING',
  'WHEN',
  'WHERE',
  'WINDOW',
  'WITH',
])

const FORMAT_PRECEDERS = new Set(['AS', 'FROM', 'JOIN'])

function topLevel(sql: string) {
  let depth = 0
  let out = ''
  for (const ch of sql) {
    if (ch === '(') {
      // Keep the expression boundary in both format(...) and FROM (...).
      if (depth === 0) out += '('
      depth++
    } else if (ch === ')') {
      if (depth > 0) depth--
      if (depth === 0) out += ')'
    } else if (depth === 0) {
      out += ch
    }
  }
  return out
}

function hasOutputFormat(code: string) {
  const top = topLevel(code).replace(/;\s*$/, '').trimEnd()
  for (const match of top.matchAll(
    /\bFORMAT\s+([A-Za-z_]\w*)(?=\s*(?:SETTINGS\b|$))/gi,
  )) {
    const name = match[1].toUpperCase()
    if (SQL_KEYWORDS.has(name)) continue
    const before = top.slice(0, match.index).trimEnd()
    if (before.endsWith('.')) continue
    const prev = before.match(/([A-Za-z_]\w*)$/)?.[1]?.toUpperCase()
    if (prev && FORMAT_PRECEDERS.has(prev)) continue
    return true
  }
  return false
}

export function isAllowedReadOnlySql(statement: string) {
  // Ignore literals and comments when checking the statement kind and output clause.
  const code = statement.replace(
    /--[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`/g,
    (token) =>
      token.startsWith('--') || token.startsWith('#') || token.startsWith('/*')
        ? ' '
        : 'literal',
  )
  if (!/^\s*(SELECT|WITH|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(code))
    return false
  if (/;\s*\S/.test(code)) return false
  return !hasOutputFormat(code)
}

function clickhouseTextError(status: number, statusText: string, text: string) {
  const code = text.match(/^Code: (\d+)/)?.[1]
  return new QueryError(
    status,
    code ?? 'UPSTREAM_ERROR',
    code ? text.slice(0, 1500) : statusText,
  )
}

async function execute(
  statement: string,
  params: Record<string, string | number> = {},
) {
  const password = process.env.CLICKHOUSE_QUERY_PASSWORD
  if (!password)
    throw new QueryError(
      503,
      'SQL_DISABLED',
      '请配置 CLICKHOUSE_QUERY_PASSWORD 并执行迁移',
    )
  const url = clickhouseUrl(
    { default_format: 'JSON', ...querySettings },
    params,
  )
  const { data } = await queryResponse(
    url,
    {
      method: 'POST',
      headers: { 'X-ClickHouse-User': queryUser, 'X-ClickHouse-Key': password },
      body: statement,
    },
    clickhouseTextError,
  )
  if (!Array.isArray(data.data))
    throw new QueryError(400, 'INVALID_SQL', '需要返回表格的查询')
  return data
}

export async function schemaInfo(table?: string) {
  const tables = await execute(
    `SELECT name, engine, partition_key, sorting_key,
    extract(engine_full, ' TTL (.*?)(?: SETTINGS |$)') AS ttl
    FROM system.tables WHERE database=currentDatabase() ${table ? 'AND name={table:String}' : ''} ORDER BY name`,
    table ? { table } : {},
  )
  if (!table)
    return {
      tables: tables.data,
      hint: '使用 GET /api/v1/schema/{table} 或 CLI schema <table> 查看列名、类型和注释。Web Vitals 查询优先使用 page_vitals_latest。',
    }
  if (!tables.data.length)
    throw new QueryError(404, 'TABLE_NOT_FOUND', '未知表 ' + table)
  const columns = await execute(
    `SELECT name,type,default_kind,default_expression,comment
    FROM system.columns WHERE database=currentDatabase() AND table={table:String} ORDER BY position`,
    { table },
  )
  return { ...tables.data[0], columns: columns.data }
}

export async function runSQL(site: QuerySite | undefined, input: QueryInput) {
  const statement = z.string().trim().min(1).parse(input.sql)
  if (!isAllowedReadOnlySql(statement))
    throw new QueryError(
      400,
      'INVALID_SQL',
      '仅支持单条只读查询，请移除 FORMAT',
    )
  const range = await queryWindow(site, input)
  const startMs = range.start.epochMilliseconds,
    endMs = range.end.epochMilliseconds
  const timestamp = (ms: number) =>
    new Date(ms).toISOString().slice(0, -1).replace('T', ' ')
  const params = {
    siteId: site?.id,
    host: site?.host,
    timezone: site?.timezone ?? 'UTC',
    ...dateBounds(startMs, endMs),
    start: timestamp(startMs),
    end: timestamp(endMs),
    startMs,
    endMs,
  }
  const bindings: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(params))
    if (value !== undefined)
      bindings[key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase())] = value
  const result = await execute(statement, bindings)
  const rows = result.data.slice(0, rowLimit)
  return {
    columns: result.meta,
    rows,
    meta: {
      rowCount: rows.length,
      elapsedMs: Math.round(result.statistics.elapsed * 1000),
      truncated: result.data.length > rowLimit,
      params,
    },
  }
}
