import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from '@tanstack/react-router'
import {
  Chart,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Filler,
} from 'chart.js'
import type { z } from 'zod'
import type { ReplayPoint } from '../server/signals.server'
import { useQuery } from '@tanstack/react-query'
import { PanelContent } from './loading'
import {
  getPerformanceRanking,
  type getSignals,
  type signalSearch,
} from '../api/signals'
import { breakdowns, thresholds, vitals, type Vital } from '../lib/vitals'
import { labelFor } from '../lib/country'
import { cn } from '../lib/utils'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { sharedSearch } from '../lib/replays'

Chart.register(
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Filler,
)

type Data = Extract<
  Awaited<ReturnType<typeof getSignals>>,
  { mode: 'performance' }
>
type Row =
  | Data['summary'][number]
  | Awaited<ReturnType<typeof getPerformanceRanking>>[number]
type Query = z.infer<typeof signalSearch>
const grades = ['good', 'fair', 'poor'] as const
const colors = ['bg-emerald-500', 'bg-amber-400', 'bg-rose-500']
const text = [
  'text-emerald-700 dark:text-emerald-400',
  'text-amber-700 dark:text-amber-400',
  'text-rose-700 dark:text-rose-400',
]

function display(metric: Vital, value: number) {
  if (metric === 'CLS') return String(Number(value.toFixed(4)))
  return value >= 1000
    ? Number((value / 1000).toFixed(2)) + ' s'
    : Math.round(value) + ' ms'
}
function grade(row: Row) {
  const [good, poor] = thresholds[row.metric]
  return row.p75 <= good ? 0 : row.p75 > poor ? 2 : 1
}
function gradeCounts(row: Row) {
  return [row.good, row.samples - row.good - row.poor, row.poor]
}
function Distribution({ row }: { row: Row }) {
  const { t } = useTranslation()
  const counts = gradeCounts(row)
  const label = counts
    .map((n, i) => t('performance.' + grades[i]) + ' ' + n.toLocaleString())
    .join(' · ')
  return (
    <div
      className="flex h-2 overflow-hidden rounded-full bg-muted"
      title={label}
      role="img"
      aria-label={label}
    >
      {counts.map((n, i) => (
        <div
          key={i}
          className={colors[i]}
          style={{ width: (n / row.samples) * 100 + '%' }}
        />
      ))}
    </div>
  )
}

function Trend({ data, metric }: { data: Data; metric: Vital }) {
  const { labels, trend, interval } = data
  const canvas = useRef<HTMLCanvasElement>(null)
  const { t } = useTranslation()
  useEffect(() => {
    const points = labels.map<number | null>(() => null)
    for (const row of trend)
      if (row.metric === metric) points[row.bucket] = row.p75
    const styles = getComputedStyle(document.documentElement)
    const color = styles.getPropertyValue('--muted-foreground').trim()
    const chart = new Chart(canvas.current!, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: metric + ' P75',
            data: points,
            fill: true,
            borderWidth: 2,
            borderColor: '#4f46e5',
            backgroundColor: 'rgba(99,102,241,.07)',
            pointRadius: points.length > 40 ? 2 : 3,
            pointBackgroundColor: '#4f46e5',
          },
        ],
      },
      options: {
        animation: false,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: 'index' },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color,
              maxTicksLimit: 7,
              maxRotation: 0,
              callback: (_, i) => {
                const label = labels[i]
                if (interval === 'month') return label.slice(0, 7)
                return label.includes(' ') ? label.slice(11) : label.slice(5)
              },
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: styles.getPropertyValue('--border').trim() },
            ticks: {
              color,
              maxTicksLimit: 5,
              callback: (n) => display(metric, Number(n)),
            },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                metric + ' P75 · ' + display(metric, Number(ctx.raw)),
            },
          },
        },
      },
    })
    return () => chart.destroy()
  }, [labels, trend, interval, metric])
  return (
    <div className="relative h-46 sm:h-60 lg:h-72">
      <canvas
        ref={canvas}
        role="img"
        aria-label={metric + ' ' + t('performance.trend')}
      />
    </div>
  )
}

