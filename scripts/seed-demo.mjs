import { seedReplays } from './seed-replays.mjs'
import { randomUUID } from 'node:crypto'
import { agents } from './kognal-bots.mjs'
import { sql } from './database.mjs'
import { readFile } from 'node:fs/promises'
import { importEvents } from './import-events.mjs'

const host = 'demo.kognal.test'
const timezone = 'Asia/Shanghai'
const sources = [
  [34, 'Google', 'www.google.com', 'organic', ''],
  [22, '直接或未知', '', '', ''],
  [12, 'ChatGPT', 'chatgpt.com', 'referral', ''],
  [8, 'GitHub', 'github.com', 'referral', 'open-source'],
  [6, 'Bing', 'www.bing.com', 'organic', ''],
  [5, 'newsletter', '', 'email', 'weekly-digest'],
  [4, 'X', 'x.com', 'social', 'launch'],
  [3, 'YouTube', 'www.youtube.com', 'video', 'tutorials'],
  [2, 'Perplexity', 'www.perplexity.ai', 'referral', ''],
  [2, 'Reddit', 'www.reddit.com', 'social', 'showcase'],
  [1, 'Claude', 'claude.ai', 'referral', ''],
  [1, 'Product Hunt', 'www.producthunt.com', 'referral', 'launch'],
]
const countries = [
  [26, 'US'],
  [15, 'CN'],
  [9, 'JP'],
  [8, 'GB'],
  [7, 'DE'],
  [6, 'IN'],
  [5, 'CA'],
  [4, 'FR'],
  [4, 'AU'],
  [3, 'BR'],
  [3, 'KR'],
  [2, 'SG'],
  [2, 'NL'],
  [2, 'ES'],
  [1, 'IT'],
  [1, 'TW'],
  [1, 'ZA'],
  [1, 'MX'],
]
const clients = [
  [27, '桌面端', 'Chrome', 'Windows'],
  [19, '手机', 'Safari', 'iOS'],
  [16, '桌面端', 'Chrome', 'macOS'],
  [12, '手机', 'Chrome', 'Android'],
  [8, '桌面端', 'Edge', 'Windows'],
  [5, '桌面端', 'Safari', 'macOS'],
  [4, '桌面端', 'Firefox', 'Linux'],
  [3, '平板', 'Safari', 'iPadOS'],
  [2, '桌面端', 'Arc', 'macOS'],
  [2, '手机', 'Samsung Internet', 'Android'],
  [1, '桌面端', 'Opera', 'Windows'],
  [1, '桌面端', 'Brave', 'macOS'],
]
const pages = [
  '/',
  '/tools',
  '/templates',
  '/tools/image-compressor',
  '/docs',
  '/tools/background-remover',
  '/blog',
  '/docs/quickstart',
  '/templates/social',
  '/blog/design-guide',
  '/changelog',
  '/gallery',
  '/docs/api',
  '/about',
]
const goals = [
  ['开始使用工具', 'event', 'tool_started'],
  ['导出图片', 'event', 'image_exported'],
  ['注册成功', 'event', 'signup_success'],
  ['查看快速入门', 'pageview', '/docs/quickstart'],
]

function pick(options) {
  let value = Math.random() * 100
  for (const option of options) {
    value -= option[0]
    if (value < 0) return option
  }
  throw new Error('Invalid distribution')
}

function page() {
  return pages[Math.floor(Math.random() ** 2.4 * pages.length)]
}

