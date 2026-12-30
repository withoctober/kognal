import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Chart } from 'chart.js'
import { getAdOverview, getAdDetails, getAdTraffic } from '../api/adsense'
import type { StatsQuery } from '../model'
import { countryName } from '../lib/country'
import { ProviderIcon } from './integration-picker'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { LoadingStatus } from './loading'

type Report = NonNullable<Awaited<ReturnType<typeof getAdDetails>>>
type Metric = 'revenue' | 'rpm' | 'impressions' | 'ctr'
const tabs = {
  trend: 'analytics.adTrend',
  page: 'metrics.pages',
  country: 'metrics.country_tab',
  device: 'metrics.device_tab',
} as const
type Tab = keyof typeof tabs
const metrics = {
  revenue: 'analytics.adRevenue',
  rpm: 'Page RPM',
  impressions: 'analytics.adImpressions',
  ctr: 'analytics.adCtr',
} as const

function Trend({
  report,
  prior,
  metric,
  visits,
  format,
}: {
  report: Report
  prior?: Report | null
  metric: Metric
  visits?: Record<string, number>
  format: (n: number | null) => string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { t } = useTranslation()
  useEffect(() => {
    const el = canvas.current!
    const style = getComputedStyle(el)
    const color = style.getPropertyValue('--muted-foreground')
    const grid = { color: style.getPropertyValue('--border') }
    const ticks = { color, maxTicksLimit: 5 }
    function values(r: Report) {
      const map = new Map(r.items.map((row) => [row.label, row]))
      return r.days.map(
        (day) =>
          map.get(day)?.[metric] ??
          (metric === 'rpm' || metric === 'ctr' ? null : 0),
      )
    }
    const other = visits
      ? report.days.map((day) => visits[day] ?? 0)
      : prior
        ? values(prior)
        : null
    const chart = new Chart(el, {
      type: 'line',
      data: {
        labels: report.days,
        datasets: [
          {
            label: metric === 'rpm' ? 'Page RPM' : t(metrics[metric]),
            data: values(report),
            borderColor: '#6962ff',
            backgroundColor: '#6962ff16',
            fill: true,
          },
          ...(other
            ? [
                {
                  label: visits
                    ? 'Kognal · ' + t('metrics.pageviews')
                    : t('analytics.adPrior'),
                  data: other,
                  yAxisID: visits ? 'views' : 'y',
                  borderColor: '#9396aa',
                  borderDash: [5, 4],
                },
              ]
            : []),
        ],
      },
      options: {
        animation: false,
        responsive: true,
        maintainAspectRatio: false,
        interaction: { intersect: false, mode: 'index' },
        elements: {
          line: { borderWidth: 2 },
          point: { radius: report.days.length === 1 ? 4 : 0, hoverRadius: 4 },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: {
              ...ticks,
              maxRotation: 0,
              callback: (_, i) => report.days[i]?.slice(5),
            },
          },
          y: {
            beginAtZero: true,
            grid,
            ticks: { ...ticks, callback: (n) => format(Number(n)) },
          },
          ...(visits
            ? {
                views: {
                  position: 'right' as const,
                  beginAtZero: true,
                  grid: { display: false },
                  ticks,
                },
              }
            : {}),
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const compare = ctx.datasetIndex === 1
                const label =
                  compare && prior && !visits
                    ? prior.days[ctx.dataIndex]
                    : ctx.dataset.label
                return (
                  label +
                  ' · ' +
                  (compare && visits
                    ? ctx.formattedValue
                    : format(ctx.parsed.y))
                )
              },
            },
          },
        },
      },
    })
    return () => chart.destroy()
  }, [report, prior, metric, visits, format, t])
  return (
    <div className="h-48 sm:h-56">
      <canvas ref={canvas} aria-label={t('analytics.adTrend')} />
    </div>
  )
}

