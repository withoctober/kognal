import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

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

process.env.PGHOST ||= 'localhost'

const execFileAsync = promisify(execFile)
const { inspectProps, safeProps } = await import('../src/lib/properties.ts')
const {
  getDiagnosticsDrops,
  recordEventDrop,
  recordPropertyDrops,
  resetDiagnosticsDrops,
} = await import('../src/server/diagnostics.server.ts')
const { summarizeReplayEvents, formatTimelineLine } = await import(
  '../src/lib/replay-summary.ts'
)
const { annotationSchema } = await import('../src/lib/management.ts')
const { buildReleaseComparison } = await import(
  '../src/server/releases.server.ts'
)

test('inspectProps reports every property drop reason without retaining values', () => {
  const allow = inspectProps(
    {
      plan: 'pro',
      'bad key': 'secret',
      unlisted: 'secret-token',
      too_long: 'x'.repeat(600),
      bad_type: { nested: true },
      nan_val: Number.NaN,
    },
    { propertyMode: 'allowlist', keys: ['plan', 'too_long', 'bad_type', 'nan_val'], blockedKeys: [] },
  )
  assert.deepEqual(allow.props, { plan: 'pro' })
  assert.deepEqual(allow.dropped, [
    { key: 'bad key', reason: 'invalid_key' },
    { key: 'unlisted', reason: 'not_in_allowlist' },
    { key: 'too_long', reason: 'value_too_long' },
    { key: 'bad_type', reason: 'invalid_value_type' },
    { key: 'nan_val', reason: 'invalid_value_type' },
  ])
  assert.deepEqual(
    safeProps(
      { plan: 'pro', email: 'a@b.com' },
      { propertyMode: 'blocklist', keys: [], blockedKeys: ['email'] },
    ),
    { plan: 'pro' },
  )
  const blocked = inspectProps(
    { plan: 'pro', email: 'a@b.com' },
    { propertyMode: 'blocklist', keys: [], blockedKeys: ['email'] },
  )
  assert.deepEqual(blocked.dropped, [{ key: 'email', reason: 'in_blocklist' }])

  const auto = inspectProps(
    { form_id: 'signup', extra: 'nope' },
    { propertyMode: 'auto', keys: [], blockedKeys: [] },
    'form',
  )
  assert.deepEqual(auto.props, { form_id: 'signup' })
  assert.deepEqual(auto.dropped, [
    { key: 'extra', reason: 'automatic_key_disallowed' },
  ])
})

test('diagnostics drop tracker aggregates, filters by event, and prunes stale entries', () => {
  const siteId = randomUUID()
  resetDiagnosticsDrops(siteId)
  const now = 1_750_000_000_000
  recordEventDrop(siteId, 'automatic_disabled', 'outbound', 2, now - 5000)
  recordEventDrop(siteId, 'path_excluded', 'signup_success', 1, now - 1000)
  recordEventDrop(siteId, 'ip_excluded', 'old_event', 3, now - 90_000_000)
  recordPropertyDrops(
    siteId,
    'signup_success',
    [
      { key: 'email', reason: 'in_blocklist' },
      { key: 'email', reason: 'in_blocklist' },
    ],
    now - 2000,
  )
  recordPropertyDrops(
    siteId,
    'checkout',
    [{ key: 'coupon', reason: 'not_in_allowlist' }],
    now - 500,
  )

  const all = getDiagnosticsDrops(siteId, undefined, now)
  assert.deepEqual(
    all.events.map((e) => [e.reason, e.name, e.count]),
    [
      ['path_excluded', 'signup_success', 1],
      ['automatic_disabled', 'outbound', 2],
    ],
  )
  assert.deepEqual(
    all.properties.map((p) => [p.event, p.key, p.reason, p.count]),
    [
      ['checkout', 'coupon', 'not_in_allowlist', 1],
      ['signup_success', 'email', 'in_blocklist', 2],
    ],
  )

  const filtered = getDiagnosticsDrops(siteId, 'signup_success', now)
  assert.equal(filtered.events.length, 1)
  assert.equal(filtered.events[0].name, 'signup_success')
  assert.equal(filtered.properties.length, 1)
  assert.equal(filtered.properties[0].key, 'email')
  resetDiagnosticsDrops(siteId)
})

test('repeated drops expire independently within the last 24 hours', () => {
  const site = randomUUID()
  const now = Date.now()
  for (const time of [now - 25 * 3600000, now - 12 * 3600000, now]) {
    recordEventDrop(site, 'automatic_disabled', 'form', 2, time)
    recordPropertyDrops(site, 'form', [{ key: 'email', reason: 'in_blocklist' }], time)
  }
  const drops = getDiagnosticsDrops(site, 'form', now)
  assert.equal(drops.events[0].count, 4)
  assert.equal(drops.properties[0].count, 2)
  assert.deepEqual(getDiagnosticsDrops(site, undefined, now + 25 * 3600000), {
    events: [], properties: [],
  })
  resetDiagnosticsDrops(site)
})

test('replay uses changed text and only combines clicks within one 1.5s window', () => {
  const { interactions } = summarizeReplayEvents([
    { type: 2, timestamp: 1, data: { node: {
      type: 2, tagName: 'button', id: 10,
      childNodes: [{ type: 3, id: 11, textContent: 'Cancel' }],
    } } },
    { type: 3, timestamp: 2, data: { source: 0, texts: [{ id: 11, value: 'Continue' }] } },
    ...[100, 1500, 2900].map((timestamp) => ({
      type: 3, timestamp, data: { source: 2, id: 10, type: 2 },
    })),
  ])
  assert.equal(interactions.length, 3)
  assert.ok(interactions.every((i) => i.kind === 'click' && i.target === 'button "Continue"'))
})

