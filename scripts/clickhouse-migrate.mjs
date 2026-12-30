const IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/
const legacyColumns = {
  analytics_events: { event_ms: 'received_ms' },
  analytics_requests: { event_ms: 'requested_ms', event_id: 'request_id' },
  replay_chunks: { event_ms: 'received_ms' },
}

export function normalizeKey(expr = '') {
  const trimmed = expr.trim()
  const unwrapped =
    trimmed.startsWith('(') && trimmed.endsWith(')')
      ? trimmed.slice(1, -1)
      : trimmed
  return unwrapped.replace(/\s+/g, '')
}

export function splitStatements(sqlText) {
  return sqlText
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
}

export function parseTableDefinitions(sqlText) {
  const tables = []
  for (const statement of splitStatements(sqlText)) {
    const match = statement.match(
      /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/i,
    )
    if (!match) continue
    const name = match[1]
    const partitionMatch = statement.match(
      /\bPARTITION\s+BY\s+(.+?)(?=\s+(?:PRIMARY\s+KEY|ORDER\s+BY|SAMPLE\s+BY|TTL|SETTINGS)\b|$)/is,
    )
    const orderMatch = statement.match(
      /\bORDER\s+BY\s+(.+?)(?=\s+(?:PRIMARY\s+KEY|SAMPLE\s+BY|TTL|SETTINGS)\b|$)/is,
    )
    if (!partitionMatch || !orderMatch) continue
    tables.push({
      name,
      ddl: statement,
      partitionKey: partitionMatch[1].trim(),
      sortingKey: orderMatch[1].trim(),
    })
  }
  return tables
}

export function rewriteCreateTable(ddl, sourceTable, targetTable) {
  if (!IDENTIFIER.test(sourceTable) || !IDENTIFIER.test(targetTable))
    throw Error(`非法表名: ${sourceTable} -> ${targetTable}`)
  return ddl.replace(
    new RegExp(
      `^CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+${sourceTable}\\b`,
      'i',
    ),
    `CREATE TABLE ${targetTable}`,
  )
}

export async function migrateClickHouse(sqlText, { execute, query }) {
  for (const statement of splitStatements(sqlText)) await execute(statement)

  const tables = parseTableDefinitions(sqlText)
  const rebuilt = []
  for (const def of tables) {
    const [meta] = await query(
      `SELECT partition_key, sorting_key
       FROM system.tables
       WHERE database = currentDatabase() AND name = {table:String}`,
      { table: def.name },
    )
    if (!meta) continue

    const migrateTable = `${def.name}__migrate`
    const partitionMatches =
      normalizeKey(meta.partition_key) === normalizeKey(def.partitionKey)
    const sortingMatches =
      normalizeKey(meta.sorting_key) === normalizeKey(def.sortingKey)

    if (partitionMatches && sortingMatches) {
      await execute(`DROP TABLE IF EXISTS ${migrateTable}`)
      continue
    }

    await execute(`DROP TABLE IF EXISTS ${migrateTable} SYNC`)
    await execute(rewriteCreateTable(def.ddl, def.name, migrateTable))

    const [sourceCols, targetCols] = await Promise.all([
      query(
        `SELECT name FROM system.columns
         WHERE database = currentDatabase() AND table = {table:String}
           AND default_kind NOT IN ('MATERIALIZED', 'ALIAS', 'EPHEMERAL')
         ORDER BY position`,
        { table: def.name },
      ),
      query(
        `SELECT name FROM system.columns
         WHERE database = currentDatabase() AND table = {table:String}
           AND default_kind NOT IN ('MATERIALIZED', 'ALIAS', 'EPHEMERAL')
         ORDER BY position`,
        { table: migrateTable },
      ),
    ])
    const available = new Set(sourceCols.map((c) => c.name))
    const targets = []
    const sources = []
    for (const { name } of targetCols) {
      if (!IDENTIFIER.test(name)) continue
      const source = available.has(name) ? name : legacyColumns[def.name]?.[name]
      if (available.has(source)) {
        targets.push(name)
        sources.push(source)
      } else if (name === 'event_ms' || name === 'event_id') {
        throw Error(`无法迁移 ClickHouse 表 ${def.name}: 缺少 ${name}`)
      }
    }
    if (!targets.length)
      throw Error(`无法迁移 ClickHouse 表 ${def.name}: 未找到可复制列`)
    await execute(
      `INSERT INTO ${migrateTable} (${targets.join(', ')})
       SELECT ${sources.join(', ')} FROM ${def.name} FINAL
       SETTINGS max_partitions_per_insert_block = 1000`,
    )

    const [[before], [after]] = await Promise.all([
      query(`SELECT count() AS n FROM ${def.name} FINAL`),
      query(`SELECT count() AS n FROM ${migrateTable} FINAL`),
    ])
    if (Number(before.n) !== Number(after.n)) {
      await execute(`DROP TABLE IF EXISTS ${migrateTable} SYNC`)
      throw Error(
        `ClickHouse 表 ${def.name} 迁移行数不一致 (${before.n} != ${after.n})，已取消切换`,
      )
    }

    await execute(`EXCHANGE TABLES ${def.name} AND ${migrateTable}`)
    await execute(`DROP TABLE IF EXISTS ${migrateTable} SYNC`)
    rebuilt.push({ table: def.name, rows: Number(after.n) })
  }
  return rebuilt
}
