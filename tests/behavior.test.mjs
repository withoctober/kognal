import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cleanReferrer,
  excludedPath,
  parseProps,
  optionsSchema,
} from '../src/lib/collection.ts'
import { safeProps } from '../src/lib/properties.ts'
import { searchSchema } from '../src/model.ts'

test('referrer paths keep allowed keys without credentials, fragments or invented paths', () => {
  const url = 'https://user:pass@news.example/story?a=1&secret=abc#private'
  assert.equal(cleanReferrer(url, ['a']), 'https://news.example/story?a=1')
  assert.equal(cleanReferrer(url, []), 'https://news.example/story')
  assert.equal(
    cleanReferrer('https://news.example/', []),
    'https://news.example',
  )
  assert.equal(cleanReferrer('javascript:foo', []), '')
})
test('custom property collection defaults to automatic and preserves old allowlists', () => {
  const defaults = optionsSchema.parse({})
  assert.deepEqual(defaults.site.hosts, [])
  assert.equal(defaults.replay.enabled, false)
  assert.equal(defaults.replay.maskAllText, true)
  assert.equal(defaults.analytics.first, false)
  const props = { ok: true, n: 4, email: 'private' }
  const rules = (analytics) => optionsSchema.parse({ analytics }).analytics
  assert.equal(defaults.analytics.propertyMode, 'auto')
  assert.deepEqual(safeProps(props, defaults.analytics), props)
  assert.equal(rules({ keys: [] }).propertyMode, 'auto')
  const legacy = rules({ keys: ['ok', 'n'] })
  assert.equal(legacy.propertyMode, 'allowlist')
  assert.deepEqual(safeProps(props, legacy), { ok: true, n: 4 })
  assert.deepEqual(safeProps(props, rules({ propertyMode: 'allowlist' })), {})
  assert.deepEqual(safeProps(props, rules({ propertyMode: 'blocklist' })), props)
  const blocked = rules({ propertyMode: 'blocklist', keys: ['n'], blockedKeys: ['email'] })
  assert.deepEqual(safeProps(props, blocked), { ok: true, n: 4 })
  assert.deepEqual(safeProps(props, rules({ ...blocked, propertyMode: 'auto' })), props)
  assert.throws(() => rules({ propertyMode: 'unknown' }))
  assert.throws(() => rules({ blockedKeys: ['bad key'] }))
  assert.deepEqual(
    safeProps({ form_id: 'test', value: 'private' }, defaults.analytics, 'form'),
    { form_id: 'test' },
  )
  assert.deepEqual(
    safeProps({ path: '/file?id=1', extra: 'private' }, legacy, 'download'),
    { path: '/file' },
  )
})

test('property filters preserve JSON scalar types', () => {
  assert.deepEqual(parseProps('plan=pro'), { plan: 'pro' })
  assert.deepEqual(parseProps('n="4"'), { n: '4' })
  assert.deepEqual(parseProps('n=4'), { n: 4 })
  assert.deepEqual(parseProps('ok=false'), { ok: false })
  assert.throws(() => parseProps('payload={"key":1}'))
})
test('paths are exact unless a trailing wildcard is configured', () => {
  assert.equal(excludedPath('/admin', ['/admin']), true)
  assert.equal(excludedPath('/admin2', ['/admin']), false)
  assert.equal(excludedPath('/admin/1', ['/admin/*']), true)
})
test('the route preserves a bare URL until preferences have been restored', () => {
  assert.deepEqual(searchSchema.partial().parse({}), {})
  assert.equal(searchSchema.parse({}).period, '30d')
  const filters = {
    source: 'Google',
    path: { op: 'contains', values: ['/blog'] },
    goal: '任意目标',
    property: 'plan="pro"',
  }
  assert.deepEqual(searchSchema.partial().parse(filters), filters)
})
