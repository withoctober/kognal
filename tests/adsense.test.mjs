import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'
import { Temporal } from '@js-temporal/polyfill'
import {
  resourceIndex,
  defaultBindings,
} from '../src/lib/integration-accounts.ts'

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
const { fetchAds, adReport, adTraffic, adTodayWindow } =
  await import('../src/server/adsense.server.ts')
const { listAdSites, MissingLinkedResources } = await import('../src/server/google.server.ts')
const resource = 'accounts/pub-101/sites/site-1'
const host = 'news.example.org'

function report(dim, rows, totalMatchedRows = rows.length) {
  return Response.json({
    headers: [
      { name: dim },
      { name: 'PAGE_VIEWS' },
      { name: 'ESTIMATED_EARNINGS', currencyCode: 'USD' },
      { name: 'CLICKS' },
      { name: 'IMPRESSIONS' },
    ],
    rows: rows.map((row) => ({
      cells: row.map((v) => ({ value: String(v) })),
    })),
    totalMatchedRows: String(totalMatchedRows),
  })
}

test('rolling dashboards show the AdSense account day without a rolling comparison', () => {
  // Already December 16 in Shanghai, still December 15 in Los Angeles.
  const at = Date.parse('2026-12-16T02:10:00Z')
  for (const period of ['today', '24h']) {
    const { current, comparison } = adTodayWindow(
      { period, compare: 'previous' }, 'America/Los_Angeles', at,
    )
    assert.equal(current.start.toPlainDate().toString(), '2026-12-15')
    assert.equal(current.start.hour, 0)
    assert.equal(current.end.epochMilliseconds, at)
    assert.equal(!!comparison, period === 'today')
  }
})

test('AdSense discovers publisher resources across pages and only offers manual site binding', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams } = new URL(url)
    const more = searchParams.get('pageToken')
    if (pathname === '/v2/accounts')
      return Response.json(
        more
          ? { accounts: [] }
          : {
              accounts: [{ name: 'accounts/pub-101', timeZone: { id: 'UTC' } }],
              nextPageToken: 'more',
            },
      )
    assert.equal(pathname, '/v2/accounts/pub-101/sites')
    return Response.json(
      more
        ? { sites: [{ domain: 'example.org', name: resource }] }
        : { nextPageToken: 'more' },
    )
  })
  const resources = await listAdSites('access')
  assert.deepEqual(resources, [
    { host: 'example.org', key: resource, timezone: 'UTC' },
  ])
  const lookup = resourceIndex([
    { provider: 'adsense', name: 'demo', id: 'a', resources },
  ])
  assert.equal(lookup(host).adsense[0].resource, resource)
  assert.deepEqual(lookup('notexample.org').adsense, [])
  assert.deepEqual(defaultBindings(lookup(host)), {})
})

test('AdSense reads the exact host and date range, and calculates ratios from totals', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    const { pathname, searchParams: p } = new URL(url)
    assert.equal(pathname, '/v2/accounts/pub-101/reports:generate')
    assert.equal(p.get('filters'), 'DOMAIN_CODE==' + host)
    assert.equal(p.get('startDate.day'), '1')
    assert.equal(p.get('endDate.day'), '2')
    assert.equal(p.get('dimensions'), 'DATE')
    assert.equal(p.get('reportingTimeZone'), 'ACCOUNT_TIME_ZONE')
    return report('DATE', [
      ['2026-01-01', 1000, 10, 2, 100],
      ['2026-01-02', 3000, 9, 3, 900],
    ])
  })
  const data = await fetchAds(
    'access',
    resource,
    host,
    'trend',
    '2026-01-01',
    '2026-01-02',
  )
  assert.equal(data.currency, 'USD')
  assert.equal(data.totals.ctr, 0.5)
  assert.equal(data.totals.rpm, 4.75)
  assert.equal(data.totals.revenue, 19)
})

test('page breakdown strips query strings, excludes other hosts and flags truncation', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.deepEqual(new URL(url).searchParams.getAll('dimensions'), [
      'PAGE_URL',
    ])
    return report(
      'PAGE_URL',
      [
        ['https://' + host + '/a?personal=1', 12, 1],
        ['https://' + host + '/a#b', 8, 2],
        ['https://other.example.org/a', 2, 100],
        ['https://' + host + '/zero', 0, 0],
      ],
      99,
    )
  })
  const data = await fetchAds(
    'access',
    resource,
    host,
    'page',
    '2026-01-01',
    '2026-01-02',
  )
  assert.deepEqual(
    data.items.map((r) => [r.label, r.rpm]),
    [
      ['/a', 150],
      ['/zero', null],
    ],
  )
  assert.equal(data.partial, true)
  assert.equal(data.totals.ctr, null)
})

