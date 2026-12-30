import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(name, ctx, next) {
    if (
      name.startsWith('.') &&
      !/\.(mjs|ts|js|json)$/.test(name) &&
      ctx.parentURL.includes('/src/')
    )
      return next(name + '.ts', ctx)
    return next(name, ctx)
  },
})

process.env.INTEGRATION_KEY = randomBytes(32).toString('hex')
process.env.GOOGLE_CLIENT_ID = 'test'
process.env.GOOGLE_CLIENT_SECRET = 'test'
process.env.GOOGLE_REDIRECT_URI = 'http://localhost'
const integration = process.env.TEST_ANALYTICS === '1'
if (integration)
  await import('../scripts/database.mjs') // Load .env before checking for the optional query user.
else process.env.PGHOST = 'localhost'
const siteId = randomUUID()
const host = siteId + '.example.org'
const dates = { period: 'custom', from: '2025-03-09', to: '2025-03-09' }
const reversedDates = { ...dates, from: '2025-03-10' }

// Match test requests to the file routes so their handlers supply queryApi's arguments.
const routes = [
  ['stats', await import('../src/routes/api.v1.stats.ts')],
  ['sql', await import('../src/routes/api.v1.sql.ts')],
  ['diagnostics', await import('../src/routes/api.v1.diagnostics.ts')],
  ['schema', await import('../src/routes/api.v1.schema.index.ts')],
  ['schema/:table', await import('../src/routes/api.v1.schema.$table.ts')],
  ['connections', await import('../src/routes/api.v1.connections.index.ts')],
  [
    'connections/:provider/:action',
    await import('../src/routes/api.v1.connections.$provider.$action.ts'),
  ],
].map(([path, { Route }]) => ({
  pattern: new URLPattern({ pathname: '/api/v1/' + path }),
  handlers: Route.options.server.handlers,
}))

function dispatch(request) {
  for (const { pattern, handlers } of routes) {
    const match = pattern.exec(request.url)
    if (match)
      return handlers[request.method]({
        request,
        params: match.pathname.groups,
      })
  }
  throw Error('Unexpected route: ' + request.url)
}

