import { randomUUID } from 'node:crypto'
import { registerHooks } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
import { sql } from './database.mjs'
import { execute, query } from './clickhouse.mjs'

const { TEST_STATS_URL, TEST_ANALYTICS } = process.env
if (TEST_ANALYTICS !== '1' || !TEST_STATS_URL)
  throw Error('请配置隔离测试库 TEST_ANALYTICS=1 和 TEST_STATS_URL')
const endpoint = new URL('/api/v1/collect/events', TEST_STATS_URL)
if (!['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname))
  throw Error('压测仅支持本地测试实例')
const [rows = 1000000, rate = 20, seconds = 30] = process.argv
  .slice(2)
  .map(Number)
if (
  ![rows, rate, seconds].every((n) => Number.isSafeInteger(n) && n > 0) ||
  rate > 100
)
  throw Error('请传入正整数：历史事件数、每秒请求数（最多 100）、持续秒数')

registerHooks({
  resolve(name, context, next) {
    if (
      name.startsWith('.') &&
      !/\.(ts|mjs|js)$/.test(name) &&
      context.parentURL.includes('/src/')
    )
      return next(name + '.ts', context)
    return next(name, context)
  },
})
const { store } = await import('../src/server/storage.server.ts')
const siteId = randomUUID()
const host = siteId + '.test'
const start = Date.now() - 29 * 86400000
const params = { site: siteId, host, start, rows }

async function seed() {
  // Five hits per visit across 29 days, with one custom event and four pages.
  for (let offset = 0; offset < rows; offset += 25000) {
    for (const table of ['pageviews','events']) {
      const event=table==='events'
      await execute(
        `INSERT INTO ${table}
          (site_id,page_id,timestamp,local_date,session_id,session_seq,visitor_id,host,path,source,country,device${event?',event_id,name':''})
          WITH number+{offset:UInt64} AS i, intDiv(i,5) AS v,
          fromUnixTimestamp64Milli({start:Int64}+toInt64(i*2505600000/{rows:UInt64}),'UTC') AS ts
          SELECT {site:UUID},generateUUIDv4(),ts,toDate(ts),
            reinterpretAsUUID(MD5(toString(v))),i%5+1,reinterpretAsUUID(MD5(toString(intDiv(v,2)))),
            {host:String},concat('/docs/',toString(i%1000)),if(v%2=0,'Google','Direct'),'US','Desktop'
            ${event?",generateUUIDv4(),'signup'":''}
          FROM numbers({size:UInt64}) WHERE i%5${event?'=':'!='}4`,
        { ...params, offset, size: Math.min(rows - offset, 25000) },null,120000)
    }
  }
}

const samples = { collect: [], '30d': [], realtime: [] }
const failures = {}
async function measure(kind, operation) {
  const began = performance.now()
  try {
    await operation()
    samples[kind].push(performance.now() - began)
  } catch (error) {
    if (!failures[kind]) console.error(kind, error.message)
    failures[kind] = (failures[kind] ?? 0) + 1
  }
}

async function send(site, i) {
  const id = randomUUID()
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      origin: 'https://' + host,
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'x-forwarded-for': '192.0.2.' + ((i % 200) + 1),
    },
    body: JSON.stringify({
      site,
      host,
      sdk_version: 'bench',
      events: [{ type: 'pageview', path: '/bench', page_id: id, event_id: id }],
    }),
    signal: AbortSignal.timeout(15000),
  })
  await response.arrayBuffer()
  if (!response.ok) throw Error('HTTP ' + response.status)
}

async function load(site) {
  const began = performance.now()
  const end = began + seconds * 1000
  async function dashboard(period) {
    do {
      await measure(period, () =>
        store.report({ siteId, period, metric: 'uv' }, 'UTC', []),
      )
    } while (performance.now() < end)
  }
  const tasks = [dashboard('30d'), dashboard('30d'), dashboard('realtime')]
  for (let i = 0; i < seconds * rate; i++) {
    const delay = began + (i * 1000) / rate - performance.now()
    if (delay > 0) await wait(delay)
    tasks.push(measure('collect', () => send(site, i)))
  }
  await Promise.all(tasks)
}

try {
  const [{ public_key: site }] = await sql`
    INSERT INTO sites(id,host,timezone) VALUES(${siteId},${host},'UTC') RETURNING public_key`
  console.log({ siteId, rows, rate, seconds })
  await seed()
  await load(site)
  const [check] = await query(
    `SELECT count() AS stored,uniqExact(page_id) AS unique_ids
    FROM pageviews WHERE site_id={site:UUID} AND path='/bench'`,
    params,
  )
  for (const [kind, times] of Object.entries(samples)) {
    times.sort((a, b) => a - b)
    const percentile = (p) =>
      times.length ? Math.round(times[Math.ceil(times.length * p) - 1]) : null
    console.log({
      kind,
      ok: times.length,
      failed: failures[kind] ?? 0,
      p50_ms: percentile(0.5),
      p95_ms: percentile(0.95),
    })
  }
  console.log(check)
  if (
    Object.keys(failures).length ||
    check.stored !== samples.collect.length ||
    check.unique_ids !== check.stored
  )
    process.exitCode = 1
} finally {
  try {
    for(const table of ['pageviews','events']) await execute(
      `ALTER TABLE ${table} DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1`,
      params,
      null,
      120000,
    )
    await sql`DELETE FROM sites WHERE id=${siteId}`
  } finally {
    await sql.end()
  }
}
