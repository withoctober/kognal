import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'
import {
  channelFor,
  clickSourceAttribution,
  isExcludedReferrer,
  sourceFor,
} from '../src/lib/source.ts'
import { cleanPath, optionsSchema } from '../src/lib/collection.ts'
import { retentionMatrix, retentionOffsets } from '../src/lib/behavior.ts'
import { labelFor } from '../src/lib/country.ts'
import { createI18n } from '../src/i18n/index.ts'
import { statsInput } from '../src/model.ts'

function memoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

async function runSdk({
  url = 'https://app.example/start',
  referrer = '',
  analytics = {},
  localStorage = memoryStorage(),
  sessionStorage = memoryStorage(),
  now = () => 1000,
  dateNow = () => Date.now(),
  hasFocus = () => true,
  deferPv = null,
  schedule = setTimeout,
} = {}) {
  const script = readFileSync(
    new URL('../public/sdk/tracker.js', import.meta.url),
    'utf8',
  )
  const listeners = new Map()
  const addListener = (key, fn) => {
    const list = listeners.get(key) ?? []
    list.push(fn)
    listeners.set(key, list)
  }
  const emit = (key, event = {}) => {
    for (const fn of listeners.get(key) ?? []) fn(event)
  }
  const sent = []
  const beacons = []
  const location = new URL(url)
  const history = {
    pushState(_, __, next) {
      location.href = new URL(next, location).href
    },
    replaceState() {},
  }
  const document = {
    currentScript: {
      dataset: { site: 'site-1' },
      src: 'https://analytics.example/sdk/tracker.js',
    },
    referrer,
    title: 'Page',
    readyState: 'complete',
    hidden: false,
    hasFocus,
    documentElement: { scrollWidth: 1024, scrollHeight: 1400 },
    querySelector: () => null,
    addEventListener: addListener,
  }
  const CustomDate = class extends Date {
    static now() {
      return dateNow()
    }
  }
  const window = { setTimeout, clearTimeout }
  runInNewContext(script, {
    window,
    Date: CustomDate,
    location,
    history,
    document,
    localStorage,
    sessionStorage,
    URL,
    URLSearchParams,
    crypto,
    TextEncoder,
    PerformanceObserver: class {
      static supportedEntryTypes = []
      observe() {}
    },
    performance: { now, getEntriesByType: () => [] },
    PerformanceNavigationTiming: class {},
    setTimeout: schedule,
    clearTimeout,
    queueMicrotask,
    innerWidth: 1024,
    innerHeight: 700,
    scrollY: 0,
    screen: { width: 1440, height: 900 },
    navigator: {
      language: 'en',
      sendBeacon(_, body) {
        beacons.push(JSON.parse(body).events)
        return true
      },
    },
    addEventListener: addListener,
    async fetch(_, options) {
      if (!options?.body) {
        return {
          json: () => ({
            hosts: ['app.example'],
            analytics: { property_mode: 'auto', ...analytics },
          }),
        }
      }
      const payload = JSON.parse(options.body)
      if (deferPv && payload.events[0]?.type === 'pageview') {
        await deferPv
      }
      sent.push(...payload.events.map(e => ({ ...payload.page, ...e })))
      return { status: 204 }
    },
  })

  async function flush() {
    window.kognal.track('__flush__')
    for (let i = 0; i < 100 && sent.at(-1)?.name !== '__flush__'; i++)
      await new Promise((r) => setTimeout(r, 5))
    assert.equal(sent.pop().name, '__flush__')
  }

  return {
    sdk: window.kognal,
    sent,
    beacons,
    emit,
    history,
    document,
    localStorage,
    flush,
  }
}

test('SDK keeps counting focused time without input past 60 seconds', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 })
  const app = await runSdk({ now: Date.now })
  for (const ms of [10000, 30000, 20000, 40000]) t.mock.timers.tick(ms)
  t.mock.timers.reset()
  await app.flush()

  const snapshots = app.sent.filter(e => e.type === 'snapshot')
  assert.equal(snapshots.at(-1)?.visible_ms, 100000)
})

