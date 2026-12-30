import { importRows } from './wide.mjs'
import { gzipSync } from 'node:zlib'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { query } from './clickhouse.mjs'
import { journeys, clients, journeyTiming } from './replay-scenes.mjs'

const host = 'demo.kognal.test'

// A self-contained preview so replaying a demo never requests third-party assets.
const landscape = encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 440">
  <defs><linearGradient id="sky" x2="0" y2="1">
    <stop stop-color="#8587ed"/><stop offset=".4" stop-color="#ffb9b0"/>
    <stop offset=".64" stop-color="#ffe2af"/><stop offset="1" stop-color="#8798e8"/>
  </linearGradient></defs>
  <path fill="url(#sky)" d="M0 0h640v440H0z"/>
  <circle cx="394" cy="144" r="58" fill="#fff3c3"/>
  <path fill="#cc96c1" d="M0 200L95 126l85 51 103-71 112 100 110-64 34 8 101-58v180H0z"/>
  <path fill="#907bcb" d="M0 115l118 72 60-4 140 58 114-26 95-48 44 3 69-48v147H0z"/>
  <path fill="#5453a7" d="M0 192l105 42 73 5 55 19 48 11H0zm640-9-132 56-121 30h253z"/>
  <path fill="#fff1ca" d="M348 275h99l-42 4 28 4h-78l38-6zm54 16 36 4h-76zm-33 12 50 4h-84z"/>
  <path fill="#35346d" d="M0 227l163 68 65 12H0zm640-5-77 47-114 27 191 8z"/>
  <path fill="#202556" d="M0 268l128 65 43 39 150 68H0zm640 0-108 66-49 43-132 63h289z"/>
  <g fill="#202556">${[12, 49, 73, 96, 120, 150, 486, 514, 553, 575, 601, 625].map((x, i) => `<path transform="translate(${x} ${370 - Math.abs(320 - x) / 4}) scale(${[1, 0.6, 0.85, 0.4][i % 4]})" d="M0-167L-18-90h8l-16 45h11l-19 67h68L15-45h11L10-90h8z"/>`).join('')}</g>
