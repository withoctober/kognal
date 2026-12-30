import { importRows } from './wide.mjs'


// A one-time import into an empty target. MergeTree doesn't deduplicate retries.
export async function importEvents(tx, siteId) {
  const events = tx`SELECT e.site_id,e.event_id,floor(extract(epoch FROM e.received_at)*1000)::bigint AS event_ms,
    coalesce(v.local_date,e.received_at::date)::text AS local_date,coalesce(e.visit_id::text,'') AS visit_id,
    coalesce(visit_seq,0) AS visit_seq,coalesce(visitor_key,'') AS visitor_key,
    coalesce(anonymous_id::text,'') AS anonymous_id,coalesce(user_id,'') AS user_id,
    coalesce(floor(extract(epoch FROM first_seen_at)*1000)::bigint,0) AS first_ms,coalesce(visit_count,0) AS visit_count,
    (r.visit_id IS NOT NULL)::int AS retain,type,coalesce(path,'') AS path,coalesce(name,'') AS name,
    host,title,props::text,common_props::text,context::text,coalesce(page_id::text,'') AS page_id,
    automatic::int,coalesce(bot_category,'') AS bot_category,coalesce(quality_reason,'') AS quality_reason,
    coalesce(jsonb_strip_nulls(to_jsonb(v) - ARRAY['id','site_id','local_date','visitor_key','started_at','last_at',
    'anonymous_id','user_id','visit_count','first_seen_at','quality_reason','pageviews','event_count','exit_path']),'{}') AS attributes,
    visible_ms,scroll_pct,status,0 AS revision
    FROM events e LEFT JOIN visits v ON v.id=e.visit_id
    LEFT JOIN retention_days r ON r.visit_id=e.visit_id AND r.site_id=e.site_id
    WHERE e.site_id=${siteId}`
  for await (const rows of events.cursor(5000))
    await importRows('analytics_events', rows)
  const requests = tx`SELECT site_id,request_id AS event_id,floor(extract(epoch FROM requested_at)*1000)::bigint AS event_ms,
    host,path,status,agent,platform,purpose,verification FROM ai_requests WHERE site_id=${siteId}`
  for await (const rows of requests.cursor(5000))
    await importRows('analytics_requests', rows)
}
