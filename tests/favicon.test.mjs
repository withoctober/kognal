import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import https from 'node:https'
import { Readable } from 'node:stream'
import { EventEmitter } from 'node:events'
import { favicon } from '../src/server/favicon.server.ts'

function responses(t, fixtures) {
  const requests = []
  t.mock.method(https, 'get', (url, options, ready) => {
    requests.push(url.href)
    const [statusCode, body, headers = {}] = fixtures[url.href] ?? [404, '']
    const response = Readable.from([Buffer.from(body)])
    Object.assign(response, { statusCode, headers })
    queueMicrotask(() => ready(response))
    return new EventEmitter()
  })
  return requests
}

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

test('Buddy Revival uses the declared icon and shares the cached image across views', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const root = 'https://buddyrevival.com/'
  const requests = responses(t, {
    [root]: [
      200,
      '<head><link rel="preload" href="/other.png" as="image"/><link rel="icon" href="/assets/icons/mood_happy.png"/></head>',
    ],
    [root + 'assets/icons/mood_happy.png']: [
      200,
      png,
      { 'content-type': 'image/png' },
    ],
  })
  const first = await Promise.all([
    favicon('buddyrevival.com'),
    favicon('buddyrevival.com'),
  ])
  for (const response of [...first, await favicon('buddyrevival.com')]) {
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'image/png')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  }
  assert.deepEqual(requests, [root, root + 'assets/icons/mood_happy.png'])
  t.mock.timers.tick(86400001)
  assert.equal((await favicon('buddyrevival.com')).status, 200)
  assert.equal(requests.length, 4)
})

test('socket lookup rejects private destinations after DNS resolution', async (t) => {
  const lookup = t.mock.method(dns, 'lookup', (host, options, done) => {
    queueMicrotask(() =>
      done(null, [
        { address: '127.0.0.1', family: 4 },
        { address: '::ffff:192.168.1.1', family: 6 },
        { address: '169.254.169.254', family: 4 },
      ]),
    )
  })
  assert.equal((await favicon('private.test')).status, 404)
  assert.equal(lookup.mock.callCount(), 4)
})

test('redirects, base URL, shortcut icon and HTML entities resolve correctly', async (t) => {
  const requests = responses(t, {
    'https://redirect.test/': [
      302,
      '',
      { location: 'https://www.redirect.test/en/' },
    ],
    'https://www.redirect.test/en/': [
      200,
      `<base href="icons/"><link rel="apple-touch-icon" href="apple.png">
      <link href='brand.png?a=1&amp;b=2' REL="shortcut ICON">`,
    ],
    'https://www.redirect.test/en/icons/brand.png?a=1&b=2': [200, png],
  })
  assert.equal((await favicon('redirect.test')).status, 200)
  assert.equal(requests.length, 3)
})

test('unusable declarations and HTML disguised as an icon fall back to root paths', async (t) => {
  const requests = responses(t, {
    'https://fallback.test/': [
      200,
      '<link rel=icon href="https://127.0.0.1/private"><link rel="icon" href="/broken.png">',
    ],
    'https://fallback.test/broken.png': [
      200,
      '<html>no image</html>',
      { 'content-type': 'image/png' },
    ],
    'https://fallback.test/favicon.ico': [
      302,
      '',
      { location: 'http://localhost/' },
    ],
    'https://fallback.test/favicon.svg': [
      200,
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
    ],
  })
  const result = await favicon('fallback.test')
  assert.equal(result.headers.get('content-type'), 'image/svg+xml')
  assert.match(result.headers.get('content-security-policy'), /sandbox/)
  assert.deepEqual(
    requests.map((url) => new URL(url).pathname),
    ['/', '/broken.png', '/favicon.ico', '/favicon.svg'],
  )
})

test('negative cache expires and a newly published favicon becomes available', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const fixtures = {}
  const requests = responses(t, fixtures)
  assert.equal((await favicon('empty.test')).status, 404)
  fixtures['https://empty.test/favicon.png'] = [200, png]
  assert.equal((await favicon('empty.test')).status, 404)
  assert.equal(requests.length, 4)
  t.mock.timers.tick(600001)
  assert.equal((await favicon('empty.test')).status, 200)
  assert.equal(requests.length, 8)
})
