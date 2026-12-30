import { importRows } from '../scripts/wide.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'
import { Temporal } from '@js-temporal/polyfill'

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
if (!process.env.TEST_ANALYTICS) process.env.PGHOST = 'localhost'
const { cloudTraffic, clearCloudflareCache } = await import(
  '../src/server/cloudflare.server.ts'
)
const { matchSiteUrl, fetchSearch, searchHours } = await import('../src/server/search-report.server.ts')
const { statsInput, statsReports } = await import('../src/model.ts')
const { seal } = await import('../src/server/credentials.server.ts')
const { authorize, selectProperty } =
  await import('../src/server/search-access.server.ts')

test('anomalies require history and isolate a complete traffic loss', async () => {
  const { detectAnomalies } = await import('../src/server/anomalies.server.ts')
  const normal = {
    pv: 120, visits: 100, converted: 12, missing: 3, errors: 5,
    sources: new Map([['Google', 90], ['Direct', 30]]),
  }
  const history = [normal, normal]
  const outage = { ...normal, pv: 0, visits: 0, sources: new Map() }
  assert.equal(detectAnomalies(outage, [normal], 50).size, 0)
  assert.equal(detectAnomalies(outage, history, 150).size, 0)
  assert.equal(detectAnomalies(normal, history, 50).size, 0)
  assert.deepEqual([...detectAnomalies(outage, history, 50).keys()], ['anomaly:offline'])
  const spike = detectAnomalies({
    ...normal, pv: 240, converted: 6, missing: 10, errors: 10,
    sources: new Map([['Direct', 240]]),
  }, history, 50)
  assert.deepEqual([...spike.keys()].sort(), [
    'anomaly:conversion', 'anomaly:errors', 'anomaly:missing',
    'anomaly:source', 'anomaly:traffic',
  ])
})

test('dashboard messages follow the selected language and preserve historical alerts', async () => {
  const { createI18n } = await import('../src/i18n/index.ts')
  const { alertText, formatRange } = await import('../src/i18n/format.ts')
  const en = createI18n('en')
  const zh = createI18n('zh-CN')
  const alert = JSON.stringify({ period: '11:30–12:30', baseline: 80 })
  assert.match(alertText(en, 'anomaly:offline', alert), /No valid pageviews, usually 80/)
  assert.match(alertText(zh, 'anomaly:offline', alert), /同期平均 80/)
  assert.equal(alertText(en, 'bots', '历史记录'), '历史记录')
  assert.equal(formatRange(en, '2024-01-30 截至 10:15'), 'Jan 30, 2024 as of 10:15')
  assert.equal(formatRange(zh, '2024-01-30 截至 10:15'), '2024年1月30日 截至 10:15')
})

test('Cloudflare scopes requests, groups UA claims in local time and keeps errors separate', async (t) => {
  const siteId = randomUUID()
  const connection = {
    host: 'demo.test',
    zone: 'a'.repeat(32),
    token: seal('cf:' + siteId, 'mock'),
  }
  const start = Temporal.ZonedDateTime.from(
    '2026-03-08T00:00:00-08:00[America/Los_Angeles]',
  )
  const window = { start, end: start.add({ days: 2 }) }
  let fail = false
  let fetchCount = 0
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    fetchCount++
    assert.equal(headers.Authorization, 'Bearer mock')
    const { query } = JSON.parse(body)
    assert.match(query, /clientRequestHTTPHost:"demo.test"/)
    assert.match(query, /requestSource:"eyeball"/)
    assert.match(query, /datetime_geq:"2026-03-08T08:00:00Z"/)
    assert.match(query, /datetime_lt:"2026-03-10T07:00:00Z"/)
    if (fail) return Response.json({ errors: [{}] })
    const path = { clientRequestPath: '/blog' }
    const bot = {
      ...path,
      time: '2026-03-09T07:00:00Z',
      edgeResponseStatus: 200,
    }
    const zone = query.includes('bots:')
      ? {
          bots: [
            { dimensions: { ...bot, userAgent: 'GPTBot/1.0' }, count: 8 },
            { dimensions: { ...bot, userAgent: 'ClaudeBot' }, count: 12 },
          ],
        }
      : {
          missing: [{ count: 12 }],
          missingPaths: [{ dimensions: path, count: 3 }],
          failed: [],
          failedPaths: [],
        }
    return Response.json({ data: { viewer: { zones: [zone] } } })
  })
  const read = (local) =>
    cloudTraffic(
      connection,
      window,
      'day',
      2,
      { siteId, machine: { platform: 'OpenAI' } },
      local,
    )
  clearCloudflareCache()
  const traffic = await read()
  assert.deepEqual(traffic.counts, { declared: [0, 8], total: [0, 8] })
  // Second identical read hits the in-memory cache without re-fetching.
  const cachedTraffic = await read()
  assert.deepEqual(cachedTraffic.counts, { declared: [0, 8], total: [0, 8] })
  assert.equal(fetchCount, 1)
  const local = { machine: false, counts: { total: [1, 2] }, rankings: [] }
  const quality = await read(local)
  assert.deepEqual(quality.counts, local.counts)
  assert.equal(quality.websiteErrors['404'].total, 12)
  assert.equal(quality.websiteErrors['5xx'].total, 0)
  clearCloudflareCache()
  fail = true
  assert.equal((await read()).cloudflare, 'unavailable')
  assert.deepEqual((await read(local)).counts, local.counts)
})

