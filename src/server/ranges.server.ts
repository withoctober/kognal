import { Temporal } from '@js-temporal/polyfill'
import type { Filters, Interval } from '../model'

type Day = Temporal.PlainDate
type Moment = Temporal.ZonedDateTime
export type Window = { start: Moment; end: Moment }
export class InvalidRangeError extends RangeError {}
const day = Temporal.PlainDate.from
const clock = (t: Moment) =>
  t.toPlainTime().toString({ smallestUnit: 'minute' })
const stamp = (t: Moment) => t.toPlainDate().toString() + ' ' + clock(t)

export function reportWindows(
  q: Filters,
  zone: string,
  earliest?: string,
  at = Date.now(),
) {
  const now =
    Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone)
  const today = now.toPlainDate()
  const midnight = (date: Day) => date.toZonedDateTime(zone)
  const week = today.subtract({ days: today.dayOfWeek - 1 })
  const month = today.with({ day: 1 })
  const offset = q.offset ?? 0
  const realtime = q.period === 'realtime'
  const rolling = q.period === '24h'
  let from = today,
    to = today
  function custom(start?: string, end?: string): [Day, Day] {
    if (!start || !end || start > end || end > today.toString())
      throw new InvalidRangeError('无效的日期范围')
    return [day(start), day(end)]
  }
  switch (q.period) {
    case 'custom':
      ;[from, to] = custom(q.from, q.to)
      break
    case 'yesterday':
      from = to = today.subtract({ days: 1 })
      break
    case 'week':
      from = week
      break
    case 'lastWeek':
      from = week.subtract({ weeks: 1 })
      to = week.subtract({ days: 1 })
      break
    case 'month':
    case 'year': {
      const anchor = q.from && q.from <= today.toString() ? day(q.from) : today
      from = anchor.with(
        q.period === 'year' ? { month: 1, day: 1 } : { day: 1 },
      )
      const end = from.add({ [q.period + 's']: 1 }).subtract({ days: 1 })
      if (Temporal.PlainDate.compare(end, today) < 0) to = end
      break
    }
    case 'lastMonth':
      from = month.subtract({ months: 1 })
      to = month.subtract({ days: 1 })
      break
    case '6mo':
    case '12mo':
      from = month.subtract({ months: q.period === '6mo' ? 6 : 12 })
      to = month.subtract({ days: 1 })
      break
    case 'all':
      from = earliest ? day(earliest) : today
      break
    case 'today':
    case 'realtime':
    case '24h':
      break
    default:
      from = today.subtract({ days: parseInt(q.period) - 1 })
  }
  const days = from.until(to).days + 1
  // For a partial day, compare only through the same local time.
  function dates(a: Day, b: Day, partial = false): Window {
    const end = partial
      ? b.toZonedDateTime({ timeZone: zone, plainTime: now.toPlainTime() })
      : midnight(b.add({ days: 1 }))
    return { start: midnight(a), end: end.epochMilliseconds > at ? now : end }
  }
  const end24 = now.add({ hours: offset * 24 })
  const current = realtime
    ? {
        start: now.subtract({ minutes: 30 }),
        end: now,
      }
    : rolling
      ? { start: end24.subtract({ hours: 24 }), end: end24 }
      : dates(from, to)
  function shift(direction: number): Partial<Filters> | undefined {
    if (realtime || q.period === 'all') return
    if (
      q.period === 'month' ||
      q.period === 'lastMonth' ||
      q.period === 'year'
    ) {
      const unit = q.period === 'year' ? 'year' : 'month'
      const start = from.add({ [unit + 's']: direction })
      const last = start.add({ [unit + 's']: 1 }).subtract({ days: 1 })
      if (
        start.toString() > today.toString() ||
        (direction < 0 && earliest && last.toString() < earliest)
      )
        return
      const current = unit === 'month' ? month : month.with({ month: 1 })
      if (unit === 'month' && start.equals(month.subtract({ months: 1 })))
        return { period: 'lastMonth' }
      return {
        period: unit,
        from: start.equals(current) ? undefined : start.toString(),
      }
    }
    if (rolling)
      return offset + direction > 0 ? undefined : { offset: offset + direction }
    const start = from.add({ days: days * direction })
    const end = to.add({ days: days * direction })
    if (
      Temporal.PlainDate.compare(end, today) > 0 ||
      (direction < 0 && earliest && end.toString() < earliest)
    )
      return
    if (days === 1) {
      if (start.equals(today)) return { period: 'today' }
      if (start.equals(today.subtract({ days: 1 })))
        return { period: 'yesterday' }
    }
    return { period: 'custom', from: start.toString(), to: end.toString() }
  }
  let comparison: Window | undefined
  let baseline: Window | undefined
  const comparable = !realtime && q.period !== 'all'
  if (comparable && q.compare && q.compare !== 'off') {
    const byWeekday = q.matchDay || q.compare === 'weekday'
    const delta =
      q.compare === 'yoy'
        ? byWeekday
          ? { weeks: 52 }
          : { years: 1 }
        : byWeekday
          ? { weeks: Math.ceil(days / 7) }
          : { days }
    if (q.compare === 'custom') {
      comparison = dates(...custom(q.compareFrom, q.compareTo))
    } else if (rolling) {
      const end =
        q.compare === 'previous' && !byWeekday
          ? current.start
          : current.end.subtract(delta)
      comparison = { start: end.subtract({ hours: 24 }), end }
    } else {
      comparison = dates(
        from.subtract(delta),
        to.subtract(delta),
        to.equals(today),
      )
    }
  } else if (comparable) {
    baseline = rolling
      ? { start: current.start.subtract({ hours: 24 }), end: current.start }
      : dates(from.subtract({ days }), to.subtract({ days }), to.equals(today))
  }
  const calendarDays =
    q.period === 'week'
      ? 7
      : q.period === 'month'
        ? from.daysInMonth
        : q.period === 'year'
          ? from.daysInYear
          : days
  const span = Math.max(
    calendarDays,
    comparison && (!rolling || q.compare === 'custom')
      ? comparison.start
          .toPlainDate()
          .until(comparison.end.subtract({ milliseconds: 1 }).toPlainDate())
          .days + 1
      : 0,
  )
  const available: Interval[] = realtime
    ? ['minute']
    : span <= 1
      ? ['hour', 'minute']
      : span <= 31
        ? ['day', 'hour', 'week']
        : span <= 180
          ? ['day', 'week', 'month']
          : span <= 730
            ? ['month', 'week', 'day']
            : span <= 3650
              ? ['month', 'week']
              : ['month']
  const interval =
    q.interval && available.includes(q.interval) ? q.interval : available[0]
  return {
    current,
    comparison,
    baseline,
    interval,
    available,
    today: today.toString(),
    earliest,
    asOf: now.toPlainTime().toString({ smallestUnit: 'second' }),
    previous: shift(-1),
    next: shift(1),
  }
}

