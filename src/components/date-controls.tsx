import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Popover } from 'radix-ui'
import { LoadingStatus } from './loading'
import { ShareDialog } from './shares'
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type Ref,
} from 'react'
import {
  Bot,
  Calendar,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Check,
  EllipsisVertical,
  Bookmark,
  FileArchive,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  Share2,
  UsersRound,
} from 'lucide-react'
import {
  comparisons,
  metrics,
  trafficMetrics,
  periods,
  type Comparison,
  type Filters,
  type Period,
  type ReportOverview,
  type StatsQuery,
} from '../model'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { toast } from './ui/toast'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import type { Apply } from './rankings'
import { cn } from '../lib/utils'

const RangeCalendar = lazy(() => import('./range-calendar'))
const shortcuts: Partial<Record<Period, string>> = {
  today: 'D',
  yesterday: 'E',
  realtime: 'R',
  '24h': 'H',
  '7d': 'W',
  '28d': 'F',
  '30d': 'T',
  '91d': 'N',
  month: 'M',
  lastMonth: 'P',
  year: 'Y',
  '6mo': 'S',
  '12mo': 'L',
  all: 'A',
  custom: 'C',
}
const groups: Period[][] = [
  ['today', 'yesterday', 'realtime'],
  ['24h', '7d', '28d', '91d'],
  ['month', 'lastMonth'],
  ['year', '12mo'],
  ['all', 'custom'],
]
export const resetCompare = {
  compare: undefined,
  compareFrom: undefined,
  compareTo: undefined,
}
export function selectPeriod(period: Period): Partial<Filters> {
  return {
    period,
    from: undefined,
    to: undefined,
    offset: undefined,
    interval: undefined,
    ...(period === 'realtime' || period === 'all' ? resetCompare : {}),
  }
}

function DateItem({
  label,
  active,
  shortcut,
  onSelect,
}: {
  label: string
  active?: boolean
  shortcut?: string
  onSelect: () => void
}) {
  return (
    <DropdownMenuItem
      onSelect={onSelect}
      className={cn(
        'h-11 cursor-pointer justify-between px-3 md:h-10',
        active && 'bg-muted font-medium',
      )}
    >
      {label}
      {shortcut ? (
        <kbd className="hidden rounded border bg-card px-1.5 text-xs font-normal text-muted-foreground md:block">
          {shortcut}
        </kbd>
      ) : null}
      {active && <Check className={cn('size-4', shortcut && 'md:hidden')} />}
    </DropdownMenuItem>
  )
}

function dateLabel(from: string, to: string) {
  return from === to ? from : from + ' – ' + to
}

function shortDates(label: string, other: string) {
  const years = (label + ' ' + other).match(/\d{4}(?=-\d\d-\d\d)/g)
  const omitYear = years && years.length > 1 && years.every((y) => y === years[0])
  return label.replace(
    /(\d{4})-(\d\d)-(\d\d)/g,
    (_, year, month, date) =>
      (omitYear ? '' : year.slice(2) + '/') + month + '/' + date,
  )
}

function DateTrigger({
  label,
  otherLabel,
  buttonRef,
  comparison,
}: {
  label: string
  otherLabel: string
  buttonRef: Ref<HTMLButtonElement>
  comparison?: boolean
}) {
  return (
    <DropdownMenuTrigger asChild>
      <Button
        ref={buttonRef}
        variant="toolbar"
        size="sm"
        className={cn(
          'h-9 min-w-0 shrink gap-1 text-xs has-[>svg]:px-1.5 sm:gap-1.5 sm:text-sm sm:has-[>svg]:px-2',
          comparison && 'comparison-picker',
        )}
        aria-label={label}
        title={label}
      >
        <Calendar className="size-3.5 sm:size-4" />
        <span className="hidden truncate lg:block">{label}</span>
        <span className="line-clamp-2 text-balance whitespace-normal leading-tight lg:hidden">
          {shortDates(label, otherLabel)}
        </span>
      </Button>
    </DropdownMenuTrigger>
  )
}

