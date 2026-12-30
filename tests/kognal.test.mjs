import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { statsReports } from '../src/model.ts'

const base = process.env.TEST_STATS_URL
test(
  'Kognal Python client, account permissions and site management',
  {
    skip: process.env.TEST_ANALYTICS !== '1' || !base,
  },
  async (t) => {
    const { sql } = await import('../scripts/database.mjs')
    const home = mkdtempSync(join(tmpdir(), 'kognal-cli-'))
    const host = randomUUID() + '.test'
    const other = randomUUID() + '.test'
    const digest = (token) => createHash('sha256').update(token).digest('hex')
    const issue = async (scope, siteId = null) => {
      const token = 'kg_' + randomBytes(32).toString('hex')
      await sql`INSERT INTO stats_tokens(name,scope,site_id,digest) VALUES(${host},${scope},${siteId},${digest(token)})`
      return token
    }
    t.after(async () => {
      rmSync(home, { recursive: true, force: true })
      await sql`DELETE FROM stats_tokens WHERE name=${host}`
      await sql`DELETE FROM sites WHERE host IN (${host},${other})`
      await sql.end()
    })
    const manage = await issue('manage')
    const read = await issue('read')
    const request = (token, path, method = 'GET', body) =>
      fetch(base + '/api/v1/' + path, {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      })
    function run(script, token, args) {
      return JSON.parse(
        execFileSync(
          'python3',
          ['skills/kognal/scripts/' + script + '.py', ...args],
          {
            env: {
              ...process.env,
              HOME: home,
              KOGNAL_URL: base,
              KOGNAL_TOKEN: token,
            },
            encoding: 'utf8',
          },
        ),
      )
    }
    const cli = (...args) => run('kognal', manage, args)
    const config = (...args) => run('config', read, args)
    const site = cli('sites', 'create', host, '--timezone', 'Asia/Shanghai')
    assert.equal(site.analytics.propertyMode, 'auto')
    assert.equal(site.replay.enabled, false)
    const second = cli('sites', 'create', other, '--timezone', 'UTC')
    const single = await issue('site', site.id)
    const path = 'sites/' + site.id
    const only = run('kognal', single, ['sites', 'list'])
    assert.deepEqual(
      only.sites.map((s) => s.id),
      [site.id],
    )
    assert.equal((await request(single, path)).status, 403)
    const earnings = await request(single, 'stats', 'POST', {
      siteId: site.id,
      report: 'adsense',
    })
    assert.equal(earnings.status, 200)
    assert.equal((await earnings.json()).current.data, null)
    for (const report of ['overview', 'adsense']) {
      const denied = await request(single, 'stats', 'POST', {
        siteId: second.id,
        report,
      })
      assert.equal(denied.status, 403)
    }
    assert.equal((await request(read, 'sites', 'POST', {})).status, 403)
    assert.equal(
      (await request(read, path, 'PATCH', { form: true })).status,
      403,
    )
    assert.equal((await request(read, path + '/goals', 'POST', {})).status, 403)
    assert.equal((await request(read, path)).status, 200)
    assert.equal(
      config('test').sites.some((s) => s.id === second.id),
      true,
    )
    assert.equal(config('set-default', host).default_site, host)
    assert.equal(
      statSync(join(home, '.config/kognal/config.json')).mode & 0o777,
      0o600,
    )
    assert.equal(config('show').token, '********')
    assert.equal(cli('sites', 'get').id, site.id)
    assert.equal(
      cli('sites', 'snippet', host, '--lite').snippet,
      `<script defer src="${base}/sdk/tracker.lite.js?v=4" data-site="${site.publicKey}"></script>`,
    )
    assert.equal(
      cli('sites', 'snippet', host).snippet,
      `<script defer src="${base}/sdk/tracker.js?v=4" data-site="${site.publicKey}"></script>`,
    )
    cli(
      'sites',
      'update',
      site.id,
      '--outbound',
      'true',
      '--property-mode',
      'allowlist',
      '--keys',
      '["plan"]',
      '--hosts',
      JSON.stringify(['www.' + host]),
    )
    const changed = cli('sites', 'update', host, '--form', 'true')
    assert.equal(changed.analytics.outbound, true)
    assert.equal(changed.analytics.form, true)
    assert.equal(changed.analytics.propertyMode, 'allowlist')
    assert.deepEqual(changed.analytics.keys, ['plan'])
    const blocked = cli('sites', 'update', host, '--property-mode', 'blocklist', '--blocked-keys', '["email"]')
    assert.equal(blocked.analytics.propertyMode, 'blocklist')
    assert.deepEqual(blocked.analytics.blockedKeys, ['email'])
    assert.deepEqual(blocked.analytics.keys, ['plan'])
    assert.deepEqual(changed.hosts, ['www.' + host])
    assert.equal(
      (await request(manage, path, 'PATCH', { hosts: ['evil.test'] })).status,
      400,
    )
    const enabled = cli(
      'sites',
      'update',
      host,
      '--replay',
      'true',
      '--replay-sample-rate',
      '1',
      '--replay-retention-days',
      '30',
      '--replay-max-duration-min',
      '45',
      '--replay-mask-all-text',
      'false',
      '--replay-block-selector',
      '.private',
      '--replay-exclude-paths',
      '["/private*"]',
      '--performance',
      'true',
      '--heatmaps',
      'true',
    )
    assert.deepEqual(enabled.replay, {
      enabled: true,
      sampleRate: 1,
      retentionDays: 30,
      maxDurationMin: 45,
      maskAllInputs: true,
      maskAllText: false,
      blockSelector: '.private',
      excludePaths: ['/private*'],
    })
    assert.deepEqual(enabled.analytics, {
      ...blocked.analytics,
      performance: true,
      heatmaps: true,
    })
    const sdk = await fetch(
      base + '/api/v1/collect/config?site=' + site.publicKey + '&host=' + host,
    ).then((response) => response.json())
    assert.equal(sdk.analytics.performance, true)
    assert.equal('errors' in sdk.analytics, false)
    assert.equal('errors' in enabled.analytics, false)
    assert.equal((await request(manage, path, 'PATCH', { errors: true })).status, 400)
    assert.equal(sdk.replay.enabled, true)
    assert.equal('script_url' in sdk.replay, false)
    assert.equal(sdk.replay.sample_rate, 1)
    assert.equal(sdk.replay.mask_all_text, false)
    assert.deepEqual(sdk.replay.exclude_paths, ['/private*'])
    for (const token of [read, single]) {
      assert.equal(
        (await request(token, path, 'PATCH', { replay: { enabled: false } }))
          .status,
        403,
      )
    }
    for (const replay of [
      {},
      { unknown: true },
      { sampleRate: 10 },
      { excludePaths: ['bad'] },
    ]) {
      assert.equal(
        (await request(manage, path, 'PATCH', { replay, performance: false })).status,
        400,
      )
    }
    assert.deepEqual(run('kognal', read, ['sites', 'get', host]), enabled)
    const disabled = cli('sites', 'update', site.id, '--replay', 'false')
    assert.deepEqual(disabled.replay, { ...enabled.replay, enabled: false })
    assert.deepEqual(disabled.analytics, enabled.analytics)
    const off = cli('sites', 'update', host, '--performance', 'false')
    assert.equal(off.analytics.performance, false)
    assert.deepEqual(off.replay, disabled.replay)
    const cleared = cli(
      'sites',
      'update',
      host,
      '--replay-exclude-paths',
      '[]',
      '--replay-mask-all-inputs',
      'false',
    )
    assert.deepEqual(cleared.replay, {
      ...disabled.replay,
      excludePaths: [],
      maskAllInputs: false,
    })
    const rules = {
      goals: [
        '--kind',
        'event',
        '--value',
        'paid',
        '--props',
        '{"plan":"pro"}',
      ],
      funnels: [
        '--steps',
        '[{"kind":"pageview","value":"/"},{"kind":"event","value":"paid"}]',
      ],
      segments: ['--conditions', '{"source":{"op":"is","values":["Google"]}}'],
    }
    for (const [kind, fields] of Object.entries(rules)) {
      const args = ['--site', site.id, ...fields]
      const { id } = cli(kind, 'create', ...args, '--label', 'Before')
      assert.ok(id)
      assert.equal(cli(kind, 'update', id, ...args, '--label', 'After').id, id)
      assert.equal(cli(kind, 'list', '--site', site.id)[kind][0].label, 'After')
      assert.equal(
        (
          await request(
            manage,
            'sites/' + second.id + '/' + kind + '/' + id,
            'DELETE',
          )
        ).status,
        404,
      )
      assert.equal(
        (await request(read, path + '/' + kind + '/' + id, 'DELETE')).status,
        403,
      )
      assert.equal(
        cli(kind, 'delete', id, '--site', site.id, '--yes').deleted,
        true,
      )
      assert.equal(cli(kind, 'list')[kind].length, 0)
    }
    const [{ id }] =
      await sql`INSERT INTO segments(site_id,label,conditions) VALUES(${site.id},'private','{"user_id":"a"}') RETURNING id`
    assert.deepEqual(cli('segments', 'list').segments, [])
    assert.equal(
      (await request(manage, path + '/segments/' + id, 'DELETE')).status,
      404,
    )
    assert.equal(
      (
        await request(manage, path + '/segments/' + id, 'PUT', {
          label: 'replace',
          conditions: { source: 'Google' },
        })
      ).status,
      404,
    )
    assert.equal(
      (
        await request(manage, path + '/segments', 'POST', {
          label: 'private',
          conditions: { user_id: 'b' },
        })
      ).status,
      400,
    )
    const reportArgs = {
      ranking: ['--dimension', 'source', '--filters', '{"country":"US"}'],
      adsense: ['--tab', 'device'],
      cloudflare: ['--tab', 'paths', '--agent', 'GPTBot'],
      funnel: [
        '--funnel-mode', 'open', '--funnel-scope', 'visit', '--funnel-strict', 'true',
        '--compare', 'previous', '--match-day', 'true',
      ],
      retention: ['--granularity', 'week'],
    }
    for (const report of Object.keys(statsReports)) {
      const data = run('kognal', read, [
        'stats', report, '--site', site.id,
        '--period', report === 'search' ? '24h' : '7d',
        ...(reportArgs[report] ?? []),
      ])
      assert.equal(data.siteId, site.id)
      assert.equal(data.report, report)
      assert.equal(data.timezone, 'Asia/Shanghai')
      if (['adsense', 'cloudflare', 'search'].includes(report))
        assert.equal(data.current.data, null)
      if (report === 'funnel') assert.ok(data.comparison)
    }
    const overview = run('kognal', single, [
      'stats',
      'overview',
      '--compare',
      'previous',
    ])
    assert.ok(overview.comparison)
    await t.test('event management shares web goals and keeps filtered goals and raw events', async (t) => {
      const { insert, execute } = await import('../scripts/clickhouse.mjs')
      const event = { site_id: site.id, timestamp: '2025-01-01 00:00:00' }
      await insert('events', [
        { ...event, name: 'paid', props: '{"plan":"pro"}' },
        { ...event, name: 'download', automatic: 1 },
      ])
      t.after(() => execute(
        'ALTER TABLE events DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1',
        { site: site.id },
      ))
      const url = path + '/events'
      assert.equal((await request(single, url)).status, 403)
      assert.equal((await request(read, url, 'POST', { name: 'paid', keyEvent: true })).status, 403)
      assert.equal((await request(manage, url, 'POST', { name: 'paid' })).status, 400)
      const list = (...args) => run('kognal', read, ['events', 'list', '--site', site.id, ...args]).events
      const change = (action, ...args) => cli('events', action, '--site', site.id, '--name', 'paid', ...args)
      assert.deepEqual(list('--keyword', 'PLAN').map((row) => row.name), ['paid'])
      assert.deepEqual(list('--keyword', 'Down').map((row) => row.name), ['download'])
      assert.deepEqual(cli('events', 'list', '--site', other).events, [])
      const goal = ['goals', 'create', '--site', site.id, '--kind', 'event', '--value', 'paid']
      const filtered = cli(...goal, '--label', 'Pro', '--props', '{"plan":"pro"}')
      assert.deepEqual(list('--key-only'), [])
      assert.deepEqual(change('mark'), { name: 'paid', keyEvent: true })
      const saved = cli(...goal, '--label', 'Paid orders')
      change('mark')
      const starred = list('--key-only')
      assert.equal(starred.length, 1)
      assert.equal(starred[0].goal.id, saved.id)
      assert.equal(starred[0].goal.label, 'Paid orders')
      assert.deepEqual(change('unmark', '--yes'), { name: 'paid', keyEvent: false })
      assert.deepEqual(list('--key-only'), [])
      assert.equal(list('--keyword', 'paid')[0].hits, 1)
      assert.deepEqual(cli('goals', 'list', '--site', site.id).goals.map((g) => g.id), [filtered.id])
    })
    await sql`UPDATE stats_tokens SET expires_at=now() WHERE digest=${digest(read)}`
    assert.equal((await request(read, 'stats')).status, 401)
    await sql`DELETE FROM stats_tokens WHERE digest=${digest(manage)}`
    assert.equal((await request(manage, path)).status, 401)
    config('logout')
    assert.equal(config('show').default_site, null)
  },
)
