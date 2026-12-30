import { readFile } from 'node:fs/promises'
import { sql } from './database.mjs'
import { execute, query } from './clickhouse.mjs'
import { configureQueryUser } from './query-user.mjs'
import { migrateWide } from './migrate-wide.mjs'
import { importEvents } from './import-events.mjs'

try {
  const schema = await readFile(
    new URL('../db/schema.sql', import.meta.url),
    'utf8',
  )
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(772801)`
    await tx.unsafe(schema).simple()
  })
  const ck = await readFile(
    new URL('../db/clickhouse.sql', import.meta.url),
    'utf8',
  )
  const conn = await sql.reserve()
  try {
    await conn`SELECT pg_advisory_lock(772802)`
    const [old] = await query('EXISTS TABLE analytics_events')
    if (old.result)
      throw Error(
        '旧库保持只读。请创建独立的 CLICKHOUSE_DB 并使用 --from=旧库名 迁移',
      )
    const source = process.argv.find((a) => a.startsWith('--from='))?.slice(7)
    const definitions = ck
      .replace(/^\s*--.*$/gm, '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
    const tables = definitions.filter((ddl) => ddl.startsWith('CREATE TABLE'))
    if (source) await migrateWide(source, tables)
    for (const ddl of definitions) {
      if (source && tables.includes(ddl)) continue
      await execute(ddl)
    }
    await configureQueryUser()
  } finally {
    await conn`SELECT pg_advisory_unlock(772802)`.catch(() => {})
    conn.release()
  }
  if (process.argv.includes('--import-events')) {
    for (const site of await sql`SELECT id FROM sites`) {
      await sql.begin((tx) => importEvents(tx, site.id))
    }
  }
  console.log('PostgreSQL 和 ClickHouse 已就绪')
} finally {
  await sql.end()
}
