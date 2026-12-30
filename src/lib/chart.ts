import type { Interval, Period } from '../model'

// Calendar buckets line up by local day and clock time. A repeated hour
// consumes a second match only if the other period also repeated that hour.
export function comparisonIndices(
  axis: string[],
  prior: string[],
  interval: Interval,
  period: Period,
) {
  if (period === '24h' || (interval !== 'hour' && interval !== 'minute'))
    return prior.map((_, i) => i)

  function localSlots(labels: string[]) {
    const start = Date.parse(labels[0].slice(0, 10))
    return labels.map((label) => {
      const day = (Date.parse(label.slice(0, 10)) - start) / 86400000
      return { day, key: day + label.slice(10) }
    })
  }
  if (!axis.length || !prior.length) return prior.map((_, i) => i)
  const slots = localSlots(axis)
  const lastDay = slots.at(-1)!.day
  const matches = new Map<string, number[]>()
  const extra: number[] = []
  localSlots(prior).forEach(({ day, key }, i) => {
    if (day > lastDay) extra.push(i)
    else if (matches.has(key)) matches.get(key)!.push(i)
    else matches.set(key, [i])
  })
  return slots.map(({ key }) => matches.get(key)?.shift()).concat(extra)
}
