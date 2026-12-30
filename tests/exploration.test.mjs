import { test } from 'node:test'
import assert from 'node:assert/strict'
import { retentionMatrix } from '../src/lib/behavior.ts'
import { visitorKey } from '../src/server/visitor.server.ts'

test('retention weights complete first-visit cohorts, with zero distinct from immature', () => {
  const row = (day, elapsed, age, count, channel = '自然搜索') => ({
    day,
    elapsed,
    age,
    count,
    channel,
  })
  const counts = [
    row('2026-01-01', 10, 0, 10),
    row('2026-01-01', 10, 7, 2),
    row('2026-01-01', 10, 0, 30, 'AI 推荐'),
    row('2026-01-02', 9, 0, 60),
    row('2026-01-02', 9, 7, 18),
    row('2026-01-04', 7, 0, 200),
    row('2026-01-04', 7, 7, 21),
  ]
  const { rows, summary } = retentionMatrix(counts, '')
  assert.equal(rows[0].size, 40)
  assert.equal(rows[0].returns[0], 0)
  assert.equal(rows[2].returns[6], null)
  assert.deepEqual(summary[6], { day: 7, count: 20, size: 100 })
  assert.deepEqual(retentionMatrix(counts, 'AI 推荐').summary[6], {
    day: 7,
    count: 0,
    size: 30,
  })
  assert.equal(retentionMatrix(counts, '自然搜索').summary[6].size, 70)
})

test('opt-in visitor key survives new days, IP and version changes and stays site-scoped', () => {
  const fp = { signals: 'browser-1', browser: 'Chrome', os: 'Linux' }
  const id = visitorKey('secret', 'a', '2026-01-01', 'ip1', 'Chrome/1', fp)
  const later = (site, signals) =>
    visitorKey('secret', site, '2026-01-02', 'ip2', 'Chrome/2', signals)
  assert.equal(id, later('a', fp))
  assert.notEqual(id, later('b', fp))
  assert.notEqual(id, later('a', { ...fp, signals: 'browser-2' }))
  assert.notEqual(
    visitorKey('secret', 'a', '2026-01-01', 'ip2', 'Chrome/2'),
    later('a'),
  )
})
