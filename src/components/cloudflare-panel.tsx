import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react'
import { getEdgeDetails, getEdgeOverview } from '../api/cloudflare'
import type { StatsQuery } from '../model'
import { cn } from '../lib/utils'
import { labelFor } from '../lib/country'
import { ProviderIcon } from './integration-picker'
import { CrawlerIcon } from './row-icon'
import { compactCount } from '../i18n/format'
import { CompactCount, HelpTip } from './common'
import { PanelContent } from './loading'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'

type Overview = Awaited<ReturnType<typeof getEdgeOverview>>
type Totals = Overview['totals']
type Row = Awaited<ReturnType<typeof getEdgeDetails>>['items'][number]
const tabs = {
  bots: 'metrics.aiCrawlers',
  errors: 'analytics.httpErrors',
  paths: 'analytics.crawledPaths',
  top: 'analytics.topRequests',
  cache: 'analytics.cacheAnalysis',
} as const
type Tab = keyof typeof tabs

function bytes(value: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB']
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return Number(value.toFixed(value < 10 ? 2 : 1)) + ' ' + units[unit]
}
const percent = (ratio: number) => Number((ratio * 100).toFixed(1)) + '%'

function Summary({ data }: { data: Overview }) {
  const { t, i18n } = useTranslation()
  const { totals: m, prior } = data
  function stat(key: keyof Totals, title: string, detail: string) {
    const value = m[key]
    if (value == null) return null
    const before = prior?.[key]
    const isRate = key === 'hitRate'
    const delta =
      before != null && (before || isRate)
        ? (value - before) * (isRate ? 100 : 100 / before)
        : null
    const lowerBetter = key === 'errors' || key === 'blocked'
    return (
      <div className="min-w-0 @2xl:px-2 @4xl:px-4 @2xl:first:pl-0 @2xl:last:pr-0 @4xl:first:pl-0 @4xl:last:pr-0">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title}
        </p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 tabular-nums">
          <strong
            className="text-xl font-semibold"
            title={
              isRate ? percent(value) : value.toLocaleString(i18n.language)
            }
          >
            {isRate ? percent(value) : compactCount(value)}
          </strong>
          {delta != null && (
            <span
              title={
                isRate
                  ? percent(before!)
                  : before!.toLocaleString(i18n.language)
              }
              className={cn(
                'text-xs',
                !delta
                  ? 'text-muted-foreground'
                  : delta < 0 === lowerBetter
                    ? 'text-emerald-600'
                    : 'text-rose-600',
              )}
            >
              {delta > 0 ? '↑ ' : delta < 0 ? '↓ ' : ''}
              {Number(Math.abs(delta).toFixed(1))}
              {isRate ? t('analytics.percentagePoints') : '%'}
            </span>
          )}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-y-4 border-y py-4 @2xl:grid-flow-col @2xl:auto-cols-fr @2xl:grid-cols-none @2xl:divide-x">
      {stat('count', t('analytics.edgeRequests'), bytes(m.bytes))}
      {stat('hitRate', t('analytics.cacheHitRate'), bytes(m.hitBytes))}
      {stat(
        'ai',
        t('metrics.aiCrawlers'),
        t('analytics.otherCrawlers', { value: compactCount(m.other) }),
      )}
      {stat(
        'blocked',
        t('analytics.threatsBlocked'),
        m.count
          ? t('analytics.edgeShare', {
              value: percent((m.blocked ?? 0) / m.count),
            })
          : '',
      )}
      {stat(
        'errors',
        t('analytics.httpErrors'),
        compactCount(m.client) + ' 4xx · ' + compactCount(m.server) + ' 5xx',
      )}
    </div>
  )
}