test('focused heartbeats keep the anonymous session through a late conversion and navigation', async () => {
  let at = 1000, beat
  const app = await runSdk({
    now: () => at,
    dateNow: () => at,
    schedule(fn, delay) {
      beat = () => { at += delay; fn() }
      return 1
    },
  })
  await app.flush()
  while (at < 31 * 60000) beat()
  app.sdk.track('signup')
  app.history.pushState(null, '', '/next')
  await app.flush()
  const hits = app.sent.filter(e => e.type !== 'snapshot')
  assert.deepEqual(hits.map(e => e.name || e.path), ['/start', 'signup', '/next'])
  assert.equal(new Set(hits.map(e => e.anonymous_id)).size, 1)
})

test('SDK reports on blur, skips hidden time and keeps measuring focused pages beyond 30 minutes', async () => {
  let t = 1000
  let focused = true
  const app = await runSdk({
    now: () => t,
    hasFocus: () => focused,
  })
  await app.flush()

  // Active 12s -> blur for 20s (should NOT count) -> focus -> active 5s
  t += 12000
  focused = false
  app.emit('blur')
  assert.equal(app.beacons[0][0].visible_ms, 12000)
  t += 20000
  focused = true
  app.emit('focus')
  t += 5000

  // Hide triggers snapshot(true), then pagehide immediately fires with same state
  app.document.hidden = true
  app.emit('visibilitychange')
  app.emit('pagehide')

  assert.equal(app.beacons.length, 2, 'duplicate pagehide snapshot must be skipped')
  assert.equal(app.beacons[1].length, 1)
  assert.equal(app.beacons[1][0].type, 'snapshot')
  assert.equal(app.beacons[1][0].visible_ms, 17000)

  t += 60000
  app.document.hidden = false
  app.emit('visibilitychange')
  t += 2 * 3600 * 1000
  app.document.hidden = true
  app.emit('visibilitychange')
  assert.equal(app.beacons.length, 3)
  assert.equal(app.beacons[2][0].visible_ms, 7217000)
})

test('SDK bundles pending pageview with exit snapshot when leaving before pageview fetch finishes', async () => {
  const pvGate = Promise.withResolvers()
  let t = 500
  const app = await runSdk({
    now: () => t,
    deferPv: pvGate.promise,
  })
  // Wait for /config to resolve and pageview fetch to be in flight
  await new Promise((r) => setTimeout(r, 20))
  t += 4200
  app.document.hidden = true
  app.emit('visibilitychange')

  assert.equal(app.beacons.length, 1)
  assert.equal(app.beacons[0].length, 2)
  assert.equal(app.beacons[0][0].type, 'pageview')
  assert.equal(app.beacons[0][1].type, 'snapshot')
  assert.equal(app.beacons[0][1].page_id, app.beacons[0][0].event_id)
  assert.equal(app.beacons[0][1].visible_ms, 4200)

  pvGate.resolve()
  await app.flush()
})

test('SDK fixes first_touch direct lock-in, tracks 30d last_non_direct, and captures click_source safely', async () => {
  const local = memoryStorage()
  let wall = Date.parse('2026-06-01T10:00:00Z')

  // 1. Direct visit first: must NOT permanently lock first_touch to direct
  const direct = await runSdk({
    url: 'https://app.example/',
    analytics: { first_touch: true },
    localStorage: local,
    dateNow: () => wall,
  })
  await direct.flush()
  assert.deepEqual(direct.sent[0].first, { utm: {}, referrer_host: '' })
  assert.equal(direct.sent[0].last_non_direct, undefined)

  // 2. Paid click visit later with gclid: claims first_touch AND saves last_non_direct, without leaking click ID value
  wall += 3600 * 1000
  const ad = await runSdk({
    url: 'https://app.example/pricing?gclid=secret-click-id-999&utm_campaign=launch',
    analytics: { first_touch: true },
    localStorage: local,
    dateNow: () => wall,
  })
  await ad.flush()
  assert.equal(ad.sent[0].click_source, 'gclid')
  assert.equal(ad.sent[0].first.click_source, 'gclid')
  assert.equal(ad.sent[0].first.utm.campaign, 'launch')
  assert.ok(!JSON.stringify(ad.sent).includes('secret-click-id-999'))

  // 3. Direct return 5 days later: keeps first_touch and attaches last_non_direct
  wall += 5 * 86400 * 1000
  const returning = await runSdk({
    url: 'https://app.example/checkout',
    analytics: { first_touch: true },
    localStorage: local,
    dateNow: () => wall,
  })
  await returning.flush()
  assert.equal(returning.sent[0].first.click_source, 'gclid')
  assert.equal(returning.sent[0].last_non_direct.click_source, 'gclid')
  assert.equal(returning.sent[0].last_non_direct.utm.campaign, 'launch')

  // 4. Direct return 35 days later: last_non_direct expires (>30d), first_touch persists
  wall += 35 * 86400 * 1000
  const expired = await runSdk({
    url: 'https://app.example/checkout',
    analytics: { first_touch: true },
    localStorage: local,
    dateNow: () => wall,
  })
  await expired.flush()
  assert.equal(expired.sent[0].first.click_source, 'gclid')
  assert.equal(expired.sent[0].last_non_direct, undefined)
})

