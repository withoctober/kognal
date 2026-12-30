import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'
import { test } from 'node:test'
import {
  defaultBindings,
  resourceIndex,
  siteHost,
  googleResource,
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
const { listZones, saveAccount, refreshAccount, integrationLibrary } =
  await import('../src/server/integration-accounts.server.ts')
const { fetchSearch, searchReport } =
  await import('../src/server/search-report.server.ts')
const { reportWindows } = await import('../src/server/ranges.server.ts')
const { applyBindings } = await import('../src/server/site-bindings.server.ts')

test('sites match the most specific zone, skip ambiguous accounts and require explicit Google scope changes', () => {
  const base = {
    provider: 'cloudflare',
    id: 'cf',
    resources: [
      { host: 'example.org', key: 'root' },
      { host: 'sub.example.org', key: 'sub' },
    ],
  }
  const google = {
    provider: 'google',
    id: 'google',
    resources: ['sc-domain:example.org', 'https://sub.example.org/docs/'].map(
      googleResource,
    ),
  }
  const lookup = resourceIndex([base, google])
  assert.equal(siteHost('https://EXAMPLE.org/path'), 'example.org')
  assert.equal(siteHost('https://user@example.org'), undefined)
  assert.equal(googleResource('android-app://example.org'), undefined)
  assert.deepEqual(defaultBindings(lookup('notexample.org')), {})
  assert.deepEqual(defaultBindings(lookup('sub.example.org')), {
    cloudflare: { accountId: 'cf', resource: 'sub' },
  })
  assert.equal(lookup('a.sub.example.org').google.length, 1)
  assert.equal(
    defaultBindings(lookup('example.org')).google.resource,
    'sc-domain:example.org',
  )
  assert.deepEqual(
    defaultBindings(
      resourceIndex([
        base,
        { ...base, id: 'b' },
        google,
        { ...google, id: 'c' },
      ])('example.org'),
    ),
    {},
  )
  assert.deepEqual(
    defaultBindings(
      resourceIndex([{ ...base, error: 'failed' }])('example.org'),
    ),
    {},
  )
})

test('Cloudflare paginates zones and checks analytics, Google excludes unverified properties', async (t) => {
  const { listProperties } = await import('../src/server/google.server.ts')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(url)
    assert.equal(init.headers.Authorization, 'Bearer sample')
    if (url.includes('/graphql'))
      return Response.json({
        data: {
          viewer: {
            zones: [
              { missing: [], missingPaths: [], failed: [], failedPaths: [] },
            ],
          },
        },
      })
    if (url.includes('googleapis.com'))
      return Response.json({
        siteEntry: [
          { siteUrl: 'sc-domain:example.org', permissionLevel: 'siteOwner' },
          {
            siteUrl: 'https://example.org/',
            permissionLevel: 'siteUnverifiedUser',
          },
        ],
      })
    const page = new URL(url).searchParams.get('page')
    return Response.json({
      success: true,
      result_info: { total_pages: 2 },
      result: [{ name: page + '.example.org', id: page }],
    })
  })
  assert.deepEqual(await listZones('sample'), [
    { host: '1.example.org', key: '1' },
    { host: '2.example.org', key: '2' },
  ])
  assert.equal(calls.length, 3)
  assert.deepEqual(await listProperties('sample'), [
    { host: 'example.org', key: 'sc-domain:example.org' },
  ])
})

test('parent properties restrict site totals, queries and pages to the chosen host', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const body = JSON.parse(init.body)
    calls.push(body.dimensions)
    assert.equal(body.aggregationType, 'byPage')
    const filter = body.dimensionFilterGroups[0].filters[0]
    assert.equal(filter.dimension, 'page')
    const re = new RegExp(filter.expression)
    assert.match('https://docs.example.org/foo', re)
    assert.doesNotMatch('https://docs.example.org.other.org/foo', re)
    assert.doesNotMatch('https://docsXexample.org/foo', re)
    return Response.json({})
  })
  await fetchSearch(
    'sample',
    'sc-domain:example.org',
    'docs.example.org',
    '2026-01-01',
    '2026-01-31',
    50,
    0,
  )
  assert.deepEqual(calls, [[], ['query'], ['page']])
})