</svg>`)

function recording(page, start, width, height) {
  const phone = width < 600
  const touch = width <= 820
  const article = page.path.startsWith('/blog')
  let id = 1
  function el(tagName, style, ...children) {
    const childNodes = children.map((child) =>
      typeof child === 'string' ? { id: ++id, type: 3, textContent: child } : child,
    )
    return { id: ++id, type: 2, tagName, attributes: { style }, childNodes }
  }
  const box = (style, ...children) => el('div', style, ...children)
  function illustration(i) {
    if (page.path.startsWith('/docs')) {
      const response = i >= 3
      return box(
        'background:#171833;color:#b0c1fa;padding:30px 20px;font:15px/2 monospace;white-space:pre-wrap;height:100%;box-sizing:border-box',
        response
          ? 'HTTP 200 OK\n\n{\n  "size": 696320,\n  "width": 1920\n}'
          : 'POST  /v1/images\n\n{\n  "format": "webp",\n  "quality": 82\n}',
      )
    }
    if (page.path === '/pricing' || page.path === '/signup') {
      return box(
        'height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:15px;background:linear-gradient(145deg,#353173,#6550e8);color:white',
        box('font-weight:700;font-size:24px', '◈  Studio Pro'),
        box(
          'font-weight:600;font-size:32px',
          page.path === '/signup' ? '7 天免费试用' : i ? '¥349 / 年' : '¥39 / 月',
        ),
        box('color:#e0deff', '✓  批量压缩　 ✓  高清导出'),
        box('color:#e0deff', '✓  云端同步　 ✓  高级模板'),
      )
    }
    const poster = page.path.startsWith('/templates')
    const hue = page.hue ?? (poster && i ? 35 : 0)
    return box(
      'height:100%;position:relative;overflow:hidden',
      box(
        `height:100%;background:center/cover url("data:image/svg+xml,${landscape}");filter:hue-rotate(${hue}deg)`,
      ),
      box(
        'position:absolute;left:7%;bottom:10%;font:750 26px/1.2 system-ui;color:white;text-shadow:0 2px 7px #18144966',
        poster ? (i >= 2 && page.path === '/templates/social' ? '周末去看海' : '落日与山谷') : '',
      ),
    )
  }

  const header = box(
    'display:flex;align-items:center;justify-content:space-between;background:white;height:72px;padding:0 6%;box-shadow:0 1px 0 #e9e7f9;position:fixed;inset:0 0 auto;z-index:1',
    box('font-size:23px;font-weight:750;letter-spacing:-1px;color:#372c72', '◈  Kognal Studio'),
    box(
      'color:#696786;font-size:16px',
      phone ? '☰' : '图片工具　　 设计模板　　 价格　　 开发文档　　 登录',
    ),
  )
  const buttons = []
  const sections = page.frames.map(({ tag, title, info, action }, i) => {
    const button = el(
      'button',
      'width:100%;border:none;background:#5943ed;color:white;height:48px;border-radius:10px;font:600 17px system-ui',
      action,
    )
    buttons.push(button.id)
    const card = box(
      `display:flex;flex-direction:${phone ? 'column' : 'row'};gap:${phone ? 22 : 36}px;width:min(864px,92%);box-sizing:border-box;align-items:center;background:white;padding:${phone ? 18 : 28}px;border-radius:22px;box-shadow:0 20px 65px #30208015`,
      box(
        `width:${phone ? '100%' : '50%'};height:${phone ? 216 : 290}px;border-radius:14px;overflow:hidden`,
        illustration(i),
      ),
      box(
        'flex:1;min-width:0;align-self:stretch;display:flex;flex-direction:column;justify-content:center',
        box(
          `font-size:15px;font-weight:600;color:${tag === '无法上传' ? '#c63e35' : '#6045dc'}`,
          tag,
        ),
        box(
          `font-size:${phone ? 26 : 32}px;font-weight:700;letter-spacing:-.5px;line-height:1.3;margin:13px 0`,
          title,
        ),
        box(
          'color:#74748c;font-size:17px;line-height:1.6;min-height:60px;margin-bottom:20px',
          info,
        ),
        button,
      ),
    )
    return el(
      'section',
      i && !article ? 'display:none' : '',
      box(
        `height:${height}px;box-sizing:border-box;padding-top:72px;display:grid;place-items:center`,
        card,
      ),
    )
  })
  const body = el(
    'body',
    'margin:0;font:16px system-ui;color:#262341;background:linear-gradient(115deg,#f7f7fe,#ebeafe);overflow-x:hidden',
    header,
    ...sections,
  )
  const node = {
    id: 1,
    type: 0,
    childNodes: [
      { type: 1, id: ++id, name: 'html', publicId: '', systemId: '' },
      el('html', '', el('head', ''), body),
    ],
  }
  const events = [
    { timestamp: start, type: 4, data: { href: 'https://' + host + page.path, width, height } },
    { timestamp: start, type: 2, data: { node, initialOffset: { left: 0, top: 0 } } },
  ]
  // rrweb incremental sources: mutation (0), mouse move (1), pointer (2), scroll (3).
  const emit = (ms, data) => events.push({ timestamp: start + ms, type: 3, data })
  let x = width * 0.35,
    y = height * 0.48
  if (!touch) emit(80, { source: 1, positions: [{ id: body.id, x, y, timeOffset: 0 }] })
  for (const [i, { at, kind }] of page.frames.entries()) {
    if (!i) continue
    const ms = Math.round(at * 1000)
    const target = buttons[i - 1]
    if (article) {
      for (let j = 1; j <= 12; j++)
        emit(ms - 680 + 50 * j, {
          source: 3,
          id: 1,
          x: 0,
          y: Math.round(height * (i - 1 + j / 12)),
        })
      continue
    }
    if (kind !== 'auto') {
      const tx = Math.round(
        width / 2 + (phone ? 0 : Math.min(864, width * 0.92) / 4) + Math.sin(i * 5) * 45,
      )
      const ty = Math.round(height / 2 + (phone ? 233 : 130))
      if (!touch) {
        const positions = Array.from({ length: 18 }, (_, j) => {
          const p = (1 - Math.cos((Math.PI * j) / 17)) / 2
          return {
            x: Math.round(x + (tx - x) * p),
            y: Math.round(y + (ty - y) * p - 38 * Math.sin(p * Math.PI)),
            id: target,
            timeOffset: (j - 17) * 42,
          }
        })
        emit(ms - 290, { source: 1, positions })
        x = tx
        y = ty
      }
      const click = (offset, type) =>
        emit(ms - offset, { source: 2, type, id: target, x: tx, y: ty })
      if (touch) {
        click(225, 7)
        click(105, 9)
      } else click(140, 2)
    }
    emit(ms - 45, {
      source: 0,
      adds: [],
      removes: [],
      texts: [],
      attributes: [
        { id: sections[i - 1].id, attributes: { style: 'display:none' } },
        { id: sections[i].id, attributes: { style: '' } },
      ],
    })
  }
  events.push({
    timestamp: start + Math.round(page.duration * 1000),
    type: 5,
    data: { tag: 'end', payload: {} },
  })
  return events
}