test('SPA navigation does not replace paid attribution with the document referrer', async () => {
  const options = { analytics: { first_touch: true }, localStorage: memoryStorage() }
  const ad = await runSdk({
    ...options,
    url: 'https://app.example/?gclid=test&utm_campaign=launch',
    referrer: 'https://www.google.com/search',
  })
  await ad.flush()
  ad.history.pushState(null, '', '/product')
  await ad.flush()
  const direct = await runSdk(options)
  await direct.flush()
  assert.deepEqual(direct.sent[0].last_non_direct, ad.sent[0].first)
  assert.equal(ad.sent.find(e => e.path === '/product').referrer_host, 'www.google.com')
})

test('UTM metadata without a source cannot claim first or replace last attribution', async () => {
  const options = { analytics: { first_touch: true }, localStorage: memoryStorage() }
  async function visit(query) {
    const app = await runSdk({ ...options, url: 'https://app.example/' + query })
    await app.flush()
    return app.sent[0]
  }
  await visit('?utm_content=aside')
  const ad = await visit('?gclid=test&utm_campaign=launch')
  assert.equal(ad.first.click_source, 'gclid')
  await visit('?utm_term=blue&utm_medium=email&utm_campaign=other')
  assert.deepEqual((await visit('')).last_non_direct, ad.first)
})

test('an idle tab cannot replace the active anonymous ID and rejoins it on navigation', async () => {
  let now = Date.now()
  const options = { localStorage: memoryStorage(), dateNow: () => now }
  const first = await runSdk(options)
  await first.flush()
  now += 31 * 60000
  const active = await runSdk(options)
  await active.flush()
  const activeId = active.sent[0].anonymous_id
  assert.notEqual(first.sent[0].anonymous_id, activeId)
  now += 60000
  first.sdk.track('old-page')
  await first.flush()
  assert.equal(first.sent.at(-1).anonymous_id, first.sent[0].anonymous_id)
  const third = await runSdk(options)
  await third.flush()
  assert.equal(third.sent[0].anonymous_id, activeId)
  first.history.pushState(null, '', '/next')
  await first.flush()
  assert.equal(first.sent.at(-1).anonymous_id, activeId)
})

test('a reload after 30 minutes does not revive an expired ID from session storage', async () => {
  let now = Date.now()
  const options = { localStorage: memoryStorage(), sessionStorage: memoryStorage(), dateNow: () => now }
  const first = await runSdk(options)
  await first.flush()
  now += 30 * 60000
  const reload = await runSdk(options)
  await reload.flush()
  assert.notEqual(reload.sent[0].anonymous_id, first.sent[0].anonymous_id)
})

