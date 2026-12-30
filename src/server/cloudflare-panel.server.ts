import { agents, identifyAgent } from '../../scripts/kognal-bots.mjs'
import { groups, zoneData, type Cloudflare } from './cloudflare.server'
import type { Window } from './ranges.server'

type Limits = {
  maxDuration: number
  maxPageSize: number
  notOlderThan: number
  availableFields: string[]
}

export async function edgeLimits(cf: Cloudflare) {
  const zone = await zoneData<{
    settings: { httpRequestsAdaptiveGroups: Limits }
  }>(
    cf,
    'settings{httpRequestsAdaptiveGroups{maxDuration maxPageSize notOlderThan availableFields}}',
    3600000,
  )
  return zone.settings.httpRequestsAdaptiveGroups
}

type Group = {
  count: number
  sum: { edgeResponseBytes: number }
  dimensions: {
    edgeResponseStatus: number
    cacheStatus: string
    securityAction: string
    userAgent: string
    clientRequestPath: string
  }
}

type Row = {
  label: string
  count: number
  bytes: number
  platform?: string
  purpose?: string
  success?: number
  failed?: number
  status?: number
  hits?: number
  agents?: string[]
}

function accumulate(
  rows: Map<string, Row>,
  label: string,
  group: Group,
  key = label,
) {
  const row: Row = rows.get(key) ?? { label, count: 0, bytes: 0 }
  row.count += group.count
  row.bytes += group.sum.edgeResponseBytes
  rows.set(key, row)
  return row
}

const aiNames = agents.map((a) => a.name)
function agentFilter(names: string[]) {
  return `OR:[${names.map((name) => `{userAgent_like:"%${name}%"}`).join(' ')}]`
}

function query(name: string, limit: number, dimensions: string, where = '') {
  return `${name}:httpRequestsAdaptiveGroups(limit:${limit} orderBy:[count_DESC] filter:{FILTER ${where}}){
    count sum{edgeResponseBytes} dimensions{${dimensions}}}`
}

// Query disjoint intervals within the zone's plan limit. Keep closed intervals cacheable.
async function read(
  cf: Cloudflare,
  window: Window,
  limits: Limits,
  fields: string,
) {
  if (
    limits.notOlderThan &&
    window.start.epochMilliseconds < Date.now() - limits.notOlderThan * 1000
  )
    throw Error('Outside Cloudflare retention')
  const rows: Partial<Record<string, Group[]>> = {}
  const capped = new Set<string>()
  for (
    let start = window.start;
    start.epochMilliseconds < window.end.epochMilliseconds;
  ) {
    const next = limits.maxDuration
      ? start.add({ seconds: limits.maxDuration })
      : window.end
    const end =
      next.epochMilliseconds < window.end.epochMilliseconds ? next : window.end
    const result = await groups<Group>(cf, { start, end }, fields)
    for (const [key, items] of Object.entries(result)) {
      if (items.length >= limits.maxPageSize) capped.add(key)
      rows[key] ??= []
      rows[key].push(...items)
    }
    start = end
  }
  return { rows, capped }
}

function supports(limits: Limits, field: string) {
  return limits.availableFields.includes('dimensions_' + field)
}

