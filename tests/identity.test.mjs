import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { accountKey } from '../src/server/visitor.server.ts'

const tracker = readFileSync(
  new URL('../public/sdk/tracker.js', import.meta.url),
  'utf8',
)
function storage() {
  const data = new Map()
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  }
}

async function setup(
  localStorage = storage(),
  analytics = {},
  script = tracker,
  network = {},
) {
  const listeners = {}
  const listen = (key, fn) => { listeners[key] = fn }
  const sent = []
  const observations = []
  const window = { setTimeout, clearTimeout }
  const location = new URL(network.url ?? 'https://app.example/start?secret=private')
  const history = {
    pushState(_, __, url) {
      location.href = new URL(url, location).href
    },
    replaceState() {},
  }
  const document = {
    currentScript: {
      dataset: { site: 'test', appVersion: '2', environment: 'test' },
      src: 'https://analytics.example/sdk/tracker.js',
    },
    referrer: '',
    title: 'Start',
    readyState: 'complete',
    hidden: false,
    documentElement: { scrollWidth: 1024, scrollHeight: 1400 },
    querySelector: () => null,
    addEventListener: listen,
  }
  runInNewContext(script, {
    window,
    location,
    history,
    document,
    localStorage,
    sessionStorage: storage(),
    URL,
    URLSearchParams,
    crypto,
    TextEncoder,
    PerformanceObserver: class {
      static supportedEntryTypes = ['resource']
      observe({ type }) { observations.push(type) }
    },
    performance: {
      now: network.now ?? (() => 100),
      getEntriesByType: (type) =>
        type === 'navigation' ? [{ responseStart: 42 }] : [],
    },
    PerformanceNavigationTiming: class {},
    setTimeout,
    clearTimeout,
    queueMicrotask,
    innerWidth: 1024,
    innerHeight: 700,
    scrollY: 0,
    screen: { width: 1440, height: 900 },
    navigator: { language: 'en', sendBeacon: network.sendBeacon },
    addEventListener: listen,
    async fetch(_, options) {
      if (!options.body) {
        await network.config
        return {
          json: () => ({
            analytics: { retention: true, allowed_prop_keys: ['plan', 'trial'], ...analytics },
            replay: network.replay,
          }),
        }
      }
      const {sdk_version, sdk_variant, events, page} = JSON.parse(options.body)
      sent.push(...events.map(e => ({...page, ...e, sdk_version, sdk_variant})))
      if (network.allow && events[0].type === 'pageview')
        return {
          status: 200,
          json: async () => ({ performance_allowed: await network.allow(events[0].path) }),
        }
      return { status: 204 }
    },
  })
  async function flush() {
    // A final event waits behind config, fingerprinting and all earlier writes.
    window.kognal.track('end')
    for (let i = 0; i < 100 && sent.at(-1)?.name !== 'end'; i++)
      await new Promise((resolve) => setTimeout(resolve, 5))
    assert.equal(sent.pop().name, 'end')
  }
  return { sent, sdk: window.kognal, history, flush, localStorage, listeners, document, observations }
}

test('registered properties are snapshotted, whitelisted and retained on SPA navigation', async () => {
  const { sdk, sent, flush, history, localStorage } = await setup()
  sdk.register({ plan: 'basic', trial: false, secret: 'private' })
  sdk.track('first')
  sdk.identify('a')
  sdk.register({ plan: 'pro', app_version: '3' })
  history.pushState(null, '', '/next?secret=private')
  sdk.track('next', { plan: 'override' })
  await flush()
  assert.equal(sent[0].user_id, undefined)
  assert.deepEqual(sent[1].common, { plan: 'basic', trial: false })
  assert.equal(sent[2].type, 'identify')
  const last = sent.at(-1)
  assert.equal(last.user_id, 'a')
  assert.equal(last.previous_path, '/start')
  assert.equal(last.viewport_width, 1024)
  assert.equal(last.app_version, '3')
  assert.equal(last.common.plan, 'pro')
  assert.equal(last.props.plan, 'override')
  assert.ok(typeof last.event_ms === 'number' && last.event_ms > 0 && last.timezone && last.sdk_version)
  assert(!JSON.stringify(sent).includes('private'))
  const reload = await setup(localStorage)
  await reload.flush()
  assert.equal(reload.sent[0].anonymous_id, last.anonymous_id)
  assert.equal(reload.sent[0].user_id, 'a')
  assert.equal(reload.sent[0].common.plan, 'pro')
})

