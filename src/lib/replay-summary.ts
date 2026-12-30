export type ReplayInteraction =
  | {
      at: number
      kind: 'click' | 'dblclick' | 'contextmenu' | 'touch'
      target: string
      x?: number
      y?: number
    }
  | {
      at: number
      kind: 'rage_click'
      target: string
      count: number
      durationMs: number
    }
  | {
      at: number
      kind: 'input'
      target: string
      masked: boolean
    }
  | {
      at: number
      kind: 'scroll'
      target: string
      x: number
      y: number
    }
  | {
      at: number
      kind: 'resize'
      width: number
      height: number
    }

type NodeMeta = {
  tag: string
  id: string
  cls: string
  role: string
  ariaLabel: string
  name: string
  inputType: string
  href: string
  text: string
  parentId?: number
}

const RRWEB_FULL_SNAPSHOT = 2
const RRWEB_INCREMENTAL = 3
const SOURCE_MUTATION = 0
const SOURCE_MOUSE_INTERACTION = 2
const SOURCE_SCROLL = 3
const SOURCE_VIEWPORT_RESIZE = 4
const SOURCE_INPUT = 5

const INTERACTION_KINDS: Record<number, 'click' | 'dblclick' | 'contextmenu' | 'touch'> = {
  2: 'click',
  3: 'contextmenu',
  4: 'dblclick',
  7: 'touch',
}

function cleanText(raw: unknown, max = 60): string {
  if (typeof raw !== 'string') return ''
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (!collapsed) return ''
  return collapsed.length > max ? collapsed.slice(0, max - 1) + '…' : collapsed
}

function indexTree(
  node: unknown,
  nodes: Map<number, NodeMeta>,
  textParents: Map<number, NodeMeta>,
  parentId?: number,
) {
  if (!node || typeof node !== 'object') return
  const n = node as Record<string, unknown>
  const id = typeof n.id === 'number' ? n.id : undefined
  if (n.type === 3 && typeof n.textContent === 'string' && parentId !== undefined) {
    const parent = nodes.get(parentId)
    if (parent && id !== undefined) textParents.set(id, parent)
    if (parent && !parent.text) {
      const text = cleanText(n.textContent)
      if (text) parent.text = text
    }
  }
  if (n.type === 2 && id !== undefined) {
    const attrs =
      n.attributes && typeof n.attributes === 'object'
        ? (n.attributes as Record<string, unknown>)
        : {}
    const tag = typeof n.tagName === 'string' ? n.tagName.toLowerCase() : 'el'
    const rawCls = typeof attrs.class === 'string' ? attrs.class.trim() : ''
    const cls = rawCls
      .split(/\s+/)
      .filter((c) => c && c.length <= 32 && !/^(w-|h-|p[xytrbl]?-|m[xytrbl]?-|text-|bg-|flex|grid|items-|justify-|gap-|rounded|border)/.test(c))
      .slice(0, 2)
      .join('.')
    nodes.set(id, {
      tag,
      id: typeof attrs.id === 'string' ? cleanText(attrs.id, 40) : '',
      cls,
      role: typeof attrs.role === 'string' ? cleanText(attrs.role, 24) : '',
      ariaLabel:
        typeof attrs['aria-label'] === 'string'
          ? cleanText(attrs['aria-label'], 48)
          : typeof attrs.title === 'string'
            ? cleanText(attrs.title, 48)
            : '',
      name: typeof attrs.name === 'string' ? cleanText(attrs.name, 40) : '',
      inputType: typeof attrs.type === 'string' ? cleanText(attrs.type, 24) : '',
      href: typeof attrs.href === 'string' ? cleanText(attrs.href, 60) : '',
      text: '',
      parentId,
    })
  }
  if (Array.isArray(n.childNodes)) {
    const nextParent = n.type === 2 && id !== undefined ? id : parentId
    for (const child of n.childNodes) indexTree(child, nodes, textParents, nextParent)
  }
}

