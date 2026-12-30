export const REPLAY_SANDBOX_CSP =
  "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:;"

export const BLOCKED_NODE_STYLE_RULES = [
  '[data-kognal-blocked="true"] { box-sizing: border-box !important; border: 1px dashed rgba(128, 128, 128, 0.45) !important; border-radius: 6px !important; background: repeating-linear-gradient(-45deg, rgba(128, 128, 128, 0.06), rgba(128, 128, 128, 0.06) 8px, rgba(128, 128, 128, 0.13) 8px, rgba(128, 128, 128, 0.13) 16px) !important; }',
  '[data-kognal-blocked-label]::after { content: attr(data-kognal-blocked-label) !important; display: flex !important; align-items: center !important; justify-content: center !important; flex: 1 1 100% !important; grid-column: 1 / -1 !important; grid-row: 1 / -1 !important; position: static !important; inset: auto !important; transform: none !important; width: 100% !important; height: 100% !important; padding: 8px !important; box-sizing: border-box !important; color: rgba(113, 113, 122, 0.95) !important; font: 500 13px/1.4 system-ui, -apple-system, sans-serif !important; text-align: center !important; opacity: 1 !important; visibility: visible !important; pointer-events: none !important; }',
]

// Use an unused class name so rrweb's default `.rr-block { background: currentColor }`
// does not paint solid black blocks over our styled placeholders.
export const REPLAY_UNUSED_BLOCK_CLASS = '__kognal_blocked_unused__'

export const RRWEB_EVENT_FULL_SNAPSHOT = 2
const RRWEB_EVENT_INCREMENTAL = 3
const RRWEB_INCREMENTAL_MUTATION = 0
const RRWEB_NODE_ELEMENT = 2
const SYNTHETIC_NODE_ID_START = -1000
const MIN_LABEL_WIDTH = 120
const MIN_LABEL_HEIGHT = 44

type SnapshotNode = {
  type?: number
  id?: number
  tagName?: string
  isSVG?: boolean
  attributes?: Record<string, unknown>
  childNodes?: SnapshotNode[]
}

function isSyntheticNodeId(id: unknown): boolean {
  return typeof id === 'number' && id <= SYNTHETIC_NODE_ID_START
}

function parseSize(value: unknown) {
  if (typeof value !== 'string') return 0
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : 0
}

function stripReservedAttributes(attrs: Record<string, unknown>) {
  for (const key of Object.keys(attrs)) {
    const lower = key.toLowerCase()
    if (
      lower === 'data-kognal-blocked' ||
      lower === 'data-kognal-blocked-label' ||
      lower === 'referrerpolicy'
    ) {
      delete attrs[key]
    }
  }
}

function neutralizeRecordedHeadControl(node: SnapshotNode) {
  const attrs = node.attributes
  if (!attrs) return
  const tag = node.tagName?.toLowerCase()
  if (tag === 'meta') {
    const httpEquiv = String(attrs['http-equiv'] ?? '').toLowerCase()
    const name = String(attrs.name ?? '').toLowerCase()
    if (
      httpEquiv === 'content-security-policy' ||
      httpEquiv === 'refresh' ||
      name === 'referrer'
    ) {
      delete attrs['http-equiv']
      delete attrs.name
      delete attrs.content
      delete attrs['csp-content']
    }
  } else if (tag === 'base') {
    delete attrs.href
  }
}

function annotateBlockedElement(node: SnapshotNode, blockedLabel: string) {
  const attrs = node.attributes
  if (!attrs) return
  const isBlocked =
    typeof attrs.rr_width === 'string' &&
    typeof attrs.rr_height === 'string' &&
    (!node.childNodes || node.childNodes.length === 0)
  if (!isBlocked) return

  const w = parseSize(attrs.rr_width)
  const h = parseSize(attrs.rr_height)
  if (w <= 0 || h <= 0) return

  attrs['data-kognal-blocked'] = 'true'
  if (
    blockedLabel &&
    !node.isSVG &&
    w >= MIN_LABEL_WIDTH &&
    h >= MIN_LABEL_HEIGHT
  ) {
    attrs['data-kognal-blocked-label'] = blockedLabel
  }
}