test(
  'shared publisher isolates sites, coalesces reads and never caches failed reports',
  { skip: process.env.TEST_ANALYTICS !== '1' },
  async (t) => {
    const { sql } = await import('../scripts/database.mjs')
    const { applyBindings } =
      await import('../src/server/site-bindings.server.ts')
    const { saveAccount, accountNameTaken } =
      await import('../src/server/integration-accounts.server.ts')
    const { reportWindows } = await import('../src/server/ranges.server.ts')
    const domain = randomUUID() + '.test'
    const id = await saveAccount('adsense', domain, 'refresh', [
      { host: domain, key: resource, timezone: 'America/Los_Angeles' },
    ])
    const sites = []
    t.after(async () => {
      for (const site of sites) await sql`DELETE FROM sites WHERE id=${site}`
      await sql`DELETE FROM integration_accounts WHERE id=${id}`
      await sql.end()
    })
    assert.equal(await accountNameTaken('adsense', domain), true)
    assert.equal(await accountNameTaken('adsense', domain, id), false)
    assert.equal(await accountNameTaken('google', domain), false)
    // Another callback may have saved this name after the initial check.
    await assert.rejects(
      saveAccount('adsense', domain, 'replacement', [{ host: domain, key: resource }]),
      { code: '23505', constraint_name: 'integration_accounts_provider_name_key' },
    )
    for (const sub of ['a', 'b']) {
      const { siteId } = await applyBindings(
        [
          {
            host: sub + '.' + domain,
            bindings: { adsense: { accountId: id, resource } },
          },
        ],
        'create',
        'UTC',
      )
      sites.push(siteId)
    }
    await assert.rejects(
      saveAccount('adsense', domain, 'replacement', [{ host: domain, key: 'other' }], id),
      MissingLinkedResources,
    )
    let n = 0
    const original = globalThis.fetch
    const today = Temporal.Now.plainDateISO('America/Los_Angeles').toString()
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (!String(url).startsWith('https:')) return original(url, init)
      if (url.includes('oauth2')) {
        assert.equal(init.body.get('refresh_token'), 'refresh')
        return Response.json({ access_token: 'access' })
      }
      const p = new URL(url).searchParams
      n++
      if (n === 1) return Response.json({ error: 'quota' }, { status: 429 })
      const name = p.get('filters')
      assert.ok(
        ['a', 'b'].some((sub) => name === 'DOMAIN_CODE==' + sub + '.' + domain),
      )
      if (p.get('dimensions') === 'COUNTRY_CODE')
        return report('COUNTRY_CODE', [['US', 10, 1], ['GB', 20, 3]])
      return report('DATE', [
        [today, 10, name.startsWith('DOMAIN_CODE==a.') ? 10 : 25, 1, 20],
      ])
    })
    const window = reportWindows(
      { period: 'today' },
      'America/Los_Angeles',
    ).current
    const read = (i) => adReport(sites[i], window, 'trend')
    await assert.rejects(read(0))
    const values = await Promise.all([read(0), read(0), read(1)])
    assert.deepEqual(
      values.map((r) => r.totals.revenue),
      [10, 10, 25],
    )
    assert.equal(n, 3)
    assert.deepEqual(await adTraffic(sites[0], window), {})
    const old = reportWindows(
      { period: 'custom', from: '2024-01-01', to: '2024-01-10' },
      'UTC',
    ).current
    assert.equal(await adReport(sites[0], old, 'page'), null)
    await t.test('Stats API respects site access and reports earnings by account day', async (t) => {
      const { stats } = await import('../src/server/stats.server.ts')
      const { issueToken } = await import('../src/server/tokens.server.ts')
      t.after(async () => { await sql`DELETE FROM stats_tokens WHERE name=${domain}` })
      const single = await issueToken(sites[0], domain)
      const read = await issueToken(null, domain, undefined, 'read')
      const manage = await issueToken(null, domain, undefined, 'manage')
      const api = (key, options = {}) => stats(new Request('http://localhost/api/v1/stats', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key },
        body: JSON.stringify({ siteId: sites[0], report: 'adsense', period: '24h', ...options }),
      }))
      assert.equal((await api(single, { siteId: sites[1] })).status, 403)
      for (const option of [{ period: 'realtime' }, { offset: -1 }, { tab: 'top' },
        { tab: 'page' }, { compare: 'previous' }, { filters: { country: 'US' } }])
        assert.equal((await api(read, option)).status, 400)
      for (const key of [single, read, manage]) {
        const result = await (await api(key)).json()
        assert.equal(result.current.period, 'today')
        assert.equal(result.current.timezone, 'America/Los_Angeles')
        assert.equal(result.current.from, today)
        assert.equal(result.current.data.currency, 'USD')
        assert.equal(result.current.data.totals.revenue, 10)
        assert.equal(result.comparison, undefined)
        assert.doesNotMatch(JSON.stringify(result), /refresh|pub-101|access_token/)
      }
      const details = await (await api(read, { period: 'today', tab: 'country', limit: 1 })).json()
      assert.deepEqual(details.current.data.rows, [{ label: 'GB', revenue: 3, views: 20, rpm: 150 }])
      const traffic = await (await api(manage, { period: 'today', tab: 'traffic' })).json()
      assert.deepEqual(traffic.current.data.traffic, {})
    })
    await sql`DELETE FROM integration_connections WHERE site_id=${sites[0]}`
    await assert.rejects(read(0))
    assert.equal((await read(1)).totals.revenue, 25)
    assert.equal(n, 4)
  },
)
