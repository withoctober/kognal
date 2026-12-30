import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comparisonIndices } from '../src/lib/chart.ts'
import {
  bucketLabelFor,
  describeWindow,
  futureLabels,
  reportWindows,
} from '../src/server/ranges.server.ts'
import { exactFilterValue } from '../src/model.ts'

const at = Date.parse('2024-02-29T02:15:00Z')
const range = (period, options = {}) =>
  reportWindows({ period, ...options }, 'Asia/Shanghai', '2023-07-02', at)
const describe = (w) => describeWindow(w, 'day', false)

test('presets include today in site time and use Monday as the start of a week', () => {
  const expected = {
    today: ['2024-02-29', 1],
    yesterday: ['2024-02-28', 1],
    '7d': ['2024-02-23', 7],
    '28d': ['2024-02-02', 28],
    '30d': ['2024-01-31', 30],
    '90d': ['2023-12-02', 90],
    '91d': ['2023-12-01', 91],
    week: ['2024-02-26', 4],
    lastWeek: ['2024-02-19', 7],
    month: ['2024-02-01', 29],
    lastMonth: ['2024-01-01', 31],
    year: ['2024-01-01', 60],
    '6mo': ['2023-08-01', 184],
    '12mo': ['2023-02-01', 365],
    all: ['2023-07-02', 243],
  }
  for (const [period, [from, count]] of Object.entries(expected)) {
    const d = describe(range(period).current)
    assert.deepEqual([d.from, d.labels.length], [from, count], period)
  }
  assert.equal(
    reportWindows({ period: 'today' }, 'America/Los_Angeles', undefined, at)
      .today,
    '2024-02-28',
  )
})
test('comparisons cut off at the same local time, including leap day', () => {
  const target = (compare) => describe(range('30d', { compare }).comparison)
  assert.equal(target('previous').caption, '2024-01-01 – 2024-01-30 截至 10:15')
  assert.equal(target('weekday').from, '2023-12-27')
  assert.equal(target('yoy').to, '2023-02-28')
  const { previous, next } = range('7d')
  assert.equal(next, undefined)
  assert.equal(range('custom', previous).next.to, '2024-02-29')
  const r = range('custom', {
    from: '2024-02-07',
    to: '2024-02-09',
    compare: 'custom',
    compareFrom: '2023-10-01',
    compareTo: '2023-10-05',
  })
  assert.equal(describe(r.current).labels.length, 3)
  assert.equal(describe(r.comparison).labels.length, 5)
  assert.throws(() => range('custom', { from: '2024-02-02', to: '2024-02-01' }))
})
test('rolling and realtime windows end at the same instant, with no future buckets', () => {
  for (const [period, unit, count] of [
    ['realtime', 'minute', 30],
    ['24h', 'hour', 25],
    ['24h', 'minute', 1440],
    ['today', 'hour', 11],
  ]) {
    const r = range(period)
    assert.equal(r.current.end.epochMilliseconds, at)
    assert.equal(describeWindow(r.current, unit, true).labels.length, count)
  }
  assert.equal(
    range('24h', { offset: -1 }).current.end.epochMilliseconds,
    range('24h').current.start.epochMilliseconds,
  )
  assert.equal(range('realtime', { compare: 'previous' }).comparison, undefined)
})
test('rolling hours use site clock boundaries without widening the report', () => {
  const { current, comparison } = range('24h', { compare: 'previous' })
  const { caption, labels } = describeWindow(current, 'hour', true)
  assert.equal(caption, '2024-02-28 10:15 – 2024-02-29 10:15')
  assert.equal(labels[0], '2024-02-28 10:00')
  assert.equal(labels[1], '2024-02-28 11:00')
  assert.equal(labels.at(-1), '2024-02-29 10:00')
  assert.equal(describeWindow(comparison, 'hour', true).labels.at(-1), labels[0])

  const exact = reportWindows({ period: '24h' }, 'Asia/Kathmandu', undefined, at)
  const hours = describeWindow(exact.current, 'hour', true).labels
  assert.equal(hours.length, 24)
  assert.equal(hours.at(-1), '2024-02-29 07:00')
})
test('the chart reserves the rest of today without extending either series', () => {
  const { current, comparison, interval } = range('today', {
    compare: 'previous',
  })
  const labels = describeWindow(current, interval, false).labels
  const tail = futureLabels('today', current, interval, labels.length)
  assert.equal(labels.length, 11)
  assert.equal(describeWindow(comparison, interval, false).labels.length, 11)
  assert.equal(labels.length + tail.length, 24)
  assert.equal(tail[0], '2024-02-29 11:00')
  assert.equal(tail.at(-1), '2024-02-29 23:00')
  const minutes = futureLabels('today', current, 'minute', 615)
  assert.equal(minutes[0], '2024-02-29 10:15')
  assert.equal(minutes.at(-1), '2024-02-29 23:59')
  assert.equal(minutes.length, 1440 - 615)
})
test('only unfinished calendar ranges reserve future chart labels', () => {
  for (const [period, count] of [
    ['realtime', 0],
    ['24h', 0],
    ['yesterday', 0],
    ['7d', 0],
    ['week', 3],
    ['month', 0],
    ['year', 10],
  ]) {
    const { current, interval } = range(period)
    const size = describeWindow(current, interval, false).labels.length
    assert.equal(
      futureLabels(period, current, interval, size).length,
      count,
      period,
    )
  }
})
test('calendar presets use their full span from the first day', () => {
  for (const [period, date, unit, count] of [
    ['week', '2026-12-07', 'day', 7],
    ['month', '2024-02-01', 'day', 29],
    ['month', '2026-12-01', 'day', 31],
    ['year', '2026-01-01', 'month', 12],
  ]) {
    const { current, interval } = reportWindows(
      { period },
      'UTC',
      undefined,
      Date.parse(date + 'T12:30Z'),
    )
    const { labels } = describeWindow(current, interval, false)
    assert.equal(interval, unit)
    assert.equal(labels.length, 1)
    assert.equal(futureLabels(period, current, interval, 1).length, count - 1)
  }
  const { current } = range('week', { interval: 'hour' })
  const hours = describeWindow(current, 'hour', false).labels.length
  assert.equal(hours + futureLabels('week', current, 'hour', hours).length, 168)
})
test('local time comparisons skip missing and repeated slots without shifting later data', () => {
  for (const date of ['2026-03-08', '2026-11-01']) {
    for (const interval of ['hour', 'minute']) {
      const { current, comparison } = reportWindows(
        { period: 'today', compare: 'previous', interval },
        'America/Los_Angeles',
        undefined,
        Date.parse(date + 'T11:30Z'),
      )
      const { labels } = describeWindow(current, interval, false)
      const prior = describeWindow(comparison, interval, false).labels
      const axis = labels.concat(
        futureLabels('today', current, interval, labels.length),
      )
      const indices = comparisonIndices(axis, prior, interval, 'today')
      assert.equal(indices.length, axis.length)
      assert.equal(indices[labels.length - 1], prior.length - 1)
      assert.ok(
        indices.slice(labels.length).every((index) => index === undefined),
      )
      const repeated = axis.findIndex((label, i) => axis.indexOf(label) !== i)
      if (date === '2026-11-01') assert.equal(indices[repeated], undefined)
      indices.forEach((index, i) => {
        if (index !== undefined)
          assert.equal(axis[i].slice(11), prior[index].slice(11))
      })
    }
  }
})
test('comparison alignment preserves longer custom windows and rolling offsets', () => {
  const axis = ['2026-03-08 01:00', '2026-03-08 03:00']
  const prior = [
    '2026-03-07 01:00',
    '2026-03-07 02:00',
    '2026-03-07 03:00',
    '2026-03-08 00:00',
  ]
  assert.deepEqual(comparisonIndices(axis, prior, 'hour', 'custom'), [0, 2, 3])
  assert.deepEqual(comparisonIndices(axis, prior, 'hour', '24h'), [0, 1, 2, 3])
})
test('local dates on daylight saving transitions have 23 or 25 hours', () => {
  for (const [date, count] of [
    ['2024-03-10', 23],
    ['2024-11-03', 25],
  ]) {
    const r = reportWindows(
      { period: 'custom', from: date, to: date },
      'America/Los_Angeles',
      undefined,
      Date.parse('2025-01-01'),
    )
    assert.equal(describeWindow(r.current, 'hour', false).labels.length, count)
    const { current } = reportWindows(
      { period: 'today' },
      'America/Los_Angeles',
      undefined,
      Date.parse(date + 'T08:30:00Z'),
    )
    const size = describeWindow(current, 'hour', false).labels.length
    assert.equal(size + futureLabels('today', current, 'hour', size).length, count)
  }
})

