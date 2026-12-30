import { labelFor } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  FileText,
  LogOut,
  LogIn,
  Zap,
  RotateCcw,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react'
import { getBehavior } from '../api/analytics'
import {
  maxDepth,
  type StatsQuery,
  type Report,
  type BehaviorQuery,
} from '../model'
import {
  retentionOffsets,
  retentionMatrix,
  type CohortCount,
  type JourneyColumn,
  type RetentionGranularity,
} from '../lib/behavior'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import { LoadingStatus } from './loading'
import { rate } from './behavior'
import { cn } from '../lib/utils'

const choice =
  'flex items-center gap-1 whitespace-nowrap rounded px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground aria-pressed:bg-white aria-pressed:text-foreground aria-pressed:shadow-xs'
const initial = {
  reverse: false,
  fold: false,
  anchor: '',
  trail: undefined,
} as const

export function Exploration({
  kind,
  params,
  report,
  refreshInterval,
}: {
  kind: 'journeys' | 'retention'
  params: StatsQuery
  report: Pick<Report, 'pages' | 'eventStats'>
  refreshInterval: number | false
}) {
  const { t: tr } = useTranslation()
  const [journey, set] = useState<
    Extract<BehaviorQuery['options'], { kind: 'journeys' }>
  >({ kind: 'journeys', ...initial })
  const [granularity, setGranularity] = useState<RetentionGranularity>('day')
  const options =
    kind === 'journeys'
      ? journey
      : ({ kind: 'retention', granularity } as const)
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['behavior', params, options],
    queryFn: () => getBehavior({ data: { ...params, options } }),
    placeholderData: keepPreviousData,
    refetchInterval: refreshInterval,
    refetchOnWindowFocus: !!refreshInterval,
  })
  const { fold, reverse, anchor, trail } = journey
  const paths = [
    ...new Set(
      report.pages.map((p) =>
        fold ? p.path.replace(/^([^/]*\/[^/]+)\/.+$/, '$1/*') : p.path,
      ),
    ),
  ]
  return (
    <div>
      {kind === 'journeys' && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <div className="flex rounded-md bg-muted p-0.5">
            {[false, true].map((back) => (
              <button
                key={String(back)}
                className={choice}
                aria-pressed={reverse === back}
                onClick={() =>
                  set({ ...journey, reverse: back, trail: undefined })
                }
              >
                {back
                  ? tr('behavior.exploreBackward')
                  : tr('behavior.exploreForward')}
              </button>
            ))}
          </div>
          <button
            className="flex h-8 items-center rounded-md border px-2.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50 aria-pressed:text-primary"
            aria-pressed={fold}
            onClick={() =>
              set({ ...journey, fold: !fold, anchor: '', trail: undefined })
            }
          >
            {tr('behavior.groupByDirectory')}
          </button>
          <Select
            value={anchor || '__default__'}
            onValueChange={(v) =>
              set({
                ...journey,
                anchor: v === '__default__' ? '' : v,
                trail: undefined,
              })
            }
          >
            <SelectTrigger
              size="sm"
              aria-label={tr('behavior.startOrEndOfJourney')}
              className="w-auto max-w-[200px] bg-white text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">
                {reverse ? tr('behavior.visitEnd') : tr('behavior.visitStart')}
              </SelectItem>
              {report.eventStats.length > 0 && (
                <SelectGroup>
                  <SelectLabel>{tr('metrics.events')}</SelectLabel>
                  {report.eventStats.map((e) => (
                    <SelectItem key={e.name} value={'e' + e.name}>
                      {e.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
              {paths.length > 0 && (
                <SelectGroup>
                  <SelectLabel>{tr('metrics.pages')}</SelectLabel>
                  {paths.map((path) => (
                    <SelectItem key={path} value={'p' + path}>
                      {path}
                    </SelectItem>
                  ))}
                </SelectGroup>
              )}
            </SelectContent>
          </Select>
          {(trail || anchor || fold) && (
            <Tip label={tr('behavior.resetJourney')}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={tr('behavior.resetJourney')}
                className="text-muted-foreground hover:text-primary"
                onClick={() => set({ ...journey, ...initial, reverse })}
              >
                <RotateCcw className="size-3.5" />
              </Button>
            </Tip>
          )}
          <div className="ml-auto flex items-center gap-1.5">
            {isPlaceholderData && (
              <LoadingStatus>{tr('common.updating')}</LoadingStatus>
            )}
            <HelpTip label={tr('behavior.aboutJourneys')}>
              {reverse
                ? tr('behavior.traceBackFromTheEnd')
                : tr('behavior.exploreFromTheStart')}
              {tr('behavior.selectANodeToExpandConsecutive')}
            </HelpTip>
          </div>
        </div>
      )}
      {isError ? (
        <div className="py-8 text-center">
          {tr('common.couldntLoad')}{' '}
          <Button size="sm" variant="outline" onClick={() => void refetch()}>
            {tr('common.retry')}
          </Button>
        </div>
      ) : !data ? (
        <div className="grid min-h-64 place-items-center text-muted-foreground">
          <LoadingStatus>{tr('behavior.analyzing')}</LoadingStatus>
        </div>
      ) : data.kind === 'retention' ? (
        <Retention
          siteId={params.siteId}
          enabled={data.enabled}
          counts={data.counts}
          granularity={data.granularity ?? granularity}
          onGranularity={setGranularity}
        />
      ) : (
        <Journeys
          columns={data.columns}
          reverse={reverse}
          busy={isPlaceholderData}
          trail={trail}
          onSelect={(trail) => set({ ...journey, trail })}
        />
      )}
    </div>
  )
}

function Journeys({
  columns,
  reverse,
  busy,
  trail,
  onSelect,
}: {
  columns: JourneyColumn[]
  reverse: boolean
  busy: boolean
  trail?: string[]
  onSelect: (trail: string[]) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (busy || !ref.current) return
    const el = ref.current
    el.scrollLeft = trail ? el.scrollWidth - el.clientWidth : 0
  }, [trail, busy])
  if (!columns.length)
    return (
      <p className="py-12 text-center text-muted-foreground">
        {tr('behavior.noMatchingJourneys')}
      </p>
    )
  const Arrow = reverse ? ChevronLeft : ChevronRight
  return (
    <>
      <div
        ref={ref}
        aria-busy={busy}
        className="flex max-h-[440px] snap-x gap-10 overflow-auto pb-1 aria-busy:opacity-60"
      >
        {columns.map(({ rows, total, active }, i) => {
          const previous = columns[i - 1]
          const from = previous?.rows.findIndex(
            (row) => row.node === previous.active,
          )
          return (
            <div
              key={i}
              className="w-[92%] min-w-[246px] shrink-0 snap-start sm:w-[calc((100%-2.5rem)/2)] lg:w-[calc((100%-5rem)/3)]"
            >
              <div className="sticky top-0 z-10 mb-2 flex items-center gap-1 border-b bg-white pb-2 text-xs">
                {!!i && <Arrow className="size-3.5 text-muted-foreground" />}
                <strong className="font-semibold">
                  {i
                    ? (reverse ? tr('behavior.back') : tr('behavior.forward')) +
                      i +
                      tr('behavior.stepsSuffix')
                    : reverse
                      ? tr('behavior.end')
                      : tr('behavior.start')}
                </strong>
                <span className="ml-auto text-muted-foreground">
                  {total.toLocaleString(i18n.language)} {tr('behavior.visits')}
                </span>
              </div>
              <div className="space-y-1">
                {rows.map(({ node, count }, j) => {
                  const Icon = !node
                    ? reverse
                      ? LogIn
                      : LogOut
                    : node.startsWith('e')
                      ? Zap
                      : FileText
                  const label = node
                    ? node.slice(1)
                    : reverse
                      ? tr('behavior.entry')
                      : tr('behavior.exit')
                  const selected = node === active
                  return (
                    <div key={node} className="relative">
                      {i > 0 && from >= 0 && (
                        <svg
                          aria-hidden
                          className="pointer-events-none absolute top-4 -left-10 h-px w-10 overflow-visible"
                        >
                          <path
                            d={`M 0 ${(from - j) * 36} C 20 ${(from - j) * 36} 20 0 40 0`}
                            fill="none"
                            stroke={selected ? '#818cf8' : '#c7d2fe'}
                            strokeWidth={1 + (count / total) * 6}
                          />
                        </svg>
                      )}
                      <button
                        className={cn(
                          'relative flex h-8 w-full items-center gap-1.5 rounded text-xs hover:bg-zinc-50 aria-pressed:bg-indigo-50 aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-indigo-400',
                          !node && 'text-muted-foreground',
                        )}
                        disabled={!node || busy || i === maxDepth}
                        title={label}
                        aria-pressed={selected}
                        onClick={() =>
                          onSelect([
                            ...columns.slice(0, i).map((c) => c.active!),
                            node,
                          ])
                        }
                      >
                        <span
                          aria-hidden
                          style={{ width: (100 * count) / rows[0].count + '%' }}
                          className={cn(
                            'absolute inset-y-0 left-0 rounded',
                            !node
                              ? 'bg-zinc-100'
                              : selected
                                ? 'bg-indigo-200/60'
                                : 'bg-indigo-50',
                          )}
                        />
                        <Icon
                          className={cn(
                            'relative ml-2 size-3.5 shrink-0',
                            node && 'text-indigo-600',
                          )}
                        />
                        <span className="relative truncate font-mono">
                          {label}
                        </span>
                        <span className="relative ml-auto font-medium">
                          {count.toLocaleString(i18n.language)}
                        </span>
                        <span className="relative mr-2 w-12 shrink-0 text-right text-[11px] text-muted-foreground">
                          {Number(((100 * count) / total).toFixed(1))}%
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
      {(columns.length > 1 ||
        columns.length > maxDepth ||
        columns.some((c) => c.rows.length === 100)) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {columns.length > maxDepth &&
              tr('behavior.explorationLimitReached')}
            {columns.some((c) => c.rows.length === 100)
              ? tr('behavior.top100PerColumn')
              : ''}
          </span>
          {columns.length > 1 && (
            <Tip label={tr('behavior.goBack')}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={tr('behavior.goBack')}
                className="ml-auto shrink-0 text-primary"
                onClick={() =>
                  onSelect(columns.slice(0, -2).map((c) => c.active!))
                }
              >
                <ArrowLeft className="size-3.5" />
              </Button>
            </Tip>
          )}
        </div>
      )}
    </>
  )
}

const highlightByGranularity: Record<RetentionGranularity, number[]> = {
  day: [1, 7, 14, 28],
  week: [1, 2, 4, 8],
  month: [1, 2, 3, 6],
}
const prefixByGranularity: Record<RetentionGranularity, string> = {
  day: 'D',
  week: 'W',
  month: 'M',
}

function Retention({
  siteId,
  enabled,
  counts,
  granularity,
  onGranularity,
}: {
  siteId: string
  enabled: boolean
  counts: CohortCount[]
  granularity: RetentionGranularity
  onGranularity: (g: RetentionGranularity) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const [channel, setChannel] = useState('')
  const offsets = retentionOffsets[granularity]
  const highlightDays = highlightByGranularity[granularity]
  const prefix = prefixByGranularity[granularity]
  const { rows, summary } = retentionMatrix(counts, channel, granularity)
  const max = Math.max(
    0.01,
    ...rows.map((row) =>
      Math.max(...row.returns.map((n) => (n ?? 0) / row.size)),
    ),
  )
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label={tr('behavior.retentionGranularity')}
            className="flex rounded-md bg-muted p-0.5"
          >
            {(
              [
                ['day', tr('metrics.day')],
                ['week', tr('metrics.week')],
                ['month', tr('metrics.month')],
              ] as const
            ).map(([g, label]) => (
              <button
                className={choice}
                key={g}
                aria-pressed={granularity === g}
                onClick={() => onGranularity(g)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex rounded-md bg-muted p-0.5">
            {['', 'AI 推荐', '自然搜索'].map((c) => (
              <button
                className={choice}
                key={c}
                aria-pressed={channel === c}
                onClick={() => setChannel(c)}
              >
                {labelFor(i18n, 'channel', c) || tr('behavior.allVisitors')}
              </button>
            ))}
          </div>
        </div>
        <button
          className="text-xs text-primary md:hidden"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? tr('behavior.keyDates') : tr('behavior.allDates')}
        </button>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {summary
            .filter((s) => highlightDays.includes(s.day))
            .map((s) => (
              <span
                key={s.day}
                title={
                  s.count.toLocaleString(i18n.language) +
                  ' / ' +
                  s.size.toLocaleString(i18n.language)
                }
              >
                {prefix}
                {s.day}{' '}
                <strong className="font-semibold text-foreground">
                  {rate(s.count, s.size)}
                </strong>
              </span>
            ))}
          {!!rows.length && (
            <HelpTip label={tr('behavior.aboutRetention')}>
              {tr(`behavior.retentionHint_${granularity}`)}
            </HelpTip>
          )}
        </div>
      </div>
      {!!rows.length && (
        <div className="max-h-[450px] overflow-auto">
          <table
            className={cn(
              'w-full min-w-[300px] border-separate border-spacing-0 text-center text-xs md:min-w-[750px]',
              expanded && 'min-w-[750px]',
            )}
          >
            <thead className="sticky top-0 z-10 bg-white">
              <tr className="[&_th]:border-b [&_th]:bg-white [&_th]:pb-2 [&_th]:font-medium [&_th]:text-muted-foreground">
                <th className="sticky left-0 w-16 text-left md:w-24">
                  {tr('behavior.firstVisit')}
                </th>
                <th className="w-12 pr-2 text-right md:w-20 md:pr-3">
                  {tr('analytics.newVisitor')}
                </th>
                {offsets.map((day) => (
                  <th
                    key={day}
                    className={
                      !expanded && !highlightDays.includes(day)
                        ? 'hidden md:table-cell'
                        : undefined
                    }
                    title={tr(`behavior.retentionColumn_${granularity}`, { offset: day })}
                  >
                    {prefix}
                    {day}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ day, size, returns }) => (
                <tr key={day}>
                  <th
                    scope="row"
                    className="sticky left-0 bg-white text-left font-medium"
                  >
                    <span className="hidden md:inline">{day.slice(0, 5)}</span>
                    {day.slice(5)}
                  </th>
                  <td className="pr-2 text-right text-muted-foreground md:pr-3">
                    {size.toLocaleString(i18n.language)}
                  </td>
                  {returns.map((n, i) => {
                    const intensity = n ? n / size / max : 0
                    return (
                      <td
                        className={cn(
                          'p-0.5',
                          !expanded &&
                            !highlightDays.includes(offsets[i]) &&
                            'hidden md:table-cell',
                        )}
                        key={i}
                      >
                        {n === null ? (
                          <span
                            title={tr('behavior.incompletePeriod')}
                            className="text-zinc-300"
                          >
                            ·
                          </span>
                        ) : (
                          <span
                            title={
                              day +
                              tr('behavior.cohortReturn', { period: prefix + offsets[i] }) +
                              n.toLocaleString(i18n.language) +
                              ' / ' +
                              size.toLocaleString(i18n.language) +
                              ' · ' +
                              rate(n, size)
                            }
                            className={cn(
                              'block rounded py-1.5 text-[11px] hover:ring-1 hover:ring-primary',
                              intensity > 0.64
                                ? 'text-white'
                                : 'text-indigo-950',
                            )}
                            style={{
                              backgroundColor:
                                'rgba(79,70,229,' +
                                (0.04 + 0.91 * intensity) +
                                ')',
                            }}
                          >
                            {Number(((100 * n) / size).toFixed(1))}%
                          </span>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!rows.length && (
        <p className="py-12 text-center text-muted-foreground">
          {enabled || counts.length
            ? tr('behavior.noFirstVisitsMatchTheseFilters')
            : tr('behavior.enableFingerprintingToMeasureReturnVisits')}
        </p>
      )}
      {!enabled && (
        <div className="mt-3 flex justify-end text-xs">
          <a
            className="text-primary hover:underline"
            href={'/sites/' + siteId + '/settings'}
          >
            {tr('behavior.retentionTrackingIsOffSettings')}
          </a>
        </div>
      )}
    </>
  )
}
