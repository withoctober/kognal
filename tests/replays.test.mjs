import { importRows } from '../scripts/wide.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { registerHooks } from 'node:module'
import { issueGrant, verifyGrant } from '../src/server/replays/grant.server.ts'
import { cleanPath } from '../src/lib/page-path.ts'
import { journeys, journeyTiming } from '../scripts/replay-scenes.mjs'

test('demo visits keep all pages on one Shanghai calendar day', () => {
  const midnight = Date.parse('2026-12-12T00:00:00+08:00')
  for (const [, , , , ...pages] of journeys) {
    const { first_ms, local_date } = journeyTiming(midnight - 1000, pages)
    const end = pages.reduce(
      (ms, page) => ms + Math.round(page.duration * 1000),
      first_ms,
    )
    assert.equal(local_date, '2026-12-11')
    assert.ok(first_ms >= midnight - 86400000 && end < midnight)
    assert.deepEqual(journeyTiming(midnight, pages), {
      first_ms: midnight,
      local_date: '2026-12-12',
    })
  }
})

test('sampling and recording deadline belong to the visit, grants to a single page', () => {
  const visit = {
    id: '00000000-0000-4000-8000-000000000000',
    started: Date.now(),
  }
  const settings = { sampleRate: 0.1, maxDurationMin: 5 }
  const args = ['key', 'site', 'example.org', '/pricing']
  const first = issueGrant(...args, 'page1', visit, settings)
  const second = issueGrant(...args, 'page2', visit, settings)
  assert.equal(first.grant.split('.')[1], second.grant.split('.')[1])
  assert.equal(verifyGrant(...args, 'page1', first.grant), visit.id)
  assert.equal(verifyGrant(...args, 'page2', first.grant), undefined)
  assert.equal(
    verifyGrant(
      'key',
      'other',
      'example.org',
      '/pricing',
      'page1',
      first.grant,
    ),
    undefined,
  )
  assert.equal(
    issueGrant(
      ...args,
      'page1',
      { ...visit, started: Date.now() - 301000 },
      settings,
    ),
    undefined,
  )
  assert.equal(
    issueGrant(
      ...args,
      'page1',
      { ...visit, id: 'ff000000-0000-4000-8000-000000000000' },
      settings,
    ),
    undefined,
  )
})

test('long encoded queries keep a stable path for replay grants', () => {
  const visit = { id: randomUUID(), started: Date.now() }
  for (const text of ['汉'.repeat(200), '🌍'.repeat(100), '&&'.repeat(100)]) {
    for (let i = 0; i < 12; i++) {
      const raw = '/search' + 'a'.repeat(i) + '?q=' + encodeURIComponent(text)
      const path = cleanPath(raw, ['q'])
      const serverPath = cleanPath(path, ['q'])
      const ticket = issueGrant('key', 'site', 'host', serverPath, 'page', visit, {
        sampleRate: 1, maxDurationMin: 5,
      })
      assert.equal(verifyGrant('key', 'site', 'host', path, 'page', ticket.grant), visit.id)
      assert.ok(path.length <= 1024)
      assert.ok(text.startsWith(decodeURIComponent(path.split('?q=')[1])))
    }
  }
})

test('a visit crossing midnight keeps its original recording deadline', (t) => {
  const midnight = Date.parse('2025-01-02T00:00:00Z')
  t.mock.method(Date, 'now', () => midnight + 60000)
  const visit = { id: randomUUID(), started: midnight - 60000 }
  const args = ['key', 'site', 'example.org', '/search?q=a', 'page2']
  const ticket = issueGrant(...args, visit, { sampleRate: 1, maxDurationMin: 5 })
  assert.equal(ticket.remaining_ms, 180000)
  assert.equal(verifyGrant(...args, ticket.grant), visit.id)
})

