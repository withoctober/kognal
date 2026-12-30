import { createHash } from 'node:crypto'
import { insert, query } from './clickhouse.mjs'

export const dateTime = (ms) =>
  new Date(Number(ms)).toISOString().slice(0, 23).replace('T', ' ')
export function uuid(value) {
  if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) return value
  const h = createHash('sha256')
    .update(value || '')
    .digest('hex')
  return [
    h.slice(0, 8),
    h.slice(8, 12),
    '8'+h.slice(13, 16),
    '8'+h.slice(17, 20),
    h.slice(20, 32),
  ].join('-')
}

export const dimensions =
  'site_id visitor_id session_id page_id user_id local_date host path entry_path referrer_host referrer_url source channel utm_source utm_medium utm_campaign utm_term utm_content click_source first_source first_channel first_medium first_campaign last_source last_channel last_medium last_campaign country region city device browser browser_version os os_version language screen_width screen_height timezone identity_type bot_category quality_reason'.split(
    ' ',
  )

// Old SDKs sent only the page ID with snapshots, signals and recordings.
export async function parentPage(site, page, host, path) {
  const [row] = await query(
    `SELECT ${dimensions.join(',')},timestamp AS page_time,
    app_version,environment,viewport_width,viewport_height
    FROM pageviews PREWHERE site_id={site:UUID} AND page_id={page:UUID}
    WHERE host={host:String} AND path={path:String} AND bot_category='' LIMIT 1`,
    { site, page, host, path },
  )
  return row
}
export function engagementFields(page) {
  return Object.fromEntries(
    [...dimensions, 'page_time'].map((k) => [k, page[k]]),
  )
}

export function botRow({ event_ms, ...rest }) {
  return {
    ...rest,
    timestamp: dateTime(event_ms),
    local_date: rest.local_date ?? dateTime(event_ms).slice(0, 10),
  }
}

// PostgreSQL archive and demo fixtures use the pre-split row format.
export async function importRows(table, rows) {
  if (table === 'analytics_requests')
    return insert('bot_requests', rows.map(botRow))
  if (table !== 'analytics_events') {
    const pages = await query(
      `SELECT ${dimensions.join(',')},timestamp AS page_time,app_version,environment,
      viewport_width,viewport_height FROM pageviews WHERE page_id IN {ids:Array(UUID)}`,
      { ids: "['" + rows.map((r) => uuid(r.page_id)).join("','") + "']" },
    )
    const parents = new Map(pages.map((p) => [p.site_id + p.page_id, p]))
    return insert(
      table,
      rows.map(({ visit_id, event_ms, started_ms, ended_ms, ...r }) => {
        const page_id = uuid(r.page_id)
        const parent = parents.get(r.site_id + page_id)
        return table === 'page_signals'
          ? {
              ...parent,
              ...r,
              page_id,
              timestamp: dateTime(event_ms),
              page_time: parent?.page_time ?? dateTime(event_ms),
            }
          : {
              ...engagementFields(parent ?? {}),
              ...r,
              page_id,
              session_id: uuid(visit_id),
              timestamp: dateTime(started_ms ?? event_ms),
              ended_at: dateTime(ended_ms ?? event_ms),
              page_time: parent?.page_time ?? dateTime(event_ms),
            }
      }),
    )
  }
  const pages = [],
    events = [],
    snapshots = []
  for (const r of rows) {
    const a = r.attributes ?? {}
    const ctx = JSON.parse(r.context || '{}')
    const [w, h] = (a.resolution || '').split(' × ').map(Number)
    const page_id = uuid(r.page_id || r.event_id)
    const row = {
      ...Object.fromEntries(dimensions.map((k) => [k, a[k]])),
      site_id: r.site_id,
      page_id,
      visitor_id: uuid(r.visitor_key),
      session_id: uuid(r.visit_id),
      session_seq: r.visit_seq,
      timestamp: dateTime(r.event_ms),
      local_date: r.local_date,
      user_id: r.user_id,
      quality_reason: r.quality_reason,
      bot_category: r.bot_category,
      host: r.host,
      path: r.path,
      title: r.title,
      utm_campaign: a.campaign,
      screen_width: w || 0,
      screen_height: h || 0,
      first_seen_at: Number(r.first_ms) ? dateTime(r.first_ms) : null,
      visit_count: r.visit_count,
      retain: r.retain,
      context: r.context,
      common_props: r.common_props,
      props: r.props,
      ...Object.fromEntries(
        [
          'viewport_width',
          'viewport_height',
          'timezone',
          'previous_path',
          'app_version',
          'environment',
          'sdk_version',
          'sdk_variant',
        ].map((k) => [k, ctx[k]]),
      ),
    }
    if (r.type === 'pageview') {
      pages.push({ ...row, status: r.status })
      if (r.visible_ms != null || r.scroll_pct != null)
        snapshots.push({
          ...engagementFields(row),
          timestamp: row.timestamp,
          page_time: row.timestamp,
          event_id: r.event_id,
          visible_ms: r.visible_ms,
          scroll_pct: r.scroll_pct,
        })
    } else
      events.push({
        ...row,
        event_id: r.event_id,
        name: r.name,
        automatic: r.automatic,
      })
  }
  await insert('pageviews', pages)
  await insert('events', events)
  await insert('page_engagements', snapshots)
}
