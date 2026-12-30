import assert from 'node:assert/strict'
import { test } from 'node:test'
import { signalPayloadSchema } from '../src/lib/collect-protocol.ts'
import { inpTarget } from '../src/lib/signals.ts'

test('INP keeps only semantic controls or explicit labels outside blocked regions', () => {
  const control = {
    localName: 'button',
    id: 'secret',
    textContent: 'private text',
    getAttribute: () => null,
    closest: (selector) => (selector.includes('button') ? control : null),
  }
  assert.equal(inpTarget(control), 'button')
  assert.equal(inpTarget(control, 'button'), '')
  const marked = (name) => ({
    ...control,
    closest: (selector) =>
      selector.includes('data-kognal-target')
        ? { getAttribute: () => name }
        : control.closest(selector),
  })
  assert.equal(inpTarget(marked('checkout.submit')), 'data:checkout.submit')
  assert.equal(inpTarget(marked('private@example.com')), 'button')
  assert.equal(inpTarget({ closest: () => control }), '')

  const iconInButton = {
    localName: 'svg',
    getAttribute: (name) => (name === 'role' ? 'img' : null),
    closest(selector) {
      if (selector.includes('[role]') || selector.includes('[role="img"]')) return this
      return selector.includes('button') ? control : null
    },
  }
  assert.equal(inpTarget(iconInButton), 'button')

  const tab = {
    localName: 'div',
    getAttribute: (name) => (name === 'role' ? 'tab' : null),
    closest: (selector) => (selector.includes('[role="tab"]') ? tab : null),
  }
  const spanInTab = {
    localName: 'span',
    getAttribute: (name) => (name === 'role' ? 'presentation' : null),
    closest(selector) {
      if (selector.includes('[role]') || selector.includes('[role="presentation"]')) return this
      return selector.includes('[role="tab"]') ? tab : null
    },
  }
  assert.equal(inpTarget(spanInTab), 'role:tab')
})

test('INP accepts timing precision, drops corrupt parts and selectors independently', () => {
  const input = {
    kind: 'vitals',
    seq: 1,
    INP: 240,
    LCP: 1000,
    inpTarget: 'data:checkout.submit',
    inpParts: [30, 40, 174],
  }
  const parse = (fields) => signalPayloadSchema.parse({ ...input, ...fields })
  assert.deepEqual(parse({}), input)
  for (const inpParts of [
    [30, 40, 1000000],
    [1, 2],
    [-1, 40, 201],
    [10, 20, 50],
  ]) {
    const result = parse({ inpParts })
    assert.equal(result.inpParts, undefined)
    assert.equal(result.INP, 240)
    assert.equal(result.LCP, 1000)
  }
  assert.equal(
    parse({ INP: 1000070, inpParts: [30, 40, 1000000] }).inpParts,
    undefined,
  )
  assert.equal(parse({ inpTarget: 'button#user123' }).inpTarget, undefined)
  assert.equal(parse({ INP: undefined }).inpTarget, undefined)
  assert.equal(parse({ INP: undefined }).inpParts, undefined)
})