test('automatic collection accepts valid common and event properties and ignores inactive lists', async () => {
  const { sdk, sent, flush } = await setup(storage(), {
    property_mode: 'auto',
    blocked_prop_keys: ['amount'],
  })
  const props = {
    amount: 0, paid: false, 'team.id': 'xyz',
    'bad name': 1, ['x'.repeat(65)]: 1, long: 'a'.repeat(513),
    nan: NaN, nested: {}, items: [], absent: null,
  }
  sdk.register(props)
  sdk.track('signup', props)
  await flush()
  const expected = { amount: 0, paid: false, 'team.id': 'xyz' }
  assert.deepEqual(sent.at(-1).common, expected)
  assert.deepEqual(sent.at(-1).props, expected)
})

test('blocklist filters saved properties, new registrations and individual events', async () => {
  const first = await setup(storage(), { property_mode: 'auto' })
  first.sdk.register({ email: 'private', plan: 'pro' })
  await first.flush()
  const key = 'kognal.props.test'
  assert.equal(JSON.parse(first.localStorage.getItem(key)).email, 'private')
  const { sdk, sent, flush, localStorage } = await setup(first.localStorage, {
    property_mode: 'blocklist',
    blocked_prop_keys: ['email', 'token'],
  })
  await flush()
  assert.deepEqual(sent[0].common, { plan: 'pro' })
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), { plan: 'pro' })
  sdk.register({ token: 'private', language: 'zh' })
  sdk.track('order', { email: 'private', cost: 9 })
  await flush()
  assert.deepEqual(sent.at(-1).props, { cost: 9 })
  assert.deepEqual(sent.at(-1).dropped_props, [
    { key: 'token', reason: 'in_blocklist' },
    { key: 'email', reason: 'in_blocklist' },
  ])
  assert.deepEqual(sent.at(-1).common, { plan: 'pro', language: 'zh' })
  assert(!JSON.stringify(sent).includes('private'))
  assert(!localStorage.getItem(key).includes('private'))
})

test('an explicit empty allowlist keeps the event without any custom properties', async () => {
  const { sdk, sent, flush } = await setup(storage(), {
    property_mode: 'allowlist',
    allowed_prop_keys: [],
  })
  sdk.register({ plan: 'pro' })
  sdk.track('order', { cost: 9 })
  await flush()
  assert.equal(sent.at(-1).name, 'order')
  assert.deepEqual(sent.at(-1).dropped_props, [
    { key: 'plan', reason: 'not_in_allowlist' },
    { key: 'cost', reason: 'not_in_allowlist' },
  ])
  assert.deepEqual(sent.at(-1).common, {})
  assert.deepEqual(sent.at(-1).props, {})
})

test('logout and direct account switching isolate identities and registered values', async () => {
  const { sdk, sent, flush } = await setup()
  sdk.identify(123)
  sdk.register({ plan: 'team' })
  sdk.track('one')
  sdk.identify('b')
  sdk.track('two')
  sdk.reset()
  sdk.track('guest')
  await flush()
  const hits = sent.filter((e) => e.type === 'event')
  assert.deepEqual(
    hits.map((e) => e.user_id),
    ['123', 'b', undefined],
  )
  assert.equal(new Set(hits.map((e) => e.anonymous_id)).size, 3)
  assert.deepEqual(
    hits.map((e) => e.common),
    [{ plan: 'team' }, {}, {}],
  )
  assert.notEqual(accountKey('key', 'one', 'b'), accountKey('key', 'two', 'b'))
})