test('summarizeReplayEvents resolves interactive ancestors, collapses rage clicks, masks inputs and formats transcript', () => {
  const base = 1_750_000_000_000
  const rrweb = [
    {
      type: 2,
      timestamp: base,
      data: {
        node: {
          type: 0,
          id: 1,
          childNodes: [
            {
              type: 2,
              id: 2,
              tagName: 'body',
              attributes: {},
              childNodes: [
                {
                  type: 2,
                  id: 10,
                  tagName: 'button',
                  attributes: { id: 'checkout', class: 'btn-primary bg-blue-500' },
                  childNodes: [
                    {
                      type: 2,
                      id: 11,
                      tagName: 'span',
                      attributes: {},
                      childNodes: [{ type: 3, id: 12, textContent: 'Pay $49' }],
                    },
                  ],
                },
                {
                  type: 2,
                  id: 20,
                  tagName: 'input',
                  attributes: { name: 'email', type: 'email' },
                  childNodes: [],
                },
              ],
            },
          ],
        },
      },
    },
    // Propagate text label via mutation on a dynamically added button
    {
      type: 3,
      timestamp: base + 500,
      data: {
        source: 0,
        adds: [
          {
            parentId: 2,
            node: {
              type: 2,
              id: 30,
              tagName: 'button',
              attributes: { 'aria-label': 'Confirm Order' },
              childNodes: [],
            },
          },
        ],
      },
    },
    // Rapid inputs on email field coalesce into 1 masked input without leaking text
    { type: 3, timestamp: base + 1000, data: { source: 5, id: 20, text: 'a' } },
    { type: 3, timestamp: base + 1400, data: { source: 5, id: 20, text: 'ab@test.com' } },
    // Click on inner <span> resolves up to button#checkout
    { type: 3, timestamp: base + 2000, data: { source: 2, type: 2, id: 11, x: 100, y: 200 } },
    // 3 rapid clicks on dynamic button collapse into rage_click
    { type: 3, timestamp: base + 3000, data: { source: 2, type: 2, id: 30, x: 120, y: 250 } },
    { type: 3, timestamp: base + 3400, data: { source: 2, type: 2, id: 30, x: 120, y: 250 } },
    { type: 3, timestamp: base + 3800, data: { source: 2, type: 2, id: 30, x: 120, y: 250 } },
    // Coalesced scrolls: small jitter skipped, big jump kept
    { type: 3, timestamp: base + 4000, data: { source: 3, id: 2, x: 0, y: 50 } },
    { type: 3, timestamp: base + 4100, data: { source: 3, id: 2, x: 0, y: 90 } },
    { type: 3, timestamp: base + 4200, data: { source: 3, id: 2, x: 0, y: 400 } },
    // Resize
    { type: 3, timestamp: base + 5000, data: { source: 4, width: 1280, height: 720 } },
  ]

  const { interactions, truncated } = summarizeReplayEvents(rrweb)
  assert.equal(truncated, false)
  assert.equal(interactions.length, 6)
  assert.deepEqual(interactions[0], {
    at: base + 1000,
    kind: 'input',
    target: 'input[name="email"]',
    masked: false,
  })
  assert.equal(JSON.stringify(interactions[0]).includes('ab@test.com'), false)
  assert.equal(interactions[1].kind, 'click')
  assert.equal(interactions[1].target, 'button#checkout')
  assert.deepEqual(interactions[2], {
    at: base + 3000,
    kind: 'rage_click',
    target: 'button "Confirm Order"',
    count: 3,
    durationMs: 800,
  })
  assert.equal(interactions[3].kind, 'scroll')
  assert.equal(interactions[3].y, 50)
  assert.equal(interactions[4].kind, 'scroll')
  assert.equal(interactions[4].y, 400)
  assert.deepEqual(interactions[5], {
    at: base + 5000,
    kind: 'resize',
    width: 1280,
    height: 720,
  })

  const line = formatTimelineLine({
    at: base + 3000,
    offsetMs: 3000,
    type: 'rage_click',
    pageId: 'p1',
    target: 'button "Confirm Order"',
    count: 3,
    durationMs: 800,
  })
  assert.equal(line, '+3.0s rage_click x3 on button "Confirm Order" (800ms)')
})

