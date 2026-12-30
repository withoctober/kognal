// Error text is untrusted. Drop URL parameters and likely identifiers before transmission and again at ingestion.
export function cleanError(value: string) {
  return value
    .slice(0, 1024)
    .replace(/[?#]\S*/g, '')
    .replace(
      /\S+@\S+|\b(?:bearer\s+\S+|(?:password|token|secret|api[_-]?key)\s*[:=]\s*\S+)|[\w-]{32,}|\d{7,}/gi,
      '[隐藏]',
    )
    .slice(0, 300)
}
export function scriptPath(value: string) {
  if (!value) return ''
  try {
    const url = new URL(value, 'https://example.invalid')
    return /^https?:$/.test(url.protocol) ? cleanError(url.pathname) : ''
  } catch {
    return ''
  }
}

export const inpTargetPattern =
  /^(?:a|button|summary|role:(?:button|link|tab|menuitem|switch)|data:[a-zA-Z][a-zA-Z0-9_.-]{0,63})$/

const inpControlSelector =
  'a[href],button,summary,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="switch"]'

export function blockedControl(target: Element, block?: string) {
  try {
    return !!(
      target.closest?.('input,textarea,select,[contenteditable],.kognal-block') ||
      (block && target.closest?.(block))
    )
  } catch {
    return true
  }
}

export function inpTarget(target: Element, block?: string) {
  if (blockedControl(target, block)) return ''
  const label = target.closest('[data-kognal-target]')?.getAttribute('data-kognal-target')
  if (label && inpTargetPattern.test('data:' + label)) return 'data:' + label
  const control = target.closest(inpControlSelector)
  if (!control) return ''
  const role = 'role:' + control.getAttribute('role')
  if (inpTargetPattern.test(role)) return role
  return inpTargetPattern.test(control.localName) ? control.localName : ''
}

// A structural address, never a CSS selector containing the site's IDs or text.
export function clickTarget(target: Element) {
  let node = target.closest?.('a[href],button,[role="button"],summary')
  if (!node) return
  const tag =
    node.localName === 'a'
      ? 'a'
      : node.localName === 'summary'
        ? 'summary'
        : 'button'
  const path = []
  while (node !== document.body) {
    const parent: Element | null = node.parentElement
    if (!parent || path.length >= 32) return
    path.unshift(Array.prototype.indexOf.call(parent.children, node))
    node = parent
  }
  if (path.length) return tag + ':' + path.join('.')
}

export type ErrorFrame = {
  name: string
  script: string
  line: number
  col: number
}

export function cleanFrame({ name, script, line, col }: ErrorFrame) {
  return {
    name: /^[a-zA-Z_$][\w$.]{0,79}$/.test(name) ? cleanError(name) : '',
    script: scriptPath(script).slice(0, 200),
    line,
    col,
  }
}

// Only transmit structured HTTP(S) frames, never the raw stack or error object.
export function errorFrames(stack: unknown) {
  const frames: ErrorFrame[] = []
  if (typeof stack !== 'string') return frames
  for (const line of stack.slice(0, 8192).split('\n')) {
    const match = line
      .trim()
      .match(
        /^(?:at (?:async )?(?:(.*?) \()?|([^@]*)@)(https?:\/\/\S+):(\d{1,9}):(\d{1,9})\)?$/,
      )
    if (!match) continue
    const frame = cleanFrame({
      name: match[1] || match[2] || '',
      script: match[3],
      line: Number(match[4]),
      col: Number(match[5]),
    })
    if (frame.script) frames.push(frame)
    if (frames.length === 8) break
  }
  return frames
}