test('page signals are opt-in, omit blocked clicks and strip sensitive error data', async () => {
  for (const enabled of [false, true]) {
    const { listeners, flush, sent, history } = await setup(storage(), {
      performance: enabled,
      heatmaps: enabled,
    })
    await flush()
    listeners.error({
      message: 'Oops token=secret',
      filename: 'https://a.test/main.js?private',
      lineno: 12,
      colno: 4,
    })
    listeners.unhandledrejection({ reason: new Error('bad user@example.com') })
    const click = { detail: 1, pageX: 512, pageY: 350 }
    listeners.click({ ...click, target: { closest: () => null } })
    listeners.click({
      ...click,
      target: { closest: (s) => (s.includes('input') ? {} : null) },
    })
    history.pushState(null, '', '/later')
    await flush()
    const signals = sent.filter((e) => e.type === 'signal')
    if (!enabled) {
      assert.equal(signals.length, 0)
      continue
    }
    assert.deepEqual(
      signals.map((e) => e.signal.kind),
      ['error', 'rejection', 'click', 'scroll'],
    )
    assert.ok(
      signals.every(
        (e) => e.page_id === sent[0].event_id && e.path === '/start',
      ),
    )
    assert.deepEqual(signals[2].signal, { kind: 'click', x: 50, y: 25 })
    assert.equal(signals[3].signal.y, 50)
    assert.equal(signals[0].signal.script, '/main.js')
    assert.doesNotMatch(
      JSON.stringify(signals),
      /secret|private|user@example|user_id|fingerprint/,
    )
  }
})

test('heatmap targets only contain the interactive tag and structural indices', async () => {
  const { document, listeners, sent, flush } = await setup(storage(), { heatmaps: true })
  await flush()
  const body = document.body = { children: [] }
  const section = { parentElement: body, children: [] }
  body.children.push({}, section)
  const button = {
    localName: 'button', id: 'private-id', textContent: 'secret', parentElement: section,
  }
  section.children.push(button)
  const target = { closest: (s) => s.includes('a[href],button') ? button : null }
  listeners.click({ detail: 1, pageX: 512, pageY: 350, target })
  await flush()
  assert.deepEqual(sent.find(e => e.type === 'signal').signal, {
    kind: 'click', x: 50, y: 25, target: 'button:1.0',
  })
})

test('SDK reduces browser stacks to sanitized frames and locates Promise rejections', async () => {
  const { listeners, sent, flush } = await setup(storage(), { performance: true })
  await flush()
  const chrome = 'Error: secret\n    at async update (https://test.test/app.js?secret:12:34)\n    at https://test.test/lib.js:9:3'
  listeners.error({ message: 'Oops', error: {stack: chrome} })
  const safari = 'loadData@https://user:secret@demo.test/api.js?secret:5:12\nfn@file:///secret.js:2:1\n'
  listeners.unhandledrejection({ reason: {message: 'Failed', stack: safari.repeat(12)} })
  await flush()
  const [js, rejection] = sent.filter(e=>e.type==='signal').map(e=>e.signal)
  assert.deepEqual(js.frames, [
    {name:'update',script:'/app.js',line:12,col:34},
    {name:'',script:'/lib.js',line:9,col:3},
  ])
  assert.equal(rejection.frames.length, 8)
  assert.equal(rejection.script, '/api.js')
  assert.equal(rejection.line, 5)
  assert.equal(rejection.col, 12)
  assert.doesNotMatch(JSON.stringify([js,rejection]), /secret|https:|user:/)
})