async function setup(t) {
  const { sql } = await import('../scripts/database.mjs')
  const { issueToken } = await import('../src/server/tokens.server.ts')
  await sql`INSERT INTO sites(id,host,timezone) VALUES(${siteId},${host},'America/Los_Angeles')`
  t.after(async () => {
    await sql`DELETE FROM stats_tokens WHERE name=${host}`
    await sql`DELETE FROM sites WHERE id=${siteId}`
  })
  const read = await issueToken(null, host, undefined, 'read')
  const single = await issueToken(siteId, host)
  const manage = await issueToken(null, host, undefined, 'manage')
  async function call(path, body, token = read) {
    const req = new Request('http://localhost/api/v1/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    })
    const response = await dispatch(req)
    return { status: response.status, ...(await response.json()) }
  }
  return { sql, call, single, manage, read }
}
// Use a separate listener so this suite and the existing CLI tests
// don't exhaust the same per-IP request budget.
async function pythonClient(t, token) {
  const { createServer } = await import('node:http')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { mkdtempSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'query-cli-'))
  const server = createServer(async (req, res) => {
    const request = new Request('http://localhost' + req.url, {
      method: req.method,
      body: req.method === 'POST' ? req : undefined,
      duplex: 'half',
      headers: req.headers,
    })
    const result = await dispatch(request)
    res.writeHead(result.status)
    res.end(await result.text())
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const env = {
    ...process.env,
    HOME: home,
    KOGNAL_URL: 'http://127.0.0.1:' + server.address().port,
    KOGNAL_TOKEN: token,
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONPATH: 'skills/kognal/scripts',
  }
  const py = async (args, input) => {
    const result = promisify(execFile)('python3', args, { env })
    result.child.stdin.end(input)
    return JSON.parse((await result).stdout)
  }
  const cli = (...args) => py(['skills/kognal/scripts/kognal.py', ...args])
  return { py, cli, home }
}
test.after(async () => {
  if (integration) await (await import('../scripts/database.mjs')).sql.end()
})

test(
  'SQL route distinguishes format() aliases from subquery output clauses',
  { skip: !integration || !process.env.CLICKHOUSE_QUERY_PASSWORD },
  async (t) => {
    const { call } = await setup(t)
    for (const format of ['JSON', 'JSONCompact', 'CSV']) {
      const result = await call('sql', {
        sql: 'SELECT * FROM (SELECT 1 AS x) FORMAT ' + format,
      })
      assert.equal(result.status, 400, format)
      assert.equal(result.code, 'INVALID_SQL', format)
    }
    const result = await call('sql', { sql: "SELECT format('{}', 1) label" })
    assert.deepEqual(result.rows, [{ label: '1' }])
  },
)

test(
  'SQL reports locally rejected ranges as Kognal errors',
  { skip: !integration },
  async (t) => {
    const { call } = await setup(t)
    for (const range of [reversedDates, { period: 'all' }]) {
      const result = await call('sql', { sql: 'SELECT 1', ...range })
      assert.equal(result.status, 400)
      assert.equal(result.code, 'INVALID_RANGE')
      assert.equal(result.source, 'kognal')
    }
  },
)

test(
  'read-only SQL binds local DST boundaries, keeps literals and reports truncation',
  { skip: !integration || !process.env.CLICKHOUSE_QUERY_PASSWORD },
  async (t) => {
    const { call, single, manage } = await setup(t)
    const run = (sql) => call('sql', { siteId, ...dates, sql })
    const result = await run(
      "SELECT {host:String} AS host, {start:DateTime64(3, 'UTC')} AS start, {end_ms:Int64}-{start_ms:Int64} AS ms, '; FORMAT' AS s; -- comment",
    )
    assert.equal(result.status, 200, JSON.stringify(result))
    assert.equal(result.rows[0].host, host)
    assert.equal(result.rows[0].ms, 82800000)
    assert.equal(result.rows[0].start, '2025-03-09 08:00:00.000')
    assert.equal(
      (await run("SELECT toUInt64('18446744073709551615') AS id")).rows[0].id,
      '18446744073709551615',
    )
    assert.equal(result.meta.params.endDate, '2025-03-10')
    assert.equal(
      (await run("SELECT repeat('a',100000) AS large FROM numbers(175)")).code,
      'RESPONSE_TOO_LARGE',
    )
    assert.ok(
      (await call('sql', { sql: 'SHOW TABLES' })).rows.some(
        (row) => row.name === 'events',
      ),
    )
    assert.equal(
      (
        await call('sql', {
          sql: 'SELECT site_id FROM pageviews GROUP BY site_id LIMIT 1',
        })
      ).status,
      200,
    )
    assert.equal((await run('SELECT 1 WHERE 0')).meta.rowCount, 0)
    assert.equal(
      (await run('SELECT number FROM numbers(10002)')).meta.truncated,
      true,
    )
    for (const sql of [
      'SELECT 1; SELECT 2',
      'SELECT 1 FORMAT JSON',
      'CREATE TABLE query_forbidden (id UInt8) ENGINE=Memory',
      'SELECT unknown_column FROM pageviews',
      "SELECT * FROM file('test.csv', CSV)",
    ])
      assert.ok((await run(sql)).status >= 400, sql)
    const schema = await call('schema/page_signals', undefined, manage)
    assert.match(schema.ttl, /event_date/)
    assert.ok(
      schema.columns.some(
        (c) => c.name === 'event_date' && c.default_kind === 'MATERIALIZED',
      ),
    )
    assert.match(schema.columns.find((c) => c.name === 'inp_target').comment, /INP/)
    const info = await call('schema')
    assert.match(info.hint, /schema <table>/)
    assert.ok(info.tables.some((row) => row.name === 'events'))
    assert.ok(info.tables.some((row) => row.name === 'page_vitals_latest'))
    const viewSchema = await call('schema/page_vitals_latest', undefined, manage)
    assert.match(viewSchema.columns.find((c) => c.name === 'inp_target').comment, /INP/)
    assert.match(viewSchema.columns.find((c) => c.name === 'vital_inp').comment, /NULL/)
    assert.equal((await run('SELECT vital_inp FROM page_vitals_latest LIMIT 1')).status, 200)
    assert.equal((await call('schema', undefined, single)).status, 403)
    assert.equal(
      (await call('sql', { sql: 'SHOW TABLES' }, single)).status,
      403,
    )
    assert.equal(
      (await call('diagnostics?siteId=' + randomUUID(), undefined, single))
        .status,
      403,
    )
    assert.equal(
      (await call('diagnostics?siteId=' + siteId, undefined, single)).adsense,
      false,
    )
  },
)

test(
  'native connections apply site filters, preserve provider errors and only cache access tokens',
  { skip: !integration },
  async (t) => {
    const { call, sql, single, read } = await setup(t)
    const { seal } = await import('../src/server/credentials.server.ts')
    const send = (path, fields = {}) =>
      call('connections/' + path, { siteId, ...fields })
    const get = (path) => call('connections/' + path + '?siteId=' + siteId)
    assert.equal(
      (await send('gsc/query', { params: {} })).code,
      'NOT_CONNECTED',
    )
    for (const [provider, resource] of [
      ['google', 'sc-domain:example.org'],
      ['adsense', 'accounts/pub-42/sites/1'],
      ['cloudflare', 'zone1'],
    ]) {
      const id = randomUUID()
      await sql`INSERT INTO integration_accounts(id,provider,name,token,resources)
      VALUES(${id},${provider},${host},${seal(provider + ':' + id, 'refresh')},${sql.json([{ key: resource, timezone: 'UTC', host }])})`
      await sql`INSERT INTO integration_connections(site_id,provider,account_id,resource) VALUES(${siteId},${provider},${id},${resource})`
    }
    t.after(() => sql`DELETE FROM integration_accounts WHERE name=${host}`)
    assert.equal(
      (await call('connections/gsc/query', { siteId }, single)).status,
      403,
    )
    const key = process.env.INTEGRATION_KEY
    try {
      delete process.env.INTEGRATION_KEY
      const disabled = await call('connections?siteId=' + siteId)
      assert.ok(
        disabled.connections.every((c) => c.connected && !c.actions.length),
      )
      assert.equal(
        (await send('cf/graphql', { query: '{viewer{__typename}}' })).code,
        'NOT_CONFIGURED',
      )
    } finally {
      process.env.INTEGRATION_KEY = key
    }
    const list = await call('connections?siteId=' + siteId, undefined, single)
    assert.ok(list.connections.every((c) => c.connected && !c.actions.length))
    assert.equal((await call('diagnostics?siteId=' + siteId)).adsense, true)
    const { cli, home } = await pythonClient(t, read)
    let refresh = 0,
      body,
      url,
      reply = {}
    t.mock.method(globalThis, 'fetch', async (target, init) => {
      url = new URL(target)
      if (url.hostname === 'oauth2.googleapis.com') {
        refresh++
        return Response.json({ access_token: 'test', expires_in: 3600 })
      }
      body = init.body && JSON.parse(init.body)
      return Response.json(reply, { status: reply.error?.code ?? 200 })
    })
    const params = {
      startRow: 500,
      dimensionFilterGroups: [
        { filters: [{ dimension: 'device', expression: 'MOBILE' }] },
      ],
    }
    reply = {
      rows: [{ clicks: 0 }],
      metadata: { first_incomplete_date: '2026-01-01' },
    }
    const result = await send('gsc/query', { params })
    assert.deepEqual(result.data, reply)
    assert.deepEqual(
      (
        await cli(
          'connection',
          'gsc',
          'query',
          '--site',
          siteId,
          '--json',
          JSON.stringify(params),
        )
      ).data,
      result.data,
    )
    assert.equal(body.startRow, 500)
    assert.equal(body.aggregationType, 'byPage')
    assert.equal(body.dimensionFilterGroups[0].filters[0].dimension, 'device')
    assert.match(
      body.dimensionFilterGroups.at(-1).filters.at(-1).expression,
      /example\\.org/,
    )
    await send('gsc/query', { scope: 'property', params })
    assert.deepEqual(body, params)
    await send('gsc/inspect', {
      params: { inspectionUrl: 'https://' + host + '/' },
    })
    assert.equal(url.hostname, 'searchconsole.googleapis.com')
    assert.equal(body.siteUrl, 'sc-domain:example.org')
    await get('gsc/sitemaps')
    assert.match(url.pathname, /\/sitemaps$/)
    reply = { error: { code: 400, message: 'unknown dimension' } }
    assert.equal(
      (await send('gsc/query', { params })).error,
      'unknown dimension',
    )
    assert.equal(refresh, 1)
    reply = { error: { code: 401, message: 'expired' } }
    assert.equal((await send('gsc/query', { params })).code, 'AUTH_EXPIRED')
    reply = {
      headers: [{ name: 'ESTIMATED_EARNINGS', currencyCode: 'EUR' }],
      rows: [],
      totalMatchedRows: '2',
    }
    const ads = await send('adsense/report', {
      params: {
        startDate: '2025-03-09',
        endDate: '2025-03-09',
        metrics: ['PAGE_VIEWS'],
        filters: ['COUNTRY_CODE==US'],
      },
    })
    assert.deepEqual(url.searchParams.getAll('filters'), [
      'COUNTRY_CODE==US',
      'DOMAIN_CODE==' + host,
    ])
    assert.equal(url.searchParams.get('startDate.month'), '3')
    assert.equal(ads.meta.truncated, true)
    assert.equal((await get('adsense/metadata')).data.currency, 'EUR')
    reply = { data: { viewer: { zones: [] } } }
    const invalid = await send('cf/graphql', {
      ...reversedDates,
      query: '{viewer{__typename}}',
    })
    assert.equal(invalid.status, 400)
    assert.equal(invalid.code, 'INVALID_RANGE')
    assert.equal(invalid.source, 'kognal')
    await send('cf/graphql', {
      ...dates,
      query: 'query Traffic {viewer {__typename}}',
      variables: { zoneTag: 'bad', hosts: [] },
    })
    assert.deepEqual(body.variables, {
      zoneTag: 'zone1',
      hosts: [host],
      start: '2025-03-09T08:00:00Z',
      end: '2025-03-10T07:00:00Z',
    })
    const { writeFileSync, readFileSync } = await import('node:fs')
    const file = home + '/query.graphql',
      variables = home + '/vars.json',
      output = home + '/result.json'
    writeFileSync(file, 'query Traffic {viewer {__typename}}')
    writeFileSync(variables, JSON.stringify({ start: '2025-03-09T08:00:00Z' }))
    reply = {
      data: { viewer: { zones: [{ rows: Array(10000).fill({ count: 5 }) }] } },
    }
    const saved = await cli(
      'connection',
      'cf',
      'graphql',
      '--site',
      siteId,
      '--file',
      file,
      '--variables',
      variables,
      '--output',
      output,
    )
    assert.deepEqual(saved, { output, rowCount: null, truncated: null })
    assert.equal(body.variables.start, '2025-03-09T08:00:00Z')
    assert.equal(
      JSON.parse(readFileSync(output, 'utf8')).data.data.viewer.zones[0].rows
        .length,
      10000,
    )
    reply = { errors: [{ message: 'unknown field' }] }
    const cf = await get('cf/schema')
    assert.match(body.query, /maxDuration/)
    assert.equal(cf.source, 'cf')
    assert.deepEqual(cf.details, reply.errors)
  },
)

test(
  'CLI and Python query the same complete day as stats overview',
  {
    skip: !integration || !process.env.CLICKHOUSE_QUERY_PASSWORD,
  },
  async (t) => {
    const { read } = await setup(t)
    const { insert, execute } = await import('../scripts/clickhouse.mjs')
    const { writeFileSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { py, cli, home } = await pythonClient(t, read)
    t.after(async () => {
      await execute(
        'ALTER TABLE pageviews DELETE WHERE site_id={id:UUID} SETTINGS mutations_sync=1',
        { id: siteId },
      )
    })
    const visitor_id = randomUUID(),
      session_id = randomUUID()
    await insert(
      'pageviews',
      [0, 1, 2, 3].map((i) => ({
        site_id: siteId,
        page_id: randomUUID(),
        session_id: i < 2 ? session_id : randomUUID(),
        visitor_id,
        retain: 0,
        session_seq: i + 1,
        timestamp: '2025-03-09 10:00:0' + i + '.000',
        local_date: dates.from,
        bot_category: i === 3 ? 'known' : '',
      })),
    )
    const statement = `SELECT count() AS pv,uniqExact(visitor_id) AS uv, uniqExact(session_id) AS visits FROM pageviews
    WHERE site_id={site_id:UUID} AND event_date BETWEEN {start_date:Date} AND {end_date:Date}
    AND event_ms>={start_ms:Int64} AND event_ms<{end_ms:Int64} AND bot_category=''`
    const range = [
      '--site',
      siteId,
      '--from',
      dates.from,
      '--to',
      dates.to,
      '--period',
      'custom',
    ]
    const result = await cli('sql', statement, ...range)
    assert.deepEqual(result.rows, [{ pv: 3, uv: 1, visits: 2 }])
    const stats = (await cli('stats', 'overview', ...range)).current.totals
    for (const [key, value] of Object.entries(result.rows[0]))
      assert.equal(stats[key], value)
    const code =
      'from client import Kognal; import json,sys; print(json.dumps(Kognal(site="' +
      host +
      '").sql(sys.stdin.read(),**' +
      JSON.stringify(dates) +
      ')["rows"]))'
    assert.deepEqual(await py(['-c', code], statement), result.rows)
    const file = join(home, 'query.sql'),
      output = join(home, 'out.csv')
    writeFileSync(file, statement)
    const summary = await cli(
      'sql',
      '--file',
      file,
      ...range,
      '--format',
      'csv',
      '--output',
      output,
      '--timeout',
      '5',
    )
    assert.deepEqual(summary, { output, rowCount: 1, truncated: false })
    assert.match(readFileSync(output, 'utf8'), /pv,uv,visits\r?\n3,1,2/)
    await cli(
      'sql',
      "SELECT '=1' AS `@label`, -4 AS delta",
      ...range,
      '--format',
      'csv',
      '--output',
      output,
    )
    assert.match(readFileSync(output, 'utf8'), /'@label,delta\r?\n'=1,-4/)
    const stdin = await py(
      ['skills/kognal/scripts/kognal.py', 'sql', ...range, '--output', output],
      statement,
    )
    assert.equal(stdin.rows, undefined)
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')).rows, result.rows)
    assert.equal((await cli('schema', 'pageviews')).engine, 'MergeTree')
    assert.equal(
      (await cli('connection', 'list', '--site', siteId)).connections.length,
      3,
    )
    assert.equal((await cli('diagnostics', '--site', siteId)).pv, 0)
  },
)

test('SQL never uses collection credentials and binds dates in UTC without a site', async (t) => {
  const { runSQL, isAllowedReadOnlySql } =
    await import('../src/server/analytics/sql.server.ts')
  const password = process.env.CLICKHOUSE_QUERY_PASSWORD
  t.after(() => {
    if (password === undefined) delete process.env.CLICKHOUSE_QUERY_PASSWORD
    else process.env.CLICKHOUSE_QUERY_PASSWORD = password
  })
  delete process.env.CLICKHOUSE_QUERY_PASSWORD
  const sql = 'SELECT {timezone:String}'
  await assert.rejects(runSQL(undefined, { sql }), { code: 'SQL_DISABLED' })
  process.env.CLICKHOUSE_QUERY_PASSWORD = 'test-only'
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.match(init.headers['X-ClickHouse-User'], /^kognal_query_/)
    assert.equal(init.headers['X-ClickHouse-Key'], 'test-only')
    assert.equal(url.searchParams.get('readonly'), '1')
    assert.equal(url.searchParams.get('default_format'), 'JSON')
    assert.equal(url.searchParams.get('param_start_date'), '2025-03-09')
    assert.equal(url.searchParams.get('param_end_date'), '2025-03-09')
    assert.equal(init.body, sql)
    return Response.json({ meta: [], data: [], statistics: { elapsed: 0 } })
  })
  const result = await runSQL(undefined, { sql, ...dates })
  assert.equal(result.meta.params.timezone, 'UTC')
  assert.equal(result.meta.params.endMs - result.meta.params.startMs, 86400000)

  for (const valid of [
    "SELECT format('{}', 1) label",
    'SELECT path AS format FROM pageviews',
    'SELECT path format FROM pageviews',
    'SELECT format FROM pageviews',
    "SELECT format('{} {}', path, country) FROM pageviews",
    'SELECT path FROM pageviews ORDER BY format DESC',
    'SELECT a FROM format f',
    'SELECT a AS format SETTINGS max_threads = 1',
    "SELECT '; FORMAT JSON' AS s; -- FORMAT CSV",
  ])
    assert.equal(isAllowedReadOnlySql(valid), true, valid)

  for (const invalid of [
    'SELECT * FROM (SELECT 1) FORMAT JSON',
    'SELECT * FROM (SELECT (1) AS x) FORMAT CSV; -- output',
    'SELECT * FROM (SELECT 1) FORMAT JSONCompact SETTINGS max_threads = 1',
    'SELECT 1 FORMAT JSON',
    'SELECT 1 FORMAT TabSeparated;',
    'SELECT 1 FORMAT JSON SETTINGS max_threads = 1',
    'SELECT 1; SELECT 2',
    'CREATE TABLE x (id UInt8) ENGINE=Memory',
  ])
    assert.equal(isAllowedReadOnlySql(invalid), false, invalid)
})

test('connection formatting, GSC inspect alias hosts, range errors and early auth errors', async () => {
  const { formatConnections } =
    await import('../src/server/query-connections.server.ts')
  const { validateInspectUrl } =
    await import('../src/server/query/gsc.server.ts')
  const { queryWindow } = await import('../src/server/query-common.server.ts')

  const site = { id: siteId, host: 'example.com', timezone: 'UTC' }
  const manualCf = formatConnections(
    site,
    [{ provider: 'cloudflare', resource: 'zone-raw-id', host: null }],
    false,
  )
  const cf = manualCf.connections.find((c) => c.provider === 'cf')
  assert.equal(cf.connected, true)
  assert.equal(cf.resource, 'example.com')
  assert.deepEqual(cf.actions, ['graphql', 'schema'])

  const singleCf = formatConnections(
    site,
    [{ provider: 'cloudflare', resource: 'zone-raw-id', host: null }],
    true,
  ).connections.find((c) => c.provider === 'cf')
  assert.equal(singleCf.resource, undefined)
  assert.deepEqual(singleCf.actions, [])

  const gscSite = {
    host: 'example.com',
    options: { site: { hosts: ['www.example.com'] } },
  }
  assert.equal(
    validateInspectUrl(gscSite, 'https://www.example.com/docs', 'site'),
    'https://www.example.com/docs',
  )
  assert.throws(
    () => validateInspectUrl(gscSite, 'https://other.example.org/', 'site'),
    { code: 'INVALID_HOST' },
  )
  assert.equal(
    validateInspectUrl(gscSite, 'https://other.example.org/', 'property'),
    'https://other.example.org/',
  )

  const range = await queryWindow(undefined, { from: dates.from, to: dates.to })
  assert.equal(range.start.toPlainDate().toString(), dates.from)
  await assert.rejects(queryWindow(undefined, { ...dates, period: '7d' }), {
    code: 'INVALID_RANGE',
  })
  await assert.rejects(queryWindow(undefined, reversedDates), {
    code: 'INVALID_RANGE',
    source: 'kognal',
  })

  const unauth = await dispatch(
    new Request('http://localhost/api/v1/sql', { method: 'POST' }),
  )
  assert.equal(unauth.status, 401)
  const body = await unauth.json()
  assert.equal(body.source, 'kognal')
  assert.equal(body.code, 'UNAUTHORIZED')
  assert.ok(body.error)
})

test('CLI supports --no-site cross-site SQL with default_site and --timeout on management commands', async (t) => {
  const { createServer } = await import('node:http')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } =
    await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const home = mkdtempSync(join(tmpdir(), 'query-cli-unit-'))
  const seen = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString()
    seen.push({
      method: req.method,
      url: req.url,
      body: raw ? JSON.parse(raw) : null,
    })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    if (req.url === '/api/v1/sql') {
      res.end(
        JSON.stringify({
          columns: [{ name: 'name', type: 'String' }],
          rows: [{ name: 'pageviews' }],
          meta: { rowCount: 1, truncated: false },
        }),
      )
    } else if (req.url === '/api/v1/stats' || req.url === '/api/v1/sites') {
      res.end(JSON.stringify({ sites: [{ id: siteId, host: 'example.com' }] }))
    } else if (req.url?.endsWith('/events')) {
      res.end(JSON.stringify({ events: [] }))
    } else {
      res.end(JSON.stringify({ items: [] }))
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
  })
  const configDir = join(home, '.config', 'kognal')
  mkdirSync(configDir, { recursive: true })
  writeFileSync(
    join(configDir, 'config.json'),
    JSON.stringify({
      url: 'http://127.0.0.1:' + server.address().port,
      token: 'kg_' + '0'.repeat(64),
      default_site: 'deleted.example.com',
    }),
  )
  const env = {
    ...process.env,
    HOME: home,
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONPATH: 'skills/kognal/scripts',
  }
  delete env.KOGNAL_URL
  delete env.KOGNAL_TOKEN
  const runPy = async (args) =>
    JSON.parse((await promisify(execFile)('python3', args, { env })).stdout)

  await runPy([
    'skills/kognal/scripts/kognal.py',
    'sql',
    '--no-site',
    'SHOW TABLES',
  ])
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, '/api/v1/sql')
  assert.equal(seen[0].body.siteId, undefined)

  const stats = ['skills/kognal/scripts/kognal.py', 'stats', 'adsense', '--site', siteId]
  await runPy([...stats, '--from', dates.from, '--to', dates.to])
  assert.equal(seen.at(-1).body.period, 'custom')
  await assert.rejects(runPy([...stats, '--from', dates.from]), /--from.*--to/)
  await assert.rejects(runPy([...stats, '--tab', 'unknown']), /trend.*traffic/)

  seen.length = 0
  await runPy([
    '-c',
    'from client import Kognal; import json; k = Kognal("deleted.example.com"); print(json.dumps([Kognal(site=False).sql("SHOW TABLES"), k.sql("SHOW TABLES", site=None)]))',
  ])
  assert.equal(seen.length, 2)
  assert.ok(
    seen.every((r) => r.url === '/api/v1/sql' && r.body.siteId === undefined),
  )

  await runPy([
    'skills/kognal/scripts/kognal.py',
    'sites',
    'list',
    '--timeout',
    '5',
  ])
  await runPy([
    'skills/kognal/scripts/kognal.py',
    'events',
    'list',
    '--site',
    siteId,
    '--timeout',
    '5',
  ])
  await runPy([
    'skills/kognal/scripts/kognal.py',
    'goals',
    'list',
    '--site',
    siteId,
    '--timeout',
    '5',
  ])
})