test('month, year and day navigation follows calendar boundaries and site history', () => {
  const move = (period, patch = {}) =>
    reportWindows(
      { period, ...patch },
      'Asia/Shanghai',
      '2023-10-20',
      Date.parse('2024-03-14T10:00:00Z'),
    )
  const feb = move('lastMonth')
  assert.deepEqual(move('month').previous, { period: 'lastMonth' })
  assert.deepEqual(
    [describe(feb.current).from, describe(feb.current).to],
    ['2024-02-01', '2024-02-29'],
  )
  const jan = move('month', feb.previous)
  assert.equal(describe(jan.current).from, '2024-01-01')
  assert.equal(describe(jan.current).to, '2024-01-31')
  assert.deepEqual(jan.next, { period: 'lastMonth' })
  const lastYear = move('year', move('year').previous)
  assert.equal(describe(lastYear.current).to, '2023-12-31')
  assert.equal(lastYear.previous, undefined)
  assert.equal(move('year', lastYear.next).next, undefined)
  assert.equal(move('month', { from: '2023-10-01' }).previous, undefined)
  assert.equal(move('today').previous.period, 'yesterday')
  assert.equal(move('yesterday').next.period, 'today')
})

test('switching to a newer site still allows stepping forward into its history', () => {
  for (const [period, from, next] of [
    ['custom', '2026-12-08', '2026-12-09'],
    ['month', '2026-08-01', '2026-09-01'],
    ['year', '2023-01-01', '2024-01-01'],
  ]) {
    const range = reportWindows(
      { period, from, to: from },
      'UTC',
      '2026-12-11',
      Date.parse('2026-12-14T12:00:00Z'),
    )
    assert.equal(range.previous, undefined)
    assert.equal(range.next?.from, next)
  }
})

