import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'
import {
  migrateClickHouse,
  normalizeKey,
  parseTableDefinitions,
} from '../scripts/clickhouse-migrate.mjs'

test('clickhouse-legacy.sql unifies event_ms, event_date partitioning and sorting keys across all tables', async () => {
  const ddl = await readFile(
    new URL('../db/clickhouse-legacy.sql', import.meta.url),
    'utf8',
  )
  const tables = new Map(
    parseTableDefinitions(ddl).map((t) => [t.name, t]),
  )
  assert.deepEqual(Array.from(tables.keys()).sort(), [
    'analytics_events',
    'analytics_requests',
    'page_signals',
    'replay_chunks',
  ])

  for (const name of [
    'analytics_events',
    'analytics_requests',
    'page_signals',
    'replay_chunks',
  ]) {
    const def = tables.get(name)
    assert.equal(
      normalizeKey(def.partitionKey),
      'toYYYYMM(event_date)',
      `${name} should partition by toYYYYMM(event_date)`,
    )
    assert.ok(
      normalizeKey(def.sortingKey).startsWith('site_id,event_date,'),
      `${name} sorting key should start with (site_id, event_date, ...)`,
    )
    assert.match(
      def.ddl,
      /event_ms Int64,/,
      `${name} should define canonical event_ms`,
    )
    assert.match(
      def.ddl,
      /event_date Date MATERIALIZED toDate\(fromUnixTimestamp64Milli\(event_ms, 'UTC'\)\)/,
      `${name} should derive event_date from event_ms in UTC`,
    )
    assert.match(
      def.ddl,
      /INDEX event_ms_idx event_ms TYPE minmax GRANULARITY 4/,
      `${name} should define event_ms_idx minmax skipping index`,
    )
  }

  assert.equal(
    normalizeKey(tables.get('analytics_events').sortingKey),
    'site_id,event_date,event_ms,event_id',
  )
  assert.equal(
    normalizeKey(tables.get('analytics_requests').sortingKey),
    'site_id,event_date,event_ms,event_id',
  )
  assert.equal(
    normalizeKey(tables.get('replay_chunks').sortingKey),
    'site_id,event_date,page_id,seq',
  )
  assert.equal(
    normalizeKey(tables.get('page_signals').sortingKey),
    'site_id,event_date,kind,page_id,event_id',
  )
})

test('migrateClickHouse rebuilds unpartitioned tables atomically and skips up-to-date tables', async () => {
  const ddl = await readFile(
    new URL('../db/clickhouse-legacy.sql', import.meta.url),
    'utf8',
  )
  const executed = []
  const metadata = {
    analytics_events: {
      partition_key: '',
      sorting_key: 'site_id, event_id',
    },
    analytics_requests: {
      partition_key: '',
      sorting_key: 'site_id, request_id',
    },
    replay_chunks: {
      partition_key: 'toYYYYMM(local_date)',
      sorting_key: 'site_id, page_id, seq',
    },
    page_signals: {
      partition_key: 'toYYYYMM(event_date)',
      sorting_key: 'site_id, event_date, kind, page_id, event_id',
    },
  }
  const cols = {
    analytics_events: ['site_id', 'event_id', 'received_ms', 'local_date'],
    analytics_events__migrate: ['site_id', 'event_id', 'event_ms', 'local_date'],
    analytics_requests: ['site_id', 'request_id', 'requested_ms'],
    analytics_requests__migrate: ['site_id', 'event_id', 'event_ms'],
    replay_chunks: ['site_id', 'page_id', 'received_ms'],
    replay_chunks__migrate: ['site_id', 'page_id', 'event_ms'],
  }
  const rebuilt = await migrateClickHouse(ddl, {
    async execute(stmt) {
      executed.push(stmt)
    },
    async query(stmt, params = {}) {
      if (stmt.includes('FROM system.tables'))
        return metadata[params.table] ? [metadata[params.table]] : []
      if (stmt.includes('FROM system.columns'))
        return (cols[params.table] ?? []).map((name) => ({ name }))
      if (stmt.includes('SELECT count() AS n')) return [{ n: 42 }]
      return []
    },
  })

  assert.deepEqual(rebuilt, [
    { table: 'analytics_events', rows: 42 },
    { table: 'analytics_requests', rows: 42 },
    { table: 'replay_chunks', rows: 42 },
  ])
  assert.ok(
    executed.some((s) => s.startsWith('CREATE TABLE analytics_events__migrate')),
  )
  for (const { table } of rebuilt) {
    const target = table + '__migrate'
    const copy = executed.find((s) => s.startsWith('INSERT INTO ' + target))
    assert.ok(copy.includes(`(${cols[target].join(', ')})`))
    assert.ok(copy.includes(`SELECT ${cols[table].join(', ')} FROM ${table} FINAL`))
    assert.ok(executed.includes(`EXCHANGE TABLES ${table} AND ${target}`))
  }
  assert.ok(
    !executed.some((s) =>
      s.startsWith('CREATE TABLE page_signals__migrate'),
    ),
  )
})