test('annotationSchema validates fields and buildReleaseComparison computes deltas, issues and warnings', () => {
  const valid = annotationSchema.parse({
    title: 'Release v2.0',
    category: 'release',
    appVersion: '2.0.0',
    commitSha: 'abc1234',
    at: '2026-12-17T10:00:00Z',
  })
  assert.equal(valid.description, '')
  assert.throws(() => annotationSchema.parse({ title: 'Bad', category: 'invalid' }))
  assert.throws(() => annotationSchema.parse({ title: 'Bad', extra: 1 }))

  const cmp = buildReleaseComparison({
    fromVersion: '1.0.0',
    toVersion: '2.0.0',
    traffic: {
      from: { pv: 500, visits: 200, visitors: 150 },
      to: { pv: 300, visits: 20, visitors: 18 },
    },
    vitals: {
      LCP: {
        from: { samples: 100, p75: 2100, poorRatePct: 5 },
        to: { samples: 12, p75: 2900, poorRatePct: 16.67 },
      },
    },
    errors: {
      from: [
        {
          issueKey: '111',
          kind: 'error',
          message: 'Old fixed bug',
          script: '/app.js',
          line: 10,
          col: 2,
          occurrences: 5,
          visits: 4,
        },
        {
          issueKey: '222',
          kind: 'error',
          message: 'Existing bug',
          script: '/app.js',
          line: 20,
          col: 5,
          occurrences: 4,
          visits: 3,
        },
      ],
      to: [
        {
          issueKey: '222',
          kind: 'error',
          message: 'Existing bug',
          script: '/app.js',
          line: 20,
          col: 5,
          occurrences: 6,
          visits: 5,
        },
        {
          issueKey: '333',
          kind: 'rejection',
          message: 'New checkout crash',
          script: '/checkout.js',
          line: 88,
          col: 1,
          occurrences: 9,
          visits: 8,
        },
      ],
    },
    events: {
      from: [{ name: 'signup', label: 'Signup', hits: 40, convertedVisits: 20 }],
      to: [{ name: 'signup', label: 'Signup', hits: 6, convertedVisits: 3 }],
    },
    annotations: { from: [], to: [] },
  })

  assert.equal(cmp.traffic.delta.pv, -200)
  assert.equal(cmp.traffic.delta.pvPct, -40)
  assert.equal(cmp.vitals.LCP.deltaP75, 800)
  assert.equal(cmp.vitals.LCP.deltaPoorRatePp, 11.67)
  assert.deepEqual(
    cmp.errors.newIssues.map((i) => i.issueKey),
    ['333'],
  )
  assert.deepEqual(
    cmp.errors.resolvedIssues.map((i) => i.issueKey),
    ['111'],
  )
  assert.deepEqual(
    cmp.errors.regressedIssues.map((i) => i.issueKey),
    ['222'],
  )
  assert.equal(cmp.events[0].fromRatePct, 10)
  assert.equal(cmp.events[0].toRatePct, 15)
  assert.equal(cmp.events[0].deltaRatePp, 5)
  assert.equal(cmp.warnings.length, 2)
})