export function Performance({
  siteId,
  data,
  filters,
  search,
  apply,
  play,
}: {
  siteId: string
  data: Data
  filters: z.infer<typeof sharedSearch>
  search: Query
  apply: (q: Query) => void
  play: (point: ReplayPoint) => ReactNode
}) {
  const { t, i18n } = useTranslation()
  const metric =
    search.vital ??
    vitals.find((m) => data.summary.some((r) => r.metric === m)) ??
    'LCP'
  const selected = data.summary.find((r) => r.metric === metric)
  const breakdown = search.breakdown ?? 'path'
  const request = { ...filters, siteId, at: data.at }
  const table = useQuery({
    queryKey: ['signals', siteId, 'ranking', breakdown, request],
    queryFn: ({ signal }) =>
      getPerformanceRanking({ data: { ...request, breakdown }, signal }),
    enabled: !!selected,
    staleTime: Infinity,
    // Keep the same dimension visible during the periodic refresh.
    placeholderData: (previous, query) =>
      query?.queryKey[3] === breakdown ? previous : undefined,
  })
  const ranking = table.data?.filter((r) => r.metric === metric) ?? []
  const showReplay = ranking.some((row) => row.replay[0])
  const [showReplayHint, setShowReplayHint] = useState(false)
  const [good, poor] = thresholds[metric]
  if (!data.summary.length) {
    if (!data.enabled) return null
    const clear = () => {
      const reset = Object.fromEntries(
        Object.keys(sharedSearch.shape).map((key) => [key, undefined]),
      )
      apply({ ...reset, period: '90d' })
    }
    return (
      <section className="panel space-y-4 p-10 text-center text-sm">
        <p className="text-muted-foreground">
          {t(data.hasSamples ? 'performance.noResults' : 'performance.empty')}
        </p>
        {data.hasSamples ? (
          <Button variant="outline" onClick={clear}>
            {t('performance.clear')}
          </Button>
        ) : (
          <Button variant="outline" asChild>
            <Link to="/sites/$siteId/settings" params={{ siteId }} hash="general">
              {t('performance.install')}
            </Link>
          </Button>
        )}
      </section>
    )
  }
  function card(key: Vital, index: number) {
    const row = data.summary.find((r) => r.metric === key)
    return (
      <button
        key={key}
        aria-pressed={metric === key}
        onClick={() => apply({ vital: key })}
        title={t('performance.' + key)}
        className={cn(
          'min-w-0 space-y-1.5 rounded-lg p-2 text-left hover:bg-muted aria-pressed:bg-muted lg:col-span-1',
          index < 3 ? 'col-span-2' : 'col-span-3',
        )}
      >
        <span className="flex items-baseline justify-between gap-1">
          <strong className="text-xs sm:text-sm">{key}</strong>
          {row && (
            <span className={cn('hidden text-xs sm:inline', text[grade(row)])}>
              {t('performance.' + grades[grade(row)])}
            </span>
          )}
        </span>
        <span className="hidden text-xs text-muted-foreground lg:block">
          {t('performance.' + key)}
        </span>
        {row ? (
          <>
            <span className="block text-base font-semibold sm:text-xl">
              {display(key, row.p75)}
            </span>
            <Distribution row={row} />
          </>
        ) : (
          <span className="block text-xs text-muted-foreground">
            <span className="sm:hidden">—</span>
            <span className="hidden sm:inline">
              {t(key === 'INP' ? 'performance.noInteraction' : 'performance.missing')}
            </span>
          </span>
        )}
      </button>
    )
  }
  return (
    <>
      <section className="panel space-y-3 p-2 sm:space-y-4 sm:p-4">
        <div className="grid grid-cols-6 gap-1 sm:gap-3 lg:grid-cols-5">
          {vitals.map(card)}
        </div>
        {selected ? (
          <div className="space-y-3 px-1 sm:px-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1 font-semibold">
                {metric} · {t('performance.trend')}
                <HelpTip label="P75">
                  {t('performance.scope')} · {t('performance.explain')}
                </HelpTip>
              </h2>
              <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {grades.map((g, i) => (
                  <span key={g} className="flex items-center gap-1">
                    <span className={cn('size-2 rounded-full', colors[i])} />
                    {t('performance.' + g)}
                    {i === 0
                      ? ' ≤ ' + display(metric, good)
                      : i === 2
                        ? ' > ' + display(metric, poor)
                        : ''}
                  </span>
                ))}
              </div>
            </div>
            <Trend data={data} metric={metric} />
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer py-1 hover:text-foreground">
                {t('performance.' + metric)} · {t('performance.samples')} {selected.samples.toLocaleString()}
              </summary>
              <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                {gradeCounts(selected).map((count, i) => (
                  <span key={grades[i]}>
                    {t('performance.' + grades[i])}{' '}
                    <b className={text[i]}>
                      {Number(((100 * count) / selected.samples).toFixed(1))}%
                    </b>
                  </span>
                ))}
                {selected.parts.length > 0 && <strong>{t('performance.average')}</strong>}
                {selected.parts.map((n, i) => (
                  <span key={i}>
                    {t('performance.' + metric + i)}{' '}
                    <span className="font-medium text-foreground">{Math.round(n)} ms</span>
                  </span>
                ))}
              </div>
            </details>
          </div>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            {t(metric === 'INP' ? 'performance.noInteraction' : 'performance.missing')}
          </p>
        )}
      </section>
      {selected && (
        <section className="panel overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-b px-3 sm:px-4">
            <h2 className="pt-3 font-semibold sm:pt-0">
              {metric} · {t('performance.ranking')}
            </h2>
            {showReplay && (
              <button
                className="mt-2 flex min-h-7 items-center gap-1 text-xs text-muted-foreground sm:hidden"
                aria-expanded={showReplayHint}
                onClick={() => setShowReplayHint(!showReplayHint)}
              >
                {t('performance.replay')}
                <CircleHelp className="size-3.5" />
              </button>
            )}
            {showReplay && showReplayHint && (
              <p className="mt-2 w-full text-xs text-muted-foreground sm:hidden">
                {t('performance.replayHint')}
              </p>
            )}
            <div className="card-tabs">
              {breakdowns.map((b) => (
                <button
                  key={b}
                  aria-pressed={breakdown === b}
                  onClick={() => apply({ breakdown: b })}
                >
                  {t(b === 'path' ? 'performance.path' : 'metrics.' + b)}
                </button>
              ))}
            </div>
          </div>
          <PanelContent
            pending={table.isPending}
            retry={table.isError ? () => void table.refetch() : undefined}
          >
            <div className="min-h-28 overflow-x-auto">
              <table className="w-full text-right text-sm tabular-nums max-sm:block sm:min-w-[590px]">
                <thead className="text-xs text-muted-foreground max-sm:sr-only">
                  <tr>
                    <th className="p-3 text-left">
                      {t(
                        breakdown === 'path'
                          ? 'performance.path'
                          : 'metrics.' + breakdown,
                      )}
                    </th>
                    <th className="p-3">P75</th>
                    <th className="w-1/4 p-3 text-left">
                      {t('performance.distribution')}
                    </th>
                    <th className="p-3">{t('performance.poor')} ↓</th>
                    <th className="p-3">{t('performance.samples')}</th>
                    {showReplay && (
                      <th className="p-3">
                        <div className="flex items-center justify-end gap-1">
                          {t('performance.replay')}
                          <HelpTip label={t('performance.replay')} className="max-sm:hidden">
                            {t('performance.replayHint')}
                          </HelpTip>
                        </div>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="max-sm:block">
                  {ranking.map((row) => (
                    <tr
                      key={JSON.stringify([row.domain, row.label])}
                      className="border-t hover:bg-muted/50 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto_auto] max-sm:items-center max-sm:gap-x-2 max-sm:p-3"
                    >
                      <td className="min-w-0 text-left sm:max-w-64 sm:p-3">
                        <button
                          className="block max-w-full truncate text-left hover:text-primary hover:underline"
                          title={row.label}
                          onClick={() =>
                            apply(
                              breakdown === 'path'
                                ? { path: row.label, host: row.domain }
                                : { [breakdown]: row.label },
                            )
                          }
                        >
                          {labelFor(i18n, breakdown, row.label) ||
                            t('common.unknown')}
                          {row.domain && (
                            <span className="block truncate text-xs text-muted-foreground">
                              {row.domain}
                            </span>
                          )}
                        </button>
                      </td>
                      <td
                        className={cn(
                          'whitespace-nowrap font-medium sm:p-3',
                          text[grade(row)],
                        )}
                      >
                        {display(metric, row.p75)}
                      </td>
                      <td className="max-sm:col-span-3 max-sm:row-start-2 max-sm:mt-2 sm:p-3">
                        <Distribution row={row} />
                      </td>
                      <td className="max-sm:row-start-3 max-sm:mt-2 max-sm:text-left max-sm:text-xs max-sm:text-muted-foreground sm:p-3">
                        <span className="sm:hidden">{t('performance.poor')} </span>
                        {row.poor.toLocaleString()}
                      </td>
                      <td className="max-sm:col-span-2 max-sm:row-start-3 max-sm:mt-2 max-sm:text-xs max-sm:text-muted-foreground sm:p-3">
                        <span className="sm:hidden">{t('performance.samples')} </span>
                        {row.samples.toLocaleString()}
                      </td>
                      {showReplay && (
                        <td className="sm:p-3">
                          {row.replay[0]
                            ? play({
                                visit: row.replay[0],
                                page: row.replay[1],
                                ms: 0,
                              })
                            : '—'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </PanelContent>
        </section>
      )}
    </>
  )
}
