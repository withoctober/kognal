import assert from 'node:assert/strict'
import { test } from 'node:test'
import { botCategory, suspiciousReason } from '../src/server/quality.server.ts'
import { sourceFor } from '../src/lib/source.ts'
import {
  identifyAgent,
  verifyAgent,
  kognalBots,
} from '../scripts/kognal-bots.mjs'
import { EventEmitter } from 'node:events'
import { setImmediate } from 'node:timers/promises'

test('AI referrals and requests have independent rules', () => {
  for (const [domain, brand] of Object.entries({
    'chat.openai.com': 'ChatGPT',
    'chatgpt.com': 'ChatGPT',
    'CLAUDE.AI': 'Claude',
    'www.perplexity.ai': 'Perplexity',
    'gemini.google.com': 'Gemini',
    'chat.deepseek.com': 'DeepSeek',
    'copilot.microsoft.com': 'Copilot',
    'grok.com': 'Grok',
  }))
    assert.equal(sourceFor(domain), brand)
  assert.equal(sourceFor('notchatgpt.com'), 'notchatgpt.com')
  assert.equal(sourceFor(''), '直接或未知')
  assert.equal(
    identifyAgent('Mozilla/5.0 (compatible; ChatGPT-User/1.0)').purpose,
    '用户触发检索',
  )
  assert.equal(identifyAgent('oai-searchbot/1.4').purpose, '搜索索引')
  assert.equal(identifyAgent('NotGPTBot'), undefined)
  assert.equal(botCategory('ClaudeBot/1.0'), 'ClaudeBot')
  assert.equal(botCategory('Googlebot/1.0'), 'Googlebot')
  assert.equal(
    botCategory(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ),
    null,
  )
})
test('risk signals have explicit boundaries and require no interaction', () => {
  assert.equal(suspiciousReason(false, 29, 7), null)
  assert.match(suspiciousReason(false, 30, 1), /60 秒/)
  assert.match(suspiciousReason(false, 8, 8), /10 秒/)
  assert.match(suspiciousReason(true, 1, 1), /自动化/)
})
test('per-agent ranges are cached, network failures and missing IP stay unverified', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (url) =>
    url.endsWith('gptbot.json')
      ? Response.json({
          prefixes: [
            { ipv4Prefix: '192.0.2.0/24' },
            { ipv6Prefix: '2001:db8::/32' },
          ],
        })
      : new Response(null, { status: 503 }),
  )
  const bot = identifyAgent('GPTBot')
  assert.equal(await verifyAgent(bot, '::ffff:192.0.2.10'), 'verified')
  assert.equal(await verifyAgent(bot, '2001:db8::af'), 'verified')
  assert.equal(await verifyAgent(bot, '192.0.3.0'), 'mismatch')
  assert.equal(await verifyAgent(bot, ''), 'declared')
  assert.equal(
    await verifyAgent(identifyAgent('Claude-User'), '192.0.2.10'),
    'declared',
  )
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(
    await verifyAgent(identifyAgent('ChatGPT-User'), '192.0.2.10'),
    'declared',
  )
})
test('middleware ignores other hosts and browsers and sends no IP, raw UA or query', async (t) => {
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    bodies.push(JSON.parse(options.body))
    return new Response(null, { status: 204 })
  })
  const handler = kognalBots({
    origin: 'https://stats.test',
    host: 'blog.test',
    key: 'private',
    clientIP: () => '192.0.2.10',
    flushMs: 1000,
  })
  for (const [host, ua] of [
    ['blog.test', 'Safari'],
    ['other.test', 'ClaudeBot'],
    ['blog.test', 'ClaudeBot/2.5'],
    ['blog.test', 'DeepSeekBot/1.0'],
  ]) {
    const res = new EventEmitter()
    res.statusCode = 404
    handler(
      { headers: { host, 'user-agent': ua }, url: '/guide?q=private' },
      res,
      () => res.emit('finish'),
    )
  }
  await setImmediate()
  await handler.flush()
  assert.equal(bodies.length, 2)
  assert.deepEqual(bodies[0], { host: 'blog.test', requests: [] })
  assert.equal(bodies[1].requests.length, 2)
  const { event_id: id, event_ms: at, ...fields } = bodies[1].requests[0]
  assert.ok(id && at)
  assert.deepEqual(fields, {
    platform: 'Anthropic', purpose: '训练抓取',
    host: 'blog.test',
    agent: 'ClaudeBot',
    path: '/guide',
    status: 404,
    verification: 'declared',
  })
  assert.equal(bodies[1].requests[1].agent, 'DeepSeekBot')
  assert.equal(bodies[1].requests[1].platform, 'DeepSeek')
})

test('bot batches respect the UTF-8 body limit without losing requests', async (t) => {
  const batches = []
  t.mock.method(globalThis, 'fetch', async (_, { body }) => {
    batches.push(body)
    return new Response(null, { status: 204 })
  })
  const host = 'blog.test'
  const handler = kognalBots({ origin: 'https://stats.test', host, key: 'test' })
  for (let i = 0; i < 100; i++) {
    const res = new EventEmitter()
    res.statusCode = 200
    handler(
      { headers: { host, 'user-agent': 'ClaudeBot' }, url: '/' + '页'.repeat(500) },
      res,
      () => res.emit('finish'),
    )
  }
  await setImmediate()
  await handler.flush()
  assert.ok(batches.every((body) => Buffer.byteLength(body) <= 65536))
  const requests = batches.flatMap((body) => JSON.parse(body).requests)
  assert.equal(new Set(requests.map((request) => request.event_id)).size, 100)
})