function generateDay(siteId, start, end, age) {
  const visits = []
  const events = []
  const date = new Date(start + 8 * 3600000).toISOString().slice(0, 10)
  const weekday = new Date(date).getUTCDay()
  const weekly = [0.72, 1.06, 1.12, 1.02, 1.08, 0.96, 0.78][weekday]
  const launch = Math.exp(-(((age - 10) / 1.8) ** 2)) * 300
  const traffic =
    (820 - age * 4 + launch) * weekly * (0.9 + Math.random() * 0.2)
  const count = Math.round((traffic * (end - start)) / 86400000)

  for (let i = 0; i < count; i++) {
    const visitor = randomUUID()
    const [, country] = pick(countries)
    const [, device, browser, os] = pick(clients)
    const live = age === 0 && i < 16
    const first = live
      ? Math.max(start, end - Math.random() * 120000)
      : start + Math.random() * (end - start)
    const arrivals = [first]
    if (first + 7200000 < end && Math.random() < 0.17)
      arrivals.push(first + 7200000)

    for (const arrival of arrivals) {
      const id = randomUUID()
      const [, source, referrer, medium, campaign] = pick(sources)
      const steps = [{ type: 'pageview', path: page(), name: null }]
      if (Math.random() > 0.39) {
        const extra = 1 + Math.floor(Math.random() * 5)
        for (let j = 0; j < extra; j++) {
          let path = page()
          if (path === steps.at(-1).path) path = path === '/' ? '/tools' : '/'
          steps.push({ type: 'pageview', path, name: null })
        }
        if (Math.random() < 0.48) {
          const path = '/tools/image-compressor'
          if (steps.at(-1).path !== path)
            steps.push({ type: 'pageview', path, name: null })
          steps.push({ type: 'event', path, name: 'tool_started' })
          if (Math.random() < 0.54)
            steps.push({ type: 'event', path, name: 'image_exported' })
        }
        if (Math.random() < (source === 'ChatGPT' ? 0.21 : 0.085)) {
          steps.push({ type: 'pageview', path: '/signup', name: null })
          steps.push({ type: 'event', path: '/signup', name: 'signup_success' })
        }
      }
      let time = arrival
      for (const [index, step] of steps.entries()) {
        if (index)
          time = Math.min(end - 1, time + 5000 + Math.random() * 100000)
        events.push({
          site_id: siteId,
          event_id: randomUUID(),
          visit_id: id,
          visit_seq: index + 1,
          received_at: new Date(time),
          ...step,
          bot_category: null,
        })
      }
      visits.push({
        id,
        site_id: siteId,
        local_date: date,
        visitor_key: visitor,
        started_at: new Date(arrival),
        last_at: new Date(time),
        source,
        referrer_host: referrer,
        utm_source: campaign ? source : '',
        utm_medium: medium,
        campaign,
        country,
        device,
        browser,
        os,
        entry_path: steps[0].path,
        exit_path: steps.at(-1).path,
        pageviews: steps.filter((step) => step.type === 'pageview').length,
        event_count: steps.length,
      })
    }
  }
  for (let i = 0; i < count * 0.045; i++) {
    events.push({
      site_id: siteId,
      event_id: randomUUID(),
      visit_id: null,
      visit_seq: null,
      received_at: new Date(start + Math.random() * (end - start)),
      type: 'pageview',
      path: null,
      name: null,
      bot_category: 'known',
    })
  }
  return { visits, events }
}