type Props = {
  filters: Filters
  apply: Apply
  report?: ReportOverview
  zone: string
  simple?: boolean
}
export function DateControls({
  filters,
  apply,
  report,
  zone,
  simple = false,
}: Props) {
  const { t: tr } = useTranslation()
  const [custom, setCustom] = useState<'period' | 'compare'>()
  const { period, from, to, compareFrom, compareTo } = filters
  const allowed = !simple && period !== 'realtime' && period !== 'all'
  const compare =
    allowed && filters.compare !== 'off' ? filters.compare : undefined
  const byDay = filters.compare === 'weekday' || !!filters.matchDay
  const mode = compare === 'weekday' ? 'previous' : compare
  const step =
    !simple &&
    (['today', 'yesterday', 'month', 'lastMonth', 'year'].includes(period) ||
      (period === 'custom' && from === to && !!from))
  const label =
    period === 'custom' && from && to
      ? dateLabel(from, to)
      : period === 'month' && from
        ? from.slice(0, 7)
        : period === 'year' && from
          ? from.slice(0, 4)
          : period === '24h' && filters.offset
            ? tr('analytics.hoursAgo', { periods: -filters.offset })
            : tr(periods[period])
  const comparisonLabel =
    mode === 'custom' && compareFrom && compareTo
      ? dateLabel(compareFrom, compareTo)
      : mode
        ? tr(comparisons[mode])
        : ''
  const primaryButton = useRef<HTMLButtonElement>(null)
  const comparisonButton = useRef<HTMLButtonElement>(null)

  function choose(p: Period) {
    if (p === 'custom') setCustom('period')
    else apply(selectPeriod(p))
  }
  function chooseComparison(value: Comparison) {
    if (value === 'custom') setCustom('compare')
    else if (value === 'off') apply(resetCompare)
    else
      apply({
        ...resetCompare,
        compare: value,
        matchDay: mode && mode !== 'custom' ? byDay : (filters.matchDay ?? true),
      })
  }
  function shift(target?: Partial<Filters>) {
    if (target?.period) apply({ from: undefined, to: undefined, offset: undefined, ...target })
  }

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (e) => {
    if (
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey ||
      e.repeat ||
      e.defaultPrevented ||
      (e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest(
            'input,textarea,select,[role="combobox"],[role="slider"]',
          ))) ||
      document.querySelector(
        '[role="dialog"],[role="menu"]:not([data-state="closed"]),[role="listbox"]',
      )
    )
      return
    const key = e.key.toUpperCase()
    const preset = (Object.keys(shortcuts) as Period[]).find(
      (p) => shortcuts[p] === key,
    )
    if (preset) choose(preset)
    if (key === 'X' && allowed) chooseComparison(mode ? 'off' : 'previous')
    if (step && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault()
      shift(e.key === 'ArrowLeft' ? report?.previous : report?.next)
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const menuClass = 'w-[min(22rem,calc(100vw-24px))] md:w-56'
  const range = custom === 'compare' ? report?.comparison : report
  // Allow the calendar to take focus when it replaces either dropdown.
  function onCloseAutoFocus(e: Event) {
    if (custom) e.preventDefault()
  }
  return (
    <Popover.Root
      open={!!custom}
      onOpenChange={(open) => !open && setCustom(undefined)}
    >
      <Popover.Anchor asChild>
        <div className="date-pickers flex min-w-0 items-center gap-1 sm:gap-2">
          <div className="flex min-w-0 items-center">
            <DropdownMenu>
              <DateTrigger label={label} otherLabel={comparisonLabel} buttonRef={primaryButton} />
              <DropdownMenuContent
                align="end"
                sideOffset={8}
                collisionPadding={12}
                className={cn(menuClass, 'period-menu')}
                onCloseAutoFocus={onCloseAutoFocus}
              >
                {groups.map((group, index) => (
                  <Fragment key={group[0]}>
                    {index > 0 && <DropdownMenuSeparator />}
                    {group.map((p) => (
                      <DateItem
                        key={p}
                        label={tr(periods[p])}
                        shortcut={shortcuts[p]}
                        active={
                          p === period &&
                          !(from && (p === 'year' || p === 'month'))
                        }
                        onSelect={() => choose(p)}
                      />
                    ))}
                  </Fragment>
                ))}
                {allowed && (
                  <>
                    <DropdownMenuSeparator />
                    <DateItem
                      label={tr(
                        mode
                          ? 'analytics.stopComparing'
                          : 'analytics.compareDates',
                      )}
                      shortcut="X"
                      onSelect={() =>
                        chooseComparison(mode ? 'off' : 'previous')
                      }
                    />
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            {step && (
              <div className="flex shrink-0">
                <Tip label={tr('analytics.previousPeriod')}>
                  <Button
                    size="icon-sm"
                    variant="toolbar"
                    className="w-6"
                    aria-label={tr('analytics.previousPeriod')}
                    disabled={!report?.previous}
                    onClick={() => shift(report?.previous)}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                </Tip>
                <Tip label={tr('analytics.nextPeriod')}>
                  <Button
                    size="icon-sm"
                    variant="toolbar"
                    className="w-6"
                    aria-label={tr('analytics.nextPeriod')}
                    disabled={!report?.next}
                    onClick={() => shift(report?.next)}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </Tip>
              </div>
            )}
          </div>
          {mode && (
            <>
              <span className="text-xs text-muted-foreground">vs</span>
              <DropdownMenu>
                <DateTrigger label={comparisonLabel} otherLabel={label} buttonRef={comparisonButton} comparison />
                <DropdownMenuContent
                  align="end"
                  sideOffset={8}
                  collisionPadding={12}
                  className={menuClass}
                  onCloseAutoFocus={onCloseAutoFocus}
                >
                  <DateItem
                    label={tr('analytics.stopComparing')}
                    onSelect={() => chooseComparison('off')}
                  />
                  {(['previous', 'yoy', 'custom'] as const).map((option) => (
                    <DateItem
                      key={option}
                      label={tr(comparisons[option])}
                      active={option === mode}
                      onSelect={() => chooseComparison(option)}
                    />
                  ))}
                  {mode !== 'custom' && (
                    <>
                      <DropdownMenuSeparator />
                      <DateItem
                        label={tr('analytics.matchWeekday')}
                        active={byDay}
                        onSelect={() =>
                          apply({ compare: mode, matchDay: true })
                        }
                      />
                      <DateItem
                        label={tr('analytics.matchCalendar')}
                        active={!byDay}
                        onSelect={() =>
                          apply({ compare: mode, matchDay: false })
                        }
                      />
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </Popover.Anchor>
      {custom && (
        <Popover.Portal>
          <Popover.Content
            align="end"
            sideOffset={8}
            collisionPadding={10}
            className="z-50 max-h-(--radix-popover-content-available-height) w-[min(320px,calc(100vw-20px))] overflow-y-auto rounded-lg border bg-popover p-3 text-popover-foreground shadow-md outline-none"
            aria-label={tr(
              custom === 'compare'
                ? 'metrics.customComparison'
                : 'analytics.customDateRange',
            )}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              const button = custom === 'compare' ? comparisonButton : primaryButton
              button.current?.focus()
            }}
          >
            <Suspense
              fallback={<LoadingStatus>{tr('common.reading')}</LoadingStatus>}
            >
              <RangeCalendar
                zone={zone}
                earliest={report?.earliest}
                today={report?.today}
                from={range?.from ?? from}
                to={range?.to ?? to}
                onSelect={(from, to) => {
                  apply(
                    custom === 'compare'
                      ? {
                          ...resetCompare,
                          compare: 'custom',
                          compareFrom: from,
                          compareTo: to,
                        }
                      : { ...selectPeriod('custom'), from, to },
                  )
                  setCustom(undefined)
                }}
              />
            </Suspense>
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  )
}

function exportTrend(tr: TFunction, report: ReportOverview) {
  const keys = Object.keys(metrics) as (keyof typeof metrics)[]
  const rows = [
    [
      tr('analytics.period'),
      tr('analytics.time'),
      ...keys.map((key) =>
        tr(
          key === 'bounce'
            ? 'analytics.bounceRate'
            : key === 'duration'
              ? 'analytics.visitDurationSeconds'
              : metrics[key],
        ),
      ),
    ],
  ]
  const extra = trafficMetrics(!!report.traffic?.machine)
  if (report.hasCloudflare && report.traffic?.machine) {
    delete extra.verified
    delete extra.mismatch
  }
  if (report.traffic)
    rows[0] = [
      tr('analytics.period'),
      tr('analytics.time'),
      ...Object.values(extra).map((key) => tr(key)),
    ]
  for (const group of [report, report.comparison]) {
    if (!group) continue
    const traffic = group === report ? report.traffic : report.priorTraffic
    for (const [i, point] of group.series.entries())
      rows.push([
        group === report ? tr('analytics.current') : tr('common.comparison'),
        point.label,
        ...(traffic
          ? Object.keys(extra).map((k) => String(traffic.counts[k]?.[i] ?? 0))
          : keys.map((k) => String(Number(point[k].toFixed(2))))),
      ])
  }
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob(['\uFEFF' + rows.map((row) => row.join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  )
  link.download = `kognal-${report.from}-${report.to}-${report.interval}.csv`
  link.click()
  URL.revokeObjectURL(link.href)
}
export function ReportMenu({
  triggerRef,
  apply,
  params,
  report,
  auto,
  toggle,
  preferences,
  onSegments,
}: {
  triggerRef: Ref<HTMLButtonElement>
  onSegments?: () => void
  apply: Apply
  report?: ReportOverview
  params: StatsQuery
  preferences: { enabled: boolean; remember: boolean; toggle: () => void; reset: () => void }
  auto: boolean
  toggle: () => void
}) {
  const { t: tr, i18n } = useTranslation()
  const [sharing, setSharing] = useState(false)
  const [exporting, setExporting] = useState(false)
  async function download() {
    setExporting(true)
    try {
      const response = await fetch(
        '/api/v1/sites/' + params.siteId + '/export',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Kognal-Locale': i18n.language,
          },
          body: JSON.stringify(params),
        },
      )
      if (!response.ok) throw Error()
      const link = document.createElement('a')
      link.href = URL.createObjectURL(await response.blob())
      link.download = `kognal-${report?.from}-${report?.to}.zip`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch {
      toast.error(tr('analytics.exportFailedPleaseTryAgain'))
    } finally {
      setExporting(false)
    }
  }
  const canExport =
    report &&
    (report.traffic
      ? !report.traffic.machine ||
        (report.hasCloudflare
          ? report.traffic.cloudflare === 'ready' &&
            report.priorTraffic?.cloudflare !== 'unavailable'
          : report.botConnected || report.requests > 0)
      : report.installed)
  return (
    <>
      {sharing && (
        <ShareDialog params={params} close={() => setSharing(false)} />
      )}
      {exporting && (
        <LoadingStatus>{tr('analytics.preparing')}</LoadingStatus>
      )}
      <DropdownMenu>
        <Tip label={tr('analytics.moreOptions')}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={triggerRef}
              variant="toolbar"
              size="icon-sm"
              aria-label={tr('analytics.moreOptions')}
            >
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" className="min-w-44 whitespace-nowrap">
          {onSegments && (
            <DropdownMenuItem onSelect={onSegments}>
              <UsersRound />
              {tr('behavior.audienceSegments')}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => apply({ view: 'bots' })}>
            <Bot />
            {tr('metrics.aiCrawlers')}
            {params.view === 'bots' && <Check className="ml-auto text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => apply({ view: 'quality' })}>
            <ShieldCheck />
            {tr('metrics.trafficQuality')}
            {params.view === 'quality' && <Check className="ml-auto text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setSharing(true)}>
            <Share2 />
            {tr('analytics.shareReadOnlyReport')}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!report || exporting} onSelect={download}>
            <FileArchive />
            {tr('analytics.fullReportZip')}
            <span className="ml-auto text-xs text-muted-foreground">ZIP</span>
          </DropdownMenuItem>
          {canExport && (
            <DropdownMenuItem onSelect={() => exportTrend(tr, report)}>
              <FileSpreadsheet />
              {tr('analytics.exportTrendCsv')}
              <span className="ml-auto text-xs text-muted-foreground">CSV</span>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={toggle}>
            <RefreshCw />
            {tr('analytics.autoRefresh')}
            {auto && <Check className="ml-auto text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!preferences.enabled} onSelect={preferences.toggle}>
            <Bookmark />
            {tr('analytics.rememberSitePreferences')}
            {preferences.remember && <Check className="ml-auto text-primary" />}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={preferences.reset}>
            <RotateCcw />
            {tr('analytics.resetDashboardPreferences')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
