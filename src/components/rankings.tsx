import { useTranslation } from 'react-i18next'
import {Link, useParams, useSearch} from '@tanstack/react-router'
import {sharedSearch} from '../lib/replays'
import { lazy, Suspense, useState } from 'react'
import { hashKey, useQuery } from '@tanstack/react-query'
import { getPageDetails, getRanking } from '../api/analytics'
import { LoadingStatus } from './loading'
import { ArrowLeft, ChartNoAxesColumn, ChevronLeft, ChevronRight, ChevronDown, Check, Maximize, Play } from 'lucide-react'
import { sourceFor } from '../lib/source'
import { CompactCount, HelpTip, Picker } from './common'
import { RowIcon } from './row-icon'
import { cn } from '../lib/utils'
import {
  dimensions,
  previewDimensions,
  unpack,
  type Dimension,
  type Filters,
  type Report,
  type Row,
  type StatsQuery,
} from '../model'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Tip } from './ui/tooltip'
import { isDirectSource, labelFor } from '../lib/country'
export { labelFor }

const World = lazy(() =>
  import('./world').then((m) => ({ default: m.World })),
)

export type Apply = (values: Partial<Filters>) => void
function ReplayLink({path,host}:{path:string;host?:string}){
  const { t: tr } = useTranslation()
 const {siteId}=useParams({from:'/sites/$siteId'})
 const search=sharedSearch.parse(useSearch({strict:false}))
 return (
   <Tip label={tr('analytics.viewPageReplays')}>
     <Link
       to="/sites/$siteId/replays"
       params={{ siteId }}
       search={{ ...search, path, host: host || search.host }}
       aria-label={tr('replays.playFor', { time: path })}
       className="inline-flex rounded p-1 text-primary hover:bg-primary/10"
     >
       <Play size={14} />
     </Link>
   </Tip>
 )
}
function formatShortDuration(tr: ReturnType<typeof useTranslation>['t'], value: number) {
  const total = Math.max(0, Math.round(value))
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return mins > 0
    ? tr('analytics.minutesSeconds', { minutes: mins, seconds: secs })
    : tr('analytics.seconds', { seconds: secs })
}
function RankingRows({
  dim,
  rows,
  total,
  onPick,
  details,
}: {
  dim: Dimension
  rows: Row[]
  total: number
  onPick: (label: string) => void
  details: boolean
}) {
  const { t: tr, i18n } = useTranslation()
  const byVisit =
    dim === 'entry_path' || dim === 'exit_path' || dim === 'not_found'
  const col = byVisit ? 'count' : 'visitors'
  const rich = details && rows.some((r) => r.duration != null)
  return (
    <>
      <div className="flex gap-2 py-2 text-xs text-muted-foreground">
        <span className="mr-auto">{tr(dimensions[dim])}</span>
        {dim === 'path' && <span className="w-17 text-right">{tr('metrics.pageviews')}</span>}
        <span className="w-16 text-right">
          {dim === 'not_found' ? tr('metrics.pageviews') : byVisit ? tr('metrics.visits') : tr('metrics.visitors')}
        </span>
        {details && <span className="w-16 text-right">{tr('analytics.share')}</span>}
        {rich && (
          <>
            <span className="hidden w-16 text-right sm:inline">{tr('metrics.bounceRate')}</span>
            <span className="hidden w-20 text-right sm:inline">{tr('metrics.visitDuration')}</span>
            <span className="hidden w-16 text-right md:inline">{tr('behavior.converted')}</span>
          </>
        )}
      </div>
      {!rows.length && (
        <div className="py-16 text-center text-muted-foreground">{tr('common.noData')}</div>
      )}
      {rows.map((r) => {
        const label = labelFor(i18n, dim, r.label)
        const count = (n: number) =>
          details ? n.toLocaleString(i18n.language) : <CompactCount value={n} />
        const value = (field: 'count' | 'visitors') => (
          <>
            {count(r[field])}
            {r.previous && (
              <span className="hidden text-[11px] leading-3 text-muted-foreground max-md:block pointer-coarse:block">
                vs {count(r.previous[field])}
              </span>
            )}
          </>
        )
        const direct = isDirectSource(dim, r.label) && tr('analytics.directSourceHint')
        const hint = r.previous ? (
          <>
            <div>{label} · {tr('common.comparison')}</div>
            {dim === 'path' && <div>{tr('metrics.pageviews')} {r.previous.count.toLocaleString(i18n.language)}</div>}
            <div>{tr(dim === 'not_found' ? 'metrics.pageviews' : byVisit ? 'metrics.visits' : 'metrics.visitors')} {r.previous[col].toLocaleString(i18n.language)}</div>
            {direct}
          </>
        ) : direct
        return (
          <div className="group relative" key={r.label}>
            <Tip label={hint} align="start">
              <button
                title={hint ? undefined : label}
                className="group flex h-9 w-full items-center gap-2 rounded text-left hover:bg-muted"
                onClick={() => onPick(r.label)}
              >
                <span className="relative flex h-8 min-w-0 flex-1 items-center gap-2 px-2">
                  <span
                    style={{ width: (100 * r[col]) / (rows[0]?.[col] || 1) + '%' }}
                    className="absolute inset-y-0 left-0 rounded bg-primary/7"
                  />
                  <span className="relative flex min-w-0 items-center gap-2">
                    <RowIcon dim={dim} label={r.label} />
                    <span className="truncate group-hover:underline">
                      {label}
                      {dim === 'utm_source' && sourceFor(r.label) !== r.label && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {labelFor(i18n,'source',sourceFor(r.label))}
                        </span>
                      )}
                    </span>
                  </span>
                </span>
                {dim === 'path' && (
                  <span className="w-17 text-right text-muted-foreground">
                    {value('count')}
                  </span>
                )}
                <span className="w-16 text-right">{value(col)}</span>
                {details && (
                  <span className="w-16 text-right">
                    {total ? ((100 * r[col]) / total).toFixed(1) + '%' : '—'}
                  </span>
                )}
                {rich && (
                  <>
                    <span className="hidden w-16 text-right text-muted-foreground sm:inline">
                      {r.bounce != null ? r.bounce.toFixed(1) + '%' : '—'}
                    </span>
                    <span className="hidden w-20 text-right text-muted-foreground sm:inline">
                      {r.duration != null ? formatShortDuration(tr, r.duration) : '—'}
                    </span>
                    <span className="hidden w-16 text-right text-muted-foreground md:inline">
                      {r.conversions != null ? r.conversions.toLocaleString(i18n.language) : '—'}
                    </span>
                  </>
                )}
              </button>
            </Tip>
            {dim==='path'&&<span className={cn('absolute top-2 rounded bg-card opacity-0 pointer-coarse:opacity-100 group-hover:opacity-100 focus-within:opacity-100', details ? 'right-52' : 'right-36')}><ReplayLink path={r.label}/></span>}
          </div>
        )
      })}
    </>
  )
}
export function Ranking({
  siteId,
  tabs,
  report,
  filters,
  apply,
}: {
  siteId: string
  tabs: readonly [
    Dimension | 'map',
    ...(Dimension | { label: string; options: readonly Dimension[] })[],
  ]
  report: Pick<Report, 'at' | 'goals' | 'sourceViews'> & { totals?: Report['totals'] }
  filters: Filters
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const [goalId, setGoalId] = useState('')
  const [selected, setSelected] = useState(tabs[0])
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [page, setPage] = useState(0)
  const isMap = selected === 'map'
  const source = filters.source && unpack(filters.source)
  const drillDown = source && source.op === 'is' && source.values.length === 1
  const dim: Dimension =
    selected === 'map'
      ? 'country'
      : selected === 'source' && drillDown
        ? filters.referrer_host
          ? 'referrer_url'
          : 'referrer_host'
        : selected === 'browser' && filters.browser
          ? 'browser_version'
          : selected === 'os' && filters.os
            ? 'os_version'
            : selected
  const params = { ...filters, siteId, metric: 'uv' as const }
  const preview = !open && previewDimensions.includes(dim)
  const moreRows = useQuery<Row[]>({
    queryKey: ['report', siteId, 'ranking', dim, params, report.at, preview] as const,
    placeholderData: (last, previous) =>
      previous?.queryKey[3] === dim &&
      previous.queryKey[6] === preview &&
      hashKey([previous.queryKey[4]]) === hashKey([params])
        ? last
        : undefined,
    queryFn: ({ signal }) =>
      getRanking({
        data: { query: params, dimension: dim, at: report.at, preview },
        signal,
      }),
    staleTime: 30000,
    refetchOnWindowFocus: false,
  })
  const rows = moreRows.data ?? []
  const waiting = !moreRows.data
  const filtered = rows.filter((r) =>
    labelFor(i18n, dim, r.label).toLowerCase().includes(term.toLowerCase()),
  )
  const pick = (label: string) => {
    apply({
      ...(dim === 'source'
        ? { referrer_host: undefined, referrer_url: undefined }
        : {}),
      ...(dim === 'country' ? { region: undefined, city: undefined } : {}),
      ...(dim === 'region' ? { city: undefined } : {}),
      [dim]: label,
    })
    if (dim === 'country') setSelected('region')
    if (dim === 'region') setSelected('city')
    if (dim === 'channel') setSelected('source')
    setOpen(false)
  }
  const total = !report.totals ? 0 :
    dim === 'not_found'
      ? report.totals.pv
      : dim === 'entry_path' || dim === 'exit_path'
        ? report.totals.visits
        : report.totals.uv
  return (
    <section className="panel flex min-w-0 flex-col px-3 pb-3 md:px-4 lg:px-5">
      <div className="flex items-center justify-between gap-1 border-b">
        <div className="card-tabs max-[360px]:gap-1.5 max-[360px]:tracking-tight">
          {tabs.map((tab) => {
            if (typeof tab === 'string') {
              return (
                <button
                  key={tab}
                  aria-pressed={selected === tab}
                  onClick={() => setSelected(tab)}
                >
                  {tab === 'map' ? tr('analytics.map') : tr(dimensions[tab], { context: 'tab' })}
                </button>
              )
            }
            return (
              <DropdownMenu key={tab.options[0]}>
                <DropdownMenuTrigger
                  aria-pressed={selected !== 'map' && tab.options.includes(selected)}
                >
                  {tab.label}
                  <ChevronDown className="size-3" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {tab.options.map((key) => (
                    <DropdownMenuItem key={key} onSelect={() => setSelected(key)}>
                      {tr(dimensions[key])}
                      {key === selected && <Check className="ml-auto text-primary" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )
          })}
        </div>
        <div className="-mr-1 flex items-center">
          {dim === 'path' && <PageDetails report={report} params={params} apply={apply} />}
          <Dialog
            open={open}
            onOpenChange={(v) => {
              setOpen(v)
              setTerm('')
              setPage(0)
            }}
          >
            <Tip label={tr('analytics.expand') + tr(dimensions[dim])}>
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={waiting}
                  aria-label={tr('analytics.expand') + tr(dimensions[dim])}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Maximize className="size-3.5" />
                </Button>
              </DialogTrigger>
            </Tip>
            <DialogContent
              aria-describedby={undefined}
              className={cn(
                'report-detail max-h-[90svh] grid-cols-1 overflow-auto',
                rows.some((r) => r.duration != null) ? 'sm:max-w-3xl' : 'sm:max-w-xl',
              )}
            >
              <DialogTitle>{tr(dimensions[dim])}</DialogTitle>
              <Input
                placeholder={tr('analytics.searchRankings')}
                value={term}
                onChange={(e) => {
                  setTerm(e.target.value)
                  setPage(0)
                }}
              />
              {waiting && (
                moreRows.isError ? (
                  <Button variant="outline" onClick={() => moreRows.refetch()}>{tr('common.couldntLoadRetryLabel')}</Button>
                ) : <LoadingStatus>{tr('analytics.loadingRankings')}</LoadingStatus>
              )}
              <div>
                <RankingRows
                  dim={dim}
                  rows={filtered.slice(page * 10, page * 10 + 10)}
                  total={total}
                  onPick={pick}
                  details
                />
              </div>
              <div className="flex items-center justify-end gap-2 text-sm">
                <span className="mr-auto">
                  {rows.length === 500 ? tr('analytics.matchesInTheTop500') : tr('analytics.total')}
                  {filtered.length} {tr('analytics.items')}
                </span>
                <Tip label={tr('common.previousPage')}>
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label={tr('common.previousPage')}
                    disabled={!page}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft />
                  </Button>
                </Tip>
                <Tip label={tr('common.nextPage')}>
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label={tr('common.nextPage')}
                    disabled={(page + 1) * 10 >= filtered.length}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight />
                  </Button>
                </Tip>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </div>
      {['referrer_host', 'referrer_url'].includes(dim) && (
        <Tip label={tr('analytics.allSources')}>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={tr('analytics.allSources')}
            className="mt-2 text-primary"
            onClick={() =>
              apply({
                source: undefined,
                referrer_host: undefined,
                referrer_url: undefined,
              })
            }
          >
            <ArrowLeft className="size-3.5" />
          </Button>
        </Tip>
      )}
      {waiting ? (
        <div className="grid place-items-center py-16">
          {moreRows.isError ? (
            <Button variant="outline" onClick={() => moreRows.refetch()}>{tr('common.couldntLoadRetryLabel')}</Button>
          ) : <LoadingStatus>{tr('analytics.loadingRankings')}</LoadingStatus>}
        </div>
      ) : filters.view === 'ai' && dim === 'source' ? (
        <div className="max-h-76 overflow-auto md:max-h-96 lg:max-h-[31rem]">
          <AiSources
            rows={rows}
            report={report}
            selected={goalId}
            select={setGoalId}
            pick={pick}
          />
        </div>
      ) : isMap ? (
        <Suspense
          fallback={
            <div className="grid min-h-64 place-items-center text-sm text-muted-foreground">
              <LoadingStatus>{tr('analytics.loadingMap')}</LoadingStatus>
            </div>
          }
        >
          <World rows={rows} select={pick} />
        </Suspense>
      ) : (
        <RankingRows
          dim={dim}
          rows={rows.slice(0, 9)}
          total={total}
          onPick={pick}
          details={false}
        />
      )}
      {!isMap && ['country', 'region', 'city'].includes(dim) && (
        <a
          className="mt-2 block text-right text-[10px] text-muted-foreground hover:underline"
          href="https://db-ip.com"
          target="_blank"
          rel="noreferrer"
        >
          IP Geolocation by DB-IP
        </a>
      )}
    </section>
  )
}

function AiSources({
  rows,
  report,
  selected,
  select,
  pick,
}: {
  rows: Row[]
  report: Pick<Report, 'goals' | 'sourceViews'>
  selected: string
  select: (id: string) => void
  pick: (label: string) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const goal = report.goals.find((g) => g.id === selected) ?? report.goals[0]
  const columns =
    'grid min-w-[440px] grid-cols-[minmax(0,1fr)_13%_12%_15%_18%] items-center gap-x-2 text-right text-xs lg:text-sm'
  return (
    <>
      {goal && (
        <div className="my-3 flex items-center gap-3">
          <span className="shrink-0 text-xs text-muted-foreground">
            {tr('metrics.goals')}
          </span>
          <div className="min-w-0 flex-1">
            <Picker
              label={tr('metrics.goals')}
              value={goal.id}
              onChange={select}
              options={Object.fromEntries(
                report.goals.map((g) => [g.id, g.label]),
              )}
            />
          </div>
        </div>
      )}
      <div className={cn(columns, 'py-2 text-xs text-muted-foreground')}>
        <span className="text-left">{tr('analytics.referringPlatforms')}</span>
        <span>{tr('metrics.visitors')}</span>
        <span>{tr('analytics.visits')}</span>
        <span>{tr('metrics.pageviews')}</span>
        <span>{tr('behavior.conversionRate')}</span>
      </div>
      {rows.map((row) => {
        const conversion = goal?.sources.find((s) => s.source === row.label)
        const count = conversion?.converted
        return (
          <button
            key={row.label}
            onClick={() => pick(row.label)}
            className={cn(
              columns,
              'group h-10 w-full rounded hover:bg-muted',
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <RowIcon dim="source" label={row.label} />
              <span className="truncate group-hover:underline">
                {labelFor(i18n,'source',row.label)}
              </span>
            </span>
            <span><CompactCount value={row.visitors} /></span>
            <span><CompactCount value={row.count} /></span>
            <span><CompactCount value={report.sourceViews?.[row.label]} /></span>
            <span
              title={count === undefined ? undefined : count + tr('analytics.convertedVisits')}
            >
              {count === undefined
                ? '—'
                : ((count * 100) / conversion!.visits).toFixed(1) + '%'}
            </span>
          </button>
        )
      })}
      {!rows.length && (
        <p className="py-12 text-center text-muted-foreground">{tr('analytics.noReferralVisits')}</p>
      )}
    </>
  )
}

type PageSortKey = 'pv' | 'time' | 'scroll' | 'exits' | 'exitRate' | 'errors'

function PageDetails({
  report,
  params,
  apply,
}: {
  report: Pick<Report, 'at'>
  params: StatsQuery
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [sortBy, setSortBy] = useState<PageSortKey>('pv')
  const [asc, setAsc] = useState(false)
  const [page, setPage] = useState(0)
  const pageSize = 25
  const details = useQuery({
    queryKey: ['report', params.siteId, 'pages', params, report.at],
    queryFn: ({ signal }) =>
      getPageDetails({ data: { query: params, at: report.at }, signal }),
    enabled: open,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  })

  function toggleSort(key: PageSortKey) {
    setPage(0)
    if (sortBy === key) setAsc((prev) => !prev)
    else {
      setSortBy(key)
      setAsc(false)
    }
  }

  const filtered = (details.data ?? [])
    .filter((r) =>
      (r.host + ' ' + r.path + ' ' + r.title)
        .toLowerCase()
        .includes(term.toLowerCase()),
    )
    .sort((a, b) => {
      const value = (r: Report['pages'][number]) => {
        if (sortBy === 'exitRate') return r.pv ? r.exits / r.pv : 0
        if (sortBy === 'time') return r.time ?? -1
        if (sortBy === 'scroll') return r.scroll ?? -1
        return r[sortBy]
      }
      const diff = value(a) - value(b)
      return asc ? diff : -diff
    })
  const visible = filtered.slice(page * pageSize, (page + 1) * pageSize)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tip label={tr('analytics.viewTimeOnPageScrollDepth')}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr('analytics.viewTimeOnPageScrollDepth')}
            className="text-muted-foreground hover:text-foreground"
          >
            <ChartNoAxesColumn className="size-3.5" />
          </Button>
        </DialogTrigger>
      </Tip>
      <DialogContent
        aria-describedby={undefined}
        className="report-detail max-h-[88svh] grid-cols-1 overflow-y-auto sm:max-w-3xl"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <DialogTitle>{tr('analytics.pageAnalytics')}</DialogTitle>
          <HelpTip label={tr('analytics.pageAnalytics')}>
            {tr('analytics.pageAnalysisHint')}
          </HelpTip>
        </div>
        {!details.data && (
          details.isError ? (
            <Button variant="outline" onClick={() => details.refetch()}>{tr('common.couldntLoadRetryLabel')}</Button>
          ) : <LoadingStatus>{tr('analytics.loadingRankings')}</LoadingStatus>
        )}
        <Input
          placeholder={tr('analytics.searchPathsOrTitles')}
          value={term}
          onChange={(e) => {
            setTerm(e.target.value)
            setPage(0)
          }}
        />
        <div className="overflow-auto">
          <table className="w-full min-w-[615px] text-right text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="p-2 text-left">{tr('metrics.pages')}</th>
                {(
                  [
                    ['pv', tr('metrics.pageviews')],
                    ['time', tr('analytics.avgVisibleTime')],
                    ['scroll', tr('analytics.avgScroll')],
                    ['exits', tr('analytics.exits')],
                    ['exitRate', tr('analytics.exitRate')],
                    ['errors', '404'],
                  ] as const
                ).map(([key, label]) => (
                  <th key={key} className="p-2">
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      className={cn(
                        'inline-flex items-center gap-0.5 hover:text-foreground',
                        sortBy === key && 'font-semibold text-foreground',
                      )}
                    >
                      {label}
                      {sortBy === key && (asc ? ' ↑' : ' ↓')}
                    </button>
                  </th>
                ))}
                <th className="p-2">{tr('settings.replays')}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.host + r.path} className="border-t">
                  <td className="max-w-48 py-3 text-left">
                    <button
                      className="block w-full truncate text-left text-primary"
                      onClick={() => {
                        setOpen(false)
                        apply({ path: r.path, host: r.host || undefined })
                      }}
                    >
                      {r.host}
                      {r.path}
                    </button>
                    <span
                      className="block truncate text-muted-foreground"
                      title={r.title}
                    >
                      {r.title}
                    </span>
                  </td>
                  <td>{r.pv.toLocaleString(i18n.language)}</td>
                  <td>{r.time == null ? '—' : r.time + tr('share.secondsSuffix')}</td>
                  <td>{r.scroll == null ? '—' : r.scroll + '%'}</td>
                  <td>{r.exits.toLocaleString(i18n.language)}</td>
                  <td>{r.pv ? ((r.exits * 100) / r.pv).toFixed(1) + '%' : '—'}</td>
                  <td>{r.errors}</td>
                  <td>
                    <ReplayLink path={r.path} host={r.host} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length > pageSize && (
          <div className="flex items-center justify-end gap-2 text-xs text-muted-foreground">
            <span className="mr-auto">
              {tr('analytics.page')} {page + 1} / {Math.ceil(filtered.length / pageSize)} {tr('analytics.itemSeparator')}{' '}
              {filtered.length} {tr('analytics.items')}
            </span>
            <Tip label={tr('common.previousPage')}>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label={tr('common.previousPage')}
                disabled={!page}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft />
              </Button>
            </Tip>
            <Tip label={tr('common.nextPage')}>
              <Button
                size="icon-xs"
                variant="outline"
                aria-label={tr('common.nextPage')}
                disabled={(page + 1) * pageSize >= filtered.length}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight />
              </Button>
            </Tip>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
