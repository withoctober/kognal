import { execute, query } from './clickhouse.mjs'

const sources = {
  pageviews: ['analytics_events', "type='pageview'"],
  events: ['analytics_events', "type='event'"],
  page_engagements: [
    'analytics_events',
    "type='pageview' AND (visible_ms IS NOT NULL OR scroll_pct IS NOT NULL OR status IS NOT NULL)",
  ],
  page_signals: ['page_signals', '1'],
  replay_chunks: ['replay_chunks', '1'],
  bot_requests: ['analytics_requests', '1'],
}
// Keep valid IDs. Map legacy HMACs and textual IDs identically to wide.mjs.
const uuid = (x) => {
  const hash = `hex(SHA256(${x}))`
  return `coalesce(toUUIDOrNull(${x}),toUUID(concat(
    substring(${hash},1,8),'-',substring(${hash},9,4),'-8',substring(${hash},14,3),
    '-8',substring(${hash},18,3),'-',substring(${hash},21,12))))`
}
const time = (x) => `fromUnixTimestamp64Milli(${x},'UTC')`
const dimensions =
  'entry_path referrer_host referrer_url source channel utm_source utm_medium utm_term utm_content country region city device browser browser_version os os_version language identity_type'.split(
    ' ',
  )
const context =
  'timezone previous_path sdk_version sdk_variant app_version environment'.split(
    ' ',
  )
const screen = (i) =>
  `toUInt16OrZero(splitByString(' × ',a.attributes['resolution'])[${i}])`

function mapping(table) {
  const fields = {
    timestamp: time('a.event_ms'),
    received_at: time('a.event_ms'),
    page_time: time('a.event_ms'),
    session_id: uuid('a.visit_id'),
    visitor_id: uuid('a.visitor_key'),
    page_id: uuid('if(empty(a.page_id),toString(a.event_id),a.page_id)'),
    session_seq: 'a.visit_seq',
    first_seen_at: time('nullIf(a.first_ms,0)'),
    screen_width: screen(1),
    screen_height: screen(2),
    utm_campaign: "a.attributes['campaign']",
    viewport_width: "JSONExtractUInt(a.context,'viewport_width')",
    viewport_height: "JSONExtractUInt(a.context,'viewport_height')",
    last_source: "''",
    last_channel: "''",
    last_campaign: "''",
    last_medium: "''",
    click_source: "''",
  }
  for (const key of dimensions) fields[key] = `a.attributes['${key}']`
  for (const key of context)
    fields[key] = `JSONExtractString(a.context,'${key}')`
  for (const key of [
    'first_source',
    'first_channel',
    'first_medium',
    'first_campaign',
  ])
    fields[key] =
      `if(a.attributes['${key}'] IN ('未知','无'),'',a.attributes['${key}'])`
  if (table === 'page_engagements')
    fields.timestamp = time('greatest(a.last_active_ms,a.event_ms)')
  return fields
}

// Copy into a separate, empty database. No DDL or mutations on the source.
// Only publish the six names after all monthly copies and checks succeed.
export async function migrateWide(source, definitions) {
  if (!/^[A-Za-z_]\w*$/.test(source)) throw Error('Invalid source database')
  const tables = Object.keys(sources)
  const existing = (await query('SHOW TABLES')).map((r) => r.name)
  if (tables.every((t) => existing.includes(t))) {
    for (const [table, [legacy, filter]] of Object.entries(sources))
      await verifyCopy(table, `${source}.${legacy}`, filter, table)
    console.log('目标表已有完整历史，跳过导入')
    return
  }
  if (existing.some((t) => !tables.some((name) => t === 'copy_' + name)))
    throw Error('请使用独立空库迁移')
  for (const ddl of definitions) {
    const table = ddl.match(/EXISTS (\w+)/)[1]
    await execute(ddl.replace('EXISTS ' + table, 'EXISTS copy_' + table))
    if (existing.includes('copy_' + table))
      await execute('TRUNCATE TABLE copy_' + table)
  }
  const checks = []
  for (const [table, [legacy, filter]] of Object.entries(sources)) {
    const target = 'copy_' + table
    const read = `${source}.${legacy}`
    const cols = async (name) =>
      (await query(`DESCRIBE TABLE ${name}`))
        .filter((c) => !['MATERIALIZED', 'ALIAS'].includes(c.default_type))
        .map((c) => c.name)
    const columns = await cols(target)
    const fields = mapping(table)
    if (table === 'bot_requests')
      fields.local_date = "toDate(fromUnixTimestamp64Milli(a.event_ms,'UTC'))"
    let join = ''
    if (legacy === 'page_signals' || legacy === 'replay_chunks') {
      const original = await cols(read)
      for (const c of columns)
        fields[c] = (original.includes(c) ? 'a.' : 'p.') + c
      fields.page_id = uuid('a.page_id')
      fields.page_time = `if(p.site_id=toUUID('00000000-0000-0000-0000-000000000000'),${time('a.event_ms')},p.timestamp)`
      fields.timestamp = time('a.event_ms')
      fields.received_at = time('a.event_ms')
      if (legacy === 'replay_chunks') {
        fields.timestamp = time('a.started_ms')
        fields.ended_at = time('a.ended_ms')
        fields.session_id = uuid('a.visit_id')
      }
      join = `LEFT ANY JOIN copy_pageviews AS p ON p.site_id=a.site_id AND p.page_id=${fields.page_id}`
    }
    const months = await query(
      `SELECT DISTINCT toYYYYMM(event_date) AS month FROM ${read} ORDER BY month`,
    )
    for (const { month } of months) {
      await execute(
        `INSERT INTO ${target} (${columns.join(',')})
        SELECT ${columns.map((c) => fields[c] ?? 'a.' + c).join(',')}
        FROM (SELECT * FROM ${read} FINAL WHERE toYYYYMM(event_date)={month:UInt32} AND ${filter}) AS a
        ${join}
        SETTINGS max_threads=1,max_insert_threads=1,max_insert_block_size=4096,
          max_block_size=4096,min_insert_block_size_rows=4096,min_insert_block_size_bytes=0,
          join_algorithm='grace_hash',grace_hash_join_initial_buckets=8`,
        { month },
        null,
        300000,
      )
    }
    await verifyCopy(table, read, filter, target)
    checks.push(`copy_${table} TO ${table}`)
  }
  await execute('RENAME TABLE ' + checks.join(', '))
}

async function verifyCopy(table, read, filter, target) {
  // Check identifiers and blob references as well as counts, separately per site.
  const oldKey =
    table === 'pageviews'
      ? `toString(${uuid('if(empty(page_id),toString(event_id),page_id)')})`
      : table === 'replay_chunks'
        ? 'storage_key'
        : 'toString(event_id)'
  const newKey = table === 'pageviews' ? 'toString(page_id)' : oldKey
  const counts = (key, from) =>
    `SELECT site_id,count() AS n,toString(sum(cityHash64(${key}))) AS digest FROM ${from} GROUP BY site_id ORDER BY site_id`
  const before = await query(counts(oldKey, `${read} FINAL WHERE ${filter}`))
  const after = await query(counts(newKey, target))
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw Error('校验未通过 ' + table)
  console.log(
    table,
    after.reduce((n, r) => n + r.n, 0),
  )
}