test('SDK shares anonymous_id across tabs within 30m when retention is off and tracks allowlisted SPA query keys', async () => {
  const local = memoryStorage()
  let wall = Date.parse('2026-06-01T10:00:00Z')

  const tab1 = await runSdk({
    url: 'https://app.example/search?q=alpha&token=secret',
    analytics: { retention: false, query_keys: ['q'] },
    localStorage: local,
    sessionStorage: memoryStorage(),
    dateNow: () => wall,
  })
  await tab1.flush()
  assert.equal(tab1.sent[0].path, '/search?q=alpha')
  assert.ok(!JSON.stringify(tab1.sent).includes('secret'))

  // SPA query change triggers a new pageview when q is allowlisted
  wall += 25 * 60 * 1000
  tab1.history.pushState(null, '', '/search?q=beta&token=secret2')
  await tab1.flush()
  const pvs = tab1.sent.filter((e) => e.type === 'pageview')
  assert.equal(pvs.length, 2)
  assert.equal(pvs[1].path, '/search?q=beta')

  // 31 minutes since launch but only 6 minutes since the last navigation.
  wall += 6 * 60 * 1000
  const tab2 = await runSdk({
    url: 'https://app.example/docs',
    analytics: { retention: false },
    localStorage: local,
    sessionStorage: memoryStorage(),
    dateNow: () => wall,
  })
  await tab2.flush()
  assert.equal(tab2.sent[0].anonymous_id, tab1.sent[0].anonymous_id)

  // Tab opened 31 minutes later rotates anonymous_id
  wall += 31 * 60 * 1000
  const tab3 = await runSdk({
    url: 'https://app.example/docs',
    analytics: { retention: false },
    localStorage: local,
    sessionStorage: memoryStorage(),
    dateNow: () => wall,
  })
  await tab3.flush()
  assert.notEqual(tab3.sent[0].anonymous_id, tab1.sent[0].anonymous_id)
})

test('SDK preserves first and last attribution across excluded payment callbacks', async () => {
  const localStorage = memoryStorage()
  const analytics = { first_touch: true, excluded_referrers: ['stripe.com'] }
  const visit = async (options) => {
    const app = await runSdk({ localStorage, analytics, ...options })
    await app.flush()
    return app.sent[0]
  }
  const callback = { referrer: 'https://checkout.stripe.com/return' }
  assert.equal((await visit(callback)).first.referrer_host, '')
  await visit({ url: 'https://app.example/?gclid=secret' })
  const returned = await visit(callback)
  assert.equal(returned.referrer_host, '')
  assert.equal(returned.first.click_source, 'gclid')
  assert.equal(returned.last_non_direct.click_source, 'gclid')
  assert.equal((await visit({})).last_non_direct.click_source, 'gclid')
})

test('heartbeats and exit only send newly reached heatmap depths', async () => {
  let now = 0
  const timers = new Map()
  const app = await runSdk({
    analytics: { heatmaps: true },
    now: () => now,
    schedule(fn, ms) { timers.set(ms, fn) },
  })
  await app.flush()
  for (const delay of [10000, 30000]) {
    now += delay
    timers.get(delay)()
    await app.flush()
  }
  app.document.documentElement.scrollHeight = 1000
  app.emit('scroll')
  app.document.hidden = true
  app.emit('visibilitychange')
  app.emit('pagehide')
  const signals = [...app.sent, ...app.beacons.flat()].filter(e => e.signal?.kind === 'scroll')
  assert.deepEqual(signals.map(e => e.signal.y), [50, 70])
  assert.equal(app.sent.filter(e => e.type === 'snapshot').length, 2)
})

test('retention hints and column titles use the selected calendar period', () => {
  for (const [lang, units] of [
    ['en', ['day', 'week', 'month']],
    ['zh-CN', ['天', '周', '月']],
  ]) {
    const i18n = createI18n(lang)
    for (const [index, granularity] of ['day', 'week', 'month'].entries()) {
      const period = ['D1', 'W1', 'M1'][index]
      assert.ok(i18n.t('behavior.retentionHint_' + granularity).includes(period))
      assert.ok(i18n.t('behavior.retentionColumn_' + granularity, { offset: 1 }).includes(units[index]))
      assert.ok(i18n.t('behavior.cohortReturn', { period }).includes(period))
    }
  }
})