async function addBehaviorDemo(tx, siteId) {
  const result = await tx`UPDATE visits SET
   referrer_url=CASE WHEN referrer_host='' THEN '' ELSE 'https://'||referrer_host||CASE WHEN source='GitHub' THEN '/explore' ELSE '' END END,
   first_source=CASE WHEN hashtext(id::text)%4=0 THEN 'Google' ELSE source END,
   first_medium=coalesce(nullif(utm_medium,''),'无'),first_campaign=coalesce(nullif(campaign,''),'无'),
   browser_version=browser||' '||CASE browser WHEN 'Safari' THEN '18' WHEN 'Firefox' THEN '130' ELSE '131' END,
   os_version=os||' '||CASE os WHEN 'Windows' THEN '11' WHEN 'Android' THEN '14' ELSE '18' END,
   resolution=CASE device WHEN '手机' THEN '390 × 844' WHEN '桌面端' THEN '1440 × 900' ELSE '820 × 1180' END,
   screen_size=CASE device WHEN '手机' THEN '小屏 (<768)' WHEN '桌面端' THEN '大屏 (1280–1919)' ELSE '中屏 (768–1279)' END,
   language=CASE country WHEN 'CN' THEN 'zh-CN' WHEN 'JP' THEN 'ja-JP' ELSE 'en-US' END
 WHERE site_id=${siteId} AND length(visitor_key)=36 AND browser_version=''`
  if (!result.count) return
  await tx`UPDATE visits SET region=country||' · '||r.state,city=country||' · '||r.state||' · '||r.name
 FROM (VALUES ('US','California','San Francisco'),('CN','浙江','杭州'),('JP','东京','新宿'),('DE','Berlin','Berlin'),('CA','Ontario','Toronto'),('GB','England','London'),('IN','Maharashtra','Mumbai')) r(code,state,name)
 WHERE site_id=${siteId} AND length(visitor_key)=36 AND country=r.code`
  await tx`UPDATE events e SET host=${host},
   title=CASE WHEN type='pageview' THEN CASE WHEN path='/' THEN 'Kognal · 首页' ELSE 'Kognal · '||initcap(replace(trim('/' from path),'-',' ')) END ELSE '' END,
   page_id=CASE WHEN type='pageview' THEN event_id END,
   visible_ms=CASE WHEN type='pageview' THEN (random()*160000)::int END,
   scroll_pct=CASE WHEN type='pageview' THEN (random()*100)::int END,
   status=CASE WHEN type='pageview' AND path='/templates/social' AND hashtext(event_id::text)%5=0 THEN 404 END,
   props=CASE WHEN name='signup_success' THEN jsonb_build_object('plan',CASE WHEN hashtext(visit_id::text)%3=0 THEN 'pro' ELSE 'free' END)
    WHEN name='image_exported' THEN jsonb_build_object('format',CASE WHEN hashtext(visit_id::text)%2=0 THEN 'webp' ELSE 'png' END) ELSE '{}'::jsonb END
   FROM visits v WHERE v.id=e.visit_id AND e.site_id=${siteId} AND length(v.visitor_key)=36 AND e.host=''`
  await tx`UPDATE sites SET options=${tx.json({ analytics: { keys: ['plan', 'format'], first: true, retention:true }, replay: {enabled:true} })} WHERE id=${siteId} AND options='{}'`
  await tx`INSERT INTO funnels(site_id,label,steps) VALUES(${siteId},'图片工具使用与导出',${tx.json(
    [
      { kind: 'pageview', value: '/tools/image-compressor', props: {} },
      { kind: 'event', value: 'tool_started', props: {} },
      { kind: 'event', value: 'image_exported', props: {} },
    ],
  )})`
  await tx`INSERT INTO segments(site_id,label,conditions) VALUES(${siteId},'Google 与 AI 推荐',${tx.json({ source: { op: 'is', values: ['Google', 'ChatGPT', 'Claude', 'Perplexity'] } })})`
}

// Assign simulated returning visitors to earlier demo cohorts.
async function addRetentionDemo(tx, siteId) {
  await tx`UPDATE sites SET options=jsonb_set(options,'{analytics,retention}','true')
    WHERE id=${siteId} AND NOT (options->'analytics' ? 'retention') AND EXISTS(
      SELECT FROM visits WHERE site_id=${siteId} AND length(visitor_key)=36)`
  const [existing] = await tx`SELECT 1 FROM retention_days WHERE site_id=${siteId} LIMIT 1`
  if (!existing) await tx`WITH daily AS (
    SELECT DISTINCT ON (local_date,visitor_key) local_date,visitor_key,id,started_at
    FROM visits WHERE site_id=${siteId} AND length(visitor_key)=36
    ORDER BY local_date,visitor_key,started_at
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY local_date ORDER BY visitor_key) AS idx,
      count(*) OVER (PARTITION BY local_date) AS n
    FROM daily
  ), samples AS (
    SELECT *, CASE WHEN idx <= n * 0.56 THEN 0
      WHEN idx <= n * 0.67 THEN 1 WHEN idx <= n * 0.73 THEN 2
      WHEN idx <= n * 0.78 THEN 3 WHEN idx <= n * 0.83 THEN 7
      WHEN idx <= n * 0.86 THEN 14 WHEN idx <= n * 0.88 THEN 21
      WHEN idx <= n * 0.90 THEN 28 ELSE 4+(idx%25)::int END AS age
    FROM ranked
  ), cohorts AS (
    SELECT local_date, array_agg(visitor_key ORDER BY idx) AS ids
    FROM samples WHERE age=0 GROUP BY local_date
  )
  INSERT INTO retention_days(site_id,browser_key,local_date,visit_id,seen_at)
  SELECT ${siteId},coalesce(c.ids[1+abs(hashtext(s.visitor_key)::bigint)%cardinality(c.ids)],s.visitor_key),
    s.local_date,s.id,s.started_at
  FROM samples s LEFT JOIN cohorts c ON c.local_date=s.local_date-s.age AND s.age>0
  ON CONFLICT DO NOTHING`
  await tx`WITH mapping AS (
    SELECT r.local_date,v.visitor_key,r.browser_key FROM retention_days r JOIN visits v ON v.id=r.visit_id
    WHERE r.site_id=${siteId} AND length(v.visitor_key)=36 AND v.visitor_key<>r.browser_key
  )
  UPDATE visits v SET visitor_key=m.browser_key FROM mapping m
    WHERE v.site_id=${siteId} AND v.local_date=m.local_date AND v.visitor_key=m.visitor_key`
  await tx`INSERT INTO retention_days(site_id,browser_key,local_date,visit_id,seen_at)
    SELECT DISTINCT ON (local_date,visitor_key) site_id,visitor_key,local_date,id,started_at
    FROM visits WHERE site_id=${siteId} AND length(visitor_key)=36 ORDER BY local_date,visitor_key,started_at
    ON CONFLICT DO NOTHING`
}

