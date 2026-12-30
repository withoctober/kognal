import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import {
  Download,
  ExternalLink,
  FileText,
  MousePointerClick,
  TriangleAlert,
  Send,
} from 'lucide-react'
import type { Activity, IdleRange } from '../lib/replay-timeline'
import { clock, eventLabel } from '../lib/replays'
import { cn } from '../lib/utils'

type TrackProps = {
  items: Activity[]
  current: number
  seek: (at: number) => void
}
function label(tr: TFunction, item: Activity) {
  return item.name
    ? eventLabel(tr, item.name)
    : item.title || tr('behavior.pageVisit')
}
function eventIcon(name: string) {
  if (name.startsWith('前端错误 · ')) return TriangleAlert
  switch (name) {
    case '':
      return FileText
    case 'download':
      return Download
    case 'outbound':
      return ExternalLink
    case 'form':
      return Send
    default:
      return MousePointerClick
  }
}
export function ReplayActivity({
  items,
  current,
  seek,
  pageCount,
}: TrackProps & { pageCount: number }) {
  const { t: tr } = useTranslation()
  const [filter, setFilter] = useState('common.all')
  const counts = [items.length, pageCount, items.length - pageCount]
  const visible =
    filter === 'common.all'
      ? items
      : items.filter(
          (item) => Boolean(item.name) === (filter === 'metrics.events'),
        )
  const [picked, pick] = useState<Activity>()
  const active =
    picked && picked.at === current && visible.includes(picked)
      ? picked
      : (filter === 'metrics.pages' ? visible : items).findLast(
          (item) => item.at <= current,
        )
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const row = selected.current
    if (!row) return
    const feed = row.parentElement!
    if (
      row.offsetTop < feed.scrollTop ||
      row.offsetTop + row.offsetHeight > feed.scrollTop + feed.clientHeight
    )
      feed.scrollTop =
        row.offsetTop - (feed.clientHeight - row.offsetHeight) / 2
  }, [active, filter])
  return (
    <aside className="panel relative min-w-0 overflow-hidden">
      <div className="flex flex-col min-[700px]:absolute min-[700px]:inset-0">
        <h2 className="flex h-10 shrink-0 items-center px-3 text-sm font-semibold lg:px-4">
          {tr('replays.visitTimeline')}
        </h2>
        <div className="flex shrink-0 gap-4 border-b px-3 text-xs lg:gap-5 lg:px-4 lg:text-[13px]">
          {['common.all', 'metrics.pages', 'metrics.events'].map((tab, i) => (
            <button
              key={tab}
              aria-pressed={filter === tab}
              onClick={() => setFilter(tab)}
              className={cn(
                '-mb-px flex h-8 items-center gap-1 border-b-2 border-transparent text-muted-foreground hover:text-primary lg:h-9',
                filter === tab && 'border-primary font-medium text-primary',
              )}
            >
              {tr(tab)} <span className="text-xs">{counts[i]}</span>
            </button>
          ))}
        </div>
        <div className="relative max-h-96 overflow-y-auto p-1.5 min-[700px]:max-h-none lg:p-2">
          {!visible.length && (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {tr('replays.noEventsRecordedForThisVisit')}
            </p>
          )}
          {visible.map((item, i) => {
            const Icon = eventIcon(item.name)
            const hit = item === active
            return (
              <button
                key={i}
                ref={hit ? selected : null}
                aria-current={hit ? 'step' : undefined}
                onClick={() => {
                  pick(item)
                  seek(item.at)
                }}
                className={cn(
                  'group relative flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs lg:gap-3 lg:px-3 lg:py-3 lg:text-[13px]',
                  hit ? 'bg-indigo-50 text-primary' : 'hover:bg-zinc-50',
                )}
              >
                <span className="absolute inset-y-0 left-5 w-px bg-border group-first:top-1/2 group-last:bottom-1/2 lg:left-[26px]" />
                <span
                  className={cn(
                    'relative grid size-6 shrink-0 place-items-center rounded-full lg:size-7',
                    hit
                      ? 'bg-primary text-white'
                      : item.name
                        ? 'bg-muted text-muted-foreground'
                        : 'bg-indigo-50 text-primary',
                  )}
                >
                  <Icon size={14} />
                </span>
                <span className="min-w-0 font-medium">
                  <span className="block truncate" title={label(tr, item)}>
                    {label(tr, item)}
                  </span>
                  <span
                    className={cn(
                      'block truncate text-[11px] font-normal lg:mt-0.5 lg:text-xs',
                      hit ? 'text-indigo-500' : 'text-muted-foreground',
                    )}
                    title={item.path}
                  >
                    {!!item.incomplete && (
                      <span className="mr-1 text-amber-700">
                        {tr('replays.incomplete')}
                      </span>
                    )}
                    {item.path}
                  </span>
                </span>
                <span
                  className={cn(
                    'ml-auto text-[11px] lg:text-xs',
                    !hit && 'text-muted-foreground',
                  )}
                >
                  {clock(item.at)}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </aside>
  )
}

export function ReplayProgress({
  items,
  current,
  total,
  idle,
  seek,
}: TrackProps & { total: number; idle: IdleRange[] }) {
  const { t: tr } = useTranslation()
  const [hover, setHover] = useState<number>()
  function snap(at: number, width: number) {
    if (at === total) return total
    const margin = (5 * total) / (width - 16)
    const marker = items.find((item) => Math.abs(item.at - at) < margin)
    return marker?.at ?? at
  }
  const pct = (time: number) => (time / total) * 100 + '%'
  const marker =
    hover === undefined ? null : items.find((item) => item.at === hover)
  return (
    <div className="relative mx-2 flex h-8 items-center has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring">
      <div className="relative h-2 w-full overflow-hidden rounded-full bg-[#e7e7f0]">
        <div className="h-full bg-primary" style={{ width: pct(current) }} />
        {idle.map((range) => (
          <span
            key={range.start}
            className="absolute inset-y-0"
            style={{
              left: pct(range.start),
              width: pct(range.end - range.start),
              background:
                'repeating-linear-gradient(-50deg,#9191a83d 0 2px,#fff6 2px 4px)',
            }}
          />
        ))}
        {items.slice(1).map((item, i) => (
          <span
            key={i}
            style={{ left: pct(item.at) }}
            className={cn(
              'absolute inset-y-0 -translate-x-1/2',
              item.name
                ? 'size-2 rounded-full border border-white bg-indigo-400'
                : 'w-[3px] bg-white',
            )}
          />
        ))}
      </div>
      <div
        style={{ left: pct(current) }}
        className="absolute size-3.5 -translate-x-1/2 rounded-full border-2 border-white bg-primary shadow-sm ring-1 ring-primary"
      />
      <input
        type="range"
        aria-label={tr('replays.playbackProgress')}
        aria-valuetext={clock(current)}
        min={0}
        max={total}
        value={current}
        className="absolute -inset-x-2 h-8 cursor-pointer appearance-none bg-transparent opacity-0 [&::-webkit-slider-thumb]:w-4"
        onChange={(e) =>
          seek(snap(Number(e.target.value), e.currentTarget.clientWidth))
        }
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            seek(current + (e.key === 'ArrowLeft' ? -1000 : 1000))
          }
        }}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const at =
            Math.max(
              0,
              Math.min(1, (e.clientX - rect.left - 8) / (rect.width - 16)),
            ) * total
          setHover(snap(at, rect.width))
        }}
        onPointerLeave={() => setHover(undefined)}
        onPointerUp={() => setHover(undefined)}
      />
      {hover !== undefined && (
        <span
          className="pointer-events-none absolute bottom-full max-w-36 -translate-x-1/2 truncate rounded bg-zinc-800 px-2 py-1 text-xs text-white"
          style={{ left: 'clamp(64px,' + pct(hover) + ',100% - 64px)' }}
        >
          {clock(hover)}{' '}
          {marker
            ? label(tr, marker)
            : idle.some((r) => r.start <= hover && r.end > hover)
              ? tr('replays.idle')
              : ''}
        </span>
      )}
    </div>
  )
}
