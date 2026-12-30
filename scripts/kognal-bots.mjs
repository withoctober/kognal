// Copy this standalone file to the monitored Node.js server (Node 22+).
import { randomUUID } from 'node:crypto'
import { BlockList, isIP } from 'node:net'

export const agents = [
  ['GPTBot', 'OpenAI', '训练抓取', 'https://openai.com/gptbot.json'],
  ['OAI-SearchBot', 'OpenAI', '搜索索引', 'https://openai.com/searchbot.json'],
  [
    'ChatGPT-User',
    'OpenAI',
    '用户触发检索',
    'https://openai.com/chatgpt-user.json',
  ],
  [
    'PerplexityBot',
    'Perplexity',
    '搜索索引',
    'https://www.perplexity.ai/perplexitybot.json',
  ],
  [
    'Perplexity-User',
    'Perplexity',
    '用户触发检索',
    'https://www.perplexity.ai/perplexity-user.json',
  ],
  ['ClaudeBot', 'Anthropic', '训练抓取'],
  ['Claude-SearchBot', 'Anthropic', '搜索索引'],
  ['Claude-User', 'Anthropic', '用户触发检索'],
  ['Google-Extended', 'Google', '训练抓取'],
  ['GoogleOther', 'Google', '训练抓取'],
  ['Applebot-Extended', 'Apple', '训练抓取'],
  ['Meta-ExternalAgent', 'Meta', '训练抓取'],
  ['Meta-ExternalFetcher', 'Meta', '用户触发检索'],
  ['Bytespider', 'ByteDance', '训练抓取'],
  ['CCBot', 'Common Crawl', '训练抓取'],
  ['Amazonbot', 'Amazon', '搜索索引'],
  ['DuckAssistBot', 'DuckDuckGo', '用户触发检索'],
  ['MistralAI-User', 'Mistral', '用户触发检索'],
  ['Cohere-ai', 'Cohere', '用户触发检索'],
  ['DeepSeekBot', 'DeepSeek', '训练抓取'],
].map(([name, platform, purpose, url]) => ({
  name,
  platform,
  purpose,
  url,
  pattern: new RegExp('\\b' + name + '\\b', 'i'),
}))

export function identifyAgent(ua) {
  return agents.find((agent) => agent.pattern.test(ua))
}

const lists = new Map()
async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
  if (!response.ok) throw Error('IP list unavailable')
  const { prefixes } = await response.json()
  if (!Array.isArray(prefixes) || !prefixes.length) throw Error('Empty IP list')
  const list = new BlockList()
  for (const prefix of prefixes) {
    const [network, length] = (prefix.ipv4Prefix ?? prefix.ipv6Prefix).split(
      '/',
    )
    if (!Number(length)) throw Error('Invalid network')
    list.addSubnet(
      network,
      Number(length),
      isIP(network) === 6 ? 'ipv6' : 'ipv4',
    )
  }
  return list
}

export async function verifyAgent(agent, address) {
  const ip = address?.replace(/^::ffff:/i, '')
  if (!agent.url || !isIP(ip)) return 'declared'
  let cached = lists.get(agent.url)
  if (!cached || cached.until <= Date.now()) {
    cached = { until: Date.now() + 86400000, list: download(agent.url) }
    lists.set(agent.url, cached)
    cached.list.catch(() => {
      cached.until = Date.now() + 300000
    })
  }
  try {
    const list = await cached.list
    return list.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
      ? 'verified'
      : 'mismatch'
  } catch {
    return 'declared'
  }
}

export function kognalBots({
  origin,
  key,
  host,
  hosts,
  clientIP,
  flushMs = 1000,
  maxBatch = 100,
}) {
  const endpoint = new URL('/api/v1/collect/bots', origin)
  const allowedHosts = new Set(
    (hosts?.length ? hosts : [host]).map((h) => h.toLowerCase()),
  )
  const primaryHost = (host || hosts?.[0] || '').toLowerCase()
  const batchLimit = Math.max(1, Math.min(200, maxBatch))
  const buffer = []
  const envelopeBytes = Buffer.byteLength('{"requests":[]}')
  let batchBytes = envelopeBytes
  let timer = null

  async function post(body) {
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw Error('HTTP ' + response.status)
  }

  function failed(error) {
    console.warn('Kognal bot reporting failed', error.message)
  }

  async function flush() {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    if (!buffer.length) return
    const requests = buffer.splice(0)
    batchBytes = envelopeBytes
    try {
      await post({ requests })
    } catch (error) {
      failed(error)
    }
  }

  function enqueue(item) {
    const bytes = Buffer.byteLength(JSON.stringify(item))
    if (buffer.length && batchBytes + 1 + bytes > 65536) void flush()
    batchBytes += bytes + (buffer.length ? 1 : 0)
    buffer.push(item)
    if (buffer.length >= batchLimit) {
      void flush()
      return
    }
    if (!timer) {
      if (flushMs <= 0) {
        void flush()
      } else {
        timer = setTimeout(() => void flush(), flushMs)
        timer.unref?.()
      }
    }
  }

  post({ host: primaryHost, requests: [] }).catch(failed)

  const middleware = (req, res, next) => {
    const agent = identifyAgent(req.headers['user-agent'] || '')
    const reqHost = req.headers.host?.toLowerCase().split(':')[0]
    if (agent && reqHost && allowedHosts.has(reqHost)) {
      const path = req.url.split(/[?#]/)[0].slice(0, 1024)
      const at = Date.now()
      res.once('finish', async () => {
        try {
          const verification = await verifyAgent(agent, clientIP?.(req))
          enqueue({
            host: reqHost,
            platform: agent.platform,
            purpose: agent.purpose,
            event_id: randomUUID(),
            event_ms: at,
            path,
            status: res.statusCode,
            agent: agent.name,
            verification,
          })
        } catch (error) {
          failed(error)
        }
      })
    }
    next()
  }
  middleware.flush = flush
  return middleware
}