async function addIdentityDemo(tx, siteId) {
  // Demo IDs are UUIDs. Real visitor keys are HMACs and must never be backfilled.
  const changed = await tx`WITH ranked AS (
    SELECT id, visitor_key, min(started_at) OVER (PARTITION BY visitor_key) AS first_seen,
      row_number() OVER (PARTITION BY visitor_key ORDER BY started_at, id) AS ordinal
    FROM visits WHERE site_id=${siteId} AND length(visitor_key)=36
  )
  UPDATE visits v SET anonymous_id=r.visitor_key::uuid,visit_count=r.ordinal,
    first_seen_at=r.first_seen,
    user_id=CASE WHEN hashtext(r.visitor_key)%3=0 THEN 'demo_'||left(r.visitor_key,8) END
  FROM ranked r WHERE v.id=r.id AND v.anonymous_id IS NULL`
  if (!changed.count) return
  await tx`WITH pages AS (
    SELECT visit_id,visit_seq,path,title,event_id AS page_id,
      lag(path) OVER (PARTITION BY visit_id ORDER BY visit_seq) AS previous,
      lead(visit_seq) OVER (PARTITION BY visit_id ORDER BY visit_seq) AS next
    FROM events WHERE site_id=${siteId} AND type='pageview' AND visit_id IS NOT NULL
  ), samples AS (
    SELECT e.event_id,p.page_id,p.title,p.previous,v.user_id,v.device,v.country,v.resolution,
      CASE WHEN hashtext(v.visitor_key)%2=0 AND v.user_id IS NOT NULL THEN 'pro' ELSE 'free' END AS plan
    FROM events e JOIN visits v ON e.visit_id=v.id JOIN pages p ON e.visit_id=p.visit_id
      AND e.visit_seq>=p.visit_seq AND (p.next IS NULL OR e.visit_seq<p.next)
    WHERE e.site_id=${siteId} AND length(v.visitor_key)=36 AND e.context='{}'
  )
  UPDATE events e SET title=s.title,page_id=s.page_id,
    context=jsonb_strip_nulls(jsonb_build_object(
      'user_id',s.user_id,'event_ms',floor(extract(epoch FROM e.received_at)*1000)::bigint,'previous_path',s.previous,
      'timezone',CASE s.country WHEN 'US' THEN 'America/Los_Angeles' WHEN 'CN' THEN 'Asia/Shanghai'
        WHEN 'JP' THEN 'Asia/Tokyo' ELSE 'UTC' END,
      'viewport_width',CASE WHEN s.device='手机' THEN 390 ELSE 1280 END,
      'viewport_height',CASE WHEN s.device='手机' THEN 844 ELSE 760 END,
      'sdk_version','2.0.0','app_version',CASE WHEN hashtext(e.visit_id::text)%5=0 THEN '2.3.0' ELSE '2.4.0' END,
      'environment','production')),
    common_props=jsonb_build_object('plan',s.plan), props=jsonb_build_object('plan',s.plan)||e.props
    FROM samples s WHERE e.site_id=${siteId} AND e.event_id=s.event_id`
}


