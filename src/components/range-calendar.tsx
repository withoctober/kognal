import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Temporal } from '@js-temporal/polyfill'
import { Button } from './ui/button'
import { cn } from '../lib/utils'

type Props = {
  zone: string
  earliest?: string
  today?: string
  from?: string
  to?: string
  onSelect: (from: string, to: string) => void
}

export default function RangeCalendar({
  zone,
  earliest,
  today,
  from,
  to,
  onSelect,
}: Props) {
  const { t, i18n } = useTranslation()
  const last = today ?? Temporal.Now.plainDateISO(zone).toString()
  const first = earliest && earliest <= last ? earliest : '1970-01-01'
  const initial = to && to <= last && to >= first ? to : last
  const [cursor, setCursor] = useState(() => Temporal.PlainDate.from(initial))
  const [start, setStart] = useState<string>()
  const [hover, setHover] = useState<string>()
  const focusedDay = useRef<HTMLButtonElement>(null)
  const focusMoved = useRef(false)
  useLayoutEffect(() => {
    if (focusMoved.current) focusedDay.current?.focus()
    focusMoved.current = false
  }, [cursor])
  const month = cursor.with({ day: 1 })
  const currentMonth = month.toString().slice(0, 7)
  const min = first.slice(0, 7)
  const max = last.slice(0, 7)
  const preview = hover ?? start
  const low = start && preview ? (start < preview ? start : preview) : from
  const high = start && preview ? (start < preview ? preview : start) : to
  const locale = i18n.language
  const monthName = new Intl.DateTimeFormat(locale, {
    month: 'long',
    timeZone: 'UTC',
  })
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  })
  function move(day: Temporal.PlainDate, focus = false) {
    const date = day.toString()
    const value = date < first ? first : date > last ? last : date
    setCursor(Temporal.PlainDate.from(value))
    setHover(focus ? value : undefined)
    focusMoved.current = focus
  }
  function select(date: string) {
    if (!start) {
      setStart(date)
      move(Temporal.PlainDate.from(date))
    } else if (start <= date) onSelect(start, date)
    else onSelect(date, start)
  }
  return (
    <>
      <div className="flex items-center justify-between gap-1">
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('analytics.prevMonth')}
          disabled={currentMonth <= min}
          onClick={() => move(cursor.subtract({ months: 1 }))}
        >
          <ChevronLeft />
        </Button>
        <select
          className="min-w-0 bg-transparent font-medium"
          aria-label={t('metrics.month')}
          value={cursor.month}
          onChange={(e) => move(cursor.with({ month: Number(e.target.value) }))}
        >
          {Array.from({ length: 12 }, (_, i) => {
            const key = month
              .with({ month: i + 1 })
              .toString()
              .slice(0, 7)
            return (
              <option key={key} value={i + 1} disabled={key < min || key > max}>
                {monthName.format(new Date(Date.UTC(2024, i, 1)))}
              </option>
            )
          })}
        </select>
        <select
          className="bg-transparent font-medium"
          aria-label={t('analytics.year')}
          value={cursor.year}
          onChange={(e) => move(cursor.with({ year: Number(e.target.value) }))}
        >
          {Array.from(
            {
              length: Number(last.slice(0, 4)) - Number(first.slice(0, 4)) + 1,
            },
            (_, i) => {
              const year = Number(last.slice(0, 4)) - i
              return <option key={year}>{year}</option>
            },
          )}
        </select>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t('analytics.nextMonth')}
          disabled={currentMonth >= max}
          onClick={() => move(cursor.add({ months: 1 }))}
        >
          <ChevronRight />
        </Button>
      </div>
      <div
        className="grid grid-cols-7 gap-y-1 text-center"
        onPointerLeave={() => setHover(undefined)}
        onKeyDown={(e) => {
          const days: Record<string, number> = {
            ArrowUp: -7,
            ArrowDown: 7,
            ArrowLeft: -1,
            ArrowRight: 1,
          }
          if (days[e.key]) move(cursor.add({ days: days[e.key] }), true)
          else if (e.key === 'PageUp' || e.key === 'PageDown')
            move(cursor.add({ months: e.key === 'PageUp' ? 1 : -1 }), true)
          else return
          e.preventDefault()
        }}
      >
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="py-1 text-xs text-muted-foreground">
            {weekday.format(new Date(Date.UTC(2024, 0, i + 1)))}
          </span>
        ))}
        {Array.from({ length: month.daysInMonth }, (_, i) => {
          const date = month.with({ day: i + 1 }).toString()
          const edge = date === low || date === high
          const inside = low && high && date > low && date < high
          return (
            <button
              key={date}
              ref={cursor.day === i + 1 ? focusedDay : undefined}
              type="button"
              aria-label={date}
              aria-pressed={edge}
              tabIndex={cursor.day === i + 1 ? 0 : -1}
              disabled={date < first || date > last}
              style={i ? undefined : { gridColumnStart: month.dayOfWeek }}
              className={cn(
                'h-9 rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30',
                date === last && 'font-bold text-primary',
                inside && 'rounded-none bg-primary/10',
                edge && 'bg-primary text-primary-foreground hover:bg-primary',
              )}
              onPointerEnter={() => start && setHover(date)}
              onClick={() => select(date)}
            >
              {i + 1}
            </button>
          )
        })}
      </div>
      <p
        className="mt-2 text-center text-xs text-muted-foreground"
        aria-live="polite"
      >
        {start
          ? start + ' · ' + t('analytics.pickEnd')
          : t('analytics.pickStart')}
      </p>
    </>
  )
}
