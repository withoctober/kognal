import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  landingPage,
  defaultsSchema,
  dashboardSearch,
} from '../src/lib/settings.ts'

test('login uses the selected destination and falls back to an available site', () => {
  const user = {
    sites: [{ id: 'a' }, { id: 'b' }],
    last_site: 'b',
    home: 'last',
  }
  assert.equal(landingPage(user), '/sites/b/analytics')
  assert.equal(landingPage({ ...user, home: 'all' }), '/sites')
  assert.equal(landingPage({ ...user, home: 'a' }), '/sites/a/analytics')
  assert.equal(landingPage({ ...user, home: 'gone' }), '/sites/b/analytics')
  assert.equal(landingPage({ ...user, sites: [] }), '/sites/new')
})

test('dashboard defaults preserve existing behavior and respect explicit report links', () => {
  const initial = defaultsSchema.parse({})
  assert.deepEqual(initial, {
    timezone: 'browser',
    period: '30d',
    compare: 'off',
    refresh: 60,
    remember: true,
  })
  const settings = { ...initial, period: '7d', compare: 'previous' }
  assert.deepEqual(dashboardSearch({}, settings), {
    period: '7d',
    compare: 'previous',
  })
  assert.deepEqual(dashboardSearch({ period: 'today' }, settings), {
    period: 'today',
  })
  assert.deepEqual(dashboardSearch({ period: 'realtime' }, settings), {
    period: 'realtime',
  })
  assert.equal(defaultsSchema.safeParse({ refresh: -1 }).success, false)
})