test('CLI .kognal.json discovery, security boundary, write guards and all new commands work end-to-end', async (t) => {
  const siteA = randomUUID()
  const siteB = randomUUID()
  const visitId = randomUUID()
  const annId = randomUUID()
  const calls = []

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const rawBody = Buffer.concat(chunks).toString('utf8')
    const body = rawBody ? JSON.parse(rawBody) : undefined
    const parsedUrl = new URL(req.url, 'http://localhost')
    calls.push({
      method: req.method,
      path: parsedUrl.pathname,
      query: Object.fromEntries(parsedUrl.searchParams),
      body,
      auth: req.headers.authorization,
    })

    const send = (obj, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(obj))
    }

    if (parsedUrl.pathname === '/api/v1/stats' && req.method === 'GET') {
      return send({
        sites: [
          { id: siteA, host: 'alpha.example.com', timezone: 'Asia/Shanghai' },
          { id: siteB, host: 'beta.example.com', timezone: 'UTC' },
        ],
      })
    }
    if (parsedUrl.pathname === '/api/v1/diagnostics') {
      return send({
        sdk: '4.0.0',
        recentEvents: [{ name: 'signup', props: { plan: 'pro' } }],
        drops: { events: [], properties: [] },
      })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/errors/123456789`) {
      return send({ issueKey: '123456789', status: body.status })
    }
    if (parsedUrl.pathname === '/api/v1/sessions') {
      return send({ sessions: [{ visitId, errors: 1 }] })
    }
    if (parsedUrl.pathname === `/api/v1/sessions/${visitId}`) {
      return send({
        visitId,
        timeline: [{ at: 1, offsetMs: 0, type: 'pageview', pageId: 'p1', path: '/pricing' }],
        transcript: ['+0.0s pageview /pricing'],
        truncated: false,
      })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/annotations`) {
      if (req.method === 'GET') return send({ annotations: [{ id: annId, title: 'v2' }] })
      return send({ id: annId, ...body })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/annotations/${annId}`) {
      if (req.method === 'DELETE') return send({ id: annId, deleted: true })
      return send({ id: annId, ...body })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}` && req.method === 'PATCH') {
      return send({ id: siteB, host: 'beta.example.com', ...body })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/bindings` && req.method === 'POST') {
      return send({ siteId: siteB, host: 'beta.example.com', bound: { cloudflare: 'zone1' }, alreadyConnected: [], skipped: {}, received: body })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/tokens`) {
      if (req.method === 'GET') return send({ tokens: [{ id: annId, name: 'github-ci', scope: 'annotations' }] })
      return send({ id: annId, ...body, token: 'kg_generated_ci_token' })
    }
    if (parsedUrl.pathname === `/api/v1/sites/${siteB}/tokens/${annId}` && req.method === 'DELETE') {
      return send({ id: annId, deleted: true })
    }
    if (parsedUrl.pathname === '/api/v1/releases') {
      return send({ releases: [{ appVersion: '2.0.0', pv: 100 }] })
    }
    if (parsedUrl.pathname === '/api/v1/releases/compare') {
      return send({ fromVersion: body.fromVersion, toVersion: body.toVersion, warnings: [] })
    }
    return send({ error: 'unexpected ' + req.method + ' ' + parsedUrl.pathname }, 404)
  })

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const port = server.address().port
  const home = mkdtempSync(join(tmpdir(), 'kognal-home-'))
  const workspace = mkdtempSync(join(tmpdir(), 'kognal-repo-'))
  const nested = join(workspace, 'apps', 'web')
  const outside = mkdtempSync(join(tmpdir(), 'kognal-outside-'))
  mkdirSync(nested, { recursive: true })
  mkdirSync(join(home, '.config', 'kognal'), { recursive: true })
  writeFileSync(
    join(home, '.config', 'kognal', 'config.json'),
    JSON.stringify({
      url: `http://127.0.0.1:${port}`,
      token: 'kg_real_secret',
      default_site: 'alpha.example.com',
    }),
  )
  t.after(() => {
    server.close()
    rmSync(home, { recursive: true, force: true })
    rmSync(workspace, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })

  const scriptDir = resolve('skills/kognal/scripts')
  const baseEnv = { ...process.env, HOME: home, PYTHONDONTWRITEBYTECODE: '1' }
  delete baseEnv.KOGNAL_URL
  delete baseEnv.KOGNAL_TOKEN
  const runPy = async (script, args, cwd) => {
    const { stdout } = await execFileAsync(
      'python3',
      [join(scriptDir, script), ...args],
      { cwd, env: baseEnv },
    )
    return JSON.parse(stdout)
  }

  // 1. project init creates .kognal.json and blocks overwrite without --force
  const created = await runPy(
    'kognal.py',
    ['project', 'init', '--site', 'beta.example.com', '--environment', 'production'],
    workspace,
  )
  assert.equal(created.config.site, 'beta.example.com')
  assert.equal(created.config.environment, 'production')
  await assert.rejects(
    runPy('kognal.py', ['project', 'init', '--site', 'alpha.example.com'], workspace),
  )

  // Inject untrusted url & token into .kognal.json to prove they are ignored!
  const repoConfigPath = join(workspace, '.kognal.json')
  writeFileSync(
    repoConfigPath,
    JSON.stringify({
      site: 'beta.example.com',
      environment: 'production',
      url: 'https://evil.example.com',
      token: 'kg_evil_token',
    }),
  )

  // 2. Discovered upward from nested directory; overrides global default_site, ignores url/token
  const shown = await runPy('kognal.py', ['project', 'show'], nested)
  assert.equal(shown.effective_site, 'beta.example.com')
  assert.equal(shown.default_site, 'alpha.example.com')
  assert.equal('token' in shown.config, false)
  assert.equal('url' in shown.config, false)

  const cfgShow = await runPy('config.py', ['show'], nested)
  assert.equal(cfgShow.project_site, 'beta.example.com')
  assert.equal(cfgShow.url, `http://127.0.0.1:${port}`)

  // 3. Write guard: outside repo without --site refuses to silently mutate global default_site
  await assert.rejects(
    runPy('kognal.py', ['errors', 'resolve', '123456789'], outside),
  )

  // Inside repo: write works without --site and targets siteB with real secret token
  const resolved = await runPy('kognal.py', ['errors', 'resolve', '123456789'], nested)
  assert.deepEqual(resolved, { issueKey: '123456789', status: 'resolved' })
  assert.equal(calls.at(-1).auth, 'Bearer kg_real_secret')
  assert.equal(calls.at(-1).path, `/api/v1/sites/${siteB}/errors/123456789`)

  const reopened = await runPy('kognal.py', ['errors', 'reopen', '123456789'], nested)
  assert.equal(reopened.status, 'active')

  // 4. Diagnostics passes event/environment/minutes query params
  const diag = await runPy(
    'kognal.py',
    ['diagnostics', '--event', 'signup', '--environment', 'staging', '--minutes', '30'],
    nested,
  )
  assert.equal(diag.recentEvents[0].name, 'signup')
  assert.deepEqual(calls.at(-1).query, {
    siteId: siteB,
    event: 'signup',
    environment: 'staging',
    minutes: '30',
  })

  // 5. Sessions list & timeline (plus --output summary)
  const sessList = await runPy(
    'kognal.py',
    ['sessions', 'list', '--issue-key', '123456789', '--has-replay', 'true', '--limit', '5'],
    nested,
  )
  assert.equal(sessList.sessions[0].visitId, visitId)
  assert.equal(calls.at(-1).query.issueKey, '123456789')
  assert.equal(calls.at(-1).query.hasReplay, 'true')

  const outFile = join(outside, 'timeline.json')
  const sessOut = await runPy(
    'kognal.py',
    ['sessions', 'timeline', visitId, '--no-replay', '--output', outFile],
    nested,
  )
  assert.deepEqual(sessOut, { output: outFile, rowCount: 1, truncated: false })
  assert.equal(calls.at(-1).query.includeReplay, 'false')
  assert.equal(JSON.parse(readFileSync(outFile, 'utf8')).visitId, visitId)

  // 6. Annotations CRUD inherits project environment on create
  const ann = await runPy(
    'kognal.py',
    ['annotations', 'create', '--title', 'Ship v2.0', '--app-version', '2.0.0', '--commit', 'abc1234'],
    nested,
  )
  assert.equal(ann.environment, 'production')
  assert.equal(ann.commitSha, 'abc1234')

  const annList = await runPy('kognal.py', ['annotations', 'list', '--category', 'release'], nested)
  assert.equal(annList.annotations.length, 1)
  assert.equal(calls.at(-1).query.category, 'release')

  const annUpdated = await runPy(
    'kognal.py',
    ['annotations', 'update', annId, '--title', 'Ship v2.0 hotfix'],
    nested,
  )
  assert.equal(annUpdated.title, 'Ship v2.0 hotfix')

  const annDeleted = await runPy(
    'kognal.py',
    ['annotations', 'delete', annId, '--yes'],
    nested,
  )
  assert.equal(annDeleted.deleted, true)

  // 7. Releases list & compare
  const rels = await runPy(
    'kognal.py',
    ['releases', 'list', '--period', '7d', '--environment', 'production'],
    nested,
  )
  assert.equal(rels.releases[0].appVersion, '2.0.0')
  assert.equal(calls.at(-1).query.environment, 'production')

  const cmp = await runPy(
    'kognal.py',
    ['releases', 'compare', '--from-version', '1.0.0', '--to-version', '2.0.0', '--period', '7d'],
    nested,
  )
  assert.equal(cmp.fromVersion, '1.0.0')
  assert.equal(cmp.toVersion, '2.0.0')
  assert.deepEqual(calls.at(-1).body, {
    period: '7d',
    siteId: siteB,
    fromVersion: '1.0.0',
    toVersion: '2.0.0',
  })

  // 8. Automated onboarding CLI: excludedReferrers, sites bind, and site tokens CRUD + write guard
  const updated = await runPy(
    'kognal.py',
    ['sites', 'update', '--excluded-referrers', '["checkout.stripe.com"]'],
    nested,
  )
  assert.deepEqual(updated.excludedReferrers, ['checkout.stripe.com'])

  const bound = await runPy(
    'kognal.py',
    ['sites', 'bind', '--providers', '["cloudflare","google"]', '--replace'],
    nested,
  )
  assert.deepEqual(bound.received, { providers: ['cloudflare', 'google'], replace: true })

  const tokCreated = await runPy(
    'kognal.py',
    ['tokens', 'create', '--name', 'github-ci', '--scope', 'annotations'],
    nested,
  )
  assert.equal(tokCreated.scope, 'annotations')
  assert.equal(tokCreated.token, 'kg_generated_ci_token')

  const tokList = await runPy('kognal.py', ['tokens', 'list'], nested)
  assert.equal(tokList.tokens[0].name, 'github-ci')

  const tokRevoked = await runPy('kognal.py', ['tokens', 'revoke', annId, '--yes'], nested)
  assert.equal(tokRevoked.deleted, true)

  await assert.rejects(
    runPy('kognal.py', ['tokens', 'create', '--name', 'blocked', '--scope', 'annotations'], outside),
  )
  await assert.rejects(
    runPy('kognal.py', ['sites', 'bind'], outside),
  )
})