test('stats infers custom dates and rejects ignored date parameters', { skip: !integration }, async (t) => {
  const { call, read } = await setup(t)
  const { cli } = await pythonClient(t, read)
  const range = { from: '2025-03-08', to: '2025-03-10' }
  const stats = (options) => call('stats', { siteId, report: 'overview', ...options })
  for (const report of ['overview', 'adsense']) {
    const result = await stats({ report, ...range })
    assert.equal(result.status, 200)
    assert.equal(result.current.from, range.from)
    assert.equal(result.current.to, range.to)
  }
  const compared = await cli('stats', 'overview', '--site', siteId,
    '--from', range.from, '--to', range.to, '--compare-from', '2025-02-01', '--compare-to', '2025-02-03')
  assert.equal(compared.current.from, range.from)
  assert.equal(compared.comparison.to, '2025-02-03')
  assert.equal((await stats({ period: 'month', from: range.from })).current.from, '2025-03-01')
  for (const options of [
    { from: range.from }, { to: range.to }, { ...range, period: '7d' },
    { compareFrom: range.from }, { compare: 'previous', compareTo: range.to },
  ]) assert.equal((await stats(options)).status, 400)
  assert.match((await stats({ report: 'search', tab: 'overview' })).error, /search.*不支持 tab/)
  assert.match((await stats({ report: 'adsense', tab: 'overview' })).error, /trend.*traffic/)
  await assert.rejects(cli('stats', 'search', '--tab', 'overview'), /search.*不支持 --tab/)
})

