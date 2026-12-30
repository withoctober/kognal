import {
  dimensionKeys,
  unpack,
  type StatsQuery,
  type Interval,
  type GoalRule,
  type Dimension,
} from '../../model'
import { query } from '../../../scripts/clickhouse.mjs'
import { hourStart, type Window } from '../ranges.server'

const context = {
  login_status:
    "multiIf(JSONHas(context,'user_id'),'已登录',JSONHas(context,'sdk_version'),'匿名','未知')",
  app_version: 'app_version',
  environment: 'environment',
  sdk_version: 'sdk_version',
  timezone: 'timezone',
  previous_path: 'previous_path',
  viewport:
    "if(viewport_width>0,concat(toString(viewport_width),' × ',toString(viewport_height)),'')",
}
const page = {
  path: 'path',
  host: 'host',
  title: 'title',
  not_found: "if(status=404,path,'')",
}
const visit: Record<string, string> = {
  visitor_type:
    "multiIf(is_first_visit,'新访客',visit_count>1,'回访访客','未知')",
  user_id: 'user_id',
  source: 'attr_source',
  channel: 'attr_channel',
  country: 'attr_country',
  device: 'attr_device',
  browser: 'attr_browser',
  os: 'attr_os',
  exit_path: 'last_path',
  campaign: 'utm_campaign',
  resolution:
    "if(screen_width>0,concat(toString(screen_width),' × ',toString(screen_height)),'')",
  screen_size:
    "multiIf(screen_width=0,'',screen_width<768,'小屏 (<768)',screen_width<1280,'中屏 (768–1279)',screen_width<1920,'大屏 (1280–1919)','超大屏 (≥1920)')",
  identity_type: "if(reason!='','可疑',attr_identity)",
}
const prop = (field: string) =>
  `arrayMap(kv -> concat(kv.1,'=',kv.2),JSONExtractKeysAndValuesRaw(${field}))`
export const properties = prop('props')
const common = prop('common_props')
function field(k: Dimension) {
  return visit[k] ?? k
}
export function isVisitDimension(key: Dimension) {
  return (
    key !== 'goal' &&
    key !== 'property' &&
    key !== 'common_property' &&
    key !== 'event_name' &&
    !(key in page) &&
    !(key in context)
  )
}
// Only generate SQL for requested dimensions. Property lists require JSON parsing.
export function dimensionSQL(key: Dimension) {
  const pair = (expr: string, when: string) =>
    `if(${when},[('${key}',${expr})],[])`
  if (key === 'goal')
    return `if(visit_seq=first_seq AND notEmpty(conversions),
      arrayMap(x -> ('goal',x),arrayPushBack(arrayDistinct(conversions),'任意目标')),[])`
  if (key === 'property' || key === 'common_property') {
    const event = key === 'property'
    return `if(chosen AND ${event ? 'event_match' : 'context_match'},
      arrayMap(x->('${key}',x),${event ? properties : common}),[])`
  }
  if (key === 'event_name') return pair('name', 'chosen AND event_match')
  if (key in page)
    return pair(page[key as keyof typeof page], "chosen AND type='pageview'")
  if (key in context)
    return pair(
      context[key as keyof typeof context],
      'chosen AND context_match',
    )
  return pair(field(key), 'chosen AND visit_seq=first_seq')
}

export function slot(time: string, interval: Interval) {
  if (interval === 'hour') return `intDiv(${time}-{hourStart:Int64},3600000)`
  if (interval === 'minute') return `intDiv(${time}-{start:Int64},60000)`
  const date = (v: string) =>
    `toDate(fromUnixTimestamp64Milli(${v}),{zone:String})`
  return `intDiv(dateDiff('${interval === 'month' ? 'month' : 'day'}',${date('{start:Int64}')},${date(time)}),${interval === 'week' ? 7 : 1})`
}

export function utcDate(ms: number) {
  return new Date(Math.max(0, ms)).toISOString().slice(0, 10)
}

export function dateBounds(startMs: number, endMs: number) {
  return {
    startDate: utcDate(startMs),
    endDate: utcDate(Math.max(startMs, endMs - 1)),
  }
}

function pageTiming(filter: string) {
  return `SELECT session_id,page_id,max(visible_ms) AS visible_ms,
    max(scroll_pct) AS scroll_pct,max(status) AS reported
    FROM page_engagements ${filter.replaceAll('event_ms', 'toUnixTimestamp64Milli(page_time)')}
    GROUP BY session_id,page_id`
}