test('Cloudflare panel scopes and merges intervals without mixing paths, status codes or agents', async (t) => {
  const { edgeLimits, edgeOverview, edgeDetails } =
    await import('../src/server/cloudflare-panel.server.ts')
  clearCloudflareCache()
  const cf = { token: 'sample', zone: 'demo', host: 'shop.example.org' }
  const start = Temporal.ZonedDateTime.from(
    '2026-03-08T00:00:00-08:00[America/Los_Angeles]',
  )
  const window = { start, end: start.add({ days: 1 }) }
  const calls = []
  const row = (count, dimensions) => ({
    count,
    dimensions,
    sum: { edgeResponseBytes: count * 10 },
  })
  const response = (zone) =>
    Response.json({ data: { viewer: { zones: [zone] } } })
  t.mock.method(globalThis, 'fetch', async (_url, { body, headers }) => {
    assert.equal(headers.Authorization, 'Bearer sample')
    const { query } = JSON.parse(body)
    calls.push(query)
    if (query.includes('settings{'))
      return response({
        settings: {
          httpRequestsAdaptiveGroups: {
            maxDuration: 43200,
            maxPageSize: 10000,
            notOlderThan: 0,
            availableFields: [
              'dimensions_userAgent',
              'dimensions_cacheStatus',
              'dimensions_securityAction',
            ],
          },
        },
      })
    assert.match(query, /clientRequestHTTPHost:"shop.example.org"/)
    assert.match(query, /requestSource:"eyeball"/)
    assert.match(query, /sum\{edgeResponseBytes\}/)
    if (query.includes('blocks:'))
      return response({
        blocks: [
          row(3, { securityAction: 'block' }),
          row(2, { securityAction: 'challenge' }),
        ],
      })
    const path = { clientRequestPath: '/blog' }
    const bots = [
      row(7, { ...path, userAgent: 'GPTBot/1.0', edgeResponseStatus: 301 }),
      row(1, { ...path, userAgent: 'GPTBot/2.0', edgeResponseStatus: 401 }),
      row(3, { ...path, userAgent: 'ClaudeBot', edgeResponseStatus: 200 }),
      row(5, { ...path, userAgent: 'Googlebot', edgeResponseStatus: 200 }),
    ]
    const cache = [
      row(80, { ...path, cacheStatus: 'hit' }),
      row(20, { ...path, cacheStatus: 'miss' }),
    ]
    if (query.includes('errors:')) {
      assert.match(
        query,
        /edgeResponseStatus_geq:400 edgeResponseStatus_lt:600/,
      )
      return response({
        errors: [
          row(4, { ...path, edgeResponseStatus: 403 }),
          row(1, { ...path, edgeResponseStatus: 503 }),
        ],
      })
    }
    if (query.includes('top:')) return response({ top: cache })
    if (query.includes('paths:')) return response({ paths: bots })
    return response({
      cache,
      bots,
      statuses: [
        row(95, { edgeResponseStatus: 200 }),
        row(4, { edgeResponseStatus: 403 }),
        row(1, { edgeResponseStatus: 503 }),
      ],
    })
  })
  const limits = await edgeLimits(cf)
  const result = await edgeOverview(cf, window, limits)
  assert.deepEqual(result.totals, {
    count: 200,
    bytes: 2000,
    client: 8,
    server: 2,
    errors: 10,
    hitRate: 0.8,
    hitBytes: 1600,
    ai: 22,
    other: 10,
    blocked: 6,
  })
  assert.deepEqual(result.bots[0], {
    label: 'GPTBot',
    platform: 'OpenAI',
    purpose: '训练抓取',
    count: 16,
    bytes: 160,
    success: 14,
    failed: 2,
  })
  assert.equal(result.cache[0].label, 'HIT')
  assert.equal(result.cache[0].count, 160)
  assert.equal(calls.length, 5)
  assert.match(
    calls[1],
    /datetime_geq:"2026-03-08T08:00:00Z" datetime_lt:"2026-03-08T20:00:00Z"/,
  )
  assert.match(
    calls.at(-1),
    /datetime_geq:"2026-03-08T20:00:00Z" datetime_lt:"2026-03-09T07:00:00Z"/,
  )
  await edgeOverview(cf, window, await edgeLimits(cf))
  assert.equal(calls.length, 5)
  const details = (tab, name) => edgeDetails(cf, window, limits, tab, name)
  const paths = await details('paths')
  assert.deepEqual(paths.items, [
    {
      label: '/blog',
      count: 22,
      bytes: 220,
      success: 20,
      agents: ['GPTBot', 'ClaudeBot'],
    },
  ])
  assert.equal((await details('paths', 'GPTBot')).items[0].count, 16)
  assert.doesNotMatch(calls.at(-1), /ClaudeBot/)
  await assert.rejects(details('paths', 'unlisted'))
  assert.deepEqual(
    (await details('errors')).items.map((r) => [r.status, r.count]),
    [
      [403, 8],
      [503, 2],
    ],
  )
  assert.deepEqual((await details('top')).items, [
    { label: '/blog', count: 200, hits: 160, bytes: 2000 },
  ])
  assert.equal(
    (await edgeDetails(cf, window, { ...limits, maxPageSize: 2 }, 'top'))
      .capped,
    true,
  )
})

test('Cloudflare details reuse the overview cutoff after a date change', async (t) => {
  const { windows } = await import('../src/server/storage.server.ts')
  const { edgeOverview, edgeDetails } =
    await import('../src/server/cloudflare-panel.server.ts')
  const cf = { token: 'snapshot', zone: 'demo', host: 'demo.test' }
  const limits = {
    maxDuration: 86400,
    maxPageSize: 10000,
    notOlderThan: 0,
    availableFields: [],
  }
  const at = Date.parse('2026-12-13T15:59:30Z')
  const query = { period: 'today', siteId: randomUUID() }
  const ranges = []
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    const { query } = JSON.parse(body)
    ranges.push(query.match(/datetime_geq:"[^"]+" datetime_lt:"[^"]+"/)[0])
    const key = query.includes('errors:') ? 'errors' : 'statuses'
    const row = {
      count: 10,
      dimensions: { edgeResponseStatus: 404, clientRequestPath: '/docs' },
      sum: { edgeResponseBytes: 1000 },
    }
    return Response.json({ data: { viewer: { zones: [{ [key]: [row] }] } } })
  })
  const snapshot = async () =>
    (await windows(query, 'Asia/Shanghai', at)).current
  const overview = await edgeOverview(cf, await snapshot(), limits)
  t.mock.method(Date, 'now', () => at + 60000)
  const details = await edgeDetails(cf, await snapshot(), limits, 'errors')
  assert.equal(ranges.length, 2)
  assert.equal(
    ranges[0],
    'datetime_geq:"2026-12-12T16:00:00Z" datetime_lt:"2026-12-13T15:59:30Z"',
  )
  assert.equal(ranges[1], ranges[0])
  assert.equal(details.items[0].count, overview.totals.errors)
})