test('migrateClickHouse aborts swap if copied row count does not match', async () => {
  const ddl = await readFile(
    new URL('../db/clickhouse-legacy.sql', import.meta.url),
    'utf8',
  )
  const executed = []
  await assert.rejects(
    () =>
      migrateClickHouse(ddl, {
        async execute(stmt) {
          executed.push(stmt)
        },
        async query(stmt, params = {}) {
          if (stmt.includes('FROM system.tables'))
            return params.table === 'analytics_events'
              ? [{ partition_key: '', sorting_key: 'site_id, event_id' }]
              : []
          if (stmt.includes('FROM system.columns'))
            return [{ name: 'site_id' }, { name: 'event_id' }]
          if (stmt.includes('FROM analytics_events__migrate')) return [{ n: 9 }]
          if (stmt.includes('FROM analytics_events')) return [{ n: 10 }]
          return []
        },
      }),
    /迁移行数不一致/,
  )
  assert.ok(!executed.some((s) => s.startsWith('EXCHANGE TABLES')))
  assert.ok(
    executed.includes('DROP TABLE IF EXISTS analytics_events__migrate SYNC'),
  )
})

test('collect-protocol enforces unified event_id/event_ms across events, signals, bots, and replays', async (t) => {
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (
        name.startsWith('.') &&
        !/\.(mjs|ts|js)$/.test(name) &&
        ctx.parentURL.includes('/src/')
      )
        return next(name + '.ts', ctx)
      return next(name, ctx)
    },
  })
  t.after(() => hooks.deregister())
  const {
    eventsEnvelopeSchema,
    botsEnvelopeSchema,
    replayChunkSchema,
  } = await import('../src/lib/collect-protocol.ts')

  const site = randomUUID()
  const page_id = randomUUID()
  const now = Date.now()

  assert.ok(
    eventsEnvelopeSchema.safeParse({
      site,
      host: 'example.test',
      sdk_version: '2.0.0',
      events: [
        {
          event_id: page_id,
          page_id,
          path: '/pricing',
          type: 'pageview',
          event_ms: now,
        },
        {
          event_id: randomUUID(),
          page_id,
          path: '/pricing',
          type: 'signal',
          event_ms: now + 100,
          signal: { kind: 'scroll', y: 80 },
        },
      ],
    }).success,
  )

  assert.ok(
    botsEnvelopeSchema.safeParse({
      requests: [
        {
          event_id: randomUUID(),
          event_ms: now,
          host: 'example.test',
          path: '/docs',
          status: 200,
          agent: 'ClaudeBot',
          platform: 'Anthropic',
          purpose: '训练抓取',
          verification: 'declared',
        },
      ],
    }).success,
  )
  // Legacy request_id/requested_ms are rejected cleanly with no legacy baggage.
  assert.equal(
    botsEnvelopeSchema.safeParse({
      requests: [
        {
          request_id: randomUUID(),
          requested_ms: now,
          host: 'example.test',
          path: '/docs',
          status: 200,
          agent: 'ClaudeBot',
          platform: 'Anthropic',
          purpose: '训练抓取',
          verification: 'declared',
        },
      ],
    }).success,
    false,
  )

  assert.ok(
    replayChunkSchema.safeParse({
      site,
      host: 'example.test',
      page_id,
      grant: 'grant-token',
      path: '/pricing',
      seq: 0,
      event_ms: now,
      started_ms: now - 1000,
      ended_ms: now,
      viewport_width: 1280,
      viewport_height: 720,
      events: [{ type: 2, timestamp: now - 1000, data: {} }],
    }).success,
  )
})

test('scope binds exact UTC event_date bounds and includes them in PREWHERE', async (t) => {
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (
        name.startsWith('.') &&
        !/\.(mjs|ts|js)$/.test(name) &&
        ctx.parentURL.includes('/src/')
      )
        return next(name + '.ts', ctx)
      return next(name, ctx)
    },
  })
  t.after(() => hooks.deregister())
  const { dateBounds, scope } = await import(
    '../src/server/analytics/scope.server.ts'
  )
  const { reportWindows } = await import('../src/server/ranges.server.ts')

  assert.deepEqual(
    dateBounds(
      Date.parse('2026-01-01T00:00:00.000Z'),
      Date.parse('2026-01-02T00:00:00.000Z'),
    ),
    { startDate: '2026-01-01', endDate: '2026-01-01' },
  )

  const { current } = reportWindows(
    {
      siteId: '00000000-0000-0000-0000-000000000001',
      period: 'custom',
      from: '2026-02-01',
      to: '2026-02-01',
      metric: 'uv',
    },
    'Asia/Shanghai',
  )
  const s = scope(
    {
      siteId: '00000000-0000-0000-0000-000000000001',
      period: 'custom',
      from: '2026-02-01',
      to: '2026-02-01',
      metric: 'uv',
    },
    'Asia/Shanghai',
    [],
    current,
  )
  assert.equal(s.params.startDate, '2026-01-31')
  assert.equal(s.params.endDate, '2026-02-01')
  assert.match(
    s.cte,
    /PREWHERE site_id=\{site:UUID\}\s+AND event_date>=\{startDate:Date\} AND event_date<=\{endDate:Date\}\s+AND event_ms>=\{start:Int64\} AND event_ms<\{end:Int64\}/,
  )
})