// Both sides are pruned before UNION. A snapshot is cumulative, regardless of
// delivery order. Keep the status even if only the exit beacon reported it.
export function hitSource(selection: string, engagement = true) {
  const common = `event_ms,visit_id,session_id,visitor_id AS visitor_key,page_id,session_seq,
    ifNull(toUnixTimestamp64Milli(first_seen_at),0) AS first_ms,visit_count,
    if(retain,toString(visitor_id),visit_id) AS anonymous_id,user_id,
    host,path,title,context,common_props,props,quality_reason,source AS attr_source,
    channel AS attr_channel,country AS attr_country,device AS attr_device,browser AS attr_browser,
    os AS attr_os,identity_type AS attr_identity,entry_path,referrer_url,referrer_host,
    utm_source,utm_medium,utm_campaign,utm_term,utm_content,first_source,first_channel,
    first_campaign,first_medium,city,region,browser_version,os_version,language,screen_width,
    screen_height,timezone,previous_path,app_version,environment,sdk_version,viewport_width,viewport_height`
  const filter = `PREWHERE site_id={site:UUID}
      AND ${selection} WHERE bot_category=''`
  const pages = `SELECT ${common},page_id AS event_id,'pageview' AS type,
    '' AS name,toUInt8(0) AS automatic,status FROM pageviews ${filter}`
  const timing = engagement
    ? `LEFT JOIN (${pageTiming(filter)}) AS snapshots USING (session_id,page_id)`
    : ''
  return `SELECT page_rows.* EXCEPT(status),${engagement ? 'coalesce(page_rows.status,reported) AS status,visible_ms,scroll_pct' : 'status,NULL,NULL'} FROM (${pages}) AS page_rows ${timing}
    UNION ALL SELECT ${common},event_id,'event' AS type,name,automatic,NULL,NULL,NULL FROM events ${filter}`
}