test('Cloudflare returns empty buckets at local midnight without querying a zero-length interval', async (t) => {
  const { edgeOverview, edgeDetails } =
    await import('../src/server/cloudflare-panel.server.ts')
  const cf = { token: 'midnight', zone: 'demo', host: 'demo.test' }
  const start = Temporal.ZonedDateTime.from('2026-12-13T00:00[Asia/Shanghai]')
  const window = { start, end: start }
  const limits = {
    maxDuration: 86400,
    maxPageSize: 10000,
    notOlderThan: 0,
    availableFields: [
      'dimensions_userAgent',
      'dimensions_securityAction',
      'dimensions_cacheStatus',
    ],
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail())
  const { totals, bots, cache } = await edgeOverview(cf, window, limits)
  assert.equal(totals.count, 0)
  assert.equal(totals.blocked, 0)
  assert.deepEqual(bots, [])
  assert.deepEqual(cache, [])
  for (const tab of ['errors', 'paths', 'top'])
    assert.deepEqual(await edgeDetails(cf, window, limits, tab), {
      items: [],
      capped: false,
    })
  assert.equal(fetch.mock.callCount(), 0)
})

test('Cloudflare panel omits unavailable metrics and keeps errors independent of blocked requests', async (t) => {
  const { edgeOverview } =
    await import('../src/server/cloudflare-panel.server.ts')
  clearCloudflareCache()
  const cf = { token: 'restricted', zone: 'demo', host: 'docs.test' }
  const start = Temporal.ZonedDateTime.from('2026-01-01T00:00Z[UTC]')
  const window = { start, end: start.add({ hours: 1 }) }
  const limits = {
    maxDuration: 3600,
    maxPageSize: 10000,
    notOlderThan: 0,
    availableFields: ['dimensions_securityAction'],
  }
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const { query } = JSON.parse(body)
    assert.doesNotMatch(query, /cacheStatus|userAgent/)
    if (query.includes('securityAction')) return Response.json({ errors: [{}] })
    return Response.json({
      data: {
        viewer: {
          zones: [
            {
              statuses: [
                {
                  count: 4,
                  dimensions: { edgeResponseStatus: 403 },
                  sum: { edgeResponseBytes: 200 },
                },
              ],
            },
          ],
        },
      },
    })
  })
  const result = await edgeOverview(cf, window, limits)
  assert.equal(result.totals.blocked, undefined)
  assert.equal(result.totals.errors, 4)
  assert.equal(result.totals.ai, null)
  assert.equal(result.totals.hitRate, null)
  assert.equal(result.bots, null)
  assert.equal(result.cache, null)
  await assert.rejects(
    edgeOverview(cf, window, { ...limits, notOlderThan: 1 }),
    /retention/,
  )
})

test('Cloudflare multi-host filter, GSC matchSiteUrl, and extended Stats API reports', async (t) => {
  const siteId = randomUUID()
  const start = Temporal.ZonedDateTime.from(
    '2026-03-08T00:00:00Z[UTC]',
  )
  const window = { start, end: start.add({ days: 1 }) }
  let seenQuery = ''
  clearCloudflareCache()
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    seenQuery = JSON.parse(body).query
    return Response.json({ data: { viewer: { zones: [{ bots: [] }] } } })
  })
  await cloudTraffic(
    {
      host: 'demo.test',
      hosts: ['demo.test', 'docs.demo.test'],
      zone: 'b'.repeat(32),
      token: seal('cf:' + siteId, 'mock'),
    },
    window,
    'day',
    1,
    { siteId },
  )
  assert.match(
    seenQuery,
    /clientRequestHTTPHost_in:\["demo\.test","docs\.demo\.test"\]/,
  )

  // GSC URL matching supports configured subdomains as well as primary host.
  const hosts = ['demo.test', 'docs.demo.test']
  assert.deepEqual(matchSiteUrl('https://docs.demo.test/guide', hosts), {
    host: 'docs.demo.test',
    path: '/guide',
  })
  assert.equal(matchSiteUrl('https://other.test/guide', hosts), null)
  assert.equal(matchSiteUrl('https://demo.test/guide?q=1', hosts), null)

  // Extended Stats API reports & input parameters.
  for (const key of ['funnels', 'segments', 'performance', 'errors', 'heatmaps', 'replays']) {
    assert.ok(key in statsReports)
  }
  assert.ok(
    statsInput.safeParse({
      siteId,
      selected: '12345',
      keyword: 'TypeError',
      issueState: 'active',
      issueOrder: 'latest',
      minDuration: 15,
      anchor: 'p/pricing',
      reverse: true,
      fold: true,
      trail: ['p/pricing', 'eclick'],
    }).success,
  )
})
test('GSC maps site days to Pacific API dates and respects the hourly history limit', async () => {
  const { reportWindows } = await import('../src/server/ranges.server.ts')
  const now = Date.parse('2026-12-16T09:13:00Z')
  const range = (period, offset) =>
    searchHours(
      reportWindows({ period, offset }, 'Asia/Shanghai', undefined, now)
        .current,
      now,
    )
  assert.deepEqual(range('today'), {
    start: Date.parse('2026-12-15T16:00:00Z'),
    end: Date.parse('2026-12-16T10:00:00Z'),
    from: '2026-12-15',
    to: '2026-12-16',
  })
  assert.equal(range('yesterday').end, range('today').start)
  assert.equal(range('7d').from, '2026-12-09')
  assert.equal(range('24h').end - range('24h').start, 86400000)
  assert.equal(range('24h', -12), undefined)
  assert.equal(range('30d'), undefined)
})