test('weekday alignment applies to previous period and year but never overrides custom dates', () => {
  const prior = (compare, matchDay) =>
    describe(range('today', { compare, matchDay }).comparison)
  assert.equal(prior('previous', true).from, '2024-02-22')
  assert.equal(prior('previous', false).from, '2024-02-28')
  assert.equal(prior('yoy', true).from, '2023-03-02')
  assert.equal(prior('yoy', false).from, '2023-02-28')
  assert.equal(prior('weekday').from, prior('previous', true).from)
  const custom = range('7d', {
    compare: 'custom',
    matchDay: true,
    compareFrom: '2023-12-03',
    compareTo: '2023-12-05',
  })
  assert.equal(describe(custom.comparison).caption, '2023-12-03 – 2023-12-05')
  assert.equal(range('all', { compare: 'previous' }).comparison, undefined)
})

test('bucketLabelFor maps ISO timestamps to site-timezone chart buckets across intervals', () => {
  const iso = '2024-02-28T16:35:42.000Z' // 2024-02-29 00:35:42 Asia/Shanghai
  assert.equal(
    bucketLabelFor(iso, 'Asia/Shanghai', 'minute', ['2024-02-29 00:34', '2024-02-29 00:35']),
    '2024-02-29 00:35',
  )
  assert.equal(
    bucketLabelFor(iso, 'Asia/Shanghai', 'hour', ['2024-02-29 00:00', '2024-02-29 01:00']),
    '2024-02-29 00:00',
  )
  assert.equal(
    bucketLabelFor(iso, 'Asia/Shanghai', 'day', ['2024-02-28', '2024-02-29']),
    '2024-02-29',
  )
  assert.equal(
    bucketLabelFor(iso, 'UTC', 'day', ['2024-02-28', '2024-02-29']),
    '2024-02-28',
  )
  assert.equal(
    bucketLabelFor('2024-02-29T00:00:00Z', 'UTC', 'week', ['2024-02-19', '2024-02-26']),
    '2024-02-26',
  )
  assert.equal(
    bucketLabelFor('2024-02-29T00:00:00Z', 'UTC', 'month', ['2024-01-15', '2024-02-01', '2024-03-01']),
    '2024-02-01',
  )
  assert.equal(bucketLabelFor(iso, 'UTC', 'day', ['2024-02-29']), undefined)
  assert.equal(exactFilterValue('production'), 'production')
  assert.equal(exactFilterValue({ op: 'is', values: ['production'] }), 'production')
  assert.equal(exactFilterValue({ op: 'is', values: ['production', 'staging'] }), undefined)
  assert.equal(exactFilterValue({ op: 'is_not', values: ['staging'] }), undefined)
  assert.equal(exactFilterValue(undefined), undefined)
})