export function scope(
  q: StatsQuery,
  tz: string,
  goals: GoalRule[],
  window: Window,
  visitIds?: string,
) {
  const start = window.start.epochMilliseconds
  const end = window.end.epochMilliseconds
  const { startDate, endDate } = dateBounds(start, end)
  const params: Record<string, string | number> = {
    site: q.siteId,
    zone: tz,
    start,
    hourStart: hourStart(window.start).epochMilliseconds,
    end,
    startDate,
    endDate,
  }
  let index = 0
  function bind(value: string) {
    const key = 'v' + index++
    params[key] = value
    return `{${key}:String}`
  }
  const pv = ["type='pageview'"],
    ev = ["type='event'"],
    ctx = ['1'],
    having = ['1'],
    eligible = ['1']
  const signalFilters = ["bot_category=''"]
  let directSignals = !q.view || q.view === 'all'
  let selected = '1'
  if (q.view === 'human') eligible.push(`${visit.identity_type}='推定真人'`)
  if (q.view === 'ai') eligible.push("attr_channel='AI 推荐'")
  for (const k of dimensionKeys) {
    const filter = q[k]
    if (!filter) continue
    const { op, values } = unpack(filter)
    const neg = op === 'is_not' || op === 'not_contains'
    const match = (expr: string) =>
      '(' +
      values
        .map((v) =>
          op === 'is' || op === 'is_not'
            ? `${expr}=${bind(v)}`
            : `positionCaseInsensitiveUTF8(${expr},${bind(v)})>0`,
        )
        .join(' OR ') +
      ')'
    const test = (target: string[], condition: string, type?: string) => {
      if (neg)
        having.push(
          `countIf(${type ? `type='${type}' AND ` : ''}${condition})=0`,
        )
      else target.push(condition)
    }
    if (
      [
        'app_version',
        'environment',
        'path',
        'host',
        'device',
        'country',
        'browser',
        'os',
        'source',
        'channel',
        'language',
        'region',
        'city',
        'user_id',
      ].includes(k) &&
      !neg
    )
      signalFilters.push(match(k))
    else directSignals = false
    if (k === 'goal')
      selected =
        (neg ? 'NOT ' : '') +
        (values.includes('任意目标')
          ? 'notEmpty(conversions)'
          : `arrayExists(x->${match('x')},conversions)`)
    else if (k === 'common_property')
      test(ctx, `arrayExists(x->${match('x')},${common})`)
    else if (k in context) test(ctx, match(context[k as keyof typeof context]))
    else if (k in page)
      test(pv, match(page[k as keyof typeof page]), 'pageview')
    else if (k === 'property')
      test(ev, `arrayExists(x->${match('x')},${properties})`, 'event')
    else if (k === 'event_name') test(ev, match('name'), 'event')
    else eligible.push((neg ? 'NOT ' : '') + match(field(k)))
  }
  function matchPath(pattern: string) {
    if (!pattern.includes('*')) return `path=${bind(pattern)}`
    const regex =
      '^' +
      pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*') +
      '$'
    return `match(path,${bind(regex)})`
  }
  function matchStep(step: Pick<GoalRule, 'kind' | 'value' | 'props'>) {
    return [
      `type=${bind(step.kind)}`,
      step.kind === 'pageview'
        ? matchPath(step.value)
        : `name=${bind(step.value)}`,
      ...Object.entries(step.props ?? {}).map(
        ([k, v]) =>
          `JSONExtractRaw(props,${bind(k)})=${bind(JSON.stringify(v))}`,
      ),
    ].join(' AND ')
  }
  const conditions = goals.map(matchStep)
  const matches = goals.map((g, i) => `if(${conditions[i]},${bind(g.id)},'')`)
  // Engagement belongs to the whole visit, even when a report filters event properties.
  const keyEvents = conditions.filter(
    (_, i) =>
      goals[i].kind === 'pageview' ||
      ![
        'first_visit',
        'first_open',
        'session_start',
        'user_engagement',
      ].includes(goals[i].value),
  )
  const hasKeyEvent = keyEvents.length
    ? `countIf(${keyEvents.join(' OR ')})>0`
    : '0'
  const goalCond = `context_match ${q.property ? "AND (type='pageview' OR event_match)" : ''}`
  const goalHits = goals.length
    ? `if(${goalCond},arrayFilter(x->x!='',[${matches}]),[])`
    : 'CAST([] AS Array(String))'
  const goalValues = goals.length
    ? `if(${goalCond} AND JSONType(props,'value') IN ('Int64','UInt64','Double'),arrayMap(g->(g,JSONExtractFloat(props,'value')),arrayFilter(x->x!='',[${matches}])),CAST([] AS Array(Tuple(String, Float64))))`
    : 'CAST([] AS Array(Tuple(String, Float64)))'
  // Diagnostics select visits by signal time, even when the page opened earlier.
  const selection = visitIds
    ? `visit_id IN (${visitIds})`
    : `event_date>={startDate:Date} AND event_date<={endDate:Date}
      AND event_ms>={start:Int64} AND event_ms<{end:Int64}`
  const plain =
    !visitIds &&
    (!q.view || q.view === 'all') &&
    !dimensionKeys.some((k) => q[k])
  const filter = `PREWHERE site_id={site:UUID} AND ${selection} WHERE bot_category=''`
  const timing = pageTiming(filter)
  const keyCondition = (kind: 'event' | 'pageview') => {
    const matches = conditions.filter(
      (cond, i) => goals[i].kind === kind && keyEvents.includes(cond),
    )
    return matches.length ? matches.join(' OR ') : '0'
  }
  // The unfiltered dashboard has no need to sort full event streams. Only
  // carry the page times and browser IDs needed for the hourly PV/UV buckets.
  const overviewSource = plain
    ? `views AS (
      SELECT session_id,groupArray((event_ms,visitor_id,page_id)) AS points,
        uniqExact(page_id) AS depth,max(visit_count) AS visit_count_max,
        max(visit_count=1 AND toUnixTimestamp64Milli(first_seen_at)>={start:Int64}) AS new_visit,
        max(${keyCondition('pageview')}) AS key_page
      FROM (SELECT *,event_ms,'pageview' AS type FROM pageviews ${filter}) GROUP BY session_id
    ), times AS (
      SELECT session_id,sum(ifNull(visible_ms,0)) AS active_ms
      FROM (${timing}) WHERE (session_id,page_id) IN (SELECT session_id,page_id FROM pageviews ${filter})
      GROUP BY session_id
    ), actions AS (
      SELECT session_id,max(name IN ('first_visit','first_open')) AS first_action,
        max(${keyCondition('event')}) AS key_action
      FROM (SELECT *,'event' AS type FROM events ${filter})
      WHERE name IN ('first_visit','first_open') OR (${keyCondition('event')})
      GROUP BY session_id
    ), base AS (
      SELECT point.1 AS event_ms,point.2 AS visitor_key,'pageview' AS type,
        1 AS chosen,1 AS first_seq,pos AS visit_seq,visit_count_max AS visit_count,
        active_ms,(ifNull(new_visit,0) OR first_action) AS is_first_visit,
        (active_ms>=10000 OR depth>=2 OR key_page OR key_action) AS engaged
      FROM (SELECT * FROM views LEFT JOIN times USING(session_id) LEFT JOIN actions USING(session_id))
      ARRAY JOIN arraySort(x->(x.1,x.3),points) AS point,arrayEnumerate(points) AS pos
    )`
    : undefined
  const cte = `raw AS (
    SELECT *,row_number() OVER (PARTITION BY visit_id ORDER BY event_ms,page_id,session_seq,type='event',event_id) AS visit_seq,
      (${ctx.join(' AND ')}) AS context_match,(${ev.join(' AND ')} AND context_match) AS event_match
    FROM (${hitSource(selection)})
  ), sessions AS (
    SELECT visit_id,minIf(visit_seq,type='pageview') AS first_seq,maxIf(visit_seq,type='pageview') AS last_seq,
      argMaxIf(path,visit_seq,type='pageview') AS last_path,max(quality_reason) AS reason,
      minIf(event_ms,NOT automatic) AS started,
      uniqExactIf(page_id,type='pageview') AS pageviews,
      arraySum(x->x.2,groupUniqArrayIf((page_id,coalesce(visible_ms,0)),type='pageview')) AS active_ms,
      countIf((type='event' AND name IN ('first_visit','first_open'))
        OR (visit_count=1 AND first_ms>={start:Int64}))>0 AS is_first_visit,
      groupArrayArray(${goalHits}) AS conversions,(${selected}) AS chosen,
      groupArrayArray(${goalValues}) AS conversion_values,
      (active_ms>=10000 OR pageviews>=2 OR ${hasKeyEvent}) AS engaged
    FROM raw GROUP BY visit_id
    HAVING countIf(${pv.join(' AND ')})>0 AND countIf(${ev.length > 1 ? 'event_match' : 'context_match'})>0
      AND ${having.join(' AND ')}
  ), base AS (
    SELECT *
    FROM raw INNER JOIN sessions USING(visit_id)
    WHERE ${eligible.join(' AND ')}
  ), hits AS (SELECT * FROM base WHERE chosen)`
  const run = <T = Record<string, any>>(
    statement: string,
    source = cte,
  ): Promise<T[]> => query(`WITH ${source} ${statement}`, params)
  const pageFilter = plain && !goals.length ? filter : undefined
  const pages = `base AS (
    SELECT *,1 AS chosen,1 AS context_match,1 AS first_seq,'pageview' AS type,
      CAST([] AS Array(String)) AS conversions,
      row_number() OVER w AS visit_seq,count() OVER session AS last_seq,
      argMax(path,(event_ms,page_id,session_seq)) OVER session AS last_path,
      arraySum(x->x.2,groupUniqArray((page_id,ifNull(visible_ms,0))) OVER session) AS active_ms,
      (active_ms>=10000 OR uniqExact(page_id) OVER session>=2) AS engaged
    FROM (
      SELECT visitor_id AS visitor_key,session_id,page_id,event_ms,session_seq,host,path,title,
        source AS attr_source,channel AS attr_channel,country AS attr_country,device AS attr_device,
        browser AS attr_browser,os AS attr_os,coalesce(status,reported) AS status,visible_ms,scroll_pct
      FROM (SELECT *,event_ms FROM pageviews ${filter}) AS page_rows LEFT JOIN (${timing}) AS snapshots USING(session_id,page_id)
    )
    WINDOW session AS (PARTITION BY session_id), w AS (PARTITION BY session_id ORDER BY event_ms,page_id,session_seq)
  ),hits AS (SELECT * FROM base)`
  const events = `hits AS (
    SELECT name,path,props,event_ms,visitor_id AS visitor_key,visit_id,1 AS event_match
    FROM events ${filter} AND session_id IN (SELECT session_id FROM pageviews ${filter})
  )`
  return {
    cte,
    signalFilter: directSignals ? signalFilters.join(' AND ') : undefined,
    pageFilter,
    rankFilter: plain ? filter : undefined,
    runPages: <T = Record<string, any>>(statement: string) =>
      run<T>(statement, pageFilter ? pages : cte),
    runEvents: (statement: string) => run(statement, plain ? events : cte),
    totals: (statement: string) =>
      run<Record<string, number>>(statement, overviewSource ?? cte),
    matchingPage: pv.join(' AND ') + ' AND context_match',
    params,
    bind,
    matchStep,
    run,
  }
}
export type Scope = ReturnType<typeof scope>