test('hourly GSC excludes adjacent hours, combines labels and weights position by impressions', async (t) => {
  const hours = {
    from: '2026-11-01',
    to: '2026-11-01',
    start: Date.parse('2026-11-01T08:00:00Z'),
    end: Date.parse('2026-11-01T10:00:00Z'),
  }
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const request = JSON.parse(body)
    assert.equal(request.dataState, 'hourly_all')
    assert.equal(request.dimensions[0], 'hour')
    assert.equal(request.startRow, 0)
    assert.equal(request.rowLimit, 25000)
    const detail = request.dimensions[1]
    const row = (hour, clicks, impressions, position) => ({
      keys: ['2026-11-01T' + hour, ...(detail ? [detail] : [])],
      clicks,
      impressions,
      position,
    })
    // The two 1 AM hours at the end of daylight saving time are distinct.
    return Response.json({
      rows: [
        row('00:00:00-07:00', 90, 100, 15),
        row('01:00:00-07:00', 2, 10, 2),
        row('01:00:00-08:00', 6, 30, 6),
        row('02:00:00-08:00', 90, 100, 15),
      ],
    })
  })
  const data = await fetchSearch(
    'mock',
    'sc-domain:example.com',
    'example.com',
    hours.from,
    hours.to,
    1,
    0,
    hours,
  )
  assert.deepEqual(data.totals, {
    label: '',
    clicks: 8,
    impressions: 40,
    ctr: 0.2,
    position: 5,
  })
  assert.equal(data.queries.length, 1)
  assert.equal(data.queries[0].clicks, 8)
  assert.equal(data.pages[0].position, 5)
  assert.equal(data.through, Date.parse('2026-11-01T01:00:00-08:00'))
})

test('GSC requests site totals independently and paginates details', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const q = JSON.parse(body)
    calls.push([q.dimensions[0], q.startRow, q.rowLimit])
    assert.equal(q.dataState, 'all')
    assert.equal(q.startDate, '2026-01-01')
    assert.equal(q.endDate, '2026-01-31')
    return Response.json({
      rows: [{ keys: ['a'], clicks: 2, impressions: 5, position: 3 }],
    })
  })
  const result = await fetchSearch(
    'mock',
    'sc-domain:example.com',
    'example.com',
    '2026-01-01',
    '2026-01-31',
    500,
    500,
  )
  assert.equal(result.totals.ctr, 0.4)
  assert.deepEqual(calls, [
    [undefined, 0, 1],
    ['query', 500, 500],
    ['page', 500, 500],
  ])
})

