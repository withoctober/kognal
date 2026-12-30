export function cleanPath(input: string, keys: string[]) {
  const withoutHash = input.split('#')[0]
  const qIndex = withoutHash.indexOf('?')
  const base = qIndex >= 0 ? withoutHash.slice(0, qIndex) : withoutHash
  if (!keys.length || qIndex < 0 || base.length >= 1024) return base.slice(0, 1024)
  const raw = new URLSearchParams(withoutHash.slice(qIndex + 1))
  const kept = new URLSearchParams()
  for (const k of [...keys].sort())
    if (raw.has(k)) kept.set(k, raw.get(k)!.slice(0, 200).replace(/[\uD800-\uDBFF]$/, ''))
  let qs = kept.toString()
  const limit = 1023 - base.length
  if (qs.length > limit) {
    qs = qs.slice(0, limit)
    // A second pass on the server must see the same keys and UTF-8 values.
    const last = qs.lastIndexOf('&')
    if (!qs.includes('=', last + 1)) qs = last < 0 ? '' : qs.slice(0, last)
    while (qs) {
      try {
        decodeURIComponent(qs)
        break
      } catch {
        qs = qs.slice(0, qs.lastIndexOf('%'))
      }
    }
  }
  return qs ? base + '?' + qs : base
}