function describeNode(id: unknown, nodes: Map<number, NodeMeta>): string {
  if (typeof id !== 'number') return 'unknown'
  let cur = nodes.get(id)
  if (!cur) return `node#${id}`
  // Walk up to an interactive ancestor if user clicked an inner span/svg/path.
  let target = cur
  const interactive = new Set(['a', 'button', 'input', 'select', 'textarea', 'label'])
  let hops = 0
  while (
    cur &&
    hops < 4 &&
    !interactive.has(cur.tag) &&
    !cur.role &&
    !cur.id
  ) {
    if (cur.parentId === undefined) break
    const parent = nodes.get(cur.parentId)
    if (!parent) break
    cur = parent
    hops++
    if (interactive.has(cur.tag) || cur.role || cur.id) {
      target = cur
      break
    }
  }
  let desc = target.tag
  if (target.id) desc += `#${target.id}`
  else if (target.cls) desc += `.${target.cls}`
  if (target.name) desc += `[name="${target.name}"]`
  else if (target.inputType && target.tag === 'input')
    desc += `[type="${target.inputType}"]`
  else if (target.href && target.tag === 'a') desc += `[href="${target.href}"]`
  else if (target.role) desc += `[role="${target.role}"]`
  const label = target.ariaLabel || target.text
  if (label && target.tag !== 'input' && target.tag !== 'textarea')
    desc += ` "${label}"`
  return desc
}

export function summarizeReplayEvents(
  events: unknown[],
  options: { maxItems?: number } = {},
): { interactions: ReplayInteraction[]; truncated: boolean } {
  const maxItems = options.maxItems ?? 80
  const nodes = new Map<number, NodeMeta>()
  const textParents = new Map<number, NodeMeta>()
  const raw: ReplayInteraction[] = []
  let lastScroll: { at: number; target: string; x: number; y: number } | undefined
  let lastInput: { at: number; target: string } | undefined

  for (const item of events) {
    if (!item || typeof item !== 'object') continue
    const ev = item as Record<string, unknown>
    const at = typeof ev.timestamp === 'number' ? ev.timestamp : 0
    if (!at) continue
    const data =
      ev.data && typeof ev.data === 'object'
        ? (ev.data as Record<string, unknown>)
        : undefined
    if (!data) continue

    if (ev.type === RRWEB_FULL_SNAPSHOT) {
      nodes.clear()
      textParents.clear()
      indexTree(data.node, nodes, textParents)
      continue
    }
    if (ev.type !== RRWEB_INCREMENTAL) continue
    const source = data.source
    if (source === SOURCE_MUTATION) {
      if (Array.isArray(data.adds)) {
        for (const add of data.adds) {
          if (add && typeof add === 'object') {
            const a = add as Record<string, unknown>
            indexTree(
              a.node,
              nodes,
              textParents,
              typeof a.parentId === 'number' ? a.parentId : undefined,
            )
          }
        }
      }
      if (Array.isArray(data.texts)) {
        for (const t of data.texts) {
          if (t && typeof t === 'object') {
            const rec = t as Record<string, unknown>
            const meta =
              typeof rec.id === 'number' ? textParents.get(rec.id) : undefined
            if (meta && typeof rec.value === 'string') {
              meta.text = cleanText(rec.value)
            }
          }
        }
      }
      continue
    }
    if (source === SOURCE_MOUSE_INTERACTION) {
      const kind =
        typeof data.type === 'number' ? INTERACTION_KINDS[data.type] : undefined
      if (!kind) continue
      const target = describeNode(data.id, nodes)
      raw.push({
        at,
        kind,
        target,
        ...(typeof data.x === 'number' ? { x: Math.round(data.x) } : {}),
        ...(typeof data.y === 'number' ? { y: Math.round(data.y) } : {}),
      })
      continue
    }
    if (source === SOURCE_INPUT) {
      const target = describeNode(data.id, nodes)
      const val = typeof data.text === 'string' ? data.text : ''
      const masked = !val || /^\*+$/.test(val)
      if (lastInput && lastInput.target === target && at - lastInput.at < 3000) {
        lastInput.at = at
        continue
      }
      lastInput = { at, target }
      raw.push({ at, kind: 'input', target, masked })
      continue
    }
    if (source === SOURCE_SCROLL) {
      const x = typeof data.x === 'number' ? Math.round(data.x) : 0
      const y = typeof data.y === 'number' ? Math.round(data.y) : 0
      const target =
        typeof data.id === 'number' && nodes.has(data.id)
          ? describeNode(data.id, nodes)
          : 'document'
      const moved =
        !lastScroll ||
        lastScroll.target !== target ||
        Math.abs(y - lastScroll.y) >= 200 ||
        Math.abs(x - lastScroll.x) >= 200 ||
        at - lastScroll.at >= 2000
      if (!moved) continue
      lastScroll = { at, target, x, y }
      raw.push({ at, kind: 'scroll', target, x, y })
      continue
    }
    if (source === SOURCE_VIEWPORT_RESIZE) {
      const width = typeof data.width === 'number' ? Math.round(data.width) : 0
      const height =
        typeof data.height === 'number' ? Math.round(data.height) : 0
      if (width > 0 && height > 0)
        raw.push({ at, kind: 'resize', width, height })
    }
  }

  // Collapse bursts of 3+ clicks on the same target within 1.5s into rage_click.
  const collapsed: ReplayInteraction[] = []
  let i = 0
  while (i < raw.length) {
    const cur = raw[i]
    if (cur.kind === 'click') {
      let j = i + 1
      let lastAt = cur.at
      while (j < raw.length) {
        const next = raw[j]
        if (
          next.kind === 'click' &&
          next.target === cur.target &&
          next.at - cur.at <= 1500
        ) {
          lastAt = next.at
          j++
        } else break
      }
      const count = j - i
      if (count >= 3) {
        collapsed.push({
          at: cur.at,
          kind: 'rage_click',
          target: cur.target,
          count,
          durationMs: lastAt - cur.at,
        })
        i = j
        continue
      }
    }
    collapsed.push(cur)
    i++
  }

  const truncated = collapsed.length > maxItems
  return {
    interactions: truncated ? collapsed.slice(0, maxItems) : collapsed,
    truncated,
  }
}

