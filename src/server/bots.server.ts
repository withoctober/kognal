import { readBody, reply } from './http.server'
import { clampTime } from './collect.server'
import { store,localDay } from './storage.server'
import { optionsSchema, excludedPath } from '../lib/collection'
import { createHash, randomBytes } from 'node:crypto'
import { botsEnvelopeSchema } from '../lib/collect-protocol'
import { sql } from '../../scripts/database.mjs'
import { agents } from '../../scripts/kognal-bots.mjs'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export async function issueBotKey(siteId: string) {
  const key = randomBytes(32).toString('hex')
  await sql`UPDATE sites SET bot_key_hash=${hash(key)},bot_connected_at=NULL WHERE id=${siteId}`
  return key
}

export async function receiveBot(request: Request) {
  const key = request.headers
    .get('authorization')
    ?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
  if (!key) return reply(401)
  const [site] =
    await sql`SELECT id,host,timezone,bot_connected_at,options FROM sites WHERE bot_key_hash=${hash(key)}`
  if (!site) return reply(403)
  const body = await readBody(request, 65536)
  if (!body) return reply(413)
  let json
  try {
    json = JSON.parse(body.toString())
  } catch {
    return reply(400)
  }
  const parsed = botsEnvelopeSchema.safeParse(json)
  if (!parsed.success) return reply(400)
  const { requests, host } = parsed.data
  const { site: options } = optionsSchema.parse(site.options)
  const valid = (h?: string) => [site.host, ...options.hosts].includes(h)
  if (
    requests.length
      ? requests.some((r) => !valid(r.host))
      : !host || !valid(host)
  )
    return reply(403)
  const batch = []
  for (const data of requests) {
    if (excludedPath(data.path.split(/[?#]/)[0], options.paths)) continue
    const agent = agents.find((a) => a.name === data.agent)
    if (!agent || (!agent.url && data.verification !== 'declared'))
      return reply(400)
    batch.push({
      site_id: site.id,
      event_id: data.event_id,
      event_ms: clampTime(data.event_ms),local_date:localDay(new Date(clampTime(data.event_ms)),site.timezone),
      host: data.host,
      path: data.path.split(/[?#]/)[0],
      status: data.status,
      agent: agent.name,
      platform: agent.platform,
      purpose: agent.purpose,
      verification: data.verification,
    })
  }
  if (batch.length) await store.acceptBots(batch)
  if (!site.bot_connected_at)
    await sql`UPDATE sites SET bot_connected_at=now() WHERE id=${site.id} AND bot_key_hash=${hash(key)}`
  return reply(204)
}