test(
  'site integrations with PostgreSQL and ClickHouse',
  { skip: process.env.TEST_ANALYTICS !== '1' },
  async (t) => {
    const { sql } = await import('../scripts/database.mjs')
    const { insert, execute } = await import('../scripts/clickhouse.mjs')
    const { stats } = await import('../src/server/stats.server.ts')
    const { issueToken } = await import('../src/server/tokens.server.ts')
    const { store } = await import('../src/server/storage.server.ts')
    const siteId = randomUUID(),
      host = siteId + '.test'
    await sql`INSERT INTO sites (id,host,timezone) VALUES(${siteId},${host},'UTC')`
    t.after(async () => {
      await sql`DELETE FROM sites WHERE id=${siteId}`
      await sql.end()
      for (const table of ['pageviews', 'events', 'page_engagements', 'replay_chunks', 'page_signals'])
        await execute(
          `ALTER TABLE ${table} DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1`,
          { site: siteId },
        )
    })
    const token = await issueToken(siteId, 'qa')
    const base = process.env.TEST_STATS_URL
    const api = (body, key = token) =>
      stats(
        new Request('http://localhost/api/v1/stats', {
          method: body ? 'POST' : 'GET',
          headers: { authorization: 'Bearer ' + key },
          body: JSON.stringify(body),
        }),
      )
    const q = { siteId, report: 'overview', period: '30d' }
    const at = Date.now()
    const page = {
      site_id: siteId,
      host,
      type: 'pageview',
      event_ms: at - 86400000,
      local_date: new Date(at - 86400000).toISOString().slice(0, 10),
      visit_seq: 1,
    }
    const pages = Array.from({ length: 501 }, (_, i) => ({
      ...page,
      page_id: randomUUID(),
      visit_id: randomUUID(),
      visitor_key: String(i),
      event_id: randomUUID(),
      path: '/blog/' + i,
      title: i === 0 ? '=公式,"标题"\n下一行' : '中文',
      attributes: {
        source: i % 2 ? 'Google' : 'ChatGPT',
        country: i === 0 ? 'US' : 'SG',
        channel: i % 2 ? '搜索' : 'AI 推荐',
      },
    }))
    await importRows('analytics_events', [
      ...pages,
      {
        ...pages[1],
        type: 'event',
        event_id: randomUUID(),
        name: 'signup',
        visit_seq: 2,
      },
    ])
    const [goal] =
      await sql`INSERT INTO goals(site_id,label,kind,value) VALUES(${siteId},'注册','event','signup') RETURNING id,kind,label,value,props`
    const steps = [
      { kind: 'pageview', value: '/blog/1', props: {} },
      { kind: 'event', value: 'signup', props: {} },
    ]
    await sql`INSERT INTO funnels(site_id,label,steps) VALUES(${siteId},'test',${sql.json(steps)})`
    const filters = {
      source: { op: 'is', values: ['Google', 'ChatGPT'] },
      country: { op: 'is_not', values: ['US'] },
      path: { op: 'contains', values: ['/blog/'] },
    }
    const read = async (extra) => {
      const res = await api({ ...q, ...extra })
      assert.equal(res.status, 200, JSON.stringify(extra))
      return res.json()
    }
    await t.test('dashboard keeps default changes separate from explicit comparisons', async (t) => {
      t.mock.method(Date, 'now', () => at)
      const input = { siteId, period: 'today', metric: 'uv', country: 'SG' }
      const yesterday = await store.report({ ...input, period: 'yesterday' }, 'UTC', [])
      const next = await store.report({
        ...input, period: 'custom', from: yesterday.to, to: yesterday.to,
        compare: 'custom', compareFrom: yesterday.to, compareTo: yesterday.to,
      }, 'UTC', [])
      assert.equal(next.baseline, undefined)
      assert.equal(next.rows.path[0].previous.visitors, next.rows.path[0].visitors)
      assert.equal(next.rows.source[0].previous.count, next.rows.source[0].count)
      assert.equal(yesterday.comparison, undefined)
      assert.equal(yesterday.baseline.totals.visits, 0)
      assert.equal(yesterday.baseline.series, undefined)
      assert.equal(yesterday.rows.path[0].previous, undefined)
      const report = await store.report(input, 'UTC', [])
      const explicit = await store.report({ ...input, compare: 'previous' }, 'UTC', [])
      assert.equal(report.comparison, undefined)
      assert.equal(report.baseline.totals.visits, explicit.comparison.totals.visits)
      assert.equal(report.baseline.caption, explicit.comparison.caption)
    })
    await t.test('Cloudflare stats use the bound site and paginate crawler paths', async (t) => {
      const report = 'cloudflare'
      assert.equal((await read({ report })).current.data, null)
      for (const invalid of [{ filters }, { tab: 'page' }, { agent: 'GPTBot' },
        { tab: 'paths', agent: 'unknown' }, { report: 'search', tab: 'bots' }])
        assert.equal((await api({ ...q, report, ...invalid })).status, 400)
      const encrypted = seal('cf:' + siteId, 'mock')
      await sql`INSERT INTO integration_connections(site_id,provider,resource,token)
        VALUES(${siteId},'cloudflare','test',${encrypted})`
      t.after(async () => {
        await sql`DELETE FROM integration_connections WHERE provider='cloudflare' AND site_id=${siteId}`
      })
      const group = (count, path) => ({
        count, sum: { edgeResponseBytes: count * 100 },
        dimensions: { clientRequestPath: path, userAgent: 'GPTBot', edgeResponseStatus: 200 },
      })
      t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://api.cloudflare.com/client/v4/graphql')
        const { query } = JSON.parse(init.body)
        const zone = (data) => Response.json({ data: { viewer: { zones: [data] } } })
        if (query.includes('settings{'))
          return zone({ settings: { httpRequestsAdaptiveGroups: {
            maxPageSize: 500, availableFields: ['dimensions_userAgent'],
          } } })
        assert.ok(query.includes('clientRequestHTTPHost:"' + host + '"'))
        if (query.includes('paths:')) {
          assert.ok(query.includes('GPTBot') && !query.includes('ClaudeBot'))
          return zone({ paths: [group(1, '/b'), group(2, '/a')] })
        }
        return zone({ statuses: [group(9)], bots: [group(3)] })
      })
      const summary = await read({ report, compare: 'previous' })
      assert.equal(summary.current.data.totals.count, 9)
      assert.equal(summary.comparison.data.totals.ai, 3)
      const paths = await read({ report, tab: 'paths', agent: 'GPTBot', page: 2, limit: 1 })
      assert.deepEqual(paths.current.data.rows.map(r => r.label), ['/b'])
      assert.doesNotMatch(JSON.stringify(paths), /mock|token|zoneTag/)
    })
    await t.test('Cloudflare navigation can reach dates before local tracking began', async (t) => {
      t.mock.method(Date, 'now', () => at)
      const input = { siteId, period: 'yesterday', metric: 'uv' }
      const local = await store.report(input, 'UTC', [])
      assert.equal(local.earliest, local.from)
      assert.equal(local.previous, undefined)
      await sql`INSERT INTO integration_connections(site_id,provider,resource,token) VALUES(${siteId},'cloudflare','test','mock')`
      t.after(async () => {
        await sql`DELETE FROM integration_connections WHERE provider='cloudflare' AND site_id=${siteId}`
      })
      const connected = await store.report(input, 'UTC', [])
      assert.equal(connected.earliest, undefined)
      assert.ok(connected.previous.from < local.from)
      const all = await store.report({ ...input, period: 'all' }, 'UTC', [])
      assert.equal(all.from, local.from)
      assert.equal(all.earliest, undefined)
    })
    await t.test(
      'tokens scope access, deny invalid requests and paginate beyond dashboard limits',
      async () => {
        assert.equal((await api(q, 'bad')).status, 401)
        assert.equal((await api({ ...q, siteId: randomUUID() })).status, 403)
        assert.equal((await api({ ...q, period: 'bad' })).status, 400)
        assert.equal(
          (await api({ ...q, report: 'ranking', dimension: 'user_id' })).status,
          400,
        )
        assert.equal((await api({ ...q, report: 'samples' })).status, 400)
        const input = { report: 'ranking', dimension: 'path', limit: 500 }
        const a = await read(input),
          b = await read({ ...input, page: 2 })
        assert.equal(a.current.rows.length, 500)
        assert.equal(b.current.rows.length, 1)
        assert.equal(
          new Set([...a.current.rows, ...b.current.rows].map((r) => r.label))
            .size,
          501,
        )
        const report = await store.report(
          {
            siteId,
            ...filters,
            metric: 'uv',
            period: '30d',
            compare: 'previous',
          },
          'UTC',
          [goal],
        )
        const result = await read({ filters, compare: 'previous' })
        assert.equal(result.current.totals.visits, 500)
        assert.deepEqual(result.current.totals, report.totals)
        assert.deepEqual(result.comparison.totals, report.comparison.totals)
        if (base) {
          const { execFileSync } = await import('node:child_process')
          const output = execFileSync('python3', [
            'skills/kognal/scripts/kognal.py', 'stats', 'overview',
            '--site', host, '--filters', JSON.stringify(filters),
            '--compare', 'previous',
          ], {
            env: { ...process.env, KOGNAL_URL: base, KOGNAL_TOKEN: token },
            encoding: 'utf8',
          })
          const cli = JSON.parse(output)
          assert.deepEqual(cli.current.totals, report.totals)
          assert.deepEqual(cli.comparison.totals, report.comparison.totals)
        }
        assert.deepEqual(
          (await read({ filters, report: 'trend' })).current.series,
          report.series,
        )
        assert.equal(
          (await read({ filters, report: 'events' })).current.rows[0].hits,
          1,
        )
        assert.equal(
          (await read({ filters, report: 'conversions' })).current.rows[0]
            .converted,
          1,
        )
        assert.deepEqual(
          (await read({ filters, report: 'funnel' })).current.funnel.windows,
          report.funnelResult.windows,
        )
        assert.equal(
          (await read({ filters, report: 'ai' })).current.totals.visits,
          250,
        )
        assert.equal(
          (await read({ report: 'retention' })).current.enabled,
          false,
        )
        assert.equal(
          (await read({ report: 'journeys' })).current.columns[0].total,
          501,
        )
      },
    )
    await t.test('tokens return aggregate diagnostics and paginate replay entries', async () => {
      await sql`INSERT INTO segments(site_id,label,conditions) VALUES
        (${siteId},'private','{"user_id":"qa-customer"}'),
        (${siteId},'public','{"source":"Google"}')`
      const { segments } = (await read({ report: 'segments' })).current
      assert.deepEqual(segments.map((item) => item.label), ['public'])

      await importRows('replay_chunks', pages.slice(0, 51).map((p) => ({
        site_id: siteId, page_id: p.page_id, visit_id: p.visit_id, path: p.path,
        event_ms: p.event_ms, local_date: p.local_date, seq: 0, has_full_snapshot: 1,
        started_ms: p.event_ms, ended_ms: p.event_ms + 1000,
      })))
      const first = (await read({ report: 'replays' })).current
      const second = (await read({ report: 'replays', page: 2 })).current
      assert.equal(first.rows.length, 50)
      assert.equal(second.rows.length, 1)
      assert.equal(new Set([...first.rows, ...second.rows].map((r) => r.entry)).size, 51)
      assert.deepEqual(Object.keys(first.rows[0]).sort(), ['duration', 'entry', 'total', 'visits'])
      const small = await read({ report: 'replays', page: 2, limit: 3 })
      assert.deepEqual(small.current.rows, first.rows.slice(3, 6))

      const midnight = Date.parse(page.local_date) + 86400000
      await importRows('page_signals', ['error', 'click'].map((kind) => ({
        site_id: siteId, event_id: randomUUID(), page_id: pages[0].page_id,
        event_ms: midnight, local_date: page.local_date, kind, message: 'QA',
      })))
      const yesterday = await read({ report: 'errors', period: 'yesterday' })
      assert.equal(yesterday.current.summary.occurrences, 0)
      const today = await read({ report: 'errors', period: 'today' })
      assert.equal(today.current.summary.occurrences, 1)
      const selected = today.current.issues[0].key
      const detail = await read({ report: 'errors', selected })
      assert.equal(detail.current.active.occurrences, 1)
      assert.equal(detail.current.occurrences, undefined)
      const heat = await read({ report: 'heatmaps', period: 'today' })
      assert.equal(heat.current.active.clicks, 1)
      assert.equal(heat.current.snapshot, undefined)
      assert.deepEqual(Object.keys(heat.current.cells[0]).sort(), ['n', 'target', 'x', 'y'])
    })
    await t.test(
      'Web Vitals match the dashboard without exposing replay IDs',
      async () => {
        const { performanceReport, performanceRanking } =
          await import('../src/server/performance.server.ts')
        await importRows(
          'page_signals',
          pages.slice(0, 2).map((p, i) => ({
            site_id: siteId,
            event_id: randomUUID(),
            page_id: p.page_id,
            event_ms: p.event_ms,
            local_date: p.local_date,
            kind: 'vitals',
            vital_lcp: i ? 2500 : 5000,
            vital_cls: 0,
            lcp_parts: [500, 0, 1000, 1000],
          })),
        )
        const report = 'performance'
        const dashboard = await performanceReport(q, 'UTC')
        const { current, comparison } = await read({
          report,
          compare: 'previous',
        })
        assert.deepEqual(current.summary, dashboard.summary)
        assert.deepEqual(current.labels, dashboard.labels)
        assert.deepEqual(current.trend, dashboard.trend)
        assert.deepEqual(comparison.summary, [])
        assert.deepEqual(comparison.trend, [])
        const today = await read({
          report,
          period: 'today',
          compare: 'custom',
          compareFrom: page.local_date,
          compareTo: page.local_date,
        })
        assert.deepEqual(today.current.summary, [])
        assert.deepEqual(today.comparison.summary, current.summary)
        const cls = await read({ report, vital: 'CLS' })
        assert.deepEqual(
          cls.current.summary.map((r) => r.p75),
          [0],
        )
        const filtered = await read({ report, vital: 'LCP', filters })
        assert.deepEqual(
          filtered.current.summary.map((r) => r.p75),
          [2500],
        )
        assert.deepEqual(
          (await read({ report, vital: 'INP' })).current.summary,
          [],
        )
        const input = { report, vital: 'LCP', dimension: 'path', limit: 1 }
        for (const dimension of ['path', 'device', 'browser', 'country']) {
          const rows = await performanceRanking(
            q,
            'UTC',
            dimension,
            dashboard.at,
          )
          const top = rows.find((r) => r.metric === 'LCP')
          const { replay, ...aggregate } = top
          assert.deepEqual(replay, [pages[0].visit_id, pages[0].page_id])
          const result = await read({ ...input, dimension })
          assert.deepEqual(result.current.rows, [aggregate])
          assert.equal(result.current.trend, undefined)
        }
        const all = await read({ report, dimension: 'path', limit: 1 })
        assert.deepEqual(all.current.rows.map((r) => r.metric).sort(), [
          'CLS',
          'LCP',
        ])
        const second = await read({ ...input, page: 2 })
        assert.equal(second.current.rows[0].label, '/blog/1')
        for (const extra of [
          { report, dimension: 'source' },
          { report, vital: 'FID' },
          { vital: 'CLS' },
        ])
          assert.equal((await api({ ...q, ...extra })).status, 400)
        if (base) {
          const { execFileSync } = await import('node:child_process')
          const output = execFileSync(
            'python3',
            [
              'skills/kognal/scripts/kognal.py',
              'stats',
              report,
              '--site',
              siteId,
              '--vital',
              'lcp',
              '--dimension',
              'path',
              '--limit',
              '1',
              '--page',
              '2',
            ],
            { env: { ...process.env, KOGNAL_URL: base, KOGNAL_TOKEN: token } },
          )
          assert.deepEqual(JSON.parse(output).current.rows, second.current.rows)
        }
      },
    )
    const original = globalThis.fetch
    let requests = 0
    let revoked = false
    const property = 'sc-domain:' + host
    const googleMock = t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (!String(url).startsWith('https://')) return original(url, init)
      if (String(url).includes('oauth2'))
        return revoked
          ? Response.json({ error: 'invalid_grant' }, { status: 400 })
          : Response.json({ refresh_token: 'secret', access_token: 'mock' })
      if (!init.body)
        return Response.json({
          siteEntry: [{ siteUrl: property, permissionLevel: 'siteOwner' }],
        })
      const { dimensions } = JSON.parse(init.body)
      requests++
      const row = { clicks: 4, impressions: 40, position: 3 }
      if (dimensions[0] === 'hour') {
        const hour = new Date(Math.floor(Date.now() / 3600000 - 3) * 3600000).toISOString()
        return Response.json({ rows: [
          { ...row, keys: [hour, ...dimensions.slice(1)] },
        ] })
      }
      return Response.json({
        rows:
          dimensions.length === 0
            ? [row]
            : dimensions[0] === 'query'
              ? [{ ...row, keys: ['word'], clicks: 2 }]
              : [
                  'https://' + host + '/blog/1',
                  'https://other.test/blog/1',
                ].map((u) => ({ ...row, keys: [u] })),
      })
    })
    await t.test(
      'GSC direct queries, caching, range metrics, URL match and revoked access',
      async (t) => {
        assert.ok(await authorize(siteId, host, 'mock'))
        assert.ok(await authorize(siteId, host, 'mock'))
        await assert.rejects(selectProperty(siteId, 'sc-domain:other.test'))
        await selectProperty(siteId, property)
        const result = (await read({ report: 'search' })).current.data
        assert.equal(result.totals.ctr, 0.1)
        assert.equal(result.totals.position, 3)
        assert.equal(result.totals.clicks, 4)
        assert.equal(result.queries[0].clicks, 2)
        assert.equal(
          result.pages.find((r) => r.label.includes(host)).converted,
          1,
        )
        assert.equal(
          result.pages.find((r) => !r.label.includes(host)).entries,
          null,
        )
        await read({ report: 'search' })
        assert.equal(requests, 3)
        const recent = (await read({ report: 'search', period: '24h' })).current
        assert.equal(recent.timezone, 'UTC')
        assert.equal(recent.data.totals.clicks, 4)
        assert.ok(recent.data.through)
        await read({ report: 'search', period: '24h', page: 2 })
        assert.equal(requests, 6)
        revoked = true
        assert.equal(
          (await read({ report: 'search', period: 'yesterday' })).current.data
            .error,
          'revoked',
        )
        revoked = false
      },
    )
    await t.test(
      'ZIP includes every page, escaped text, filtered totals and comparison',
      async () => {
        const { exportReports } = await import('../src/server/export.server.ts')
        const { unzipSync, strFromU8 } = await import('fflate')
        const run = async (extra, locale = 'zh-CN') => {
          const archive = await exportReports(
            { siteId, period: '30d', metric: 'uv', ...extra },
            'UTC', locale,
          )
          const files = unzipSync(archive)
          return (name) => strFromU8(files[name + '.csv'])
        }
        const english = await run({}, 'en')
        assert.equal(english('Pages').split('\r\n').length, 503)
        assert.equal(english('Rankings').match(/"Top pages"/g).length, 501)
        assert.ok(english('Goals').includes('注册'))
        assert.ok(english('Rankings').includes('AI referrals'))
        assert.doesNotMatch(english('Notes'), /截至/)
        const csv = await run({})
        assert.equal(csv('页面').split('\r\n').length, 503)
        assert.equal(csv('排行').match(/"热门页面"/g).length, 501)
        assert.ok(csv('页面').includes(`"'=公式,""标题""\n下一行"`))
        assert.ok(csv('搜索表现').includes('word'))
        const filtered = await run({
          ...filters,
          compare: 'previous',
          interval: 'week',
        })
        assert.match(filtered('概览'), /"当前",[^\r]+,500,500,500,/)
        assert.match(filtered('概览'), /"对比",[^\r]+,0,0,0,/)
        assert.match(filtered('目标'), /"注册",500,1,1,/)
        assert.ok(filtered('漏斗').includes('signup'))
        assert.ok(!filtered('页面').includes('"/blog/0"'))
        assert.equal(filtered('趋势').split('\r\n').length, 12)
      },
    )
    googleMock.mock.restore()
    await t.test(
      'link scope, permissions, password, expiry and revocation',
      async () => {
        const { createLink, readShare } =
          await import('../src/server/shares.server.ts')
        const options = {
          siteId,
          label: 'QA',
          reports: ['overview', 'goals', 'funnel'],
          conditions: filters,
        }
        const publicId = await createLink(options)
        const post = (id, body = {}, cookie = '') => {
          const req = new Request('http://localhost/api/v1/share/' + id, {
            method: 'POST',
            headers: { cookie, 'Content-Type': 'application/json' },
            body: JSON.stringify({ filters: {}, ...body }),
          })
          return readShare(id, req)
        }
        const data = await (await post(publicId)).json()
        assert.equal(data.totals.visits, 500)
        assert.deepEqual(data.rows, {})
        assert.equal(data.events, undefined)
        assert.equal(data.series, undefined)
        assert.equal(data.conversions[0].converted, 1)
        assert.deepEqual(Object.keys(data.totals).sort(), [
          'bounce', 'depth', 'duration', 'pv', 'uv', 'visits',
        ])
        const limited = await createLink({
          ...options,
          reports: ['source', 'path', 'events', 'trend'],
        })
        const shared = await (await post(limited)).json()
        assert.equal(shared.conversions, undefined)
        for (const dimension of ['source', 'path'])
          assert.deepEqual(Object.keys(shared.rows[dimension][0]).sort(), [
            'count', 'label', 'visitors',
          ])
        assert.deepEqual(shared.events, [{ name: 'signup', hits: 1 }])
        assert.deepEqual(Object.keys(shared.series[0]).sort(), ['label', 'uv'])
        const goalLink = await createLink({
          ...options,
          conditions: { ...filters, goal: goal.id },
        })
        const locked = await (await post(goalLink)).json()
        assert.equal(locked.totals.visits, 1)
        assert.equal(locked.conversions[0].converted, 1)
        assert.equal(locked.conversions[0].visits, 500)
        assert.ok(data.funnel.windows.length)
        assert.doesNotMatch(
          JSON.stringify(data),
          /password_hash|visitor_key|public_key|signup|site_id/,
        )
        for (const body of [
          { siteId: randomUUID() },
          { reports: ['events'] },
          { filters: { source: 'other' } },
          { filters: { user_id: 'id' } },
          { filters: { country: 'US' } },
        ])
          assert.equal((await post(publicId, body)).status, 400)
        assert.equal(
          (
            await (
              await post(publicId, { filters: { channel: 'AI 推荐' } })
            ).json()
          ).totals.visits,
          250,
        )
        const id = await createLink({ ...options, password: 'test' })
        assert.equal((await post(id)).status, 401)
        assert.equal((await post(id, { password: 'wrong' })).status, 401)
        const res = await post(id, { password: 'test' })
        assert.equal(res.status, 200)
        const cookie = res.headers.get('set-cookie').split(';')[0]
        assert.equal((await post(id, {}, cookie)).status, 200)
        await sql`UPDATE report_shares SET expires_at=now() WHERE id=${id}`
        assert.equal((await post(id, {}, cookie)).status, 404)
        await sql`DELETE FROM report_shares WHERE id=${publicId}`
        assert.equal((await post(publicId)).status, 404)
        if (base) {
          const exported = await fetch(
            base + '/api/v1/sites/' + siteId + '/export',
            { method: 'POST', body: '{}' },
          )
          assert.equal(exported.status, 403)
        }
      },
    )
    await t.test(
      'Stats API observes token revocation',
      { skip: !base },
      async () => {
        await sql`DELETE FROM stats_tokens WHERE site_id=${siteId}`
        assert.equal((await api(q)).status, 401)
      },
    )
    await t.test('hourly alerts preserve dismissals and clear on recovery', async () => {
      const { checkAnomalies } = await import('../src/server/anomalies.server.ts')
      const { optionsSchema } = await import('../src/lib/collection.ts')
      const options = optionsSchema.parse({ alerts: { anomalies: true, minimum: 1 } })
      await sql`UPDATE sites SET options=${sql.json(options)} WHERE id=${siteId}`
      const end = Date.parse('2026-03-13T18:00:00Z')
      const hit = (date) => ({
        ...pages[0], event_id: randomUUID(), visit_id: randomUUID(),
        event_ms: Date.parse(date), local_date: date.slice(0, 10),
      })
      // 10:15 in Los Angeles before and after the spring DST transition.
      await importRows('analytics_events', [
        hit('2026-03-06T18:15:00Z'), hit('2026-02-27T18:15:00Z'),
      ])
      const check = () => checkAnomalies(siteId, 'America/Los_Angeles', options, end)
      const active = () => sql`SELECT kind,dismissed FROM quality_alerts WHERE site_id=${siteId} AND active`
      await check()
      assert.equal((await active())[0].kind, 'anomaly:offline')
      await sql`UPDATE quality_alerts SET dismissed=true WHERE site_id=${siteId}`
      await check()
      assert.equal((await active())[0].dismissed, true)
      await importRows('analytics_events', [hit('2026-03-13T17:15:00Z')])
      await check()
      assert.equal((await active()).length, 0)
    })
    const expired = await issueToken(siteId, 'expired')
    await sql`UPDATE stats_tokens SET expires_at=now()-interval '1 minute' WHERE site_id=${siteId}`
    assert.equal((await api(q, expired)).status, 401)
  },
)