export type TimelineEntry = {
  at: number
  offsetMs: number
  type:
    | 'pageview'
    | 'event'
    | 'error'
    | 'vitals'
    | 'interaction'
    | 'rage_click'
  pageId: string
  path?: string
  title?: string
  status?: number | null
  name?: string
  automatic?: boolean
  props?: Record<string, unknown>
  issueKey?: string
  kind?: string
  message?: string
  script?: string
  line?: number
  col?: number
  stack?: string
  vitals?: Record<string, number>
  target?: string
  count?: number
  durationMs?: number
  x?: number
  y?: number
  width?: number
  height?: number
  masked?: boolean
}

export function formatOffset(ms: number) {
  const sec = Math.max(0, ms) / 1000
  return `+${sec.toFixed(1)}s`
}

export function formatTimelineLine(entry: TimelineEntry): string {
  const prefix = formatOffset(entry.offsetMs)
  switch (entry.type) {
    case 'pageview': {
      const status = entry.status ? ` (${entry.status})` : ''
      const title = entry.title ? ` "${cleanText(entry.title, 48)}"` : ''
      return `${prefix} pageview ${entry.path ?? '/'}${status}${title}`
    }
    case 'event': {
      const keys = entry.props ? Object.keys(entry.props) : []
      const propsText = keys.length
        ? ' ' + JSON.stringify(entry.props)
        : ''
      return `${prefix} event ${entry.name}${propsText}`
    }
    case 'error': {
      const loc = entry.script
        ? ` @ ${entry.script}:${entry.line ?? 0}:${entry.col ?? 0}`
        : ''
      const key = entry.issueKey ? ` [issue:${entry.issueKey}]` : ''
      return `${prefix} ${entry.kind ?? 'error'} ${cleanText(entry.message, 120)}${loc}${key}`
    }
    case 'vitals': {
      const parts = Object.entries(entry.vitals ?? {}).map(
        ([k, v]) => `${k}=${k === 'CLS' ? v.toFixed(3) : Math.round(v)}`,
      )
      return `${prefix} vitals ${parts.join(' ')}`
    }
    case 'rage_click':
      return `${prefix} rage_click x${entry.count} on ${entry.target} (${entry.durationMs}ms)`
    case 'interaction': {
      if (entry.kind === 'scroll')
        return `${prefix} scroll ${entry.target} (${entry.x},${entry.y})`
      if (entry.kind === 'resize')
        return `${prefix} resize ${entry.width}x${entry.height}`
      if (entry.kind === 'input')
        return `${prefix} input ${entry.target}`
      return `${prefix} ${entry.kind ?? 'click'} ${entry.target}`
    }
  }
}