const base = process.env.TEST_REPLAY_URL
test(
  'collect, reorder, stream, delete and expire isolated replay pages',
  { skip: !base },
  async (t) => {
    const hooks = registerHooks({
      resolve(n, c, next) {
        return next(
          n.startsWith('.') &&
            !/\.(ts|mjs|js)$/.test(n) &&
            c.parentURL.includes('/src/')
            ? n + '.ts'
            : n,
          c,
        )
      },
    })
    const { sql } = await import('../scripts/database.mjs')
    const { query, execute, insert } = await import('../scripts/clickhouse.mjs')
    const { list, detail, streamPage, remove } =
      await import('../src/server/replays/read.server.ts')
    const { blobs } = await import('../src/server/replays/blob.server.ts')
    const { pruneSite } =
      await import('../src/server/replays/cleanup.server.ts')
    const siteId = randomUUID(),
      host = siteId + '.test',
      page_id = randomUUID()
    const options = {
      site: { sources: ['blocked.example'], paths: ['/ignore'], excludedReferrers: ['stripe.com'] },
      analytics: { queryKeys: ['plan'], first: true },
      replay: { enabled: true, sampleRate: 1, excludePaths: ['/private*'] },
    }
    const [{ public_key: site }] =
      await sql`INSERT INTO sites(id,host,timezone,options) VALUES(${siteId},${host},'UTC',${sql.json(options)}) RETURNING public_key`
    t.after(async () => {
      hooks.deregister()
      await sql`DELETE FROM sites WHERE id=${siteId}`
      await sql.end()
      for (const table of ['pageviews', 'events', 'page_engagements', 'replay_chunks', 'page_signals'])
        await execute(
          'ALTER TABLE ' +
            table +
            ' DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1',
          { site: siteId },
        )
      await blobs.deleteSite(siteId)
    })
    const origin = 'https://' + host
    const post = (name, data, headers = {}) =>
      fetch(new URL('/api/v1/collect/' + name, base), {
        method: 'POST',
        headers: {
          origin,
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...headers,
        },
        body: Buffer.isBuffer(data) ? data : JSON.stringify(data),
      })
    const send = (...events) =>
      post('events', { site, host, sdk_version: '3.0.0', sdk_variant: 'full', events })
    const config = await fetch(new URL('/api/v1/collect/config?site=' + site + '&host=' + host, base), {
      headers: { origin },
    })
    const { analytics } = await config.json()
    assert.deepEqual(analytics.excluded_referrers, ['stripe.com'])
    assert.deepEqual(analytics.query_keys, ['plan'])
    const path = '/pricing?plan=pro'
    const pv = { type: 'pageview', event_id: page_id, page_id, path }
    assert.equal((await send({ ...pv, path: '/ignore?plan=pro' })).status, 204)
    const result = await send(pv, {
      ...pv,
      type: 'event',
      name: 'signup',
      event_id: randomUUID(),
    })
    assert.equal(result.status, 200)
    const [{ grant }] = (await result.json()).replays
    const visit = grant.split('.')[0]
    // Keep all simulated signals inside the report's end time.
    const now = Date.now() - 2000
    function part(seq, started = now) {
      const timestamp = started + seq * 1000
      const events = seq
        ? [{ type: 5, timestamp, data: { tag: 'end' } }]
        : [
            {
              type: 4,
              timestamp,
              data: { href: origin + path, width: 800, height: 600 },
            },
            {
              type: 2,
              timestamp,
              data: { node: { type: 0, id: 1, childNodes: [] } },
            },
          ]
      return {
        site,
        host,
        page_id,
        path,
        seq,
        grant,
        started_ms: timestamp,
        ended_ms: timestamp,
        viewport_width: 800,
        viewport_height: 600,
        events,
      }
    }
    const gzip = { 'content-encoding': 'gzip' }
    assert.equal(
      (await post('replays', part(0), { origin: 'https://other.test' })).status,
      403,
    )
    assert.equal(
      (await post('replays', { ...part(0), path: '/other' })).status,
      403,
    )
    assert.equal(
      (await post('replays', gzipSync(Buffer.alloc(4194305)), gzip)).status,
      413,
    )
    assert.equal(
      (await post('replays', Buffer.alloc(524289), gzip)).status,
      413,
    )
    assert.equal((await post('replays', part(2))).status, 204)
    const q = { siteId, period: '24h', metric: 'uv' }
    assert.equal((await list(q, 'UTC')).total, 0)
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await post('replays', gzipSync(JSON.stringify(part(0))), gzip)).status,
        204,
      )
    assert.equal((await list(q, 'UTC')).rows[0].incomplete, 1)
    assert.equal(
      (await (await streamPage(siteId, page_id, false)).json()).length,
      2,
    )
    assert.equal((await post('replays', part(1))).status, 204)
    const row = (await list({ ...q, path }, 'UTC')).rows[0]
    assert.equal((await list({ ...q, path }, 'UTC', 0, 0, true)).total, 1)
    assert.equal(
      (await list({ ...q, path: '/absent' }, 'UTC', 0, 0, true)).total,
      0,
    )
    assert.equal(row.duration, 2000)
    assert.equal(row.incomplete, 0)
    assert.equal(row.count, 1)
    assert.equal(row.last_event, 'signup')
    const [page] = (await detail(siteId, visit)).pages
    assert.equal(page.host, host)
    assert.equal(page.started, row.started)
    assert.equal(page.browser, row.browser)
    assert.equal((await detail(siteId, visit)).events[0].name, 'signup')
    assert.equal(
      (await (await streamPage(siteId, page_id, false)).json()).length,
      4,
    )
    assert.equal(
      (
        await fetch(
          new URL(
            '/api/v1/sites/' + siteId + '/replays/pages/' + page_id + '/events',
            base,
          ),
        )
      ).status,
      403,
    )
    const { signalReport } = await import('../src/server/signals.server.ts')
    const { store } = await import('../src/server/storage.server.ts')
    const before = await store.report(q, 'UTC', [])
    const signal = (data, eventMs = now + 800) => ({
      ...pv,
      type: 'signal',
      event_id: randomUUID(),
      event_ms: eventMs,
      signal: data,
    })
    const error = signal({
      kind: 'error',
      message: '异常 token=secret',
      frames: [
        { name: 'renderPreview', script: 'https://a.test/test.js?secret', line: 12, col: 1 },
        { name: 'user@example.org', script: 'file:///private/secret', line: 2, col: 1 },
      ],
      script: 'https://example.test/test.js?private',
      line: 12,
      col: 1,
    })
    assert.equal((await send(error)).status, 204)
    assert.equal((await signalReport(q, 'UTC', 'errors')).issues.length, 0)
    const { performanceReport, performanceRanking } =
      await import('../src/server/performance.server.ts')
    const vitals = {
      kind: 'vitals',
      seq: 2,
      CLS: 0,
      LCP: 2500,
      FCP: 3000,
      TTFB: 1801,
      lcpParts: [500, 0, 1000, 1000],
    }
    await send(signal(vitals))
    const empty = await performanceReport(q, 'UTC')
    assert.deepEqual(empty.summary, [])
    assert.equal(empty.hasSamples, false)
    await t.test('install switches survive saving an earlier general settings draft', async () => {
      const { siteChanges } = await import('../src/lib/management.ts')
      const { updateOptions } = await import('../src/server/management.server.ts')
      const save = (changes) => updateOptions(siteId, host, siteChanges.parse(changes))
      const toggle = (feature, enabled) => save({ section: 'feature', feature, enabled })
      const draft = await toggle('replay', false)
      assert.equal(draft.replay.enabled, false)
      const edited = await save({ section: 'replay', replay: { maxDurationMin: 8 } })
      assert.equal(edited.replay.enabled, false)
      assert.equal(edited.replay.maxDurationMin, 8)
      assert.equal(edited.replay.sampleRate, 1)
      assert.deepEqual(edited.replay.excludePaths, ['/private*'])
      const enabled = await toggle('performance', true)
      assert.equal(enabled.analytics.performance, true)
      assert.equal('errors' in enabled.analytics, false)
      const disabled = await toggle('performance', false)
      assert.equal(disabled.analytics.performance, false)
      for (const key of ['performance', 'heatmaps', 'replay'])
        await toggle(key, true)
      const saved = await save({ section: 'general', site: { hosts: [] }, analytics: draft.analytics })
      assert.ok(saved.analytics.performance && saved.analytics.heatmaps)
      assert.equal(saved.replay.enabled, true)
      assert.equal(saved.replay.sampleRate, 1)
      assert.deepEqual(saved.replay.excludePaths, ['/private*'])
      assert.deepEqual(saved.site.paths, ['/ignore'])
    })
    // Shared fixture for all signal tests, independent of the settings test.
    await sql`UPDATE sites SET options=${sql.json({
      ...options, analytics: { ...options.analytics, performance: true, heatmaps: true },
    })} WHERE id=${siteId}`
    await t.test(
      'vitals are opt-in, use the page timestamp and deduplicate complete snapshots',
      async () => {
        const later = signal(vitals, now + 2 * 86400000)
        assert.equal(
          (
            await send(
              later,
              later,
              signal({ kind: 'vitals', seq: 1, LCP: 5000 }),
              { ...signal(vitals), path: '/wrong' },
            )
          ).status,
          204,
        )
        const result = await performanceReport(q, 'UTC')
        assert.equal('ranking' in result, false)
        const ranking = await performanceRanking(q, 'UTC', 'path', result.at)
        const stats = Object.fromEntries(
          result.summary.map((r) => [r.metric, r]),
        )
        assert.equal(stats.LCP.samples, 1)
        assert.equal(stats.LCP.p75, 2500)
        assert.equal(stats.LCP.good, 1)
        assert.deepEqual(stats.LCP.parts, vitals.lcpParts)
        assert.equal(stats.CLS.p75, 0)
        assert.equal(stats.INP, undefined)
        assert.equal(stats.FCP.poor, 0)
        assert.equal(stats.TTFB.poor, 1)
        assert.deepEqual(
          ranking.find((r) => r.metric === 'TTFB').replay,
          [visit, page_id],
        )
        assert.deepEqual(
          ranking.find((r) => r.metric === 'LCP').replay,
          ['', ''],
        )
        assert.equal(result.trend.length, 4)
        assert.ok(
          ranking.every((r) => r.label === path && r.domain === host),
        )
        for (const dim of ['device', 'browser', 'country']) {
          const rows = await performanceRanking(q, 'UTC', dim, result.at)
          assert.equal(rows.length, 4)
          assert.ok(rows.every((r) => r.domain === '' && r.p75 === stats[r.metric].p75))
        }
        const filtered = await performanceReport({ ...q, path: '/wrong' }, 'UTC')
        assert.deepEqual(filtered.summary, [])
        assert.deepEqual(
          await performanceRanking({ ...q, path: '/wrong' }, 'UTC', 'path', filtered.at),
          [],
        )
        assert.equal(filtered.hasSamples, true)
        assert.equal((await send(signal({ ...vitals, INP: -1 }))).status, 400)
      },
    )
    const click = signal({ kind: 'click', x: 77, y: 66, target: 'button:0.1' })
    assert.equal(
      (
        await send(
          error,
          click,
          signal({ kind: 'scroll', y: 23 }, now + 500),
        )
      ).status,
      204,
    )
    assert.equal(
      (
        await send(
          error,
          click,
          signal({ kind: 'scroll', y: 82 }, now + 950),
          { ...error, path: '/other', event_id: randomUUID() },
        )
      ).status,
      204,
    )
    const report = (options = {}, key) => signalReport(q, 'UTC', 'errors', key, options)
    const listErrors = await report()
    const issueId = listErrors.issues[0].key
    assert.equal(listErrors.summary.total, 1)
    assert.equal(listErrors.summary.visits, 1)
    assert.equal(listErrors.summary.trend.reduce((a,b) => a+b, 0), 1)
    assert.equal(listErrors.issues[0].status, 'active')
    const errors = await report({}, issueId)
    assert.deepEqual(errors.occurrences[0].frames, [
      { name: 'renderPreview', script: '/test.js', line: 12, col: 1 },
    ])
    assert.equal((await report({ keyword: '异常 renderpreview' })).issues.length, 1)
    assert.equal((await report({ keyword: 'secret' })).summary.total, 0)
    assert.equal((await report({}, '0000')).active, undefined)
    assert.equal(errors.active.occurrences, 1)
    assert.equal(errors.active.script, '/test.js')
    assert.ok(!errors.active.message.includes('secret'))
    assert.equal(errors.occurrences[0].ms, 800)
    assert.equal(
      (await detail(siteId, visit)).events.at(-1).name,
      '前端错误 · 异常 [隐藏]',
    )
    assert.equal(errors.occurrences[0].visit, visit)
    const heat = await signalReport(q, 'UTC', 'heatmaps')
    assert.equal(heat.active.samples, 1)
    assert.equal(heat.active.clicks, 1)
    assert.equal(heat.cells.find((c) => c.x === -1).y, 82)
    assert.equal(heat.snapshot.page, page_id)
    assert.equal(heat.snapshot.width, 800)
    await t.test('collection diagnostics count valid pages, custom events and replay coverage', async () => {
      const { diagnostics } = await import('../src/server/diagnostics.server.ts')
      const health = await diagnostics(siteId)
      assert.equal(health.sdk, '3.0.0')
      assert.equal(health.variant, 'full')
      assert.equal(health.pv, 1)
      assert.equal(health.recorded, 1)
      assert.equal(health.sampling, 1)
      assert.deepEqual(health.events.map((e) => [e.name, e.hits]), [['signup', 1]])
    })
    assert.equal(heat.cells.find((c) => c.target === 'button:0.1').n, 1)
    const firstChunk = await streamPage(siteId, page_id, false, true)
    assert.equal((await firstChunk.json()).length, 2)
    assert.equal(heat.cells.find((c) => c.x === 77).page, page_id)
    assert.deepEqual((await store.report(q, 'UTC', [])).totals, before.totals)
    assert.equal(
      (await signalReport({ ...q, path: '/absent' }, 'UTC', 'errors')).issues
        .length,
      0,
    )
    await t.test('diagnostics stay on the filtered page of a multi-page visit', async () => {
      const other = randomUUID()
      const next = await send(
        { ...pv, path: '/other', page_id: other, event_id: other },
        { ...click, path: '/other', page_id: other, event_id: randomUUID() },
        {
          ...signal({ kind: 'click', x: 77, y: 66, target: 'a#secret' }),
          path: '/other', page_id: other,
        },
        { ...signal({ kind: 'click', x: 80, y: 22 }), path: '/other', page_id: other },
      )
      assert.equal(next.status, 200)
      assert.equal((await next.json()).replays[0].grant.split('.')[0], visit)
      assert.equal((await signalReport(q, 'UTC', 'heatmaps')).list.length, 2)
      const separate = await signalReport({ ...q, path: '/other' }, 'UTC', 'heatmaps')
      assert.equal(separate.snapshot, undefined)
      assert.equal(separate.active.clicks, 3)
      assert.equal(separate.cells.find((c) => c.x === 77).n, 2)
      assert.deepEqual(separate.cells.filter(c => c.target).map(c => c.target), ['button:0.1'])
      assert.equal(separate.cells.find((c) => c.target).visit, '')
      const filtered = await signalReport({ ...q, path }, 'UTC', 'heatmaps')
      assert.deepEqual(filtered.list.map((item) => item.path), [path])
    })
    await t.test('error resolution, regression and ignoring are site-wide', async () => {
      const { changeIssue } = await import('../src/server/errors.server.ts')
      await assert.rejects(changeIssue(randomUUID(), issueId, 'resolved'))
      await changeIssue(siteId, issueId, 'resolved')
      assert.equal((await report()).summary.total, 0)
      assert.equal((await report({ state: 'resolved' })).issues[0].key, issueId)
      assert.equal((await report({}, issueId)).active.status, 'resolved')
      const repeat = (ms) => send({
        ...error, event_id: randomUUID(), event_ms: now + ms,
      })
      assert.equal((await repeat(1200)).status, 204)
      const reopened = await report()
      assert.equal(reopened.issues[0].occurrences, 2)
      assert.equal(reopened.issues[0].visits, 1)
      assert.equal(reopened.issues[0].status, 'active')
      await changeIssue(siteId, issueId, 'ignored')
      assert.equal((await repeat(1300)).status, 204)
      assert.equal((await report()).summary.total, 0)
      assert.equal((await report({ state:'ignored' })).issues[0].occurrences, 3)
      await changeIssue(siteId, issueId, 'active')
      assert.equal((await report()).summary.total, 1)
    })
    await remove(siteId, visit)
    assert.equal((await signalReport(q, 'UTC', 'heatmaps')).snapshot, undefined)
    assert.equal(
      (await report({}, issueId)).occurrences[0].visit,
      '',
    )
    assert.equal((await post('replays', part(3))).status, 403)
    assert.equal((await streamPage(siteId, page_id, false)).status, 404)
    await t.test('issue search and detail include older records beyond the first page', async () => {
      const extra = Array.from({length: 21}, (_,i) => ({
        site_id: siteId, page_id, event_id: randomUUID(),
        local_date: new Date(now).toISOString().slice(0,10),
        event_ms: now - i, kind: 'rejection', message: 'Legacy ' + i,
      }))
      await importRows('page_signals', extra)
      const options = { keyword: 'legacy', order: 'latest' }
      const pageTwo = await report({ ...options, pageIndex: 1 })
      assert.equal(pageTwo.summary.total, 21)
      assert.equal(pageTwo.issues.length, 1)
      assert.equal(pageTwo.issues[0].message, 'Legacy 20')
      const legacy = await report(options, pageTwo.issues[0].key)
      assert.deepEqual(legacy.occurrences[0].frames, [])
      assert.equal(legacy.occurrences[0].visit, '')
      assert.equal((await report({...options,order:'first'})).issues[0].message, 'Legacy 20')
    })
    await t.test('full SDK page verdicts and concurrent exit batch preserve one PV', async () => {
      const id = randomUUID()
      const view = { ...pv, page_id: id, event_id: id, path: '/quick' }
      const exit = {
        ...signal({ ...vitals, INP: 204, inpParts: [4, 100, 1000000], inpTarget: 'data:checkout.submit' }),
        page_id: id, path: view.path,
      }
      const denied = await send({ ...view, path: '/ignore' }, { ...exit, path: '/ignore' })
      assert.equal((await denied.json()).performance_allowed, false)
      const responses = await Promise.all([send(view), send(view, exit)])
      for (const response of responses)
        assert.equal((await response.json()).performance_allowed, true)
      const [pages] = await query(
        'SELECT count() AS n FROM pageviews WHERE site_id={site:UUID} AND page_id={id:UUID}',
        { site: siteId, id },
      )
      assert.equal(pages.n, 1)
      const report = await performanceReport({ ...q, path: view.path }, 'UTC')
      const inp = report.summary.find((m) => m.metric === 'INP')
      assert.equal(inp.samples, 1)
      assert.equal(inp.p75, 204)
      assert.deepEqual(inp.parts, [])
      const [raw] = await query(
        'SELECT inp_target, inp_parts, target FROM page_signals WHERE site_id={site:UUID} AND page_id={id:UUID}',
        { site: siteId, id },
      )
      assert.deepEqual(raw, { inp_target: 'data:checkout.submit', inp_parts: [], target: '' })
    })
    await t.test('Lite cannot get a replay grant or store vitals', async () => {
      const id = randomUUID()
      const result = await post('events', {
        site, host, sdk_version: '3.0.0', sdk_variant: 'lite',
        events: [
          { ...pv, page_id: id, event_id: id, path: '/lite' },
          { ...signal(vitals), page_id: id, path: '/lite' },
        ],
      })
      assert.equal(result.status, 204)
      const report = await performanceReport({ ...q, path: '/lite' }, 'UTC')
      assert.deepEqual(report.summary, [])
    })
    await t.test('a long Chinese query survives collection and replay upload', async () => {
      const id = randomUUID()
      const path = cleanPath('/search?plan=' + '汉'.repeat(200), analytics.query_keys)
      const response = await send({
        ...pv, page_id: id, event_id: id, anonymous_id: randomUUID(), path,
      })
      assert.equal(response.status, 200)
      const [ticket] = (await response.json()).replays
      assert.equal(ticket?.page_id, id)
      const chunk = { ...part(0), page_id: id, path, grant: ticket.grant }
      assert.equal((await post('replays', chunk)).status, 204)
      assert.equal((await streamPage(siteId, id, false)).status, 200)
      await remove(siteId, ticket.grant.split('.')[0])
    })
    const blocked = randomUUID()
    const ignored = await send({
      ...pv,
      page_id: blocked,
      event_id: blocked,
      referrer_host: 'blocked.example',
    })
    assert.equal((await ignored.json()).performance_allowed, false)
    const [count] = await query(
      'SELECT count() + (SELECT count() FROM events WHERE site_id={site:UUID}) AS n FROM pageviews WHERE site_id={site:UUID}',
      { site: siteId },
    )
    assert.equal(count.n, 6) // five page views and signup, without diagnostics or the blocked view
    const oldMs = Date.now() - 3 * 86400000
    const date = new Date(oldMs).toISOString().slice(0, 10)
    const key = [siteId, date, page_id, '0.json.gz'].join('/')
    await blobs.put(key, gzipSync('[]'))
    await importRows('replay_chunks', [
      {
        site_id: siteId,
        visit_id: visit,
        page_id,
        seq: 0,
        event_ms: oldMs,
        local_date: date,
        storage_key: key,
      },
    ])
    await pruneSite(siteId, 'UTC', 1)
    assert.equal(await blobs.get(key), null)
    const [expired] = await query(
      'SELECT count() AS n FROM replay_chunks WHERE site_id={site:UUID}',
      { site: siteId },
    )
    assert.equal(expired.n, 0)
    await t.test('v4 shares session and attribution across five tables, retries, login and network changes', async () => {
      const settings = {...options,analytics:{...options.analytics,retention:true,performance:true}}
      await sql`UPDATE sites SET options=${sql.json(settings)} WHERE id=${siteId}`
      const id=randomUUID(), at=Date.now()-12000
      const page={session_id:randomUUID(),visitor_id:randomUUID(),session_seq:1,
        page_time:at,session_start:at,entry_path:'/start',first_seen_at:at-3600000,visit_count:2,
        first:{utm:{source:'google'}},last_non_direct:{utm:{source:'google'}},
        environment:'prod',app_version:'2',screen_width:1200,language:'fr'}
      const view={...pv,event_id:id,page_id:id,event_ms:at}
      const payload={site,host,page,sdk_version:'4.0.0',sdk_variant:'full',events:[view]}
      const [a,b]=await Promise.all([post('events',payload),post('events',payload)])
      assert.equal(b.status,200)
      const ticket=(await a.json()).replays[0]
      assert.equal(ticket.grant.split('.')[0],page.session_id)
      const action={...view,type:'event',name:'paid',event_id:randomUUID(),user_id:'login',event_ms:1}
      const events=[action, {...view,type:'snapshot',event_id:randomUUID(),visible_ms:11000,event_ms:Date.now()},
        {...view,type:'signal',event_id:randomUUID(),signal:{kind:'error',message:'wide'}}]
      assert.ok(Buffer.byteLength(JSON.stringify({...payload,events}))<16384)
      assert.equal((await post('events',{...payload,events},{'x-forwarded-for':'1.1.1.1'})).status,204)
      assert.equal((await post('replays',{...part(0, at),page,user_id:'login',page_id:id,grant:ticket.grant})).status,204)
      for (const table of ['pageviews','events','page_engagements','page_signals','replay_chunks']) {
        const rows=await query(`SELECT session_id,visitor_id,entry_path,source,first_source,last_source,language,user_id,event_ms
          FROM ${table} WHERE site_id={site:UUID} AND page_id={id:UUID}`,{site:siteId,id})
        assert.equal(rows.length,1,table)
        const [row]=rows
        assert.equal(row.session_id,page.session_id)
        assert.equal(row.visitor_id,page.visitor_id)
        assert.equal(row.source,'直接或未知')
        assert.equal(row.first_source,'Google')
        assert.equal(row.last_source,'Google')
        assert.equal(row.entry_path,'/start')
        assert.equal(row.language,'fr')
        assert.equal(row.user_id,['events','replay_chunks'].includes(table)?'login':'')
        assert.ok(row.event_ms>=at)
      }
    })
    await t.test('late vitals from a >24h-old tab stay pinned to the original page_time', async () => {
      const oldPage = randomUUID()
      const oldMs = Date.now() - 30 * 3600000
      await importRows('analytics_events', [{
        site_id: siteId, event_id: oldPage, page_id: oldPage, visit_id: randomUUID(),
        visitor_key: randomUUID(), visit_seq: 1, type: 'pageview', host, path: '/long-tab',
        title: '', event_ms: oldMs, local_date: new Date(oldMs).toISOString().slice(0, 10),
        user_id: '', quality_reason: '', bot_category: '', retain: 0, visit_count: 1,
        first_ms: 0, context: '{}', common_props: '{}', props: '{}', attributes: {},
      }])
      const late = {
        site, host, sdk_version: '4.0.0', sdk_variant: 'full',
        page: {
          session_id: randomUUID(), visitor_id: randomUUID(), session_seq: 1,
          page_time: oldMs, session_start: oldMs, entry_path: '/long-tab',
          environment: 'prod', app_version: '2', screen_width: 1200, language: 'en',
        },
        events: [{ ...signal({ ...vitals, seq: 2, INP: 180, inpTarget: 'button' }), page_id: oldPage, path: '/long-tab' }],
      }
      assert.equal((await post('events', late)).status, 204)
      const [pinned] = await query(
        "SELECT toString(event_date) AS event_date, toUnixTimestamp64Milli(page_time) AS page_ms FROM page_signals WHERE site_id={site:UUID} AND page_id={id:UUID} AND kind='vitals'",
        { site: siteId, id: oldPage },
      )
      assert.equal(pinned.event_date, new Date(oldMs).toISOString().slice(0, 10))
      assert.equal(pinned.page_ms, oldMs)
    })
  },
)

