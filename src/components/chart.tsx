import { formatRange } from '../i18n/format'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { CompactCount } from './common'
import { ReportTabs } from './report-tabs'
import { TrafficMetrics } from './traffic'
import { useEffect, useRef, useState } from 'react'
import {
  Chart,
  type ChartDataset,
  LineController,
  LineElement,
  CategoryScale,
  LinearScale,
  PointElement,
  Filler,
  Tooltip,
} from 'chart.js'
import { X } from 'lucide-react'
import {
  metrics,
  trafficMetrics,
  comparisons,
  intervals,
  type AnnotationCategory,
  type ChartAnnotation,
  type Comparison,
  type Interval,
  type Metric,
  type Period,
  type ReportOverview,
  type Trend,
} from '../model'
import { cn } from '../lib/utils'
import { comparisonIndices } from '../lib/chart'
import { Tip } from './ui/tooltip'
Chart.register(
  LineController,
  LineElement,
  CategoryScale,
  LinearScale,
  PointElement,
  Filler,
  Tooltip,
)

function format(
  tr: TFunction,
  numbers: Intl.NumberFormat,
  metric: Metric,
  value: number,
) {
  if (metric === 'bounce') return numbers.format(value) + '%'
  if (metric === 'duration') {
    const total = Math.max(0, Math.round(value))
    const mins = Math.floor(total / 60)
    const secs = total % 60
    return mins > 0
      ? tr('analytics.minutesSeconds', { minutes: mins, seconds: secs })
      : tr('analytics.seconds', { seconds: secs })
  }
  return numbers.format(value)
}
function Change({ report, metric }: { report: ReportOverview; metric: Metric }) {
  const { t: tr, i18n } = useTranslation()
  const numbers = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 2,
  })
  const prior = report.comparison ?? report.baseline
  if (!prior) return null
  const previous = prior.totals[metric],
    current = report.totals[metric]
  const bounce = metric === 'bounce'
  const delta = bounce
    ? current - previous
    : (100 * (current - previous)) / previous
  const missing =
    (!previous && !bounce) ||
    !prior.totals.visits ||
    (!report.totals.visits && !['pv', 'uv', 'visits'].includes(metric))
  const positive = bounce ? delta < 0 : delta > 0
  const magnitude = Math.abs(delta)
  const short = magnitude >= 1 ? Math.round(magnitude) : magnitude
  return (
    <span
      title={
        formatRange(i18n, prior.caption) +
        ' · ' +
        format(tr, numbers, metric, previous)
      }
      className={cn(
        'whitespace-nowrap text-[11px] tracking-tight sm:max-lg:text-xs xl:text-xs',
        missing || !delta
          ? 'text-muted-foreground'
          : positive
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-rose-600 dark:text-rose-400',
      )}
    >
      {missing ? (
        '—'
      ) : (
        <>
          {delta > 0 ? '↗ ' : delta < 0 ? '↘ ' : ''}
          <span className="text-muted-foreground">
            <span className="sm:hidden">{numbers.format(short)}</span>
            <span className="hidden sm:inline">{numbers.format(magnitude)}</span>
            {bounce ? tr('analytics.percentagePoints_overview') : '%'}
          </span>
        </>
      )}
    </span>
  )
}

function metricDates(range: Trend, other: Trend) {
  const sameYear = [range.to, other.from, other.to].every((date) => date.slice(0, 4) === range.from.slice(0, 4))
  const short = (date: string) => date.slice(sameYear ? 5 : 2).replaceAll('-', '/')
  return range.from === range.to ? short(range.from) : short(range.from) + ' – ' + short(range.to)
}

const annotationColors: Record<AnnotationCategory, string> = {
  release: '#10b981',
  experiment: '#f59e0b',
  marketing: '#0ea5e9',
  seo: '#8b5cf6',
  incident: '#e11d48',
  other: '#64748b',
}
const annotationPriority: AnnotationCategory[] = [
  'incident',
  'release',
  'experiment',
  'seo',
  'marketing',
  'other',
]
function annotationColor(items: ChartAnnotation[]) {
  for (const cat of annotationPriority) {
    if (items.some((a) => a.category === cat)) return annotationColors[cat]
  }
  return annotationColors.other
}
function formatAnnotationLine(tr: TFunction, ann: ChartAnnotation) {
  const cat = tr('analytics.annotationCategory_' + ann.category)
  const ver = ann.appVersion ? ` (${ann.appVersion})` : ''
  return `● [${cat}] ${ann.title}${ver}`
}