test('Vitals view and performance agree on latest whole snapshots and clean historical parts', { skip: !integration }, async (t) => {
  const { call } = await setup(t)
  const { insert, execute, query } = await import('../scripts/clickhouse.mjs')
  const { dateTime } = await import('../scripts/wide.mjs')
  const pageId = randomUUID()
  const crossDayPage = randomUUID()
  const now = Date.now()
  const base = {
    site_id: siteId, kind: 'vitals', timestamp: dateTime(now),
    page_time: dateTime(now - 10000), page_id: pageId, path: '/inp',
    user_id: 'signed-in', country: 'US',
    vital_seq: 2, vital_inp: 240, inp_parts: [30, 40, 1000000], inp_target: 'button',
  }
  t.after(() => execute('ALTER TABLE page_signals DELETE WHERE site_id={site:UUID}', { site: siteId }))
  await insert('page_signals', [
    { ...base, event_id: randomUUID(), vital_seq: 1, user_id: '', country: 'GB', vital_lcp: 3000, vital_inp: 500 },
    { ...base, event_id: randomUUID() },
    { ...base, event_id: randomUUID(), page_id: randomUUID(), inp_parts: [30, 40, 170] },
    {
      ...base, event_id: randomUUID(), page_id: crossDayPage, path: '/cross-day',
      page_time: dateTime(now - 30 * 3600000), vital_seq: 1, vital_inp: 600, inp_parts: [],
    },
    {
      ...base, event_id: randomUUID(), page_id: crossDayPage, path: '/cross-day',
      page_time: dateTime(now - 10000), vital_seq: 2, vital_inp: 180, inp_parts: [20, 40, 120],
    },
  ])
  const rows = await query(
    'SELECT user_id, country, vital_lcp, vital_inp, inp_parts, inp_target FROM page_vitals_latest WHERE site_id={site:UUID} AND page_id={page:UUID}',
    { site: siteId, page: pageId },
  )
  assert.deepEqual(rows, [{
    user_id: 'signed-in', country: 'US',
    vital_lcp: null, vital_inp: 240, inp_parts: [], inp_target: 'button',
  }])
  const stats = await call('stats', { siteId, report: 'performance', period: '24h', filters: { path: '/inp' } })
  assert.equal(stats.status, 200)
  const [inp] = stats.current.summary
  assert.equal(inp.samples, 2)
  assert.equal(inp.p75, 240)
  assert.deepEqual(inp.parts, [30, 40, 170])
  const cross = await call('stats', { siteId, report: 'performance', period: '7d', filters: { path: '/cross-day' } })
  assert.equal(cross.status, 200)
  const [crossInp] = cross.current.summary
  assert.equal(crossInp.samples, 1)
  assert.equal(crossInp.p75, 180)
  assert.deepEqual(crossInp.parts, [20, 40, 120])
})