test('timeline uses recorded page durations and preserves simultaneous events', async () => {
  const { buildTimeline } = await import('../src/lib/replay-timeline.ts')
  const { timeline, total, items } = buildTimeline(
    [
      { page_id: 'a', start_ms: 500, end_ms: 2500, url_path: '/' },
      { page_id: 'b', start_ms: 30000, end_ms: 34000, url_path: '/tools' },
    ],
    [
      { page_id: 'b', name: 'download', at: 40000 },
      { page_id: 'b', name: 'start', at: 31000 },
      { page_id: 'b', name: 'finish', at: 31000 },
      { page_id: 'a', name: 'early', at: 100 },
      { page_id: 'missing', name: 'excluded', at: 4000 },
    ],
  )
  assert.equal(total, 6000)
  assert.equal(timeline[1].offset, 2000)
  assert.deepEqual(
    items.map((item) => [item.name, item.at]),
    [
      ['', 0],
      ['early', 0],
      ['', 2000],
      ['start', 3000],
      ['finish', 3000],
      ['download', 5999],
    ],
  )
})

test('idle markers span long gaps between recorded interactions in visit time', async () => {
  const { idleRanges } = await import('../src/lib/replay-timeline.ts')
  const events = [
    { type: 4, timestamp: 2000 },
    { type: 3, timestamp: 3000, data: { source: 2 } },
    { type: 3, timestamp: 5000, data: { source: 0 } },
    { type: 3, timestamp: 15000, data: { source: 1 } },
    { type: 3, timestamp: 17000, data: { source: 2 } },
  ]
  assert.deepEqual(idleRanges(events, 7000), [{ start: 8000, end: 20000 }])
})