test('Lite preserves analytics and SPA snapshots without diagnostics even when enabled remotely', async () => {
  const lite = readFileSync(
    new URL('../public/sdk/tracker.lite.js', import.meta.url),
    'utf8',
  )
  assert.doesNotMatch(
    lite,
    /rrweb|\/replays|unhandledrejection|largest-contentful-paint|kognalRecord|performance_allowed/,
  )
  const { sdk, sent, history, flush, listeners } = await setup(
    storage(),
    {
      heatmaps: true,
      performance: true,
    },
    lite,
  )
  await flush()
  assert.equal(listeners.error, undefined)
  assert.equal(listeners.unhandledrejection, undefined)
  sdk.identify('demo')
  sdk.register({ plan: 'basic' })
  sdk.track('purchase')
  listeners.click({ detail: 1, target: { closest: () => null } })
  listeners.scroll()
  history.pushState(null, '', '/second')
  sdk.notFound()
  await flush()
  assert.deepEqual(
    sent.map((e) => e.type),
    ['pageview', 'identify', 'event', 'snapshot', 'pageview', 'snapshot'],
  )
  assert.equal(sent[2].user_id, 'demo')
  assert.equal(sent[2].common.plan, 'basic')
  assert.equal(sent[3].scroll_pct, 0)
  assert.equal(sent[5].status, 404)
  assert.ok(sent.every((e) => e.sdk_variant === 'lite'))
})

test('full SDK keeps performance observers dormant when disabled', async () => {
  const { observations, flush } = await setup()
  await flush()
  assert.deepEqual(observations, [])
})

async function performancePage(options = {}, local = storage()) {
  const beacons = []
  const config = { performance: true, retention: false, property_mode: 'auto', query_keys: options.queryKeys }
  const page = await setup(local, config, tracker, {
    allow: () => true,
    sendBeacon(_, body) {
      beacons.push(JSON.parse(body).events)
      return true
    },
    ...options,
  })
  async function hide() {
    // Let the browser's navigation timing callback report TTFB.
    await new Promise((resolve) => setTimeout(resolve, 20))
    page.document.hidden = true
    page.listeners.visibilitychange()
  }
  return { ...page, hide, beacons }
}

test('queued events, identity, snapshots and vitals follow their original allowlisted route', async () => {
  const config = Promise.withResolvers()
  const page = await performancePage({
    config: config.promise,
    url: 'https://app.example/start?q=first&token=secret',
    queryKeys: ['q'],
  })
  page.sdk.track('signup')
  page.sdk.identify('customer')
  page.listeners.error({ message: 'early error' })
  page.history.pushState(null, '', '/next?q=second&token=secret')
  config.resolve()
  await page.flush()
  await page.hide()
  const events = [...page.sent, ...page.beacons.flat()]
  const first = events.filter(e => e.page_id === page.sent[0].event_id)
  assert.ok(first.some(e => e.signal?.kind === 'vitals'))
  assert.ok(first.some(e => e.signal?.kind === 'error'))
  for (const type of ['pageview', 'event', 'identify', 'snapshot'])
    assert.ok(first.some(e => e.type === type))
  assert.ok(first.every(e => e.path === '/start?q=first'))
  const next = events.find(e => e.path === '/next?q=second')
  assert.equal(next.previous_path, '/start?q=first')
  assert.ok(!JSON.stringify(events).includes('secret'))
})