// Only the bucket origin moves. Queries still filter by the exact window.
export function hourStart(start: Moment) {
  return start.round({ smallestUnit: 'hour', roundingMode: 'floor' })
}

export function describeWindow(
  window: Window,
  interval: Interval,
  timed: boolean,
) {
  const start = interval === 'hour' ? hourStart(window.start) : window.start
  return {
    ...describeRange(window, timed),
    labels: bucketLabels(start, window.end, interval),
  }
}

export function describeRange({ start, end }: Window, timed: boolean) {
  const from = start.toPlainDate().toString()
  const last =
    end.epochMilliseconds > start.epochMilliseconds
      ? end.subtract({ milliseconds: 1 })
      : start
  const to = last.toPlainDate().toString()
  const finished =
    end.equals(end.startOfDay()) &&
    end.epochMilliseconds > start.epochMilliseconds
  const caption = timed
    ? `${stamp(start)} – ${stamp(end)}`
    : (from === to ? from : `${from} – ${to}`) +
      (finished ? '' : ' 截至 ' + clock(end))
  return { from, to, caption }
}

// Extend only the chart axis. Statistics and comparisons end at their actual cutoff.
export function futureLabels(
  period: Filters['period'],
  { start, end }: Window,
  interval: Interval,
  size: number,
) {
  if (period === 'realtime' || period === '24h') return []
  let until: Moment
  if (period === 'week' || period === 'month' || period === 'year') {
    until = start.add({ [period + 's']: 1 })
  } else if (interval === 'hour' || interval === 'minute') {
    if (end.equals(end.startOfDay()) && size) return []
    until = end.toPlainDate().add({ days: 1 }).toZonedDateTime(start.timeZoneId)
  } else return []
  const next = start.add({ [interval + 's']: size })
  return bucketLabels(next, until, interval)
}

function bucketLabels(start: Moment, end: Moment, interval: Interval) {
  const labels: string[] = []
  for (let t = start; t.epochMilliseconds < end.epochMilliseconds;) {
    labels.push(
      interval === 'minute' || interval === 'hour'
        ? stamp(t)
        : t.toPlainDate().toString(),
    )
    t =
      interval === 'month'
        ? t.with({ day: 1 }).add({ months: 1 })
        : t.add({ [interval + 's']: 1 })
  }
  return labels
}

export function bucketLabelFor(
  iso: string,
  zone: string,
  interval: Interval,
  labels: string[],
) {
  if (!labels.length) return undefined
  const zdt = Temporal.Instant.from(iso).toZonedDateTimeISO(zone)
  if (interval === 'minute') {
    const key = stamp(zdt)
    return labels.includes(key) ? key : undefined
  }
  if (interval === 'hour') {
    const key = stamp(zdt.round({ smallestUnit: 'hour', roundingMode: 'floor' }))
    return labels.includes(key) ? key : undefined
  }
  const localDate = zdt.toPlainDate().toString()
  if (interval === 'day') return labels.includes(localDate) ? localDate : undefined
  let matched: string | undefined
  for (const label of labels) {
    if (label <= localDate) matched = label
    else break
  }
  return matched
}