export function CloudflarePanel({
  params,
  refreshInterval,
}: {
  params: StatsQuery
  refreshInterval: number | false
}) {
  const { t } = useTranslation()
  const [selected, setTab] = useState<Tab>('bots')
  const [agent, setAgent] = useState<string>()
  const { siteId, period, from, to, offset, compare, compareFrom, compareTo } =
    params
  const query = {
    siteId,
    period,
    from,
    to,
    offset,
    compare,
    compareFrom,
    compareTo,
    matchDay: params.matchDay,
    metric: 'uv' as const,
  }
  const key = ['cloudflare', siteId, query]
  const summary = useQuery({
    queryKey: key,
    queryFn: () => getEdgeOverview({ data: query }),
    staleTime: 30000,
    retry: false,
    refetchInterval: refreshInterval
      ? Math.max(30000, refreshInterval)
      : (false as const),
  })
  const data = summary.data
  const available = (Object.keys(tabs) as Tab[]).filter((name) => {
    if (name === 'cache') return data?.cache !== null
    if (name === 'bots' || name === 'paths') return data?.bots !== null
    return true
  })
  const tab = available.includes(selected) ? selected : 'errors'
  const detailTab = tab === 'bots' || tab === 'cache' ? undefined : tab
  const details = useQuery({
    // Refresh details with their denominator, even for rolling windows.
    queryKey: [...key, detailTab, agent, data?.at],
    enabled: !!detailTab && !!data,
    retry: false,
    staleTime: Infinity,
    queryFn: () =>
      getEdgeDetails({ data: { query, at: data!.at, tab: detailTab!, agent } }),
  })
  const rows =
    tab === 'bots'
      ? data?.bots
      : tab === 'cache'
        ? data?.cache
        : details.data?.items
  const capped =
    tab === 'bots' ? data?.capped : !!detailTab && details.data?.capped
  function choose(next: Tab, crawler?: string) {
    setAgent(crawler)
    setTab(next)
  }
  const failed = summary.isError || (!!detailTab && details.isError)
  return (
    <section className="panel @container min-w-0 px-4 py-4 text-sm sm:px-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-1.5">
          <ProviderIcon provider="cloudflare" />
          <h2 className="font-semibold">Cloudflare</h2>
          <HelpTip label="Cloudflare">{t('analytics.edgeHint')}</HelpTip>
        </div>
        <div
          className="flex min-w-0 gap-0.5 overflow-x-auto sm:gap-1"
          role="group"
          aria-label="Cloudflare"
        >
          {available.map((name) => (
            <Button
              key={name}
              size="sm"
              className="px-1 text-xs text-muted-foreground aria-pressed:text-foreground sm:px-2 sm:text-[13px]"
              variant={name === tab ? 'secondary' : 'ghost'}
              aria-pressed={name === tab}
              onClick={() => choose(name)}
            >
              {t(tabs[name])}
            </Button>
          ))}
        </div>
      </div>
      {data && <Summary data={data} />}
      {data?.prior === null && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('analytics.edgeComparisonUnavailable')}
        </p>
      )}
      {tab === 'paths' && agent && (
        <Button
          variant="secondary"
          size="sm"
          className="mt-3"
          onClick={() => setAgent(undefined)}
        >
          {agent}
          <X />
        </Button>
      )}
      <PanelContent pending={!failed && (!rows || !data)}>
        {failed ? (
          <div
            role="alert"
            className="py-5 text-center text-sm text-muted-foreground"
          >
            {t('analytics.cloudflareUnavailable')}
            <Button
              variant="link"
              size="sm"
              onClick={() =>
                void (summary.isError ? summary : details).refetch()
              }
            >
              {t('common.retry')}
            </Button>
          </div>
        ) : (
          rows &&
          data && (
            <EdgeTable
              key={tab + (agent ?? '')}
              tab={tab}
              rows={rows}
              totals={data.totals}
              drill={(name) => choose('paths', name)}
            />
          )
        )}
      </PanelContent>
      {capped && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('analytics.edgeLimit')}
        </p>
      )}
    </section>
  )
}