export function prepareReplayNode(
  root: SnapshotNode | undefined,
  blockedLabel: string,
  nextId = { value: SYNTHETIC_NODE_ID_START },
) {
  if (!root || typeof root !== 'object') return

  function walk(node: SnapshotNode) {
    if (!node || typeof node !== 'object' || isSyntheticNodeId(node.id)) return
    const attrs = node.attributes
    const tag = node.tagName?.toLowerCase()

    if (attrs) {
      stripReservedAttributes(attrs)
      neutralizeRecordedHeadControl(node)
      if (tag === 'img') attrs.referrerpolicy = 'no-referrer'
      annotateBlockedElement(node, blockedLabel)
    }

    if (node.childNodes?.length) {
      for (const child of node.childNodes) walk(child)
    }

    // Prepend only the referrer policy into the serialized <head>; rrweb-snapshot
    // intentionally rewrites <meta http-equiv="Content-Security-Policy" content=...>
    // to csp-content during rebuild, so CSP must be applied directly via DOM in
    // hardenReplayDocument().
    if (node.type === RRWEB_NODE_ELEMENT && tag === 'head') {
      node.childNodes = node.childNodes ?? []
      if (!node.childNodes.some((child) => isSyntheticNodeId(child.id))) {
        node.childNodes.unshift({
          type: RRWEB_NODE_ELEMENT,
          id: nextId.value--,
          tagName: 'meta',
          attributes: {
            name: 'referrer',
            content: 'no-referrer',
          },
          childNodes: [],
        })
      }
    }
  }

  walk(root)
}

export function prepareReplayEvents<T extends { type?: number; data?: any }>(
  events: T[],
  blockedLabel: string,
): T[] {
  const nextId = { value: SYNTHETIC_NODE_ID_START }
  for (const event of events) {
    if (event?.type === RRWEB_EVENT_FULL_SNAPSHOT && event.data?.node) {
      prepareReplayNode(event.data.node, blockedLabel, nextId)
    } else if (
      event?.type === RRWEB_EVENT_INCREMENTAL &&
      event.data?.source === RRWEB_INCREMENTAL_MUTATION
    ) {
      if (Array.isArray(event.data.adds)) {
        for (const item of event.data.adds) {
          if (item?.node) prepareReplayNode(item.node, blockedLabel, nextId)
        }
      }
      if (Array.isArray(event.data.attributes)) {
        for (const item of event.data.attributes) {
          if (item?.attributes) stripReservedAttributes(item.attributes)
        }
      }
    }
  }
  return events
}

export function hardenReplayDocument(doc: Document | null | undefined) {
  if (!doc?.head) return

  let hasValidReferrer = false
  for (const meta of Array.from(doc.head.querySelectorAll('meta[name]'))) {
    if (meta.getAttribute('name')?.toLowerCase() !== 'referrer') continue
    if (!hasValidReferrer && meta.getAttribute('content') === 'no-referrer') {
      hasValidReferrer = true
    } else {
      meta.remove()
    }
  }
  if (!hasValidReferrer) {
    const ref = doc.createElement('meta')
    ref.name = 'referrer'
    ref.content = 'no-referrer'
    doc.head.prepend(ref)
  }

  let hasValidCsp = false
  for (const meta of Array.from(doc.head.querySelectorAll('meta[http-equiv]'))) {
    if (
      meta.getAttribute('http-equiv')?.toLowerCase() !==
      'content-security-policy'
    )
      continue
    if (!hasValidCsp && meta.getAttribute('content') === REPLAY_SANDBOX_CSP) {
      hasValidCsp = true
    } else {
      meta.remove()
    }
  }
  if (!hasValidCsp) {
    const csp = doc.createElement('meta')
    csp.httpEquiv = 'Content-Security-Policy'
    csp.content = REPLAY_SANDBOX_CSP
    doc.head.prepend(csp)
  }
}

export function injectBlockedStyles(doc: Document | null | undefined) {
  if (!doc?.head || doc.head.querySelector('style[data-kognal-replay-style]'))
    return
  const style = doc.createElement('style')
  style.setAttribute('data-kognal-replay-style', 'true')
  style.textContent = BLOCKED_NODE_STYLE_RULES.join('\n')
  doc.head.append(style)
}
