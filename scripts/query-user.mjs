import { createHash } from 'node:crypto'
import { execute } from './clickhouse.mjs'

export const queryUser =
  'kognal_query_' + (process.env.CLICKHOUSE_DB || 'default')
export const rowLimit = 10000
// ClickHouse readonly=1 only accepts HTTP settings matching the profile.
export const querySettings = {
  readonly: 1,
  max_execution_time: 30,
  max_memory_usage: 268435456,
  max_threads: 2,
  max_bytes_to_read: 1073741824,
  max_result_rows: rowLimit + 1,
  result_overflow_mode: 'break',
  output_format_json_quote_64bit_integers: 0,
}

export async function configureQueryUser() {
  const password = process.env.CLICKHOUSE_QUERY_PASSWORD
  if (!password) return
  const hash = createHash('sha256').update(password).digest('hex')
  const settings = Object.entries(querySettings)
    .map(
      ([key, value]) =>
        key + '=' + (typeof value === 'string' ? "'" + value + "'" : value),
    )
    .join(', ')
  const db = process.env.CLICKHOUSE_DB || 'default'
  if (!/^\w+$/.test(db)) throw Error('Invalid CLICKHOUSE_DB for query user')
  await execute(
    `CREATE USER OR REPLACE ${queryUser} IDENTIFIED WITH sha256_hash BY '${hash}' SETTINGS ${settings}, max_concurrent_queries_for_user=2`,
  )
  await execute(`GRANT SELECT ON ${db}.* TO ${queryUser}`)
}