test('replay sandbox preparation labels blocked regions, blocks referrer weakening and avoids rrweb CSP neutering', async () => {
  const {
    BLOCKED_NODE_STYLE_RULES,
    REPLAY_SANDBOX_CSP,
    hardenReplayDocument,
    prepareReplayEvents,
  } = await import('../src/lib/replay-sandbox.ts')
  const events = [
    {
      type: 2,
      timestamp: 1000,
      data: {
        node: {
          type: 0,
          id: 1,
          childNodes: [
            {
              type: 2,
              id: 2,
              tagName: 'html',
              attributes: {},
              childNodes: [
                {
                  type: 2,
                  id: 3,
                  tagName: 'head',
                  attributes: {},
                  childNodes: [
                    {
                      type: 2,
                      id: 4,
                      tagName: 'meta',
                      attributes: {
                        'http-equiv': 'Content-Security-Policy',
                        content: 'default-src *',
                      },
                      childNodes: [],
                    },
                    {
                      type: 2,
                      id: 5,
                      tagName: 'base',
                      attributes: { href: 'https://evil.test/' },
                      childNodes: [],
                    },
                  ],
                },
                {
                  type: 2,
                  id: 6,
                  tagName: 'body',
                  attributes: {},
                  childNodes: [
                    {
                      type: 2,
                      id: 7,
                      tagName: 'img',
                      attributes: {
                        src: 'https://site.test/logo.webp',
                        referrerPolicy: 'unsafe-url',
                      },
                      childNodes: [],
                    },
                    {
                      type: 2,
                      id: 8,
                      tagName: 'section',
                      attributes: {
                        class: 'kognal-block',
                        rr_width: '1184px',
                        rr_height: '520px',
                      },
                      childNodes: [],
                    },
                    {
                      type: 2,
                      id: 9,
                      tagName: 'div',
                      attributes: {
                        class: 'private-chip',
                        rr_width: '60px',
                        rr_height: '24px',
                      },
                      childNodes: [],
                    },
                    {
                      type: 2,
                      id: 10,
                      tagName: 'div',
                      attributes: {
                        class: 'hidden-block',
                        rr_width: '0px',
                        rr_height: '0px',
                      },
                      childNodes: [],
                    },
                    {
                      type: 2,
                      id: 11,
                      tagName: 'div',
                      attributes: {
                        'data-kognal-blocked': 'true',
                        'data-kognal-blocked-label': 'Spoofed',
                      },
                      childNodes: [],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    {
      type: 3,
      timestamp: 1500,
      data: {
        source: 0,
        adds: [
          {
            node: {
              type: 2,
              id: 20,
              tagName: 'div',
              attributes: { rr_width: '300px', rr_height: '120px' },
              childNodes: [],
            },
          },
        ],
        attributes: [
          {
            id: 11,
            attributes: {
              'data-kognal-blocked': 'true',
              referrerpolicy: 'unsafe-url',
              referrerPolicy: 'origin',
              class: 'updated',
            },
          },
        ],
      },
    },
  ]

  prepareReplayEvents(events, 'Hidden for privacy')
  // Running a second time must remain idempotent.
  prepareReplayEvents(events, 'Hidden for privacy')

  const html = events[0].data.node.childNodes[0]
  const [head, body] = html.childNodes
  // Serialized <head> must only inject referrer meta (CSP is applied via DOM so
  // rrweb-snapshot cannot neuter its content attribute to csp-content).
  assert.equal(head.childNodes[0].attributes.name, 'referrer')
  assert.equal(head.childNodes[0].attributes.content, 'no-referrer')
  assert.equal(
    head.childNodes.some(
      (n) =>
        String(n.attributes?.['http-equiv'] ?? '').toLowerCase() ===
        'content-security-policy',
    ),
    false,
  )
  // Untrusted recorded meta CSP and base href are neutralized in place.
  assert.deepEqual(head.childNodes[1].attributes, {})
  assert.deepEqual(head.childNodes[2].attributes, {})
  assert.equal(head.childNodes.length, 3)

  const [img, bigBlocked, smallBlocked, zeroBlocked, spoofed] = body.childNodes
  assert.equal(img.attributes.referrerpolicy, 'no-referrer')
  assert.equal(img.attributes.referrerPolicy, undefined)
  assert.equal(bigBlocked.attributes['data-kognal-blocked'], 'true')
  assert.equal(bigBlocked.attributes['data-kognal-blocked-label'], 'Hidden for privacy')
  assert.equal(smallBlocked.attributes['data-kognal-blocked'], 'true')
  assert.equal(smallBlocked.attributes['data-kognal-blocked-label'], undefined)
  assert.equal(zeroBlocked.attributes['data-kognal-blocked'], undefined)
  assert.equal(spoofed.attributes['data-kognal-blocked'], undefined)
  assert.equal(spoofed.attributes['data-kognal-blocked-label'], undefined)

  const addedBlocked = events[1].data.adds[0].node
  assert.equal(addedBlocked.attributes['data-kognal-blocked'], 'true')
  assert.equal(addedBlocked.attributes['data-kognal-blocked-label'], 'Hidden for privacy')
  assert.deepEqual(events[1].data.attributes[0].attributes, { class: 'updated' })

  // Blocked placeholder CSS resists page ::after overrides and spans CSS Grid containers.
  const labelRule = BLOCKED_NODE_STYLE_RULES.find((rule) =>
    rule.includes('[data-kognal-blocked-label]::after'),
  )
  assert.match(labelRule, /content:\s*attr\(data-kognal-blocked-label\)\s*!important/)
  assert.match(labelRule, /grid-column:\s*1 \/ -1\s*!important/)
  assert.match(labelRule, /grid-row:\s*1 \/ -1\s*!important/)

  // hardenReplayDocument replaces rrweb-neutered CSP tags (csp-content without content)
  // and weak referrer tags with enforceable policies.
  const headChildren = []
  function makeMeta(initial = {}) {
    const attrs = { ...initial }
    const el = {
      tagName: 'META',
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => {
        attrs[k] = String(v)
      },
      set httpEquiv(v) {
        attrs['http-equiv'] = v
      },
      set name(v) {
        attrs.name = v
      },
      set content(v) {
        attrs.content = v
      },
      remove: () => {
        const idx = headChildren.indexOf(el)
        if (idx !== -1) headChildren.splice(idx, 1)
      },
    }
    return el
  }
  headChildren.push(
    makeMeta({
      'http-equiv': 'Content-Security-Policy',
      'csp-content': REPLAY_SANDBOX_CSP,
    }),
    makeMeta({ name: 'referrer', content: 'unsafe-url' }),
  )
  const fakeDoc = {
    head: {
      querySelectorAll: (sel) => {
        if (sel === 'meta[http-equiv]')
          return headChildren.filter((el) => el.getAttribute('http-equiv') !== null)
        if (sel === 'meta[name]')
          return headChildren.filter((el) => el.getAttribute('name') !== null)
        return []
      },
      prepend: (el) => headChildren.unshift(el),
    },
    createElement: () => makeMeta(),
  }

  hardenReplayDocument(fakeDoc)
  hardenReplayDocument(fakeDoc)

  assert.equal(headChildren.length, 2)
  assert.equal(headChildren[0].getAttribute('http-equiv'), 'Content-Security-Policy')
  assert.equal(headChildren[0].getAttribute('content'), REPLAY_SANDBOX_CSP)
  assert.match(REPLAY_SANDBOX_CSP, /img-src data: https: http:/)
  assert.match(REPLAY_SANDBOX_CSP, /default-src 'none'/)
  assert.equal(headChildren[1].getAttribute('name'), 'referrer')
  assert.equal(headChildren[1].getAttribute('content'), 'no-referrer')
})