async function addTrafficDemo(tx, siteId) {
  await addRetentionDemo(tx, siteId)
  await addBehaviorDemo(tx, siteId)
  await addIdentityDemo(tx, siteId)
  // Only enrich generated demo visits (UUIDs). The tracker uses HMAC visitor keys.
  await tx`WITH samples AS (
    SELECT id,abs(hashtext(id::text)::bigint) % 100 AS n
    FROM visits WHERE site_id=${siteId} AND length(visitor_key)=36 AND identity_type='未知'
  )
  UPDATE visits v SET
    identity_type=CASE WHEN n<3 THEN '可疑' WHEN n=3 THEN '未知' ELSE '推定真人' END,
    quality_reason=CASE WHEN n<3 THEN '浏览器自动化标记' END,
    utm_source=CASE WHEN n BETWEEN 4 AND 12 AND source='Google' THEN 'google' ELSE utm_source END,
    utm_medium=CASE WHEN n BETWEEN 4 AND 12 AND source='Google' THEN 'cpc' ELSE utm_medium END,
    utm_term=CASE WHEN n BETWEEN 4 AND 12 AND source='Google' THEN 'image tools' ELSE utm_term END,
    utm_content=CASE WHEN n BETWEEN 4 AND 12 AND source='Google' THEN 'search-banner' ELSE utm_content END
    FROM samples WHERE v.id=samples.id`
  await tx`UPDATE events SET bot_category=CASE WHEN visit_seq IS NULL AND hashtext(event_id::text)%3=0 THEN 'Googlebot'
    WHEN hashtext(event_id::text)%5=0 THEN 'GPTBot' ELSE 'known' END
    WHERE site_id=${siteId} AND bot_category='known'`
  const [existing] =
    await tx`SELECT 1 FROM ai_requests WHERE site_id=${siteId} LIMIT 1`
  if (existing) return
  const now = Date.now()
  for (let day = 0; day < 60; day++) {
    const requests = Array.from(
      { length: Math.floor(80 + Math.random() * 180) },
      () => {
        const agent = agents[Math.floor(Math.random() ** 1.4 * agents.length)]
        return {
          site_id: siteId,
          request_id: randomUUID(),
          host,
          requested_at: new Date(now - (day + Math.random()) * 86400000),
          path: page(),
          status: Math.random() < 0.96 ? 200 : 404,
          agent: agent.name,
          platform: agent.platform,
          purpose: agent.purpose,
          verification:
            !agent.url || Math.random() < 0.1
              ? 'declared'
              : Math.random() < 0.05
                ? 'mismatch'
                : 'verified',
        }
      },
    )
    await tx`INSERT INTO ai_requests ${tx(requests)}`
  }
  await tx`UPDATE sites SET bot_connected_at=now() WHERE id=${siteId}`
}

try {
  const siteId = await sql.begin(async (tx) => {
    const [site] =
      await tx`INSERT INTO sites(host,timezone) VALUES(${host},${timezone})
      ON CONFLICT(host) DO NOTHING RETURNING id`
    if (!site) {
      const [existing] = await tx`SELECT id FROM sites WHERE host=${host}`
      return existing.id
    }
    const schema = await readFile(new URL('../db/demo.sql', import.meta.url), 'utf8')
    await tx.unsafe(schema).simple()
    for (const [label, kind, value] of goals) {
      await tx`INSERT INTO goals(site_id,label,kind,value) VALUES(${site.id},${label},${kind},${value})`
    }
    const now = Date.now()
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
    }).format(now)
    const midnight = Date.parse(today + 'T00:00:00+08:00')
    for (let age = 89; age >= 0; age--) {
      const start = midnight - age * 86400000
      const { visits, events } = generateDay(
        site.id,
        start,
        Math.min(now, start + 86400000),
        age,
      )
      if (visits.length) await tx`INSERT INTO visits ${tx(visits)}`
      for (let i = 0; i < events.length; i += 1000) {
        await tx`INSERT INTO events ${tx(events.slice(i, i + 1000))}`
      }
    }
    await tx`CREATE INDEX ON events(visit_id, visit_seq)`
    await tx`ANALYZE visits`
    await tx`ANALYZE events`
    await addTrafficDemo(tx, site.id)
    await importEvents(tx, site.id)
    return site.id
  })
  await seedReplays(siteId)
  console.log(host, '/sites/' + siteId + '/analytics')
} finally {
  await sql.end()
}