function EdgeTable({
  tab,
  rows,
  totals,
  drill,
}: {
  tab: Tab
  rows: Row[]
  totals: Totals
  drill: (name: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [filter, setFilter] = useState(0)
  const [expanded, setExpanded] = useState<string>()
  const [sort, setSort] = useState<{ key: Field; asc: boolean }>({
    key: 'count',
    asc: false,
  })
  const [open, setOpen] = useState(false)
  const [requestedPage, setPage] = useState(0)
  const list = filter
    ? rows.filter((row) => Math.floor(row.status! / 100) === filter)
    : rows
  const errorTotal =
    filter === 4 ? totals.client : filter === 5 ? totals.server : totals.errors
  const purposes = (row: Row) => labelFor(i18n, 'purpose', row.purpose!)
  const fields = {
    label: {
      title:
        tab === 'bots'
          ? t('analytics.crawler')
          : tab === 'cache'
            ? t('analytics.cacheStatus')
            : t('analytics.pagePath'),
      value: (r: Row) => r.label,
    },
    purpose: { title: t('analytics.crawlerType'), value: purposes },
    count: { title: t('analytics.requests'), value: (r: Row) => r.count },
    bytes: { title: t('analytics.transfer'), value: (r: Row) => r.bytes },
    success: { title: '2xx/3xx', value: (r: Row) => r.success! },
    failed: { title: '4xx/5xx', value: (r: Row) => r.failed! },
    status: { title: t('metrics.httpStatus'), value: (r: Row) => r.status! },
    agents: {
      title: t('analytics.crawlerCount'),
      value: (r: Row) => r.agents!.length,
    },
    rate: {
      title: t('analytics.crawlSuccess'),
      value: (r: Row) => r.success! / r.count,
    },
    hitRate: {
      title: t('analytics.cacheHitRate'),
      value: (r: Row) => r.hits! / r.count,
    },
    share: {
      title: t('analytics.share'),
      value: (r: Row) =>
        r.count / (tab === 'errors' ? errorTotal : totals.count),
    },
    byteShare: {
      title: t('analytics.transferShare'),
      value: (r: Row) => r.bytes / totals.bytes,
    },
  }
  type Field = keyof typeof fields
  const columns: Record<Tab, Field[]> = {
    bots: ['label', 'purpose', 'count', 'success', 'failed', 'bytes'],
    errors: ['label', 'status', 'count', 'share', 'bytes'],
    paths: ['label', 'count', 'agents', 'rate', 'bytes'],
    top: [
      'label',
      'count',
      ...(list[0]?.hits == null ? [] : ['hitRate' as const]),
      'bytes',
      'byteShare',
    ],
    cache: ['label', 'count', 'share', 'bytes'],
  }
  const sorted = [...list].sort((a, b) => {
    const { value } = fields[sort.key]
    const x = value(a),
      y = value(b)
    const diff =
      typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), i18n.language)
    return (sort.asc ? diff : -diff) || a.label.localeCompare(b.label)
  })
  function cell(row: Row, key: Field, full: boolean) {
    if (key === 'label') {
      if (tab === 'bots')
        return (
          <button
            className="flex items-center gap-2.5 text-left hover:text-primary"
            onClick={() => {
              setOpen(false)
              drill(row.label)
            }}
          >
            <CrawlerIcon platform={row.platform!} />
            <span>
              <span className="font-medium">{row.label}</span>
              <span className="block text-xs text-muted-foreground">
                {row.platform}
                <span className="sm:hidden"> · {purposes(row)}</span>
              </span>
            </span>
          </button>
        )
      if (tab === 'paths')
        return (
          <div>
            <button
              className="flex items-center gap-1 text-left hover:text-primary"
              aria-expanded={expanded === row.label}
              onClick={() =>
                setExpanded(expanded === row.label ? undefined : row.label)
              }
            >
              <ChevronDown
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground',
                  expanded === row.label && 'rotate-180',
                )}
              />
              <span className="max-w-36 truncate sm:max-w-72" title={row.label}>
                {row.label}
              </span>
            </button>
            {expanded === row.label && (
              <div className="mt-2 flex max-w-80 flex-wrap gap-1">
                {row.agents!.map((a) => (
                  <button
                    key={a}
                    className="rounded bg-muted px-2 py-1 text-xs hover:text-primary"
                    onClick={() => {
                      setOpen(false)
                      drill(a)
                    }}
                  >
                    {a}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      return (
        <span className="block max-w-36 truncate sm:max-w-80" title={row.label}>
          {row.label}
        </span>
      )
    }
    if (key === 'purpose')
      return (
        <span className="rounded-full bg-muted px-2 py-1 text-xs">
          {purposes(row)}
        </span>
      )
    if (key === 'status')
      return (
        <span
          className={row.status! >= 500 ? 'text-rose-600' : 'text-amber-600'}
        >
          {row.status}
        </span>
      )
    if (key === 'bytes') return bytes(row.bytes)
    const value = Number(fields[key].value(row))
    if (!Number.isFinite(value)) return '—'
    if (['rate', 'share', 'hitRate', 'byteShare'].includes(key))
      return percent(value)
    return (
      <span className={key === 'failed' && value ? 'text-rose-600' : undefined}>
        {full ? value.toLocaleString(i18n.language) : <CompactCount value={value} />}
      </span>
    )
  }
  const perPage = 50
  const page = Math.min(
    requestedPage,
    Math.max(0, Math.ceil(sorted.length / perPage) - 1),
  )
  function table(full: boolean) {
    const items = full
      ? sorted.slice(page * perPage, (page + 1) * perPage)
      : sorted.slice(0, 10)
    return (
      <>
        {tab === 'errors' && (
          <div className="mt-2 flex justify-end gap-1">
            {[0, 4, 5].map((n) => (
              <Button
                key={n}
                size="xs"
                variant={filter === n ? 'secondary' : 'ghost'}
                aria-pressed={filter === n}
                onClick={() => {
                  setFilter(n)
                  setPage(0)
                }}
              >
                {n ? n + 'xx' : t('common.all')}
              </Button>
            ))}
          </div>
        )}
        {!items.length ? (
          <p className="py-8 text-center text-muted-foreground">
            {t('common.noData')}
          </p>
        ) : (
          <div
            key={full ? page : 0}
            className={cn('relative overflow-auto', full && 'max-h-[65dvh]')}
          >
            <table className="w-full whitespace-nowrap text-right text-[13px] tabular-nums [&_td]:px-2 [&_td]:py-2.5 [&_th]:px-2 [&_th]:py-3 [&_tr>:first-child]:pl-0 [&_tr>:last-child]:pr-0">
              <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
                <tr className="border-b">
                  {columns[tab].map((key) => (
                    <th
                      key={key}
                      scope="col"
                      className={cn(
                        'font-medium',
                        (key === 'label' || key === 'purpose') && 'text-left',
                        key === 'purpose' && 'max-sm:hidden',
                      )}
                      aria-sort={
                        sort.key === key
                          ? sort.asc
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      <button
                        className="inline-flex items-center gap-1 hover:text-foreground"
                        onClick={() => {
                          setSort({
                            key,
                            asc:
                              key === sort.key
                                ? !sort.asc
                                : key === 'label' || key === 'purpose',
                          })
                          setPage(0)
                        }}
                      >
                        {fields[key].title}
                        {sort.key === key &&
                          (sort.asc ? (
                            <ArrowUp size={13} />
                          ) : (
                            <ArrowDown size={13} />
                          ))}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {items.map((row) => (
                  <tr
                    key={(row.status ?? '') + row.label}
                    className="hover:bg-muted/35"
                  >
                    {columns[tab].map((key) => (
                      <td
                        key={key}
                        className={cn(
                          (key === 'label' || key === 'purpose') && 'text-left',
                          key === 'purpose' && 'max-sm:hidden',
                          key === 'count'
                            ? 'font-medium'
                            : key !== 'label' && 'text-muted-foreground',
                        )}
                      >
                        {cell(row, key, full)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {full && sorted.length > perPage && (
          <div className="flex items-center justify-end gap-2">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('common.previousPage')}
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft />
            </Button>
            {page + 1} / {Math.ceil(sorted.length / perPage)}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('common.nextPage')}
              disabled={(page + 1) * perPage >= sorted.length}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
        )}
      </>
    )
  }
  return (
    <>
      {table(false)}
      {sorted.length > 10 && (
        <div className="border-t pt-2 text-center">
          <Button
            variant="ghost"
            size="sm"
            className="text-muted-foreground"
            onClick={() => {
              setPage(0)
              setOpen(true)
            }}
          >
            {t('analytics.edgeShowAll', { count: sorted.length })}
          </Button>
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto text-sm sm:max-w-4xl"
          aria-describedby={undefined}
        >
          <DialogTitle>Cloudflare · {t(tabs[tab])}</DialogTitle>
          {open && table(true)}
        </DialogContent>
      </Dialog>
    </>
  )
}
