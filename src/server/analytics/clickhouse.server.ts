import { funnelWindows, type FunnelOptions } from '../../lib/funnel'
import type { FunnelAggregate } from './funnel.server'
import { hitSource, utcDate, type Scope } from './scope.server'
import type { Step } from '../../lib/collection'
import { query } from '../../../scripts/clickhouse.mjs'

// Keep the ordered chain in ClickHouse. windowFunnel alone could restart on a
// later entry and does not expose the matched timestamps needed for medians.
export async function clickhouseFunnel(
  { cte, params, matchStep }: Scope,
  steps: Step[],
  complete = false,
  options: FunnelOptions = {},
): Promise<FunnelAggregate> {
  const funnelScope = options.scope ?? 'visitor'
  const funnelMode = options.mode ?? 'closed'
  const strict = options.strict ?? false
  const groupKey = funnelScope === 'visit' ? 'visit_id' : 'visitor_key'
  const n = steps.length
  const windows = Object.entries(funnelWindows).map(
    ([name, seconds]) => `('${name}',${seconds * 1000})`,
  )
  const matches = steps.map((step, i) => `if(${matchStep(step)},${i + 1},0)`)
  const startMs = Number(params.start)
  const funnelEndMs = Math.min(
    Number(params.end) + funnelWindows['30d'] * 1000,
    Date.now() + 60000,
  )
  const funnelEndDate = utcDate(Math.max(startMs, funnelEndMs - 1))
  const prefilter = strict
    ? 'AND (NOT automatic OR notEmpty(matches))'
    : 'AND notEmpty(matches)'
  const entryCond =
    funnelMode === 'open'
      ? 'eligible AND event_ms<{end:Int64} AND notEmpty(matches)'
      : 'eligible AND event_ms<{end:Int64} AND has(matches,1)'

  let chainsSQL: string
  let projectedSQL: string
  let totals: string[]
  let entries = ''
  let gaps: string[]
  let lossesExpr: string
  let durationExpr: string

  if (funnelMode === 'open') {
    // Fold state contains the timestamp at each step, last step and stop flag.
    const init = `(arrayWithConstant(${n},toInt64(-1)),toUInt64(0),toUInt8(0))`
    chainsSQL = `chains AS (
      SELECT entry,arrayFold((st,h) ->
        if(st.3=1,st,
          if(st.2=0,
            if(h.5 AND notEmpty(h.4),
              (arrayMap((v,idx)->if(idx=arrayMin(h.4),h.1,v),st.1,arrayEnumerate(st.1)),toUInt64(arrayMin(h.4)),toUInt8(arrayMin(h.4)=${n})),
              st),
            if(has(h.4,st.2+1),
              (arrayMap((v,idx)->if(idx=st.2+1,h.1,v),st.1,arrayEnumerate(st.1)),st.2+1,toUInt8(st.2+1=${n})),
              ${strict ? '(st.1,st.2,toUInt8(1))' : 'st'}))),
        hits,${init}).1 AS times FROM ordered
    )`
    projectedSQL = `projected AS (
      SELECT entry,w.1 AS win,
        arrayFirstIndex(t -> t>=0,times) AS entry_step,
        times[entry_step] AS origin_ms,
        arrayMap(t -> if(t>=0 AND t-origin_ms<=w.2,t,toInt64(-1)),times) AS chain
      FROM chains ARRAY JOIN [${windows}] AS w WHERE arrayExists(t -> t>=0,times)
    )`
    totals = steps.map((_, i) => `toUInt32(countIf(chain[${i + 1}]>=0))`)
    entries = `[${steps.map((_, i) => `toUInt32(countIf(entry_step=${i + 1}))`)}] AS entries,`
    lossesExpr =
      'arrayMap((v,i) -> if(i=1,0,totals[i-1]-(v-entries[i])),totals,arrayEnumerate(totals)) AS losses'
    gaps = steps.map((_, i) =>
      i === 0
        ? 'NULL'
        : `quantileExactInclusiveOrNullIf(0.5)((chain[${i + 1}]-chain[${i}])/1000,dim='' AND chain[${i}]>=0 AND chain[${i + 1}]>=0)`,
    )
    durationExpr = `quantileExactInclusiveOrNullIf(0.5)((chain[${n}]-origin_ms)/1000,dim='' AND entry_step<${n} AND chain[${n}]>=0) AS duration`
  } else {
    chainsSQL = strict
      ? `chains AS (
      SELECT entry,arrayFold((st,h) ->
        if(st.2=1,st,
          if(empty(st.1),
            if(h.5 AND has(h.4,1),([h.1],toUInt8(${n}=1)),st),
            if(has(h.4,length(st.1)+1),
              (arrayPushBack(st.1,h.1),toUInt8(length(st.1)+1=${n})),
              (st.1,toUInt8(1))))),
        hits,(CAST([] AS Array(Int64)),toUInt8(0))).1 AS times FROM ordered
    )`
      : `chains AS (
      SELECT entry,arrayFold((acc,h) ->
        if((notEmpty(acc) OR h.5) AND has(h.4,length(acc)+1),arrayPushBack(acc,h.1),acc),
        hits,CAST([] AS Array(Int64))) AS times FROM ordered
    )`
    projectedSQL = `projected AS (
      SELECT entry,w.1 AS win,arrayFilter(t -> t-times[1]<=w.2,times) AS chain
      FROM chains ARRAY JOIN [${windows}] AS w WHERE notEmpty(times)
    )`
    totals = steps.map((_, i) => `toUInt32(countIf(length(chain)>${i}))`)
    lossesExpr =
      'arrayMap((v,i) -> if(i=1,0,totals[i-1]-v),totals,arrayEnumerate(totals)) AS losses'
    gaps = steps.map((_, i) =>
      i === 0
        ? 'NULL'
        : `quantileExactInclusiveOrNullIf(0.5)((chain[${i + 1}]-chain[${i}])/1000,dim='' AND length(chain)>${i})`,
    )
    durationExpr = `quantileExactInclusiveOrNullIf(0.5)((chain[-1]-chain[1])/1000,dim='' AND length(chain)=${n}) AS duration`
  }

  const data = await query(
    `WITH ${cte},
    candidates AS (
      SELECT event_ms,visit_id,(page_id,session_seq,event_id) AS visit_seq,visitor_key,attr_source AS source,
        attr_channel AS channel,attr_country AS country,attr_device AS device,
        visit_id IN (SELECT visit_id FROM hits) AS eligible,
        arrayFilter(i -> i!=0,[${matches}]) AS matches
      FROM (${hitSource(`event_date>={startDate:Date} AND event_date<={funnelEndDate:Date}
        AND event_ms>={start:Int64}
        AND event_ms<least({end:Int64}+${funnelWindows['30d'] * 1000},toUnixTimestamp64Milli(now64(3))+1)`,false)})
      WHERE 1 ${prefilter}
    ), ordered AS (
      SELECT ${groupKey},
        arraySort(groupArray((event_ms,visit_id,visit_seq,matches,eligible AND event_ms<{end:Int64}))) AS hits,
        argMinIf((source,channel,country,device),(event_ms,visit_id,visit_seq),
          ${entryCond}) AS entry
      FROM candidates GROUP BY ${groupKey}
    ), ${chainsSQL}, ${projectedSQL}
    SELECT win,d.1 AS dim,if(empty(d.2),'未知',d.2) AS label,
      [${totals}] AS totals,
      ${entries}
      ${lossesExpr},
      [${gaps}] AS gaps,
      ${durationExpr}
    FROM projected ARRAY JOIN [('', ''),('source',entry.1),('channel',entry.2),('country',entry.3),('device',entry.4)] AS d
    GROUP BY win,dim,label ORDER BY ${entries ? 'arraySum(entries)' : 'totals[1]'} DESC,label ${complete ? '' : 'LIMIT 100 BY win,dim'}
    `,
    { ...params, funnelEndDate },
  )
  const metrics: FunnelAggregate['metrics'] = []
  const groups: FunnelAggregate['groups'] = []
  for (const { dim, label, ...row } of data) {
    if (dim) groups.push({ win: row.win, dim, label, counts: row.totals, entries: row.entries })
    else metrics.push(row)
  }
  return { metrics, groups }
}