test(
  'PostgreSQL account bindings preserve existing sites and same-property connections',
  { skip: process.env.TEST_ANALYTICS !== '1' },
  async (t) => {
    const { sql } = await import('../scripts/database.mjs')
    const { getCloudflare } = await import('../src/server/cloudflare.server.ts')
    const { unseal } = await import('../src/server/credentials.server.ts')
    const host = randomUUID() + '.test'
    const sub = 'sub.' + host
    const domain = 'sc-domain:' + host
    const prefix = 'https://' + host + '/'
    const resources = [domain, prefix].map(googleResource)
    const ids = []
    t.after(async () => {
      await sql`DELETE FROM sites WHERE host IN (${host},${sub})`
      if (ids.length)
        await sql`DELETE FROM integration_accounts WHERE id IN ${sql(ids)}`
      await sql.end()
    })
    const zones = [{ host, key: 'zone' }]
    const cf = await saveAccount('cloudflare', host, 'first', zones)
    ids.push(cf)
    const g1 = await saveAccount('google', host, 'google1', resources)
    ids.push(g1)
    const g2 = await saveAccount('google', sub, 'google2', resources)
    ids.push(g2)
    const bindings = {
      cloudflare: { accountId: cf, resource: 'zone' },
      google: { accountId: g1, resource: domain },
    }
    await assert.rejects(
      applyBindings(
        [
          { host, bindings },
          {
            host: sub,
            bindings: { google: { accountId: g1, resource: prefix } },
          },
        ],
        'create',
        'UTC',
      ),
    )
    assert.equal((await sql`SELECT id FROM sites WHERE host=${host}`).length, 0)
    const { siteId } = await applyBindings(
      [{ host, bindings }],
      'create',
      'UTC',
    )
    await sql`INSERT INTO sites(host,timezone) VALUES(${sub},'UTC')`
    await sql`INSERT INTO integration_connections(site_id,provider,resource,token) SELECT id,'cloudflare','legacy','old' FROM sites WHERE host=${sub}`
    const other = { google: { accountId: g2, resource: domain } }
    assert.equal(
      (
        await applyBindings(
          [{ host, bindings: other }],
          'create',
          'Asia/Shanghai',
        )
      ).count,
      0,
    )
    assert.equal(
      (
        await applyBindings(
          [
            { host, bindings: other },
            { host: sub, bindings },
          ],
          'match',
        )
      ).count,
      1,
    )
    const library = await integrationLibrary()
    assert.equal(
      library.sites.find((s) => s.host === sub).connections.cloudflare.resource,
      'legacy',
    )
    assert.equal(
      library.sites.find((s) => s.host === host).connections.google.accountId,
      g1,
    )
    assert.ok(library.accounts.every((a) => !('token' in a)))
    await assert.rejects(sql`DELETE FROM integration_accounts WHERE id=${cf}`)
    await assert.rejects(
      saveAccount(
        'cloudflare',
        host,
        'invalid',
        [{ host, key: 'unrelated' }],
        cf,
      ),
    )
    await saveAccount('cloudflare', host, 'second', zones, cf)
    const cloud = await getCloudflare({ siteId, view: 'bots' })
    assert.equal(unseal('cloudflare:' + cloud.accountId, cloud.token), 'second')
    const binding = async () =>
      (
        await sql`SELECT id,token FROM integration_connections WHERE site_id=${siteId} AND provider='google'`
      )[0]
    const initial = await binding()
    assert.equal(initial.token, null)
    await applyBindings([{ host, bindings: other }], 'replace')
    assert.equal((await binding()).id, initial.id)
    let fail = false
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (fail) throw Error('offline')
      if (url.includes('oauth2')) {
        assert.equal(init.body.get('refresh_token'), 'google2')
        return Response.json({ access_token: 'mock' })
      }
      if (!init.body)
        return Response.json({
          siteEntry: [{ siteUrl: domain, permissionLevel: 'siteOwner' }],
        })
      return Response.json({})
    })
    const result = await searchReport(
      { siteId },
      'UTC',
      [],
      reportWindows({ period: '30d' }, 'UTC').current,
    )
    assert.equal(result.error, null)
    assert.ok(await refreshAccount(g2))
    fail = true
    assert.equal(await refreshAccount(g2), false)
    const stale = (await integrationLibrary()).accounts.find((a) => a.id === g2)
    assert.equal(stale.error, 'failed')
    assert.deepEqual(stale.resources, [resources[0]])
    await applyBindings(
      [{ host, bindings: { google: { accountId: g1, resource: prefix } } }],
      'replace',
    )
    assert.notEqual((await binding()).id, initial.id)
  },
)