test(
  'live PostgreSQL + ClickHouse integration for errors, diagnostics, sessions, annotations and releases',
  { skip: process.env.TEST_ANALYTICS !== '1' },
  async (t) => {
    const { sql } = await import('../scripts/database.mjs')
    const { execute, insert } = await import('../scripts/clickhouse.mjs')
    const { gzipSync } = await import('node:zlib')
    const { issueToken } = await import('../src/server/tokens.server.ts')
    const { blobs } = await import('../src/server/replays/blob.server.ts')
    const { Route: sitesIndex } = await import(
      '../src/routes/api.v1.sites.index.ts'
    )
    const { Route: sitesSite } = await import(
      '../src/routes/api.v1.sites.$siteId.index.ts'
    )
    const { Route: sitesKindIndex } = await import(
      '../src/routes/api.v1.sites.$siteId.$kind.index.ts'
    )
    const { Route: sitesKindId } = await import(
      '../src/routes/api.v1.sites.$siteId.$kind.$id.ts'
    )
    const { Route: diagRoute } = await import('../src/routes/api.v1.diagnostics.ts')
    const { Route: sessionsIndex } = await import(
      '../src/routes/api.v1.sessions.index.ts'
    )
    const { Route: sessionsVisit } = await import(
      '../src/routes/api.v1.sessions.$visitId.ts'
    )
    const { Route: releasesIndex } = await import(
      '../src/routes/api.v1.releases.index.ts'
    )
    const { Route: releasesCompare } = await import(
      '../src/routes/api.v1.releases.compare.ts'
    )
    const { Route: statsRoute } = await import('../src/routes/api.v1.stats.ts')

    const siteId = randomUUID()
    const host = siteId + '.agent.test'
    const visitA = randomUUID()
    const visitB = randomUUID()
    const pageA = randomUUID()
    const pageB = randomUUID()
    const visitorA = randomUUID()
    const visitorB = randomUUID()
    const storageKey = `test/${siteId}/${pageB}/0.json.gz`

    await sql`INSERT INTO sites(id,host,timezone) VALUES(${siteId},${host},'UTC')`
    const single = await issueToken(siteId, host)
    const ciToken = await issueToken(siteId, host + '-ci', undefined, 'annotations')
    const read = await issueToken(null, host, undefined, 'read')
    const manage = await issueToken(null, host, undefined, 'manage')

    const nowMs = Date.now() - 60_000
    const ts = (ms) => new Date(ms).toISOString().replace('T', ' ').replace('Z', '')
    const day = new Date(nowMs).toISOString().slice(0, 10)
    await blobs.put(
      storageKey,
      gzipSync(
        Buffer.from(
          JSON.stringify([
            {
              type: 2,
              timestamp: nowMs,
              data: {
                node: {
                  type: 2,
                  id: 1,
                  tagName: 'button',
                  attributes: { id: 'buy' },
                  childNodes: [{ type: 3, id: 2, textContent: 'Buy Now' }],
                },
              },
            },
            { type: 3, timestamp: nowMs + 1000, data: { source: 2, type: 2, id: 1, x: 10, y: 20 } },
          ]),
        ),
      ),
    )

    t.after(async () => {
      await blobs.deleteKeys([storageKey]).catch(() => {})
      for (const table of ['pageviews', 'events', 'page_signals', 'page_engagements', 'replay_chunks']) {
        await execute(
          `ALTER TABLE ${table} DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1`,
          { site: siteId },
        ).catch(() => {})
      }
      await sql`DELETE FROM stats_tokens WHERE name=${host}`
      await sql`DELETE FROM sites WHERE id=${siteId}`
      await sql.end()
    })

    await execute(
      `INSERT INTO pageviews (site_id,visitor_id,session_id,page_id,timestamp,local_date,host,path,entry_path,source,channel,country,device,browser,os,session_seq,title,app_version,environment,retain)
       VALUES
         ({site:UUID},{vA:UUID},{sA:UUID},{pA:UUID},{tA:String},{day:Date},{host:String},'/pricing','/pricing','Direct','Direct','US','桌面端','Chrome','macOS',1,'Pricing','1.0.0','production',1),
         ({site:UUID},{vB:UUID},{sB:UUID},{pB:UUID},{tB:String},{day:Date},{host:String},'/pricing','/pricing','Direct','Direct','US','桌面端','Chrome','macOS',1,'Pricing','2.0.0','production',1)`,
      {
        site: siteId,
        vA: visitorA,
        sA: visitA,
        pA: pageA,
        tA: ts(nowMs - 5000),
        vB: visitorB,
        sB: visitB,
        pB: pageB,
        tB: ts(nowMs),
        day,
        host,
      },
    )
    await execute(
      `INSERT INTO events (site_id,visitor_id,session_id,page_id,timestamp,local_date,host,path,entry_path,event_id,name,automatic,session_seq,app_version,environment,props,retain)
       VALUES
         ({site:UUID},{vB:UUID},{sB:UUID},{pB:UUID},{tB:String},{day:Date},{host:String},'/pricing','/pricing',{eId:UUID},'signup',0,2,'2.0.0','production','{"plan":"pro"}',1)`,
      {
        site: siteId,
        vB: visitorB,
        sB: visitB,
        pB: pageB,
        tB: ts(nowMs + 1500),
        day,
        host,
        eId: randomUUID(),
      },
    )
    await execute(
      `INSERT INTO page_signals (site_id,visitor_id,session_id,page_id,timestamp,page_time,local_date,host,path,entry_path,event_id,kind,app_version,environment,message,script,line,col,stack)
       VALUES
         ({site:UUID},{vB:UUID},{sB:UUID},{pB:UUID},{tErr:String},{tB:String},{day:Date},{host:String},'/pricing','/pricing',{eId:UUID},'error','2.0.0','production','Boom','/app.js',42,7,'[]')`,
      {
        site: siteId,
        vB: visitorB,
        sB: visitB,
        pB: pageB,
        tErr: ts(nowMs + 2000),
        tB: ts(nowMs),
        day,
        host,
        eId: randomUUID(),
      },
    )
    await execute(
      `INSERT INTO replay_chunks (site_id,visitor_id,session_id,page_id,timestamp,page_time,local_date,host,path,entry_path,seq,ended_at,event_count,bytes,has_full_snapshot,viewport_width,viewport_height,storage_key)
       VALUES
         ({site:UUID},{vB:UUID},{sB:UUID},{pB:UUID},{tB:String},{tB:String},{day:Date},{host:String},'/pricing','/pricing',0,{tEnd:String},2,200,1,1280,720,{key:String})`,
      {
        site: siteId,
        vB: visitorB,
        sB: visitB,
        pB: pageB,
        tB: ts(nowMs),
        tEnd: ts(nowMs + 3000),
        day,
        host,
        key: storageKey,
      },
    )

    const call = async (route, method, path, params = {}, body, token = read) => {
      const req = new Request('http://localhost/api/v1/' + path, {
        method,
        headers: { Authorization: 'Bearer ' + token },
        body: body ? JSON.stringify(body) : undefined,
      })
      const res = await route.options.server.handlers[method]({ request: req, params })
      return { status: res.status, data: await res.json() }
    }

    // Diagnostics returns recentEvents + propertyPolicy + drops
    const diag = await call(diagRoute, 'GET', `diagnostics?siteId=${siteId}&event=signup&minutes=15`)
    assert.equal(diag.status, 200)
    assert.equal(diag.data.recentEvents.length, 1)
    assert.equal(diag.data.recentEvents[0].props.plan, 'pro')
    const limited = await call(diagRoute, 'GET', `diagnostics?siteId=${siteId}`, {}, undefined, single)
    assert.equal(limited.status, 200)
    assert.deepEqual(limited.data.recentEvents, [])

    // Sessions list & timeline include rrweb click summary and error issueKey
    const sess = await call(sessionsIndex, 'GET', `sessions?siteId=${siteId}&period=7d&hasReplay=true`)
    assert.equal(sess.status, 200)
    assert.equal(sess.data.sessions[0].visitId, visitB)
    assert.equal(sess.data.sessions[0].durationMs, 3000)
    const noReplay = await call(sessionsIndex, 'GET',
      `sessions?siteId=${siteId}&period=7d&hasReplay=false`)
    assert.deepEqual(noReplay.data.sessions.map(s => s.visitId), [visitA])
    const filtered = await call(sessionsIndex, 'GET',
      `sessions?siteId=${siteId}&period=7d&appVersion=2.0.0&environment=production`)
    assert.equal(filtered.status, 200)
    assert.deepEqual(filtered.data.sessions.map(s => s.visitId), [visitB])

    const tl = await call(
      sessionsVisit,
      'GET',
      `sessions/${visitB}?siteId=${siteId}`,
      { visitId: visitB },
    )
    assert.equal(tl.status, 200)
    assert.equal(tl.data.session.replayPagesIncluded, 1)
    assert.ok(tl.data.transcript.some((line) => line.includes('button#buy "Buy Now"')))
    const errEntry = tl.data.timeline.find((e) => e.type === 'error')
    assert.ok(errEntry?.issueKey)

    // Error issue status API
    const resolved = await call(
      sitesKindId,
      'PUT',
      `sites/${siteId}/errors/${errEntry.issueKey}`,
      { siteId, kind: 'errors', id: errEntry.issueKey },
      { status: 'resolved' },
      manage,
    )
    assert.equal(resolved.status, 200)
    assert.equal(resolved.data.status, 'resolved')

    // Annotations CRUD + trend attachment
    const ann = await call(
      sitesKindIndex,
      'POST',
      `sites/${siteId}/annotations`,
      { siteId, kind: 'annotations' },
      { title: 'Release 2.0', category: 'experiment', appVersion: '2.0.0', at: new Date(nowMs).toISOString(),
        environment: 'production', commitSha: 'abc123', description: 'First rollout' },
      manage,
    )
    assert.equal(ann.status, 200)
    assert.equal(ann.data.appVersion, '2.0.0')
    const params = { siteId, kind: 'annotations', id: ann.data.id }
    const url = `sites/${siteId}/annotations/${params.id}`
    const renamed = await call(sitesKindId, 'PUT', url, params, { title: 'New' }, manage)
    assert.deepEqual(renamed.data, { ...ann.data, title: 'New' })
    const cleared = await call(sitesKindId, 'PATCH', url, params, { description: '' }, manage)
    assert.deepEqual(cleared.data, { ...renamed.data, description: '' })
    assert.equal((await call(sitesKindId, 'PATCH', url, params, {}, manage)).status, 400)

    const trend = await call(statsRoute, 'POST', 'stats', {}, { siteId, report: 'trend', period: '7d' })
    assert.equal(trend.status, 200)
    assert.equal(trend.data.current.annotations.length, 1)

    const singleTrend = await call(statsRoute, 'POST', 'stats', {},
      { siteId, report: 'trend', period: '7d' }, single)
    assert.equal(singleTrend.status, 200)
    assert.equal(singleTrend.data.current.annotations, undefined)

    await call(sitesKindIndex, 'POST', `sites/${siteId}/annotations`,
      { siteId, kind: 'annotations' },
      { title: 'Staging', environment: 'staging', appVersion: '2.0.0' }, manage)

    // Trend filters annotations by environment when an exact environment filter is set
    const prodTrend = await call(statsRoute, 'POST', 'stats', {},
      { siteId, report: 'trend', period: '7d', filters: { environment: 'production' } })
    assert.equal(prodTrend.status, 200)
    assert.deepEqual(prodTrend.data.current.annotations.map(a => a.environment), ['production'])

    // Site-scoped CI annotations token: can list own site and GET/POST own annotations only
    const ciSites = await call(sitesIndex, 'GET', 'sites', {}, undefined, ciToken)
    assert.equal(ciSites.status, 200)
    assert.deepEqual(ciSites.data.sites.map(s => s.id), [siteId])
    const ciCreate = await call(sitesKindIndex, 'POST', `sites/${siteId}/annotations`,
      { siteId, kind: 'annotations' },
      { title: 'CI Release', category: 'release', appVersion: '2.0.1', commitSha: 'deadbeef', environment: 'staging' },
      ciToken)
    assert.equal(ciCreate.status, 200)
    const ciList = await call(sitesKindIndex, 'GET', `sites/${siteId}/annotations`,
      { siteId, kind: 'annotations' }, undefined, ciToken)
    assert.equal(ciList.status, 200)
    assert.ok(ciList.data.annotations.some(a => a.id === ciCreate.data.id))
    assert.equal((await call(sitesKindId, 'DELETE', `sites/${siteId}/annotations/${ciCreate.data.id}`,
      { siteId, kind: 'annotations', id: ciCreate.data.id }, undefined, ciToken)).status, 403)
    assert.equal((await call(sitesKindIndex, 'POST', `sites/${randomUUID()}/annotations`,
      { siteId: randomUUID(), kind: 'annotations' }, { title: 'Other' }, ciToken)).status, 403)
    assert.equal((await call(sitesSite, 'GET', `sites/${siteId}`, { siteId }, undefined, ciToken)).status, 403)
    assert.equal((await call(statsRoute, 'POST', 'stats', {}, { siteId, report: 'trend', period: '7d' }, ciToken)).status, 403)
    assert.equal((await call(diagRoute, 'GET', `diagnostics?siteId=${siteId}`, {}, undefined, ciToken)).status, 403)
    assert.equal((await call(releasesIndex, 'GET', `releases?siteId=${siteId}&period=7d`, {}, undefined, ciToken)).status, 403)
    await call(sitesKindId, 'DELETE', `sites/${siteId}/annotations/${ciCreate.data.id}`,
      { siteId, kind: 'annotations', id: ciCreate.data.id }, undefined, manage)

    // Site tokens API (manage-only), excludedReferrers patch, and auto-bind endpoint
    assert.equal((await call(sitesKindIndex, 'GET', `sites/${siteId}/tokens`,
      { siteId, kind: 'tokens' }, undefined, read)).status, 403)
    const issued = await call(sitesKindIndex, 'POST', `sites/${siteId}/tokens`,
      { siteId, kind: 'tokens' }, { name: 'auto-ci', scope: 'annotations' }, manage)
    assert.equal(issued.status, 200)
    assert.equal(issued.data.scope, 'annotations')
    assert.match(issued.data.token, /^kg_[a-f0-9]{64}$/)
    const tokListLive = await call(sitesKindIndex, 'GET', `sites/${siteId}/tokens`,
      { siteId, kind: 'tokens' }, undefined, manage)
    assert.ok(tokListLive.data.tokens.some(t => t.id === issued.data.id && !('token' in t)))
    const rev = await call(sitesKindId, 'DELETE', `sites/${siteId}/tokens/${issued.data.id}`,
      { siteId, kind: 'tokens', id: issued.data.id }, undefined, manage)
    assert.equal(rev.status, 200)
    assert.equal(rev.data.deleted, true)

    const patched = await call(sitesSite, 'PATCH', `sites/${siteId}`,
      { siteId }, { excludedReferrers: ['checkout.stripe.com'] }, manage)
    assert.equal(patched.status, 200)
    assert.deepEqual(patched.data.excludedReferrers, ['checkout.stripe.com'])

    const autoBound = await call(sitesKindIndex, 'POST', `sites/${siteId}/bindings`,
      { siteId, kind: 'bindings' }, {}, manage)
    assert.equal(autoBound.status, 200)
    assert.equal(autoBound.data.siteId, siteId)

    // Releases list & compare
    const rels = await call(releasesIndex, 'GET', `releases?siteId=${siteId}&period=7d&environment=production`)
    assert.equal(rels.status, 200)
    assert.equal(rels.data.releases.length, 2)
    assert.deepEqual(rels.data.releases.find(r => r.appVersion === '2.0.0').annotations, [cleared.data])

    const cmp = await call(
      releasesCompare,
      'POST',
      'releases/compare',
      {},
      { siteId, fromVersion: '1.0.0', toVersion: '2.0.0', period: '7d', environment: 'production' },
    )
    assert.equal(cmp.status, 200)
    assert.equal(cmp.data.errors.newIssues.length, 1)
    assert.deepEqual(cmp.data.annotations.to, [cleared.data])
    assert.equal(cmp.data.events[0].toHits, 1)

    const base = {
      site_id: siteId, local_date: day, host, path: '/pricing', entry_path: '/pricing',
      visitor_id: visitorA, session_id: visitA, page_id: pageA, timestamp: ts(nowMs),
      environment: 'production', app_version: '1.0.0',
    }
    const signal = { ...base, page_time: ts(nowMs - 5000) }
    const timeline = async (id) =>
      (await call(sessionsVisit, 'GET', `sessions/${id}?siteId=${siteId}`, { visitId: id })).data

    await t.test('session end uses engagement and vitals, excluding later activity outside the window', async () => {
      await insert('page_engagements', [{ ...signal, event_id: randomUUID(), status: 404 }])
      assert.equal((await timeline(visitA)).session.durationMs, 5000)
      await insert('page_signals', [{
        ...signal, event_id: randomUUID(), kind: 'vitals',
        timestamp: ts(nowMs + 5000), vital_seq: 1, vital_lcp: 1800,
      }])
      const detail = await timeline(visitA)
      assert.equal(detail.session.durationMs, 10000)
      assert.equal(detail.pages[0].status, 404)
      const list = async () => (await call(sessionsIndex, 'GET',
        `sessions?siteId=${siteId}&period=7d&appVersion=1.0.0`)).data.sessions[0]
      const before = await list()
      assert.equal(before.durationMs, 10000)
      const future = ts(nowMs + 120000)
      await insert('events', [{ ...base, timestamp: future, event_id: randomUUID(), name: 'later' }])
      await insert('page_signals', [{ ...signal, timestamp: future, event_id: randomUUID(), kind: 'error' }])
      assert.deepEqual(await list(), before)
    })

    await t.test('missing snapshots, gaps and missing blobs mark incomplete timelines', async () => {
      await insert('replay_chunks', [
        { ...signal, seq: 1, ended_at: ts(nowMs) },
        { ...signal, page_id: pageB, session_id: visitB, seq: 2, ended_at: ts(nowMs) },
      ])
      const missing = await timeline(visitA)
      assert.equal(missing.session.hasReplay, false)
      assert.equal(missing.pages[0].recorded, false)
      assert.equal(missing.truncated, true)
      const future = ts(nowMs + 120000)
      await insert('replay_chunks', [{
        ...signal, timestamp: future, ended_at: future, seq: 0, has_full_snapshot: 1,
      }])
      const recorded = await call(sessionsIndex, 'GET', `sessions?siteId=${siteId}&hasReplay=true`)
      assert.deepEqual(recorded.data.sessions.map(s => s.visitId), [visitB])
      const gap = await timeline(visitB)
      assert.equal(gap.session.replayPagesIncluded, 1)
      assert.equal(gap.truncated, true)
      await blobs.deleteKeys([storageKey])
      const deleted = await timeline(visitB)
      assert.equal(deleted.session.replayPagesIncluded, 0)
      assert.equal(deleted.truncated, true)
    })

    await t.test('version totals retain all issues and low-volume goals, deduplicating visitors', async () => {
      await insert('pageviews', [
        { ...base, page_id: randomUUID(), session_id: randomUUID(), retain: 0 },
        { ...base, page_id: randomUUID(), session_id: randomUUID(), retain: 0 },
      ])
      await insert('page_signals', Array.from({ length: 402 }, (_, i) => ({
        ...signal, event_id: randomUUID(), kind: 'error', message: 'Error ' + Math.floor(i / 2),
      })))
      await sql`INSERT INTO goals (site_id,label,kind,value) VALUES (${siteId},'Sign up','event','signup')`
      await insert('events', Array.from({ length: 202 }, (_, i) => ({
        ...base, event_id: randomUUID(), name: 'other_' + Math.floor(i / 2),
      })))
      const versions = await call(releasesIndex, 'GET', `releases?siteId=${siteId}&period=7d`)
      assert.equal(versions.data.releases.find(r => r.appVersion === '1.0.0').visitors, 1)
      const report = await call(releasesCompare, 'POST', 'releases/compare', {},
        { siteId, fromVersion: '1.0.0', toVersion: '2.0.0', period: '7d' })
      assert.equal(report.status, 200)
      assert.equal(report.data.traffic.from.visitors, 1)
      assert.equal(report.data.traffic.from.visits, 3)
      assert.equal(report.data.vitals.LCP.from.p75, 1800)
      assert.equal(report.data.errors.summary.fromIssues, 201)
      assert.equal(report.data.errors.summary.fromOccurrences, 402)
      assert.equal(report.data.errors.newIssues[0].message, 'Boom')
      assert.deepEqual(report.data.events.map(e => [e.name, e.toHits]), [['signup', 1]])
    })
  },
)