function Breakdown({
  query,
  tab,
}: {
  query: StatsQuery
  tab: Exclude<Tab, 'trend'>
}) {
  const { t, i18n } = useTranslation()
  const [sort, setSort] = useState<'revenue' | 'views' | 'rpm'>('revenue')
  const [asc, setAsc] = useState(false)
  const [visible, setVisible] = useState(10)
  const { data, isError, refetch } = useQuery({
    queryKey: ['adsense', query.siteId, 'detail', query, tab],
    queryFn: () => getAdDetails({ data: { query, tab } }),
    staleTime: 600000,
    retry: false,
  })
  if (isError)
    return (
      <Button variant="link" onClick={() => refetch()}>
        {t('common.couldntLoadRetry')}
      </Button>
    )
  if (data === undefined)
    return <LoadingStatus>{t('common.loading')}</LoadingStatus>
  if (!data)
    return <p>{t(tab === 'page' ? 'analytics.adPages' : 'common.noData')}</p>
  const money = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: data.currency,
  })
  const rows = data.items.slice().sort((a, b) => {
    const x = a[sort],
      y = b[sort]
    return x === null
      ? Number(y !== null)
      : y === null
        ? -1
        : (x - y) * (asc ? 1 : -1)
  })
  const devices: Record<string, string> = {
    Desktop: t('heatmaps.desktop'),
    HighEndMobile: t('analytics.mobile'),
    Tablet: t('heatmaps.tablet'),
  }
  const columns = {
    revenue: t('analytics.adRevenue'),
    views: t('metrics.pageviews'),
    rpm: 'Page RPM',
  }
  return (
    <>
      {tab === 'page' && (
        <p className="text-xs text-muted-foreground">
          {t('analytics.adPages')} {data.from} – {data.to}
        </p>
      )}
      {data.partial && (
        <p className="text-xs text-amber-700">{t('analytics.adPartial')}</p>
      )}
      {!rows.length ? (
        <p>{t('common.noData')}</p>
      ) : (
        <div className="max-h-96 overflow-auto">
          <table className="w-full whitespace-nowrap text-right text-[13px] tabular-nums [&_td]:py-2 [&_th]:py-2 [&_th]:font-medium">
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th className="text-left">{t(tabs[tab])}</th>
                {(Object.keys(columns) as (keyof typeof columns)[]).map((k) => (
                  <th key={k} className={k === 'views' ? 'max-sm:hidden' : ''}>
                    <button
                      onClick={() => {
                        setAsc(k === sort ? !asc : false)
                        setSort(k)
                      }}
                    >
                      {columns[k]}
                      {sort === k ? (asc ? ' ↑' : ' ↓') : ''}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, visible).map((row) => (
                <tr key={row.label} className="border-t hover:bg-muted/40">
                  <td
                    className="max-w-36 truncate pr-2 text-left sm:max-w-80"
                    title={row.label}
                  >
                    {tab === 'country'
                      ? countryName(i18n, row.label)
                      : tab === 'device'
                        ? (devices[row.label] ?? row.label)
                        : row.label}
                  </td>
                  <td>{money.format(row.revenue)}</td>
                  <td className="max-sm:hidden">
                    {row.views.toLocaleString(i18n.language)}
                  </td>
                  <td>{row.rpm == null ? '—' : money.format(row.rpm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > visible && (
            <Button
              variant="ghost"
              className="w-full"
              onClick={() => setVisible(visible + 50)}
            >
              {t('analytics.adMore', { count: rows.length - visible })}
            </Button>
          )}
        </div>
      )}
    </>
  )
}

export function AdSensePanel({
  params,
  installed,
  refreshInterval,
}: {
  params: StatsQuery
  installed: boolean
  refreshInterval: number | false
}) {
  const { t, i18n } = useTranslation()
  const [tab, setTab] = useState<Tab>('trend')
  const [metric, setMetric] = useState<Metric>('revenue')
  const [traffic, setTraffic] = useState(false)
  const {
    siteId,
    period,
    from,
    to,
    offset,
    compare,
    compareFrom,
    compareTo,
    matchDay,
  } = params
  const query: StatsQuery = {
    siteId,
    period,
    from,
    to,
    offset,
    compare,
    compareFrom,
    compareTo,
    matchDay,
    metric: 'uv',
  }
  const todayOnly = period === '24h'
  const key = ['adsense', siteId, query]
  const overview = useQuery({
    queryKey: key,
    queryFn: () => getAdOverview({ data: query }),
    retry: false,
    staleTime: 600000,
    refetchInterval: refreshInterval
      ? Math.max(600000, refreshInterval)
      : false,
  })
  const showTraffic = !todayOnly && installed && traffic && tab === 'trend'
  const visits = useQuery({
    queryKey: [...key, 'traffic'],
    queryFn: () => getAdTraffic({ data: query }),
    enabled: showTraffic,
    staleTime: 30000,
    refetchInterval: refreshInterval ? Math.max(600000, refreshInterval) : false,
    retry: false,
  })
  const data = overview.data?.report
  const prior = overview.data?.prior
  const comparison =
    prior && data && prior.currency === data.currency &&
    prior.days.length === data.days.length &&
    !prior.partial &&
    !data.partial &&
    prior.items.length
      ? prior
      : null
  const money = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: data?.currency ?? 'USD',
  })
  const count = (n: number) => Math.round(n).toLocaleString(i18n.language)
  const format = (k: Metric, n: number | null) =>
    n == null
      ? '—'
      : k === 'ctr'
        ? n.toFixed(2) + '%'
        : k === 'impressions'
          ? count(n)
          : money.format(n)
  function stat(k: Metric, extra: string) {
    const value = data!.totals[k]
    const old = comparison?.totals[k]
    const change =
      value == null || old == null
        ? null
        : k === 'ctr'
          ? value - old
          : old
            ? ((value - old) * 100) / old
            : null
    return (
      <button
        key={k}
        className="min-w-0 self-stretch content-start rounded-md p-2 text-left hover:bg-muted aria-pressed:bg-muted"
        aria-pressed={metric === k && tab === 'trend'}
        onClick={() => {
          setTab('trend')
          setMetric(k)
        }}
      >
        <span className="text-xs font-medium text-muted-foreground">
          {k === 'rpm' ? 'Page RPM' : t(metrics[k])}
        </span>
        <span className="flex flex-wrap items-baseline gap-x-2">
          <strong className="text-lg font-semibold sm:text-xl">
            {format(k, value)}
          </strong>
          {change != null && (
            <span
              className={
                'text-xs ' +
                (change < 0
                  ? 'text-rose-600'
                  : change > 0
                    ? 'text-emerald-600'
                    : 'text-muted-foreground')
              }
            >
              {change > 0 ? '↑ ' : change < 0 ? '↓ ' : ''}
              {Math.abs(change).toFixed(1)}
              {k === 'ctr' ? t('analytics.percentagePoints') : '%'}
            </span>
          )}
        </span>
        <span className="text-xs text-muted-foreground">{extra}</span>
      </button>
    )
  }
  return (
    <section className="panel min-w-0 space-y-3 p-4 text-sm sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 font-semibold">
          <ProviderIcon provider="adsense" />
          Google AdSense
          {todayOnly && (
            <span className="text-primary">· {t('analytics.adToday')}</span>
          )}
          <HelpTip label="Google AdSense">{t('analytics.adHint')}</HelpTip>
        </h2>
        {!todayOnly && (
          <div className="flex flex-wrap gap-1">
            {(Object.keys(tabs) as Tab[]).map((k) => (
              <Button
                key={k}
                size="sm"
                className="px-1.5 text-xs sm:px-2"
                variant={tab === k ? 'secondary' : 'ghost'}
                aria-pressed={tab === k}
                onClick={() => setTab(k)}
              >
                {t(tabs[k])}
              </Button>
            ))}
          </div>
        )}
      </div>
      {todayOnly && (
        <p className="text-xs text-muted-foreground">
          {t('analytics.adTodayHint')}
        </p>
      )}
      {data && (
        <p className="text-xs text-muted-foreground">
          {data.host} · {data.currency} · {data.timezone} · {data.from}
          {data.to !== data.from && ' – ' + data.to}
          {' · '}
          {t('analytics.reportFetched', {
            time: new Date(data.fetchedAt).toLocaleString(i18n.language, {
              timeZone: data.timezone,
              hour12: false,
            }),
          })}
          {' · '}
          {t('analytics.adDelay')}
        </p>
      )}
      {overview.isPending ? (
        <LoadingStatus>{t('common.loading')}</LoadingStatus>
      ) : overview.data?.error === 'revoked' ? (
        <a
          className="text-primary"
          href={'/sites/' + siteId + '/settings#integrations'}
        >
          {t('analytics.googleAuthorizationExpiredPleaseReconnect')}
        </a>
      ) : overview.isError || overview.data?.error ? (
        <Button variant="link" onClick={() => overview.refetch()}>
          {t('common.couldntLoadRetry')}
        </Button>
      ) : !data || !data.items.length ? (
        <p>{t('analytics.adWaiting')}</p>
      ) : todayOnly ? (
        <strong className="block text-2xl tabular-nums">{money.format(data.totals.revenue)}</strong>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-1 border-y py-3 tabular-nums sm:grid-cols-4">
            {stat(
              'revenue',
              t('analytics.adAverage', {
                value: money.format(data.totals.revenue / data.days.length),
              }),
            )}
            {stat(
              'rpm',
              t('metrics.pageviews') + ' ' + count(data.totals.views),
            )}
            {stat(
              'impressions',
              t('analytics.adAverage', {
                value: count(data.totals.impressions / data.days.length),
              }),
            )}
            {stat(
              'ctr',
              t('analytics.clicks') + ' ' + count(data.totals.clicks),
            )}
          </div>
          {data.partial && (
            <p className="text-xs text-amber-700">{t('analytics.adPartial')}</p>
          )}
          {tab === 'trend' ? (
            <>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span>
                  <span className="mr-1 inline-block w-4 border-t-2 border-[#6962ff] align-middle" />
                  {metric === 'rpm' ? 'Page RPM' : t(metrics[metric])}
                </span>
                {((!showTraffic && comparison) ||
                  (showTraffic && visits.data)) && (
                  <span>
                    <span className="mr-1 inline-block w-4 border-t-2 border-dashed border-[#9396aa] align-middle" />
                    {showTraffic
                      ? 'Kognal · ' + t('metrics.pageviews')
                      : t('analytics.adPrior')}
                  </span>
                )}
                {installed && (
                  <Button
                    size="xs"
                    className="ml-auto"
                    variant={showTraffic ? 'secondary' : 'ghost'}
                    aria-pressed={showTraffic}
                    onClick={() => setTraffic(!traffic)}
                  >
                    {t('analytics.adTraffic')}
                  </Button>
                )}
              </div>
              {showTraffic && visits.isError && (
                <Button variant="link" onClick={() => visits.refetch()}>
                  {t('common.couldntLoadRetry')}
                </Button>
              )}
              {!showTraffic && prior !== undefined && !comparison && (
                <p className="text-xs text-muted-foreground">
                  {t('analytics.edgeComparisonUnavailable')}
                </p>
              )}
              <Trend
                report={data}
                prior={showTraffic ? null : comparison}
                visits={showTraffic ? visits.data : undefined}
                metric={metric}
                format={(n) => format(metric, n)}
              />
            </>
          ) : (
            <Breakdown key={tab} tab={tab} query={query} />
          )}
          <p className="break-all text-xs text-muted-foreground">
            {t('analytics.adScope')}
          </p>
        </>
      )}
    </section>
  )
}
