import { importRows, uuid } from '../scripts/wide.mjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'

test('async inserts use a fixed 40 ms window and wait for the flush', async (t) => {
  const { insert } = await import('../scripts/clickhouse.mjs')
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response())
  await insert('events', [{ name: 'signup' }])
  const params = fetch.mock.calls[0].arguments[0].searchParams
  assert.equal(params.get('async_insert'), '1')
  assert.equal(params.get('wait_for_async_insert'), '1')
  assert.equal(params.get('async_insert_busy_timeout_min_ms'), '40')
  assert.equal(params.get('async_insert_busy_timeout_max_ms'), '40')
})

test(
  'PostgreSQL configuration and ClickHouse analytics',
  { skip: process.env.TEST_ANALYTICS !== '1' },
  async (t) => {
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
    const { sql } = await import('../scripts/database.mjs')
    const { store } = await import('../src/server/storage.server.ts')
    const { execute, query, insert } = await import('../scripts/clickhouse.mjs')
    const siteId = randomUUID(),
      host = siteId + '.test'
    const site = { site: siteId }
    await sql`INSERT INTO sites(id,host,timezone) VALUES(${siteId},${host},'UTC')`
    t.after(async () => {
      hooks.deregister()
      await sql`DELETE FROM sites WHERE id=${siteId}`
      await sql.end()
      for (const table of ['pageviews', 'events', 'page_engagements', 'bot_requests'])
        await execute(
          `ALTER TABLE ${table} DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1`,
          site,
        )
    })
    const steps = ['start', 'signup', 'paid'].map((value, i) => ({
      kind: 'event',
      value,
      props: i === 2 ? { paid: true } : {},
    }))
    await sql`INSERT INTO funnels(site_id,label,steps) VALUES(${siteId},'fixture',${sql.json(steps)})`
    const start = Date.parse('2026-01-01T23:59:59Z')
    const q = {
      siteId,
      period: 'custom',
      from: '2026-01-01',
      to: '2026-01-01',
      metric: 'uv',
    }
    const report = (filters = {}) =>
      store.report({ ...q, ...filters }, 'UTC', [])
    await t.test('last 24 hours loads the web vitals report on a new site', async () => {
      const { performanceReport, performanceRanking } = await import('../src/server/performance.server.ts')
      const result = await performanceReport({ siteId, period: '24h' }, 'UTC')
      assert.deepEqual(result.summary, [])
      assert.equal(result.hasSamples, false)
      assert.deepEqual(
        await performanceRanking({ siteId, period: '24h' }, 'UTC', 'country', result.at),
        [],
      )
    })
    await t.test(
      'site overview returns only individual sites and separates rolling days',
      async () => {
        const second = randomUUID()
        const page = (hours, id = siteId) => ({
          site_id: id,
          event_id: randomUUID(),
          event_ms: Date.now() - hours * 3600000,
          visitor_key: 'same-key',
          visit_id: 'same-visit',
          type: 'pageview',
        })
        t.after(() =>
          execute(
            'ALTER TABLE pageviews DELETE WHERE site_id={id:UUID} SETTINGS mutations_sync=1',
            { id: second },
          ),
        )
        await importRows('analytics_events', [
          page(0.5),
          page(1.5),
          page(24.5),
          page(49),
          page(0.5, second),
          { ...page(0.5), type: 'event' },
          { ...page(0.5), visit_id: '', bot_category: 'crawler' },
        ])
        const rows = await store.summary([siteId, second])
        assert.equal(rows.length, 2)
        const site = rows.find((r) => r.id === siteId)
        const other = rows.find((r) => r.id === second)
        assert.deepEqual([site.uv, site.previousUv], [1, 1])
        assert.deepEqual([other.uv, other.previousUv], [1, 0])
        assert.deepEqual(site.hourly, [...Array(22).fill(0), 1, 1])
        assert.deepEqual(other.hourly, [...Array(23).fill(0), 1])
      },
    )
    const rows = []
    function hit(person, visit, offset, action, props = {}) {
      const event_ms = start + offset * 1000
      const pv = action.startsWith('/')
      rows.push({
        site_id: siteId,
        event_id: randomUUID(),
        event_ms,
        local_date: new Date(event_ms).toISOString().slice(0, 10),
        visit_id: person + visit,
        page_id: uuid(person + visit),
        visit_seq: rows.length + 1,
        visitor_key: person,
        type: pv ? 'pageview' : 'event',
        path: pv ? action : '/',
        name: pv ? '' : action,
        props: JSON.stringify(props),
        attributes: {
          channel: '搜索',
          source: visit === 'a' ? 'Google' : 'GitHub',
          device: '手机',
          country: 'CN',
        },
      })
    }
    await t.test(
      'ordered funnel across visits, exact deadlines, typed properties and entry attribution',
      async () => {
        for (const seconds of [
          2, 1800, 1800.001, 86400, 86401, 604800, 604801, 2592000, 2592001,
        ]) {
          const person = String(seconds)
          hit(person, 'a', -2, '/')
          hit(person, 'a', -1, 'signup')
          hit(person, 'a', 0, 'start')
          hit(person, 'a', 0.5, 'start')
          hit(person, 'b', 1, 'signup')
          hit(person, 'b', 1.5, 'paid', { paid: 'true' })
          hit(person, 'b', seconds, 'paid', { paid: true })
          hit(person, 'b', seconds + 1, 'paid', { paid: true })
        }
        hit('x', 'a', 0, '/')
        hit('x', 'a', 0, 'start')
        hit('y', 'a', 0, '/')
        hit('y', 'a', 0, 'signup', { plan: 'free' })
        hit('z', 'a', 1, '/')
        hit('z', 'a', 2, 'start')
        await importRows('analytics_events', rows)
        const result = await report({ source: 'Google' })
        assert.equal(result.totals.pv, 11)
        const quality = await report({ view: 'quality' })
        assert.equal(quality.traffic.counts.total.reduce((a, b) => a + b), 11)
        const { overview, details } = await store.dashboard(
          { ...q, source: 'Google' },
          'UTC',
          [],
        )
        const complete = await details
        assert.deepEqual(overview.totals, result.totals)
        assert.deepEqual(complete.funnelResult, result.funnelResult)
        assert.deepEqual(complete.rows.source, result.rows.source)
        assert.equal(complete.rows.property, undefined)
        const options = await store.ranking(
          { ...q, source: 'Google' }, 'UTC', [], 'property',
        )
        assert.deepEqual(options, [{ label: 'plan="free"', visitors: 1, count: 1 }])
        const w = result.funnelResult.windows
        assert.deepEqual(
          w.map((r) => r.totals),
          [
            [10, 9, 2],
            [10, 9, 4],
            [10, 9, 6],
            [10, 9, 8],
          ],
        )
        assert.deepEqual(w[0].losses, [0, 1, 7])
        assert.equal(w[0].totalSeconds, 901)
        assert.deepEqual(w[0].stepSeconds, [null, 1, 900])
        for (const r of w)
          assert.deepEqual(r.breakdown[0].rows, [
            { label: 'Google', counts: r.totals },
          ])
        const empty = (await report({ source: 'GitHub' })).funnelResult
          .windows[0]
        assert.deepEqual(empty.totals, [0, 0, 0])
        assert.equal(empty.totalSeconds, null)
      },
    )
    await t.test(
      'journey selection counts exits only within its branch',
      async () => {
        const paths = async (trail) =>
          (
            await store.behavior(
              {
                ...q,
                options: {
                  kind: 'journeys',
                  anchor: '',
                  fold: false,
                  reverse: false,
                  trail,
                },
              },
              'UTC',
              [],
            )
          ).columns
        const columns = await paths(['p/', 'esignup'])
        assert.deepEqual(
          columns.map((c) => c.total),
          [11, 11, 10],
        )
        assert.deepEqual(columns[2].rows, [
          { node: 'estart', count: 9 },
          { node: '', count: 1 },
        ])
        assert.deepEqual(await paths(undefined), columns)
        assert.equal((await paths([])).length, 1)
      },
    )
    await t.test('a first visit crossing midnight only counts as new on its first day', async () => {
      const first = Date.parse('2025-09-01T23:59:00Z')
      await importRows('analytics_events', [first, first + 120000].map((event_ms, i) => ({
        site_id: siteId, event_id: randomUUID(), host, event_ms,
        local_date: new Date(event_ms).toISOString().slice(0, 10),
        visitor_key: 'midnight', visit_id: 'overnight', visit_seq: i + 1,
        visit_count: 1, first_ms: first, type: 'pageview', path: '/night',
      })))
      for (const [day, expected] of [['2025-09-01', 1], ['2025-09-02', 0]]) {
        const { totals } = await report({ from: day, to: day })
        assert.equal(totals.uv, 1)
        assert.equal(totals.newUsers, expected)
        assert.equal(totals.activeUsers, expected)
      }
    })
    await t.test('SDK session links late conversions and snapshots without server state', async () => {
      const day = '2025-03-03'
      const start = Date.parse(day)
      const id = randomUUID()
      const page = {
        siteId, host, path: '/read', visitor: 'reader', eventId: id, pageId: id,
        sessionId:randomUUID(), anonymousId: randomUUID(), localDate: day, at: new Date(start), type: 'pageview',
        props: {}, automatic: false, attribution: {}, source: 'Google', utm_medium: '',
      }
      const visit = await store.acceptEvent(page)
      const beat = (minute, visible = minute * 60000) => store.snapshot({
        ...site, id, host, path: page.path, visible, at: new Date(start + minute * 60000),
      })
      await beat(20)
      await beat(31)
      const conversion = await store.acceptEvent({
        ...page, eventId: randomUUID(), at: new Date(start + 32 * 60000), type: 'event', name: 'signup',
      })
      assert.equal(conversion.id, visit.id)
      const result = await store.report({ ...q, from: day, to: day }, 'UTC', [
        { id: 'signup', label: 'Signup', value: 'signup', kind: 'event', props: {} },
      ])
      assert.equal(result.goals[0].converted, 1)
      assert.equal(result.totals.duration, 31 * 60)
      await beat(55, 31 * 60000)
      const next = randomUUID()
      const after = await store.acceptEvent({
        ...page,sessionId:randomUUID(), eventId: next, pageId: next, at: new Date(start + 62 * 60000),
      })
      assert.notEqual(after.id, visit.id)
    })
    await t.test('duplicate pages and cumulative snapshots spanning a month count once toward engagement', async () => {
      const day='2026-01-31', id=randomUUID()
      const row={site_id:siteId,event_id:id,page_id:id,local_date:day,event_ms:Date.parse(day+'T23:59:58Z'),
        visit_id:id,visitor_key:id,type:'pageview',path:'/repeat',host}
      await importRows('analytics_events',[row,row])
      for (const visible of [8000,5000])
        await store.snapshot({...site,id,host,path:row.path,at:new Date(row.event_ms+9000),visible,status:404})
      await importRows('analytics_events',[{...row,page_id:randomUUID(),event_id:randomUUID(),visible_ms:25000}])
      await execute('ALTER TABLE pageviews DELETE WHERE site_id={site:UUID} AND session_id={id:UUID} AND page_id!={id:UUID} SETTINGS mutations_sync=1',{...site,id})
      for (const filters of [{},{path:row.path}]) {
        const result=await store.report({...q,from:day,to:day,...filters},'UTC',[])
        assert.equal(result.totals.pv,2)
        assert.equal(result.totals.visits,1)
        assert.equal(result.totals.duration,8)
        assert.equal(result.totals.bounce,100)
        assert.equal(result.pages[0].errors,2)
      }
    })
    await t.test('impossible snapshots cannot inflate a short page or erase its prior timing', async () => {
      const day = '2025-03-04'
      const id = randomUUID()
      await importRows('analytics_events', [{
        site_id: siteId, event_id: id, host, local_date: day, event_ms: Date.parse(day),
        visit_id: 'short-page', visitor_key: 'short-page', visit_seq: 1,
        type: 'pageview', path: '/', visible_ms: 3000,
      }])
      await store.snapshot({
        ...site, id, host, path: '/', at: new Date(Date.parse(day) + 4000),
        visible: 4294967295, depth: 70,
      })
      const [saved] = await query(
        'SELECT max(visible_ms) AS visible_ms,max(scroll_pct) AS scroll_pct FROM page_engagements WHERE site_id={site:UUID} AND page_id={id:UUID}',
        { ...site, id },
      )
      assert.deepEqual(saved, { visible_ms: 3000, scroll_pct: 70 })
    })
    await t.test('event goals affect historical engagement only on the selected site', async (t) => {
      const day = '2025-03-01'
      const hit = (id, seq, name = '', visible_ms = null) => ({
        site_id: siteId, event_id: randomUUID(), host, local_date: day,
        event_ms: Date.parse(day) + (seq - 1) * 20000,
        visitor_key: id, visit_id: id, visit_seq: seq, path: '/',
        type: name ? 'event' : 'pageview', name, visible_ms,
        attributes: { source: 'Google', entry_path: '/' },
      })
      const signupPage = hit('conversion', 1)
      await importRows('analytics_events', [
        hit('diagnostic', 1), hit('diagnostic', 2, 'adsense_health'),
        hit('short', 1, '', 9999),
        hit('threshold', 1, '', 10000),
        hit('two-pages', 1), hit('two-pages', 2),
        signupPage,
      ])
      await store.acceptEvent({
        siteId, host, path: signupPage.path, visitor: signupPage.visitor_key, sessionId:uuid(signupPage.visit_id),source:'Google',utm_medium:'',
        eventId: randomUUID(), pageId: signupPage.event_id, localDate: day,
        at: new Date(signupPage.event_ms + 2000), type: 'event',
        name: 'signup', props: {}, automatic: false,
      })
      const { ensureEventGoal, listRules, writeGoal, removeRule } = await import('../src/server/management.server.ts')
      const history = async () => store.report(
        { ...q, from: day, to: day }, 'UTC', await listRules(siteId, 'goals'),
      )
      const signup = { kind: 'event', value: 'signup', label: 'Signup' }
      const other = randomUUID()
      await sql`INSERT INTO sites(id,host,timezone) VALUES(${other},${other + '.test'},'UTC')`
      t.after(() => sql`DELETE FROM sites WHERE id=${other}`)
      const otherGoal = await writeGoal(other, { ...signup, props: {} })
      const before = await history()
      assert.equal(before.eventStats.find(e => e.name === 'signup').hits, 1)
      assert.equal(before.goals.length, 0)
      assert.equal(before.totals.bounce, 60)

      const filtered = await writeGoal(siteId, { ...signup, props: { plan: 'pro' } })
      await ensureEventGoal(siteId, signup.value)
      assert.equal((await listRules(siteId, 'goals')).length, 2)
      const starred = await writeGoal(siteId, { ...signup, label: 'Custom label', props: {} })
      await ensureEventGoal(siteId, signup.value)
      const result = await history()
      assert.equal(result.goals.find(g => g.id === starred).label, 'Custom label')
      assert.equal(result.goals.find(g => g.id === starred).converted, 1)
      assert.equal(result.totals.visits, 5)
      assert.equal(result.totals.engagedVisits, 3)
      assert.equal(result.totals.bounce, 40)
      assert.equal(result.totals.activeUsers, 4)
      assert.equal(result.totals.duration, 19.999 / 5)
      assert.equal(result.rows.source[0].engagement, 60)
      assert.equal(result.rows.source[0].duration, result.totals.duration)
      assert.equal(result.eventStats.find(e => e.name === 'adsense_health').hits, 1)

      await removeRule(siteId, 'goals', starred)
      const unmarked = await history()
      assert.deepEqual(unmarked.goals.map(g => g.id), [filtered])
      assert.equal(unmarked.totals.bounce, before.totals.bounce)
      assert.equal(unmarked.eventStats.find(e => e.name === 'signup').hits, 1)
      assert.deepEqual((await listRules(other, 'goals')).map(g => g.id), [otherGoal])
    })
    await t.test('GA4 lifecycle events do not engage a visit and long focused pages keep their time', async () => {
      const day = '2025-03-02'
      const names = ['first_visit', 'first_open', 'session_start', 'user_engagement']
      const page = (id) => ({
        site_id: siteId, event_id: randomUUID(), host, local_date: day,
        event_ms: Date.parse(day), visit_id: id, visitor_key: id,
        visit_seq: 1, type: 'pageview', path: '/',
      })
      await importRows('analytics_events', [
        ...names.flatMap(name => [
          page(name), { ...page(name), visit_seq: 2, type: 'event', name },
        ]),
        { ...page('long'), path: '/long', visible_ms: 7200000 },
      ])
      const result = await store.report({ ...q, from: day, to: day }, 'UTC',
        names.map(value => ({ id: value, label: value, value, kind: 'event', props: {} })),
      )
      assert.equal(result.totals.engagedVisits, 1)
      assert.equal(result.totals.engagement, 20)
      assert.equal(result.totals.bounce, 80)
      assert.equal(result.totals.newUsers, 2)
      const period = { ...q, from: day, to: day }
      const rows = await store.ranking(period, 'UTC', [], 'visitor_type')
      assert.equal(rows.find(r => r.label === '新访客')?.visitors, 2)
      const filtered = await report({ ...period, visitor_type: '新访客' })
      assert.equal(filtered.totals.visits, 2)
      assert.equal(filtered.totals.newUsers, 2)
      const samples = await store.samples({ ...period, visitor_type: '新访客' }, 'UTC', [])
      assert.equal(samples.length, 4)
      assert.ok(samples.every(hit => hit.is_new_visitor && hit.is_returning === false))
      assert.equal(result.totals.activeUsers, 3)
      assert.equal(result.totals.duration, 1440)
      assert.equal(result.pages.find(p => p.path === '/long').time, 7200)
    })
    await t.test('engagement, nullable times, goal values and monthly cohorts use real ClickHouse types', async () => {
      const period = { ...q, from: '2025-01-01', to: '2025-01-01' }
      const first = {
        site_id: siteId, event_id: randomUUID(), host,
        local_date: period.from, event_ms: Date.parse(period.from),
        type: 'pageview', path: '/start', visit_seq: 1,
        visit_id: 'first', visitor_key: 'buyer', retain: 1,
        attributes: { source: 'Google' },
      }
      await importRows('analytics_events', [
        { ...first, visible_ms: 12000 },
        {
          ...first, event_id: randomUUID(), type: 'event', name: 'paid',
          event_ms: first.event_ms + 1000, visit_seq: 2, props: '{"value":0}',
        },
        {
          ...first, event_id: randomUUID(), path: '/missing',
          visit_id: 'second', visitor_key: 'guest',
        },
        {
          ...first, event_id: randomUUID(), visit_id: 'return',
          local_date: '2025-07-31', event_ms: Date.parse('2025-07-31'),
        },
      ])
      const result = await store.report(period, 'UTC', [
        { id: 'pay', label: 'Paid', kind: 'event', value: 'paid', props: {} },
        { id: 'view', label: 'View', kind: 'pageview', value: '/sta*', props: {} },
      ])
      assert.equal(result.totals.duration, 6)
      assert.equal(result.totals.engagement, 50)
      assert.equal(result.rows.source[0].conversions, 1)
      assert.equal(result.rows.source[0].duration, 6)
      assert.equal(result.pages.find(p => p.path === '/missing').time, null)
      assert.equal(result.pages.find(p => p.path === '/start').time, 12)
      assert.equal(result.goals[0].totalValue, 0)
      assert.equal(result.goals[1].totalValue, undefined)
      assert.equal(result.goals[1].converted, 1)
      const retention = await store.behavior(
        { ...period, options: { kind: 'retention', granularity: 'month' } },
        'UTC', [],
      )
      assert.equal(retention.counts.find(c => c.age === 6)?.count, 1)
    })
    await t.test('open funnel counts entries and transitions separately and strict steps accept configured automatic events', async () => {
      const { scope } = await import('../src/server/analytics/scope.server.ts')
      const { clickhouseFunnel } = await import('../src/server/analytics/clickhouse.server.ts')
      const { formatFunnel } = await import('../src/server/analytics/funnel.server.ts')
      const { reportWindows } = await import('../src/server/ranges.server.ts')
      const { funnelEntrants } = await import('../src/lib/funnel.ts')
      const period = { ...q, from: '2025-02-01', to: '2025-02-01' }
      const { current } = reportWindows(period, 'UTC')
      const steps = [
        { kind: 'pageview', value: '/start', props: {} },
        { kind: 'event', value: 'download', props: {} },
      ]
      const sequences = [
        ['/start'], ['/else', 'download'], ['/else', 'download'],
        ['/start', 'form', 'download'], ['/start', 'other', 'download'],
      ]
      await importRows('analytics_events', sequences.flatMap((actions, i) =>
        actions.map((action, j) => ({
          site_id: siteId, event_id: randomUUID(), host,
          local_date: period.from, event_ms: Date.parse(period.from) + j * 1000,
          type: j ? 'event' : 'pageview', path: actions[0], name: j ? action : '',
          automatic: Number(['download', 'form'].includes(action)),
          visit_id: 'visit' + i, visitor_key: 'person' + i, visit_seq: j + 1,
          attributes: { source: i < 3 ? 'Google' : 'Bing' },
        })),
      ))
      async function funnel(options) {
        const s = scope(period, 'UTC', [], current)
        return formatFunnel(await clickhouseFunnel(s, steps, false, options), 2)[0]
      }
      const open = await funnel({ mode: 'open' })
      assert.deepEqual(open.totals, [3, 4])
      assert.deepEqual(open.entries, [3, 2])
      assert.deepEqual(open.losses, [0, 1])
      assert.equal(open.totalSeconds, 2)
      assert.equal(funnelEntrants(open.totals, open.entries), 5)
      const group = open.breakdown[0].rows[0]
      assert.equal(group.label, 'Google')
      assert.deepEqual(group.counts, [1, 2])
      assert.equal(funnelEntrants(group.counts, group.entries), 3)
      const strict = await funnel({ mode: 'open', strict: true, scope: 'visit' })
      assert.deepEqual(strict.totals, [3, 3])
      assert.deepEqual(strict.losses, [0, 2])
      assert.deepEqual(strict.stepSeconds, [null, 2])
      assert.deepEqual((await funnel({ strict: true })).totals, [3, 1])
    })
    await t.test(
      'idempotent page hit, snapshots and login survive without PostgreSQL event tables',
      async () => {
        const id = randomUUID(),
          anon = randomUUID()
        const e = {
          siteId,
          host,
          eventId: id,
          at: new Date(start),
          localDate: q.from,
          visitor: 'guest',
          type: 'pageview',
          name: null,
          pageId: id,
          props: {},
          automatic: false,
          bot: null,
          identified: true,
          retained: true,
          anonymousId: anon,
          userId: null,
          source: 'Example',
          path: '/test',
          title: '',
          status: null,
          attribution: {},
          automated: false,
          device: '电脑',
          country: 'CN',
          browser: 'Chrome',
          os: '',
          utm_source: '',
          utm_medium: '',
          utm_term: '',
          utm_content: '',
          campaign: '',
          referrer_host: '',
          common: {},
          context: {},
        }
        await store.acceptEvent(e)
        await store.acceptEvent(e)
        await store.snapshot({
          ...site,
          id,
          host,
          path: e.path,
          at: new Date(start + 5000),
          visible: 5000,
          depth: 60,
        })
        await store.snapshot({
          ...site,
          id,
          host,
          path: e.path,
          at: new Date(start + 6000),
          visible: 0,
          status: 404,
        })
        await store.acceptEvent({...e,type:'event',name:'login',eventId:randomUUID(),userId:'tester'})
        const saved = await query(
          `SELECT max(visible_ms) AS visible_ms,max(scroll_pct) AS scroll_pct,max(status) AS status FROM page_engagements WHERE site_id={site:UUID} AND page_id={id:UUID}`,
          { ...site, id },
        )
        assert.deepEqual(saved,[{visible_ms:5000,scroll_pct:60,status:404}])
        assert.deepEqual(await query(
          `SELECT * FROM (SELECT visitor_id,user_id FROM pageviews WHERE site_id={site:UUID} AND page_id={id:UUID}
           UNION ALL SELECT visitor_id,user_id FROM events WHERE site_id={site:UUID} AND page_id={id:UUID}) ORDER BY user_id`,
           {...site,id}), [{visitor_id:uuid('guest'),user_id:''},{visitor_id:uuid('guest'),user_id:'tester'}])
        const request = {
          site_id: siteId,
          event_id: randomUUID(),
          event_ms: start,
          host,
          path: e.path,
          status: 404,
          agent: 'Test',
          platform: 'Test',
          purpose: 'Test',
          verification: 'declared',
        }
        const retry = { ...request, event_ms: start + 1 }
        await Promise.all([
          store.acceptBots([request, retry]),
          store.acceptBot({ ...retry, event_ms: start + 2 }),
        ])
        const traffic = await report({ view: 'bots' })
        assert.equal(traffic.requests, 1)
        assert.equal(
          traffic.traffic.counts.total.reduce((a, b) => a + b, 0),
          1,
        )
      },
    )
    await t.test('dashboard summaries match full rankings and load engagement on demand', async () => {
      const day = '2025-04-02'
      const page = (date, seq, path, country) => ({
        site_id: siteId, host, event_id: randomUUID(), local_date: date,
        event_ms: Date.parse(date) + seq * 10000, visit_id: date,
        visitor_key: 'reader', visit_seq: seq, type: 'pageview', path,
        title: 'Title ' + path, visible_ms: 3000, scroll_pct: 65,
        attributes: {
          country, device: country === 'US' ? 'Mobile' : 'Desktop',
          source: 'Google', channel: 'Search', browser: 'Safari', os: 'Mac',
        },
      })
      await importRows('analytics_events', [
        page('2025-04-01', 1, '/start', 'US'),
        page(day, 1, '/start', 'US'),
        page(day, 2, '/end', 'DE'),
        page(day, 3, '/end', 'DE'),
      ])
      const input = { ...q, from: day, to: day, compare: 'previous' }
      const { overview, details } = await store.dashboard(input, 'UTC', [])
      const summary = await details
      const full = await store.report(input, 'UTC', [])
      assert.deepEqual(summary.pages, [])
      assert.deepEqual(summary.pageOptions, full.pages.map(({ path, title }) => ({ path, title })))
      assert.deepEqual(summary.rows.country.map(r => r.label), ['US'])
      assert.equal(summary.rows.exit_path[0].label, '/end')
      assert.equal(summary.rows.path[0].count, 2)
      assert.equal(summary.rows.source[0].previous.count, 1)
      for (const [key, rows] of Object.entries(full.rows)) {
        assert.deepEqual(summary.rows[key], rows.map(({ label, count, visitors, previous }) =>
          ({ label, count, visitors, previous })))
      }
      const rules = [{ id: randomUUID(), kind: 'event', label: 'Buy', value: 'buy', props: {} }]
      for (const key of ['source', 'path', 'country', 'browser', 'exit_path']) {
        const card = await store.ranking(input, 'UTC', rules, key, overview.at, true)
        assert.deepEqual(card, summary.rows[key])
      }
      const expanded = await store.ranking(input, 'UTC', [], 'source', overview.at)
      assert.deepEqual(expanded, full.rows.source)
      assert.equal(expanded[0].duration, 9)
      assert.equal(expanded[0].bounce, 0)
    })
    await t.test('event management includes historical and automatic events and only stars unfiltered goals', async () => {
      const { managedEvents } = await import('../src/server/diagnostics.server.ts')
      const { ensureEventGoal, writeGoal, removeEventGoal, listRules } = await import('../src/server/management.server.ts')
      const hit = {
        site_id: siteId, name: 'checkout_started', timestamp: '2024-01-01 12:00:00',
        received_at: '2024-01-01 12:00:01', props: '{"plan":"basic"}',
      }
      await insert('events', [
        hit,
        { ...hit, received_at: '2024-01-02 14:00:00', props: '{"plan":"pro","currency":"USD"}' },
        { ...hit, bot_category: 'crawler', props: '{"bot":true}' },
        { ...hit, name: 'auto_download', automatic: 1 },
      ])
      assert.deepEqual(await managedEvents(randomUUID()), [])
      await writeGoal(siteId, {
        kind: 'event', value: hit.name, label: 'Pro only', props: { plan: 'pro' },
      })
      const rows = await managedEvents(siteId)
      assert.deepEqual(rows.find((r) => r.name === hit.name), {
        name: hit.name, hits: 2, keys: ['currency', 'plan'],
        latest: Date.parse('2024-01-02T14:00:00Z'), goal: undefined,
      })
      assert.equal(rows.find((r) => r.name === 'auto_download').hits, 1)
      await ensureEventGoal(siteId, hit.name)
      await ensureEventGoal(siteId, 'not_received_yet')
      const marked = await managedEvents(siteId)
      assert.equal(marked.find((r) => r.name === 'not_received_yet').hits, 0)
      const goal = marked.find((r) => r.name === hit.name).goal
      await writeGoal(siteId, {
        kind: 'event', value: hit.name, label: 'Basic only', props: { plan: 'basic' },
      }, goal.id)
      await ensureEventGoal(siteId, hit.name)
      await removeEventGoal(siteId, hit.name, goal.id)
      const remaining = await listRules(siteId, 'goals')
      assert.deepEqual(remaining.find((g) => g.id === goal.id).props, { plan: 'basic' })
      const replacement = (await managedEvents(siteId)).find((r) => r.name === hit.name).goal
      assert.notEqual(replacement.id, goal.id)
      await removeEventGoal(siteId, hit.name, replacement.id)
      assert.equal((await managedEvents(siteId)).find((r) => r.name === hit.name).goal, undefined)
    })
  },
)