function tick(label: string, interval: Interval) {
  if (interval === 'minute' || interval === 'hour') return label.slice(11)
  return interval === 'month'
    ? label.slice(0, 7)
    : label.slice(5).replace('-', '/')
}
export function ChartPanel({
  report,
  period,
  metric,
  onMetric,
  compare,
  onStopCompare,
  onInterval,
}: {
  report: ReportOverview
  period: Period
  metric: Metric
  onMetric: (key: Metric) => void
  compare?: Comparison
  onStopCompare: () => void
  onInterval: (unit: Interval) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const numbers = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 2,
  })
  const mobilePercent = new Intl.NumberFormat(i18n.language, {
    maximumFractionDigits: 1,
  })
  function metricValue(key: Metric, totals = report.totals) {
    if (key === 'pv' || key === 'uv' || key === 'visits')
      return <CompactCount value={totals[key]} />
    if (!totals.visits) return '—'
    const full = format(tr, numbers, key, totals[key])
    if (key !== 'bounce' || totals.bounce < 1) return full
    return (
      <>
        <span className="sm:hidden" aria-hidden title={full}>
          {format(tr, mobilePercent, key, totals.bounce)}
        </span>
        <span className="max-sm:sr-only">{full}</span>
      </>
    )
  }
  const [category, setCategory] = useState('total')
  const categories = trafficMetrics(!!report.traffic?.machine)
  const title = report.traffic
    ? tr(categories[category])
    : tr(metrics[metric], { context: 'overview' })
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    const fill = ctx.createLinearGradient(0, 0, 0, 320)
    fill.addColorStop(0, 'rgba(95,90,255,.21)')
    fill.addColorStop(1, 'rgba(95,90,255,.01)')
    const series: Trend[] = report.comparison
      ? [report, report.comparison]
      : [report]
    const axis = [...report.series.map((s) => s.label), ...report.futureLabels]
    const prior = comparisonIndices(
      axis,
      report.comparison?.series.map((s) => s.label) ?? [],
      report.interval,
      period,
    )
    const seriesIndex = (dataset: number, index: number) =>
      dataset ? (prior[index] ?? -1) : index
    const partial =
      report.interval === 'hour'
        ? report.series.at(-1)?.label === `${report.today} ${report.asOf.slice(0, 2)}:00`
        : report.futureLabels.length > 0
    const labels = Array.from(
      { length: Math.max(axis.length, prior.length) },
      (_, i) => {
        const label = axis[i]
        if (!label) {
          const priorLabel = report.comparison?.series[seriesIndex(1, i)]?.label
          return priorLabel
            ? tr('analytics.comparisonPrefix') +
                tick(priorLabel, report.interval)
            : ''
        }
        if (
          report.interval === 'hour' &&
          axis.at(-1)?.slice(0, 10) !== report.from
        )
          return label.slice(5).replace('-', '/')
        return tick(label, report.interval)
      },
    )
    const styles = getComputedStyle(document.documentElement)
    const mutedColor = styles.getPropertyValue('--muted-foreground').trim() || '#77798a'
    const borderColor = styles.getPropertyValue('--border').trim() || '#ececf1'
    const cardColor = styles.getPropertyValue('--card').trim() || '#fff'
    const annotationsByIndex = new Map<number, ChartAnnotation[]>()
    if (!report.traffic && report.annotations?.length) {
      const bucketIndex = new Map(axis.map((label, i) => [label, i]))
      for (const ann of report.annotations) {
        const idx = bucketIndex.get(ann.bucket)
        if (idx === undefined) continue
        const list = annotationsByIndex.get(idx) ?? []
        list.push(ann)
        annotationsByIndex.set(idx, list)
      }
    }
    const chart = new Chart(ctx, {
      type: 'line',
      plugins: [
        {
          id: 'skipEmptyBuckets',
          beforeEvent(chart, args) {
            if (!args.inChartArea || args.event.x == null) return
            const index = chart.scales.x.getValueForPixel(args.event.x)
            // Don't snap back to the last populated point over future hours.
            if (
              index != null &&
              chart.data.datasets.every((s) => s.data[index] == null)
            )
              args.inChartArea = false
          },
        },
        {
          id: 'annotationMarkers',
          afterDatasetsDraw(chart) {
            if (!annotationsByIndex.size) return
            const { ctx: c, chartArea, scales } = chart
            c.save()
            for (const [index, items] of annotationsByIndex) {
              const x = scales.x.getPixelForValue(index)
              if (x < chartArea.left - 1 || x > chartArea.right + 1) continue
              const color = annotationColor(items)
              c.strokeStyle = color + '88'
              c.lineWidth = 1
              c.setLineDash([3, 3])
              c.beginPath()
              c.moveTo(x, chartArea.top + 8)
              c.lineTo(x, chartArea.bottom)
              c.stroke()
              c.setLineDash([])
              c.fillStyle = color
              c.strokeStyle = cardColor
              c.lineWidth = 1.5
              c.beginPath()
              c.arc(x, chartArea.top + 5, 3.5, 0, Math.PI * 2)
              c.fill()
              c.stroke()
            }
            c.restore()
          },
        },
      ],
      data: {
        labels,
        datasets: series.map<ChartDataset<'line'>>((group, i) => ({
          label: i ? tr('common.comparison') : tr('analytics.currentPeriod'),
          data: labels.map((_, index) => {
            const n = seriesIndex(i, index)
            const point = group.series[n]
            if (!point) return null
            return report.traffic
              ? ((i ? report.priorTraffic : report.traffic)?.counts[category]?.[
                  n
                ] ?? 0)
              : point[metric]
          }),
          borderWidth: 2,
          borderColor: i ? '#9396aa' : '#6962ff',
          borderDash: i ? [5, 4] : [],
          segment:
            !i && partial
              ? {
                  borderDash: ({ p1DataIndex }) =>
                    p1DataIndex === group.series.length - 1 ? [4, 4] : [],
                }
              : undefined,
          fill: !i,
          backgroundColor: i ? '#9396aa' : fill,
          clip: 5,
          pointBackgroundColor: i ? '#9396aa' : '#6962ff',
          pointBorderColor: styles.getPropertyValue('--card').trim() || '#fff',
          pointRadius: ({ dataIndex }) =>
            seriesIndex(i, dataIndex) === group.series.length - 1 &&
            (group.series.length === 1 || (!i && partial))
              ? 3
              : 0,
          pointHoverRadius: 4,
        })),
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              color: mutedColor,
              maxRotation: 0,
              maxTicksLimit:
                report.interval === 'minute' && labels.length === 24 * 60
                  ? 6
                  : 7,
            },
            border: { color: borderColor },
          },
          y: {
            min: 0,
            suggestedMax: 1,
            border: { display: false },
            grid: { color: borderColor },
            ticks: {
              maxTicksLimit: 5,
              precision: !report.traffic && metric === 'depth' ? 2 : 0,
              color: mutedColor,
              callback: (v) =>
                format(tr, numbers, report.traffic ? 'pv' : metric, +v),
            },
          },
        },
        plugins: {
          tooltip: {
            padding: 12,
            callbacks: {
              title: () => title,
              label: (ctx) => {
                const index = seriesIndex(ctx.datasetIndex, ctx.dataIndex)
                const point = series[ctx.datasetIndex]?.series[index]
                if (!point) return ''
                return (
                  ' ' +
                  point.label +
                  '   ' +
                  format(
                    tr,
                    numbers,
                    report.traffic ? 'pv' : metric,
                    Number(ctx.raw),
                  )
                )
              },
              afterBody: (items) => {
                const idx = items[0]?.dataIndex
                if (idx === undefined) return []
                const anns = annotationsByIndex.get(idx)
                if (!anns?.length) return []
                const lines = anns
                  .slice(0, 4)
                  .map((a) => formatAnnotationLine(tr, a))
                if (anns.length > 4) {
                  lines.push(
                    tr('analytics.annotationMore', { count: anns.length - 4 }),
                  )
                }
                return ['', ...lines]
              },
            },
          },
        },
      },
    })
    return () => chart.destroy()
  }, [report, period, metric, category, title, tr])
  return (
    <section className="panel pt-2">
      {report.traffic ? (
        <TrafficMetrics
          report={report}
          labels={categories}
          selected={category}
          select={setCategory}
        />
      ) : (
        <div className="overview-grid">
          {(Object.keys(metrics) as Metric[]).map((key) => (
            <button
              key={key}
              aria-pressed={key === metric}
              onClick={() => onMetric(key)}
            >
              <span
                className={cn(
                  'mx-1 flex h-full sm:mx-1.5 flex-col gap-1 rounded-md px-2 py-2 text-left hover:bg-muted sm:px-3 lg:px-1.5 xl:px-2',
                  key === metric && 'bg-muted',
                )}
              >
                <Tip
                  label={
                    key === 'uv'
                      ? report.totals.activeUsers != null
                        ? (report.totals.newUsers != null
                            ? tr('analytics.activeVisitorsSummary', {
                                active:
                                  report.totals.activeUsers.toLocaleString(
                                    i18n.language,
                                  ),
                                new: report.totals.newUsers.toLocaleString(
                                  i18n.language,
                                ),
                              })
                            : tr('analytics.activeVisitorsOnly', {
                                active:
                                  report.totals.activeUsers.toLocaleString(
                                    i18n.language,
                                  ),
                              })) +
                          ' · ' +
                          tr('analytics.visitorCountingHint')
                        : tr('analytics.visitorCountingHint')
                      : key === 'bounce'
                        ? tr('analytics.engagementRateHint', {
                            rate: numbers.format(
                              report.totals.engagement ??
                                Math.max(0, 100 - report.totals.bounce),
                            ),
                          })
                        : key === 'duration'
                          ? tr('analytics.visitDurationHint')
                          : undefined
                  }
                >
                  <span
                    className={cn(
                      'text-[11px] leading-4 font-semibold uppercase sm:text-xs',
                      key !== metric && 'text-muted-foreground',
                    )}
                  >
                    {tr(metrics[key], { context: 'overview' })}
                  </span>
                </Tip>
                <span className="flex flex-wrap items-baseline gap-x-1 sm:gap-x-1.5">
                  <span className="text-lg font-semibold tracking-tight sm:text-xl lg:text-lg xl:text-xl">
                    {metricValue(key)}
                  </span>
                  <Change report={report} metric={key} />
                </span>
                {report.comparison && (
                  <span className="flex flex-col gap-1 text-[11px] leading-4 text-muted-foreground">
                    <span title={formatRange(i18n, report.caption)}>{metricDates(report, report.comparison)}</span>
                    <span className="mt-1 text-base font-medium">{metricValue(key, report.comparison.totals)}</span>
                    <span title={formatRange(i18n, report.comparison.caption)}>{metricDates(report.comparison, report)}</span>
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="mx-4 mt-4 flex items-center justify-between gap-2 text-xs text-muted-foreground sm:mx-5">
        <div className="min-w-0 flex-1 space-y-1">
          <span className="flex items-center gap-2" title={formatRange(i18n, report.caption)}>
            <span className="w-4 shrink-0 border-t-2 border-[#6962ff]" />
            <span className="truncate">{title}</span>
            <span className="hidden sm:inline">{formatRange(i18n, report.caption)}</span>
            {!report.traffic && !!report.annotations?.length && (
              <Tip
                label={report.annotations
                  .slice(0, 5)
                  .map((a) => formatAnnotationLine(tr, a))
                  .join(' · ')}
              >
                <span className="inline-flex shrink-0 items-center gap-1 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  <span className="size-1.5 rounded-full bg-emerald-500" />
                  {tr('analytics.annotationCount', {
                    count: report.annotations.length,
                  })}
                </span>
              </Tip>
            )}
          </span>
          {report.comparison && (
            <Tip label={tr('analytics.stopComparing')}>
              <button
                onClick={onStopCompare}
                aria-label={tr('analytics.stopComparing')}
                className="flex max-w-full items-center gap-1 text-left hover:text-foreground"
              >
                <span className="mr-1 w-4 shrink-0 border-t-2 border-dashed border-[#9396aa]" />
                <span className="truncate">
                  {compare && tr(comparisons[compare])}
                  <span className={compare === 'custom' ? '' : 'hidden sm:inline'}>
                    {' · '}{formatRange(i18n, report.comparison.caption)}
                  </span>
                </span>
                <X size={13} className="shrink-0" />
              </button>
            </Tip>
          )}
        </div>
        {report.available.length > 1 && (
          <ReportTabs<Interval>
            active={report.interval}
            options={report.available.map((unit) => [
              unit,
              tr('analytics.by') + tr(intervals[unit]),
            ])}
            onChange={onInterval}
          />
        )}
      </div>
      <div className="trend-area mt-3 px-3 sm:px-5">
        <canvas ref={canvas} aria-label={title + ' ' + tr('metrics.trend')} />
      </div>
    </section>
  )
}