test('channel grouping, auto-tagging, referral exclusion, and cleanPath match GA4 conventions', () => {
  assert.equal(sourceFor('search.brave.com'), 'Brave')
  assert.equal(sourceFor('www.xiaohongshu.com'), '小红书')
  assert.equal(sourceFor('mp.weixin.qq.com'), '微信')
  assert.equal(sourceFor('threads.net'), 'Threads')

  assert.deepEqual(clickSourceAttribution('gclid'), { source: 'Google', medium: 'cpc' })
  assert.deepEqual(clickSourceAttribution('fbclid'), { source: 'Facebook', medium: 'paid_social' })
  assert.deepEqual(clickSourceAttribution('msclkid'), { source: 'Bing', medium: 'cpc' })
  assert.deepEqual(clickSourceAttribution('ttclid'), { source: 'TikTok', medium: 'paid_social' })

  assert.equal(channelFor('Google', 'cpc'), '付费搜索')
  assert.equal(channelFor('Facebook', 'cpc'), '付费社交')
  assert.equal(channelFor('TikTok', 'paid_social'), '付费社交')
  assert.equal(channelFor('partner', 'display'), '展示广告')
  assert.equal(channelFor('partner', 'cpc'), '付费广告')
  assert.equal(channelFor('Brave', ''), '自然搜索')
  assert.equal(channelFor('小红书', ''), '社交')
  assert.equal(channelFor('ChatGPT', ''), 'AI 推荐')
  assert.equal(channelFor('直接或未知', ''), '直接或未知')

  assert.equal(isExcludedReferrer('checkout.stripe.com', ['stripe.com']), true)
  assert.equal(isExcludedReferrer('stripe.com', ['www.stripe.com']), true)
  assert.equal(isExcludedReferrer('notstripe.com', ['stripe.com']), false)

  assert.equal(cleanPath('/search?b=2&a=1&secret=x#top', ['a', 'b']), '/search?a=1&b=2')
  assert.equal(cleanPath('/search?a=1#top', []), '/search')
  assert.deepEqual(optionsSchema.parse({}).site.excludedReferrers, [])

  const en = createI18n('en')
  const zh = createI18n('zh-CN')
  assert.equal(labelFor(en, 'channel', '付费搜索'), 'Paid Search')
  assert.equal(labelFor(en, 'channel', '付费社交'), 'Paid Social')
  assert.equal(labelFor(en, 'channel', '展示广告'), 'Display')
  assert.equal(labelFor(zh, 'channel', '付费搜索'), '付费搜索')
})

test('protocol preserves long focused time and scope supports wildcard goals', async (t) => {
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
  const { eventsEnvelopeSchema } = await import('../src/lib/collect-protocol.ts')
  const { scope, isVisitDimension } = await import('../src/server/analytics/scope.server.ts')
  const { reportWindows } = await import('../src/server/ranges.server.ts')

  const site = randomUUID()
  const pageId = randomUUID()
  const parsed = eventsEnvelopeSchema.parse({
    site,
    host: 'app.example',
    sdk_version: '3.0.0',
    events: [
      {
        event_id: randomUUID(),
        page_id: pageId,
        path: '/post',
        type: 'snapshot',
        visible_ms: 7200000,
        scroll_pct: 80,
      },
    ],
  })
  assert.equal(parsed.events[0].visible_ms, 7200000)

  const { current } = reportWindows(
    { siteId: site, period: '7d', metric: 'uv' },
    'UTC',
  )
  const s = scope(
    { siteId: site, period: '7d', metric: 'uv' },
    'UTC',
    [
      { id: 'g1', label: 'Checkout', kind: 'pageview', value: '/checkout/*', props: {} },
      { id: 'g2', label: 'Purchase', kind: 'event', value: 'purchase', props: {} },
    ],
    current,
  )
  assert.match(s.cte, /uniqExactIf\(page_id,type='pageview'\) AS pageviews/)
  assert.match(s.cte, /match\(path,\{v\d+:String\}\)/)
  assert.ok(Object.values(s.params).includes('^/checkout/.*$'))
  assert.match(s.cte, /conversion_values/)

  assert.equal(isVisitDimension('source'), true)
  assert.equal(isVisitDimension('channel'), true)
  assert.equal(isVisitDimension('entry_path'), true)
  assert.equal(isVisitDimension('property'), false)
  assert.equal(isVisitDimension('path'), false)
})