test('query-only navigation before config keeps allowed changes and merges ignored ones', async () => {
  const config = Promise.withResolvers()
  let now = 0
  const page = await performancePage({
    config: config.promise,
    url: 'https://app.example/search?q=old',
    queryKeys: ['q'],
    now: () => now,
  })
  now = 100
  page.history.pushState(null, '', '/search?q=old&token=secret')
  page.sdk.track('before')
  now = 300
  page.history.pushState(null, '', '/search?q=new')
  page.sdk.track('select')
  now = 450
  page.history.pushState(null, '', '/search?q=new&token=secret')
  page.listeners.error({ message: 'early error' })
  config.resolve()
  await page.flush()
  page.sdk.track('after')
  await page.flush()
  const views = page.sent.filter(e => e.type === 'pageview')
  assert.deepEqual(views.map(e => e.path), ['/search?q=old', '/search?q=new'])
  assert.equal(views[1].previous_path, views[0].path)
  assert.equal(page.sent.find(e => e.name === 'before').page_id, views[0].page_id)
  const later = page.sent.filter(e => e.signal || ['select', 'after'].includes(e.name))
  assert.equal(later.length, 3)
  assert.ok(views[1].session_id)
  assert.ok(later.every(e=>e.session_id===views[1].session_id && e.page_time===views[1].event_ms))
  assert.ok(later.every(e => e.path === views[1].path && e.page_id === views[1].page_id))
  assert.ok(!JSON.stringify(page.sent).includes('secret'))
  now = 800
  page.history.pushState(null, '', '/done')
  await page.flush()
  const snapshots = page.sent.filter(e => e.type === 'snapshot')
  assert.deepEqual(snapshots.map(e => e.page_id), views.map(e => e.page_id))
  assert.deepEqual(snapshots.map(e => e.visible_ms), [300, 500])
})

test('leaving before the first PV response sends the same PV and vitals together', async () => {
  const response = Promise.withResolvers()
  const page = await performancePage({ allow: () => response.promise })
  await page.hide()
  response.resolve(true)
  await page.flush()
  const [view, signal] = page.beacons.find((events) => events.length === 2) ?? []
  assert.equal(view?.event_id, page.sent[0].event_id)
  assert.equal(signal.page_id, view.event_id)
  assert.equal(signal.signal.TTFB, 42)
  assert.equal(page.sent.filter((e) => e.type === 'signal').length, 0)
})

test('skip a combined exit beacon larger than 16 KiB in UTF-8', async () => {
  const local = storage()
  const props = { padding: 'x'.repeat(260) }
  for (let i = 0; i < 10; i++) props['k' + i] = '界'.repeat(512)
  local.setItem('kognal.props.test', JSON.stringify(props))
  const response = Promise.withResolvers()
  const page = await performancePage({ allow: () => response.promise }, local)
  await page.hide()
  response.resolve(true)
  await page.flush()
  assert.equal(page.sent[0].type, 'pageview')
  assert.ok(!page.beacons.flat().some((e) => e.type === 'signal'))
})

test('confirmed public SPA navigation reports vitals against the initial view', async () => {
  const page = await performancePage()
  page.history.pushState(null, '', '/next')
  await page.flush()
  await page.hide()
  const signals = page.beacons.flat().filter((e) => e.type === 'signal')
  assert.equal(signals.length, 1)
  assert.equal(signals[0].page_id, page.sent[0].event_id)
  assert.equal(signals[0].signal.TTFB, 42)
})

test('a denied SPA view permanently stops vitals, including after returning', async () => {
  const page = await performancePage({ allow: (path) => path !== '/private' })
  page.history.pushState(null, '', '/private')
  page.history.pushState(null, '', '/back')
  await page.flush()
  await page.hide()
  assert.ok(!page.beacons.flat().some((e) => e.type === 'signal'))
})

test('replay exclusions include paths visited before config resolves', async () => {
  const config = Promise.withResolvers()
  const page = await performancePage({
    config: config.promise,
    replay: { exclude_paths: ['/private*'] },
  })
  page.history.pushState(null, '', '/private/1')
  page.history.pushState(null, '', '/back')
  config.resolve()
  await page.flush()
  await page.hide()
  assert.ok(!page.beacons.flat().some((e) => e.type === 'signal'))
})

test('hiding while an SPA page is unconfirmed never bypasses its check', async () => {
  const response = Promise.withResolvers()
  const page = await performancePage({ allow: (path) => path === '/start' || response.promise })
  await page.flush()
  page.history.pushState(null, '', '/pending')
  await page.hide()
  response.resolve(true)
  await page.flush()
  assert.ok(![...page.beacons.flat(), ...page.sent].some((e) => e.type === 'signal'))
})
