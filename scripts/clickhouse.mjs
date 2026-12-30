import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile()

const DEFAULT_TIMEOUT_MS = Number(process.env.CLICKHOUSE_TIMEOUT_MS) || 15000
// Keep the 40 ms batching window below ClickHouse's default 50 ms minimum.
const INSERT_BATCH_MS = '40'

export function clickhouseUrl(settings = {}, params = {}) {
  const url = new URL(process.env.CLICKHOUSE_URL || 'http://127.0.0.1:8123')
  url.searchParams.set('database', process.env.CLICKHOUSE_DB || 'default')
  url.searchParams.set('wait_end_of_query', '1')
  for (const [key, value] of Object.entries(settings))
    url.searchParams.set(key, String(value))
  for (const [key, value] of Object.entries(params))
    url.searchParams.set('param_' + key, String(value))
  return url
}

// SQL parameters use server-side bindings. JSONEachRow inserts carry only data.
export async function execute(
  statement,
  params = {},
  rows = null,
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  const url = clickhouseUrl({ output_format_json_quote_64bit_integers: 0 })
  let body
  if (rows) {
    url.searchParams.set('query', statement)
    url.searchParams.set('async_insert', '1')
    url.searchParams.set('wait_for_async_insert', '1')
    url.searchParams.set('async_insert_busy_timeout_min_ms', INSERT_BATCH_MS)
    url.searchParams.set('async_insert_busy_timeout_max_ms', INSERT_BATCH_MS)
    body = rows.map((row) => JSON.stringify(row)).join('\n')
  } else {
    body = new FormData()
    body.set('query', statement)
    for (const [name, value] of Object.entries(params)) {
      body.set(
        'param_' + name,
        String(value)
          .replaceAll('\\', '\\\\')
          .replaceAll('\n', '\\n')
          .replaceAll('\r', '\\r')
          .replaceAll('\t', '\\t')
          .replaceAll('\0', ''),
      )
    }
  }
  const response = await fetch(url, {
    method: 'POST',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'X-ClickHouse-User': process.env.CLICKHOUSE_USER || 'default',
      'X-ClickHouse-Key': process.env.CLICKHOUSE_PASSWORD || '',
    },
    body,
  })
  const text = await response.text()
  if (!response.ok)
    throw Error('ClickHouse ' + response.status + ' ' + text.slice(0, 550))
  return text
}
export async function query(
  statement,
  params = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
) {
  return JSON.parse(
    await execute(statement + ' FORMAT JSON', params, null, timeoutMs),
  ).data
}
export function insert(table, rows, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (rows.length)
    return execute(
      'INSERT INTO ' + table + ' FORMAT JSONEachRow',
      {},
      rows,
      timeoutMs,
    )
}
