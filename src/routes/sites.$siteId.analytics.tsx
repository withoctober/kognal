import { alertText } from '../i18n/format'
import { useTranslation } from 'react-i18next'
import { AdSensePanel } from '../components/adsense-panel'
import { CloudflarePanel } from '../components/cloudflare-panel'
import { SearchPanel } from '../components/search-report'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useDeferredValue, useMemo, useRef, useState } from 'react'
import {
  hashKey,
  queryOptions,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { RefreshCw, X } from 'lucide-react'
import {
  DateControls,
  ReportMenu,
  selectPeriod,
  resetCompare,
} from '../components/date-controls'
import {
  FilterButton,
  FilterEditor,
  FilterTags,
  clearConditions,
} from '../components/filters'
import { getConversions, getDashboard, getDashboardSetup } from '../api/analytics'
import {
  searchSchema,
  type Dimension,
  dimensionKeys,
} from '../model'
import { HelpTip } from '../components/common'
import { Install } from '../components/install'
import { Button } from '../components/ui/button'
import { Tip } from '../components/ui/tooltip'
import { Ranking, type Apply } from '../components/rankings'
import { ChartPanel } from '../components/chart'
import { PanelContent, ReportSkeleton } from '../components/loading'
import { MachineTags, TrafficRanks, ViewTabs } from '../components/traffic'
import { Segments, usePreferences } from '../components/segments'
import { FunnelPanel } from '../components/funnel'
import { dismissAlert } from '../api/sites'
import { dashboardSearch } from '../lib/settings'
import { sharedSearch } from '../lib/replays'
import { Goals } from '../components/goals'

export const Route = createFileRoute('/sites/$siteId/analytics')({
  validateSearch: searchSchema.partial(),
  component: SiteRoute,
})
function SiteRoute() {
  const { siteId } = Route.useParams()
  return <Dashboard key={siteId} />
}
function Dashboard() {
  const { t: tr, i18n } = useTranslation()
  const { user } = Route.useRouteContext()
  const search = Route.useSearch()
  const defaults = user!.defaults
  const filters = useMemo(
    () => searchSchema.parse(dashboardSearch(search, defaults)),
    [search, defaults],
  )
  const navigate = Route.useNavigate()
  const { siteId } = Route.useParams()
  const preferences = usePreferences(siteId, filters, defaults.remember, (values) => {
    void navigate({ search: values, replace: true })
  })
  const site = user!.sites.find((s) => s.id === siteId)!
  const { analysis, funnel, ...reportFilters } = filters
  const params = { ...reportFilters, siteId, metric: 'uv' as const }
  const selected = dimensionKeys.filter((k) => filters[k])
  const filtered =
    selected.length > 0 || filters.view === 'human' || filters.view === 'ai'
  const menuTrigger = useRef<HTMLButtonElement>(null)
  const [showSegments, setShowSegments] = useState(false)
  const [editing, setEditing] = useState<Dimension>()
  const [auto, setAuto] = useState(defaults.refresh !== 0)
  const separate = filters.view === 'bots' || filters.view === 'quality'
  const shared = sharedSearch.parse(filters)
  const realtime = filters.period === 'realtime'
  const refreshInterval = !auto
    ? false
    : realtime
      ? 10000
      : (defaults.refresh || 60) * 1000
  const apply: Apply = (changes) => {
    void navigate({
      search: (previous) => ({ ...searchSchema.parse(dashboardSearch(previous, defaults)), ...changes }),
      resetScroll: false,
    })
  }
  const clear = () => apply(clearConditions)
  const client = useQueryClient()
  const chart = (at: number) =>
    queryOptions({
      queryKey: ['report', siteId, 'overview', params, at] as const,
      queryFn: ({ signal }) =>
        getDashboard({ data: { query: params, at }, signal }),
      staleTime: Infinity,
    })
  const setup = useQuery({
    queryKey: ['report', siteId, 'setup', params],
    queryFn: async ({ signal }) => {
      const info = await getDashboardSetup({ data: siteId, signal })
      // Give the chart a head start without waiting for its response.
      if (!signal.aborted) void client.prefetchQuery(chart(info.at))
      return info
    },
    staleTime: realtime ? 5000 : 30000,
    refetchOnWindowFocus: auto,
    refetchInterval: (q) => {
      const snapshot = q.state.data
      if (!auto || !snapshot) return refreshInterval
      return client.getQueryData(chart(snapshot.at).queryKey)?.installed ===
        false
        ? 5000
        : refreshInterval
    },
  })
  const siteInfo = setup.data
  const at = siteInfo?.at
  const { data, isError, refetch, isFetching, isPlaceholderData } = useQuery({
    ...chart(at ?? 0),
    enabled: !!at,
    placeholderData: (last, query) =>
      hashKey([query?.queryKey[3]]) === hashKey([params]) ? last : undefined,
  })
  // Pending or failed chart requests must not prevent the other cards from mounting.
  const installed = data?.installed !== false
  // Mount lower panels after the ranking cards, even when a ranking is still pending.
  const showLower = useDeferredValue(!!siteInfo, false)
  const conversions = useQuery({
    queryKey: ['report', siteId, 'conversions', params, at] as const,
    queryFn: ({ signal }) =>
      getConversions({ data: { query: params, at: at! }, signal }),
    enabled: !!at && installed && !separate && showLower,
    staleTime: Infinity,
    placeholderData: (last, query) =>
      hashKey([query?.queryKey[3]]) === hashKey([params]) ? last : undefined,
  })
  const canFilter = !separate && installed
  const searchPanel = siteInfo?.hasSearch && !separate && (
    <SearchPanel
      params={params}
      timezone={site.timezone}
      filtered={filtered}
      refreshInterval={refreshInterval}
    />
  )
  const adsPanel = siteInfo?.hasAdSense &&
    (filters.view ?? 'all') === 'all' &&
    !realtime && (
      <AdSensePanel
        params={params}
        installed={installed}
        refreshInterval={refreshInterval}
      />
    )
  const edgePanel = siteInfo?.hasCloudflare &&
    (filters.view ?? 'all') === 'all' && (
      <CloudflarePanel params={params} refreshInterval={refreshInterval} />
    )
  return (
    <main>
      <div className="report-tools">
        <div className="report-bar">
          <ViewTabs
            filters={filters}
            apply={apply}
            updating={setup.isFetching || isFetching}
          />
          <div className="report-actions">
            {canFilter && (
              <FilterButton
                onClick={() => setEditing(dimensionKeys.find((d) => !filters[d]) ?? 'source')}
              />
            )}
            <DateControls
              zone={site.timezone}
              filters={filters}
              apply={apply}
              report={isPlaceholderData ? undefined : data}
            />
            <ReportMenu
              triggerRef={menuTrigger}
              onSegments={canFilter ? () => setShowSegments(true) : undefined}
              apply={apply}
              params={{ ...params, funnel }}
              preferences={preferences}
              report={isPlaceholderData ? undefined : data}
              auto={auto}
              toggle={() => setAuto(!auto)}
            />
          </div>
        </div>
        {filters.view === 'bots' ? (
          <MachineTags filters={filters} apply={apply} />
        ) : (
          !separate && (
            <FilterTags
              goals={data?.goals}
              filters={filters}
              apply={apply}
              edit={setEditing}
              trailing={
                selected.some((k) => k in shared) ? (
                  <Link
                    to="/sites/$siteId/replays"
                    params={{ siteId }}
                    search={shared}
                    className="inline-flex h-7 items-center px-2 text-xs text-primary hover:underline"
                  >
                    {tr('analytics.matchingReplays')}
                  </Link>
                ) : undefined
              }
            />
          )
        )}
        {showSegments && (
          <Segments
            filters={filters}
            report={data}
            siteId={siteId}
            apply={apply}
            close={() => setShowSegments(false)}
            restoreFocus={() => menuTrigger.current?.focus()}
          />
        )}
        {editing && data && (
          <FilterEditor
            siteId={siteId}
            filters={filters}
            report={data}
            apply={apply}
            initial={editing}
            close={() => setEditing(undefined)}
          />
        )}
      </div>
      {data?.alerts.map((a) => (
        <div
          key={a.kind}
          className="my-2 flex items-center gap-3 rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          <span>
            {a.time} · {alertText(i18n, a.kind, a.message)}
          </span>
          {a.kind === 'anomaly:offline' && (
            <Link
              className="shrink-0 underline"
              to="/sites/$siteId/settings"
              params={{ siteId }}
              hash="diagnostics"
            >
              {tr('analytics.collectionDiagnostics')}
            </Link>
          )}
          {a.kind === 'anomaly:errors' && (
            <Link
              className="shrink-0 underline"
              to="/sites/$siteId/performance"
              params={{ siteId }}
              search={{ period: '24h', tab: 'errors' }}
            >
              {tr('analytics.viewErrors')}
            </Link>
          )}
          <Tip label={tr('analytics.dismiss')}>
            <Button
              className="ml-auto shrink-0"
              size="icon-xs"
              variant="ghost"
              aria-label={tr('analytics.dismiss')}
              onClick={async () => {
                await dismissAlert({ data: { siteId, kind: a.kind } })
                void refetch()
              }}
            >
              <X className="size-3.5" />
            </Button>
          </Tip>
        </div>
      ))}
      {!siteInfo && setup.isError ? (
        <div className="panel p-6" role="alert">
          {tr('analytics.couldntLoadDashboard')}{' '}
          <Button variant="outline" onClick={() => setup.refetch()}>
            {tr('common.retry')}
          </Button>
        </div>
      ) : !siteInfo ? (
        <ReportSkeleton />
      ) : isError && !data ? (
        <div className="panel p-6" role="alert">
          {tr('common.couldntLoad')}{' '}
          <Button variant="outline" onClick={() => refetch()}>
            {tr('common.retry')}
          </Button>
        </div>
      ) : !data ? (
        <ReportSkeleton details={false} />
      ) : filters.view === 'bots' &&
        !data.hasCloudflare &&
        !data.botConnected &&
        !data.requests ? (
        <section className="panel mt-4 space-y-3 p-8 text-center">
          <h2 className="font-semibold">
            {tr('analytics.aiCrawlersNotConnected')}
          </h2>
          <p className="text-muted-foreground">
            {tr('analytics.crawlerSetupHint')}
          </p>
          <Button asChild>
            <a href={'/sites/' + siteId + '/settings#bots'}>
              {tr('analytics.setUpServerTracking')}
            </a>
          </Button>
        </section>
      ) : filters.view === 'bots' &&
        (data.traffic?.cloudflare === 'unavailable' ||
          data.priorTraffic?.cloudflare === 'unavailable') ? (
        <section className="panel space-y-3 p-6" role="alert">
          <p>{tr('analytics.cloudflareUnavailable')}</p>
          <Button variant="outline" onClick={() => refetch()}>
            {tr('common.retry')}
          </Button>
        </section>
      ) : installed || separate ? (
        <div aria-busy={isFetching}>
          {realtime && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="mr-auto flex items-center gap-2 font-medium text-foreground">
                <span className="size-2 rounded-full bg-emerald-500" />
                {tr('analytics.realTimeLast30Minutes')}
                {!separate && filtered && (
                  <span className="font-normal text-muted-foreground">
                    {tr('analytics.last5MinutesWithFilters')}{' '}
                    {data.active ?? '—'} {tr('analytics.online')}
                  </span>
                )}
              </span>
              <span>
                {auto ? tr('analytics.every10Seconds') : tr('analytics.paused')}{' '}
                · {data.asOf}
              </span>
              <Tip label={tr('analytics.refreshNow')}>
                <Button
                  aria-label={tr('analytics.refreshNow')}
                  size="icon-xs"
                  variant="ghost"
                  onClick={() => {
                    void setup.refetch()
                    void client.invalidateQueries({ queryKey: ['cloudflare', siteId] })
                    void client.invalidateQueries({
                      queryKey: ['online', siteId],
                    })
                  }}
                >
                  <RefreshCw className={isFetching ? 'animate-spin' : ''} />
                </Button>
              </Tip>
              <Tip label={tr('analytics.exitRealTime')}>
                <Button
                  aria-label={tr('analytics.exitRealTime')}
                  size="icon-xs"
                  variant="outline"
                  onClick={() => apply(selectPeriod('30d'))}
                >
                  <X className="size-3.5" />
                </Button>
              </Tip>
            </div>
          )}
          {filters.view === 'bots' &&
            !data.hasCloudflare &&
            !data.botConnected && (
              <p className="mb-2 text-xs text-muted-foreground">
                {tr('analytics.serverTrackingDisconnected')}
              </p>
            )}
          {filters.view === 'bots' && (
            <div className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>{data.hasCloudflare ? 'Cloudflare' : 'Node'}</span>
              <HelpTip>
                {data.hasCloudflare
                  ? tr('analytics.cloudflareSource')
                  : tr('analytics.sourceNodeServerTracking')}
              </HelpTip>
            </div>
          )}
          <ChartPanel
            key={separate ? filters.view : 'visits'}
            report={data}
            period={filters.period}
            metric={filters.metric}
            onMetric={(metric) => apply({ metric })}
            compare={filters.compare}
            onStopCompare={() => apply(resetCompare)}
            onInterval={(interval) => apply({ interval })}
          />
          {data.traffic && <TrafficRanks filters={filters} report={data} apply={apply} />}
        </div>
      ) : null}
      {siteInfo &&
        !separate &&
        (!installed ? (
          <div className="mt-5 space-y-5">
            <div className="mx-auto max-w-2xl">
              <Install site={site} />
            </div>
            <p className="mt-5 text-center text-muted-foreground">
              {tr('analytics.waitingForTheFirstVisit')}{' '}
              {auto
                ? tr('analytics.checkingEvery5Seconds')
                : tr('analytics.refreshPaused')}
            </p>
            {searchPanel}
            {adsPanel}
            {edgePanel}
          </div>
        ) : (
          <div className="mt-3 md:mt-4 lg:mt-5">
            {data && !data.totals.visits && (
              <div className="panel mb-5 p-5 text-center">
                {tr('analytics.noMatchingVisits')}{' '}
                {selected.length > 0 && (
                  <Button variant="link" onClick={clear}>
                    {tr('common.clearFilters')}
                  </Button>
                )}
              </div>
            )}
            <div className="mb-3 grid grid-cols-1 gap-3 md:mb-4 md:grid-cols-2 md:gap-4 lg:mb-5 lg:gap-5">
              {(
                [
                  [
                    'source',
                    'channel',
                    {
                      label: 'UTM',
                      options: [
                        'utm_source',
                        'utm_medium',
                        'campaign',
                        'utm_term',
                        'utm_content',
                      ],
                    },
                    {
                      label: tr('analytics.firstTouch'),
                      options: [
                        'first_source',
                        'first_channel',
                        'first_medium',
                        'first_campaign',
                      ],
                    },
                  ],
                  [
                    'path',
                    'entry_path',
                    'exit_path',
                    {
                      label: tr('analytics.more'),
                      options: ['host', 'title', 'not_found'],
                    },
                  ],
                  ['map', 'country', 'region', 'city'],
                  [
                    'browser',
                    'os',
                    'device',
                    {
                      label: tr('analytics.more'),
                      options: [
                        'resolution',
                        'screen_size',
                        'language',
                        'browser_version',
                        'os_version',
                      ],
                    },
                  ],
                ] as const
              ).map((tabs) => (
                <Ranking
                  siteId={siteId}
                  key={tabs[0]}
                  tabs={tabs}
                  report={{
                    at: siteInfo.at,
                    totals: data?.totals,
                    goals: conversions.data?.goals ?? [],
                    sourceViews: conversions.data?.sourceViews,
                  }}
                  filters={params}
                  apply={apply}
                />
              ))}
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-3 md:gap-4 lg:gap-5">
              {showLower && (
                <>
                  <div className={!conversions.data ? 'panel p-5' : undefined}>
                    {!conversions.data && (
                      <h2 className="font-semibold">
                        {tr('metrics.goalConversions')}
                      </h2>
                    )}
                    <PanelContent
                      pending={!conversions.data && conversions.isPending}
                      retry={
                        conversions.isError
                          ? () => void conversions.refetch()
                          : undefined
                      }
                    >
                      {conversions.data && (
                        <Goals
                          params={params}
                          siteId={siteId}
                          report={{
                            ...conversions.data,
                            events: data?.events ?? [],
                          }}
                          apply={apply}
                        />
                      )}
                    </PanelContent>
                  </div>
                  <FunnelPanel
                    funnel={funnel}
                    analysis={analysis}
                    params={params}
                    refreshInterval={refreshInterval}
                    report={{
                      ...siteInfo,
                      events: data?.events ?? [],
                      eventStats: conversions.data?.eventStats ?? [],
                    }}
                    apply={apply}
                  />
                  {searchPanel}
                  {adsPanel}
                  {edgePanel}
                </>
              )}
            </div>
          </div>
        ))}
      {siteInfo && (
        <p className="mt-6 text-center text-xs text-muted-foreground">
          {tr('common.timeZone')} {site.timezone}
        </p>
      )}
    </main>
  )
}