export async function edgeOverview(
  cf: Cloudflare,
  window: Window,
  limits: Limits,
) {
  const size = limits.maxPageSize
  const cache = supports(limits, 'cacheStatus')
  const security = supports(limits, 'securityAction')
  const bots = supports(limits, 'userAgent')
  const fields =
    query('statuses', Math.min(size, 1000), 'edgeResponseStatus') +
    (cache ? query('cache', Math.min(size, 50), 'cacheStatus') : '') +
    (bots
      ? query(
          'bots',
          size,
          'userAgent edgeResponseStatus',
          agentFilter([...aiNames, 'Googlebot', 'bingbot']),
        )
      : '')
  const [{ rows, capped }, blocks] = await Promise.all([
    read(cf, window, limits, fields),
    security
      ? read(
          cf,
          window,
          limits,
          query('blocks', Math.min(30, size), 'securityAction'),
        ).catch(() => null)
      : null,
  ])
  const blocked =
    blocks &&
    (blocks.rows.blocks ?? [])
      .filter((g) => g.dimensions.securityAction === 'block')
      .reduce((n, g) => n + g.count, 0)
  let count = 0,
    bytes = 0,
    client = 0,
    server = 0,
    cacheRequests = 0,
    hits = 0,
    hitBytes = 0,
    ai = 0,
    other = 0
  for (const g of rows.statuses ?? []) {
    count += g.count
    bytes += g.sum.edgeResponseBytes
    const status = g.dimensions.edgeResponseStatus
    if (status >= 400 && status < 500) client += g.count
    if (status >= 500 && status < 600) server += g.count
  }
  const states = new Map<string, Row>()
  for (const g of rows.cache ?? []) {
    const state = g.dimensions.cacheStatus.toUpperCase()
    cacheRequests += g.count
    accumulate(states, state, g)
    if (state === 'HIT') {
      hits += g.count
      hitBytes += g.sum.edgeResponseBytes
    }
  }
  const crawlers = new Map<string, Row>()
  for (const g of rows.bots ?? []) {
    const ua = g.dimensions.userAgent
    const agent = identifyAgent(ua)
    if (!agent) {
      if (/\b(googlebot|bingbot)\b/i.test(ua)) other += g.count
      continue
    }
    ai += g.count
    const row = accumulate(crawlers, agent.name, g)
    row.platform = agent.platform
    row.purpose = agent.purpose
    const code = g.dimensions.edgeResponseStatus
    row.success = (row.success ?? 0) + (code >= 200 && code < 400 ? g.count : 0)
    row.failed = (row.failed ?? 0) + (code >= 400 && code < 600 ? g.count : 0)
  }
  return {
    totals: {
      count,
      bytes,
      client,
      server,
      errors: client + server,
      hitRate: cacheRequests ? hits / cacheRequests : null,
      hitBytes,
      ai: bots && !capped.has('bots') ? ai : null,
      other,
      blocked: blocked ?? undefined,
    },
    bots: bots ? [...crawlers.values()] : null,
    cache: cache ? [...states.values()] : null,
    capped: capped.has('bots'),
  }
}

export async function edgeDetails(
  cf: Cloudflare,
  window: Window,
  limits: Limits,
  tab: 'errors' | 'paths' | 'top',
  agentName?: string,
) {
  const cache = supports(limits, 'cacheStatus')
  const names = agentName ? aiNames.filter((n) => n === agentName) : aiNames
  if (!names.length) throw Error('Unknown crawler')
  const fields =
    tab === 'errors'
      ? query(
          'errors',
          limits.maxPageSize,
          'clientRequestPath edgeResponseStatus',
          'edgeResponseStatus_geq:400 edgeResponseStatus_lt:600',
        )
      : tab === 'paths'
        ? query(
            'paths',
            limits.maxPageSize,
            'clientRequestPath userAgent edgeResponseStatus',
            agentFilter(names),
          )
        : query(
            'top',
            limits.maxPageSize,
            'clientRequestPath' + (cache ? ' cacheStatus' : ''),
          )
  const { rows, capped } = await read(cf, window, limits, fields)
  const result = new Map<string, Row>()
  for (const group of rows[tab] ?? []) {
    const {
      clientRequestPath: path,
      edgeResponseStatus: status,
      userAgent,
      cacheStatus,
    } = group.dimensions
    if (tab === 'errors') {
      accumulate(result, path, group, status + ':' + path).status = status
    } else if (tab === 'paths') {
      const agent = identifyAgent(userAgent)
      if (!agent || (agentName && agentName !== agent.name)) continue
      const row = accumulate(result, path, group)
      row.agents ??= []
      if (!row.agents.includes(agent.name)) row.agents.push(agent.name)
      row.success =
        (row.success ?? 0) + (status >= 200 && status < 400 ? group.count : 0)
    } else {
      const row = accumulate(result, path, group)
      if (cache)
        row.hits =
          (row.hits ?? 0) +
          (cacheStatus.toUpperCase() === 'HIT' ? group.count : 0)
    }
  }
  return { items: [...result.values()], capped: capped.has(tab) }
}