const channels = {
  Google: '自然搜索',
  Bing: '自然搜索',
  ChatGPT: 'AI 推荐',
  Instagram: '社交',
  GitHub: '社交',
  Pinterest: '引荐',
  直接或未知: '直接或未知',
}

// The demo generator can also run against an existing, older demo site.
// Keep each recording and its analytics on the same clock, independent of random traffic.
export async function seedReplays(site) {
  const now = Date.now()
  const recent = await query(
    `SELECT 1 FROM pageviews WHERE site_id={site:UUID} AND host={host:String}
      AND event_ms>{since:Int64} AND JSONExtractBool(context,'demo_replay') LIMIT 1`,
    { site, host, since: now - 86400000 },
  )
  if (recent.length) return
  const root =
    process.env.REPLAY_DATA_DIR ||
    (process.env.NODE_ENV === 'production' ? '/var/lib/kognal/replays' : '.replays')
  const chunks = [],
    hits = []
  for (const [minutes, client, country, source, ...pages] of journeys) {
    const [device, browser, os, width, height] = clients[client]
    const { first_ms, local_date } = journeyTiming(
      now - Math.floor((minutes + Math.random()) * 60000),
      pages,
    )
    const visit_id = randomUUID(),
      visitor_key = randomUUID()
    const attributes = {
      device,
      browser,
      os,
      country,
      source,
      channel: channels[source],
      entry_path: pages[0].path,
      identity_type: '推定真人',
    }
    let visit_seq = 0,
      start = first_ms
    for (const scene of pages) {
      const frames = scene.frames.map(([at, tag, title, info, action, name = '', kind]) => ({
        at,
        tag,
        title,
        info,
        action,
        name,
        kind,
      }))
      const page = { ...scene, frames }
      const page_id = randomUUID()
      const base = { site_id: site, host, visit_id, local_date, page_id, path: page.path }
      const events = recording(page, start, width, height)
      const end = events.at(-1).timestamp
      const storage_key = [site, local_date, page_id, '0.json.gz'].join('/')
      const file = join(root, storage_key)
      const data = gzipSync(JSON.stringify(events))
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, data)
      chunks.push({
        ...base,
        seq: 0,
        event_ms: end,
        started_ms: start,
        ended_ms: end,
        viewport_width: width,
        viewport_height: height,
        event_count: events.length,
        bytes: data.length,
        has_full_snapshot: 1,
        storage_key,
      })
      for (const { at, name } of page.frames) {
        const event_ms = start + Math.round(at * 1000)
        hits.push({
          ...base,
          event_id: randomUUID(),
          visit_seq: ++visit_seq,
          visitor_key,
          anonymous_id: visitor_key,
          visit_count: 1,
          first_ms,
          attributes,
          event_ms,
          type: name ? 'event' : 'pageview',
          name,
          title: page.title,
          automatic: Number(['download', 'form', 'outbound'].includes(name)),
          props: JSON.stringify(name === 'image_exported' ? { format: 'jpg' } : {}),
          context: JSON.stringify({
            demo_replay: true,
            event_ms,
            viewport_width: width,
            viewport_height: height,
            environment: 'demo',
            sdk_version: '2.0.0',
          }),
          visible_ms: name ? null : end - start,
          scroll_pct: name ? null : page.path.startsWith('/blog') ? 100 : 0,
        })
      }
      start = end
    }
  }
  await importRows('analytics_events', hits)
  await importRows('replay_chunks', chunks)
}
