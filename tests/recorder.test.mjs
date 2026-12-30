import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

test('recorder sanitization strips sensitive attributes, URLs, queries, and CSS imports', async (t) => {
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
  const { cleanCSS, cleanURL, sanitizeRecorderEvent } = await import(
    '../src/lib/recorder-sanitize.ts'
  )

  const base = 'https://app.test/dashboard'
  assert.equal(
    cleanURL('https://app.test/pricing?utm_source=x&token=secret#frag', ['utm_source'], base),
    'https://app.test/pricing?utm_source=x',
  )
  assert.equal(cleanURL('javascript:alert(1)', [], base), '')
  assert.equal(cleanURL('data:text/html,<script>', [], base), '')

  assert.equal(
    cleanCSS(
      '@import "https://evil.test/a.css"; background:url(https://app.test/bg.png?secret=1); clip-path:url(#hero-clip); fill:url("#grad_1");',
      base,
    ).trim(),
    'background:url("https://app.test/bg.png"); clip-path:url("#hero-clip"); fill:url("#grad_1");',
  )

  // Meta event (type 4) keeps only whitelisted query params.
  const meta = sanitizeRecorderEvent(
    {
      type: 4,
      timestamp: 100,
      data: { href: 'https://app.test/p?ref=ok&secret=leak', width: 100, height: 100 },
    },
    { mask_all_inputs: true },
    ['ref'],
    base,
  )
  assert.equal(meta.data.href, 'https://app.test/p?ref=ok')

  // Full snapshot (type 2) removes dangerous/PII attributes and masks input values.
  const snap = sanitizeRecorderEvent(
    {
      type: 2,
      timestamp: 200,
      data: {
        node: {
          tagName: 'div',
          attributes: {
            onclick: 'steal()',
            'data-email': 'user@example.com',
            'aria-label': 'Private Name',
            title: 'Secret Title',
            ping: 'https://evil.test/ping',
            class: 'card',
          },
          childNodes: [
            {
              tagName: 'input',
              attributes: {
                value: 'hunter2',
                placeholder: 'Enter password',
                type: 'text',
              },
            },
            {
              tagName: 'a',
              attributes: {
                href: 'https://app.test/item?token=secret',
                srcset: 'https://evil.test/1x.png 1x',
              },
            },
          ],
        },
      },
    },
    { mask_all_inputs: true },
    [],
    base,
  )
  const root = snap.data.node
  assert.deepEqual(root.attributes, { class: 'card' })
  assert.deepEqual(root.childNodes[0].attributes, { type: 'text' })
  assert.deepEqual(root.childNodes[1].attributes, {
    href: 'https://app.test/item',
  })

  // Incremental mutation (type 3, source 0) applies same policy to adds & attributes.
  const inc = sanitizeRecorderEvent(
    {
      type: 3,
      timestamp: 300,
      data: {
        source: 0,
        adds: [
          {
            node: {
              tagName: 'img',
              attributes: {
                src: 'https://app.test/a.png?sig=secret',
                alt: 'User Name',
                referrerpolicy: 'unsafe-url',
              },
            },
          },
        ],
        attributes: [
          {
            id: 1,
            attributes: {
              href: 'javascript:void(0)',
              value: 'secret-val',
              class: 'active',
            },
          },
        ],
      },
    },
    { mask_all_inputs: true },
    [],
    base,
  )
  assert.deepEqual(inc.data.adds[0].node.attributes, {
    src: 'https://app.test/a.png',
  })
  assert.deepEqual(inc.data.attributes[0].attributes, {
    href: '',
    class: 'active',
  })
})