test('retentionMatrix supports day, week, and month granularities and statsInput validates funnel/retention options', () => {
  const counts = [
    { day: '2026-01-05', age: 0, elapsed: 5, count: 100, channel: '自然搜索' },
    { day: '2026-01-05', age: 1, elapsed: 5, count: 40, channel: '自然搜索' },
    { day: '2026-01-05', age: 4, elapsed: 5, count: 20, channel: '自然搜索' },
  ]
  const weekly = retentionMatrix(counts, '', 'week')
  assert.equal(weekly.rows.length, 1)
  assert.equal(weekly.rows[0].returns.length, retentionOffsets.week.length)
  assert.equal(weekly.rows[0].returns[0], 40) // W1
  assert.equal(weekly.rows[0].returns[3], 20) // W4
  assert.equal(weekly.rows[0].returns[4], null) // W5 not elapsed (5 < 5 is false)

  const monthly = retentionMatrix(counts, '', 'month')
  assert.equal(monthly.rows[0].returns.length, retentionOffsets.month.length)

  const valid = statsInput.safeParse({
    siteId: randomUUID(),
    funnelScope: 'visit',
    funnelMode: 'open',
    funnelStrict: true,
    granularity: 'week',
  })
  assert.equal(valid.success, true)
  assert.equal(
    statsInput.safeParse({ siteId: randomUUID(), granularity: 'year' }).success,
    false,
  )
})

test('exclusions schema keeps omitted excludedReferrers undefined and formatEventRow hides SQL internals', async (t) => {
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
  const { siteChanges } = await import('../src/lib/management.ts')
  if (!process.env.TEST_ANALYTICS) process.env.PGHOST = 'localhost'
  const { formatEventRow } = await import('../src/server/analytics/report.server.ts')

  const parsed = siteChanges.parse({
    section: 'exclusions',
    site: { paths: ['/admin'], sources: ['spam.example'], ipHashes: [] },
    ips: [],
  })
  assert.equal(parsed.site.excludedReferrers, undefined)

  assert.deepEqual(
    formatEventRow({
      name: 'click',
      hits: 5,
      visitors: 3,
      visits: 4,
      total_value: 0,
      value_count: 0,
    }),
    { name: 'click', hits: 5, visitors: 3, visits: 4 },
  )
  assert.deepEqual(
    formatEventRow({
      name: 'purchase',
      hits: 2,
      visitors: 2,
      visits: 2,
      total_value: 39.98,
      value_count: 2,
    }),
    {
      name: 'purchase',
      hits: 2,
      visitors: 2,
      visits: 2,
      totalValue: 39.98,
      avgValue: 19.99,
    },
  )
})

test('open funnel SQL excludes final-step direct entrants from completion duration and cross-tab storage reset clears state', async () => {
  const clickhouseSource = readFileSync(
    new URL('../src/server/analytics/clickhouse.server.ts', import.meta.url),
    'utf8',
  )
  assert.match(clickhouseSource, /entry_step<\$\{n\} AND chain\[\$\{n\}\]>=0/)

  let t = 1000
  const app = await runSdk({ now: () => t })
  await app.flush()
  t += 5000
  // Simulate cross-tab logout clearing user storage
  app.emit('storage', { key: 'kognal.user.site-1', oldValue: 'u1', newValue: null })
  app.document.hidden = true
  app.emit('visibilitychange')
  assert.equal(app.beacons.length, 0)
})

test('retained visitor spans sessions, while page identity and entry attribution stay fixed', async () => {
  let now = Date.now()
  const opts = {localStorage: memoryStorage(), dateNow: () => now,
    analytics: { retention: true, first_touch: true }}
  const a = await runSdk({...opts, url:'https://app.example/start?utm_source=google'})
  await a.flush()
  const pv = a.sent[0]
  assert.ok(pv.visitor_id && pv.session_id && pv.visitor_id !== pv.session_id)
  assert.equal(pv.fingerprint, undefined)
  const b = await runSdk(opts)
  await b.flush()
  assert.equal(b.sent[0].session_id, pv.session_id)
  assert.equal(b.sent[0].utm.source, 'google')
  now += 1800000
  const c = await runSdk(opts)
  await c.flush()
  assert.notEqual(c.sent[0].session_id, pv.session_id)
  assert.equal(c.sent[0].visitor_id, pv.visitor_id)
  assert.equal(c.sent[0].visit_count, 2)
  assert.equal(c.sent[0].utm.source, undefined)
  assert.equal(c.sent[0].last_non_direct.utm.source, 'google')
  a.sdk.track('late')
  await a.flush()
  assert.equal(a.sent.at(-1).session_id, pv.session_id)
  assert.equal(a.sent.at(-1).page_time, pv.event_ms)
})
