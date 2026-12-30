import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

test('rate limiter enforces window cap, resets, and bounds stored keys', async (t) => {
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
  const {
    createRateLimiter,
    requestClientKey,
    safeEqualString,
    sameOriginRequest,
    sanitizeReplayEvents,
    withScryptLimit,
  } = await import('../src/server/security.server.ts')
  const { safeBlobPath } = await import('../src/server/replays/blob.server.ts')

  const direct = Object.assign(new Request('http://localhost', {
    headers: { 'x-real-ip': '192.0.2.1', 'x-forwarded-for': '192.0.2.2' },
  }), { ip: '::ffff:192.0.2.3' })
  const previous = process.env.TRUST_PROXY
  t.after(() => {
    if (previous === undefined) delete process.env.TRUST_PROXY
    else process.env.TRUST_PROXY = previous
  })
  process.env.TRUST_PROXY = '0'
  assert.equal(requestClientKey(direct), '192.0.2.3')
  assert.equal(requestClientKey(Object.assign(new Request('http://localhost'), {
    context: { clientAddress: '192.0.2.4' },
  })), '192.0.2.4')
  process.env.TRUST_PROXY = '1'
  assert.equal(requestClientKey(direct), '192.0.2.2')

  const limiter = createRateLimiter({ windowMs: 1000, max: 2, maxKeys: 3 })
  assert.equal(limiter.check('1.1.1.1', 1000).allowed, true)
  assert.equal(limiter.check('1.1.1.1', 1100).allowed, true)
  const blocked = limiter.check('1.1.1.1', 1200)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.retryAfterSec, 1)
  assert.equal(limiter.check('1.1.1.1', 2001).allowed, true)
  limiter.reset('1.1.1.1')
  assert.equal(limiter.check('1.1.1.1', 2002).allowed, true)

  // Constant-time string check
  assert.equal(safeEqualString('abc123', 'abc123'), true)
  assert.equal(safeEqualString('abc123', 'abc124'), false)
  assert.equal(safeEqualString('abc', 'abcd'), false)
  assert.equal(safeEqualString(undefined, 'abc'), false)

  // Same-origin CSRF check
  assert.equal(
    sameOriginRequest(
      new Request('https://app.test/api/v1/sites/1/export', {
        method: 'POST',
        headers: {
          host: 'app.test',
          origin: 'https://app.test',
          'sec-fetch-site': 'same-origin',
        },
      }),
    ),
    true,
  )
  assert.equal(
    sameOriginRequest(
      new Request('https://app.test/api/v1/sites/1/export', {
        method: 'POST',
        headers: {
          host: 'app.test',
          origin: 'https://evil.test',
          'sec-fetch-site': 'cross-site',
        },
      }),
    ),
    false,
  )

  // Scrypt concurrency cap
  let active = 0
  let peak = 0
  await Promise.all(
    Array.from({ length: 8 }, () =>
      withScryptLimit(async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise((r) => setTimeout(r, 10))
        active--
      }),
    ),
  )
  assert.ok(peak <= 4)

  // Server-side replay DOM/CSS sanitization
  const cleaned = sanitizeReplayEvents([
    {
      type: 2,
      timestamp: 1000,
      data: {
        node: {
          tagName: 'div',
          attributes: {
            onclick: 'alert(1)',
            style:
              'background:url(https://evil.test/track.png); color:red; background-image:url(data:image/png;base64,AAA)',
          },
          childNodes: [
            { tagName: 'script', childNodes: [{ textContent: 'evil()' }] },
            { tagName: 'iframe', attributes: { src: '/api/v1/stats' } },
            {
              tagName: 'meta',
              attributes: { 'http-equiv': 'refresh', content: '0;url=https://evil.test' },
            },
            {
              tagName: 'img',
              attributes: {
                src: 'https://evil.test/pixel.gif',
                alt: 'ok',
              },
            },
            {
              tagName: 'img',
              attributes: {
                src: 'data:image/png;base64,SAFE',
              },
            },
            {
              tagName: 'style',
              childNodes: [
                {
                  textContent:
                    '@import "https://evil.test/a.css"; .a{background:url(/admin);color:blue}',
                },
              ],
            },
          ],
        },
      },
    },
  ])
  const rootNode = cleaned[0].data.node
  assert.equal(rootNode.attributes.onclick, undefined)
  assert.doesNotMatch(rootNode.attributes.style, /evil\.test/)
  assert.match(rootNode.attributes.style, /data:image\/png/)
  assert.equal(rootNode.childNodes.length, 3)
  assert.equal(rootNode.childNodes[0].attributes.src, undefined)
  assert.equal(rootNode.childNodes[0].attributes.alt, 'ok')
  assert.equal(rootNode.childNodes[1].attributes.src, 'data:image/png;base64,SAFE')
  assert.doesNotMatch(
    rootNode.childNodes[2].childNodes[0].textContent,
    /@import|\/admin/,
  )

  // Replay blob path containment
  assert.ok(
    safeBlobPath('/tmp/replays', 'site-1', '2026-01-01', '0.json.gz').endsWith(
      '/tmp/replays/site-1/2026-01-01/0.json.gz',
    ),
  )
  assert.throws(() => safeBlobPath('/tmp/replays', '../etc/passwd'))
  assert.throws(() => safeBlobPath('/tmp/replays', '/etc/passwd'))
  assert.throws(() => safeBlobPath('/tmp/replays', ''))
})
