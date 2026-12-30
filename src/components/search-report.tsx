import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getSearchReport } from '../api/analytics'
import type { StatsQuery } from '../model'
import { CompactCount, HelpTip } from './common'
import { ProviderIcon } from './integration-picker'
import { Button } from './ui/button'

type SearchSortKey =
  | 'clicks'
  | 'impressions'
  | 'ctr'
  | 'position'
  | 'entries'
  | 'converted'

export function SearchPanel({
  params,
  timezone,
  filtered,
  refreshInterval,
}: {
  params: StatsQuery
  timezone: string
  filtered: boolean
  refreshInterval: number | false
}) {
  const { t: tr, i18n } = useTranslation()
  const [pages, setPages] = useState(false)
  const [sortBy, setSortBy] = useState<SearchSortKey>('clicks')
  const [asc, setAsc] = useState(false)
  const enabled = params.period !== 'realtime'
  const formatTime = (ms: number) => new Date(ms).toLocaleString(i18n.language, {
    timeZone: timezone, hour12: false, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const { data, isError, refetch } = useQuery({
    queryKey: ['search', params.siteId, params],
    enabled,
    refetchOnWindowFocus: !!refreshInterval,
    refetchInterval: refreshInterval ? Math.max(refreshInterval, 600000) : false,
    queryFn: ({signal}) => getSearchReport({ data: params, signal }),
    staleTime: 60000,
  })
  const pct = (value: number | null) =>
    value === null ? '—' : (value * 100).toFixed(2) + '%'
  const totals = data?.totals
  const hoursBehind = data?.through && data.fetchedAt
    ? Math.floor((data.fetchedAt - data.through) / 3600000)
    : 0
  function toggleSort(key: SearchSortKey) {
    if (sortBy === key) setAsc((prev) => !prev)
    else {
      setSortBy(key)
      setAsc(key === 'position')
    }
  }
  const activeRows = (
    pages ? (data?.pages ?? []) : (data?.queries ?? [])
  ).slice().sort((a, b) => {
    const val = (r: {
      clicks: number
      impressions: number
      ctr: number | null
      position: number | null
      entries?: number | null
      converted?: number | null
    }) => {
      const v = r[sortBy]
      if (v == null) return sortBy === 'position' ? Number.POSITIVE_INFINITY : -1
      return v
    }
    const diff = val(a) - val(b)
    return asc ? diff : -diff
  })
  return (
    <section className="panel min-w-0 space-y-4 p-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <ProviderIcon provider="google" />
          <h2 className="font-semibold">
            {tr('analytics.searchPerformanceGoogleSearchConsole')}
          </h2>
          <HelpTip label={tr('analytics.searchPerformanceGoogleSearchConsole')}>
            {tr('analytics.searchDataUsesPacificTimeAnd')} {timezone}{' '}
            {tr('analytics.andIncludesAllEntryVisitsAnd')}
            {filtered || (params.compare && params.compare !== 'off')
              ? tr('analytics.searchPeriodHint')
              : ''}
          </HelpTip>
        </div>
        <div className="flex gap-1">
          {[tr('metrics.keyword'), tr('metrics.pages')].map((title, i) => (
            <Button
              key={title}
              size="sm"
              aria-pressed={pages === !!i}
              variant={pages === !!i ? 'secondary' : 'ghost'}
              onClick={() => setPages(!!i)}
            >
              {title}
            </Button>
          ))}
        </div>
      </div>
      {!enabled ? (
        <p>{tr('analytics.dailyRangeRequired')}</p>
      ) : isError ? (
        <p role="alert">
          {tr('analytics.couldntLoadSearchPerformance')}{' '}
          <Button variant="link" size="xs" onClick={() => void refetch()}>
            {tr('common.retry')}
          </Button>
        </p>
      ) : data === null ? (
        <p>{tr('analytics.noSearchPropertySelected')}</p>
      ) : !data ? (
        <LoadingStatus className="flex justify-center py-8">
          {tr('analytics.loadingSearchPerformance')}
        </LoadingStatus>
      ) : (
        <>
          <p className="break-all text-xs text-muted-foreground">
            {data.property} ·{' '}
            {data.hourly ? timezone : tr('analytics.searchPacific')}
            {data.through != null && (
              <>
                {' '}
                ·{' '}
                {tr('analytics.searchThrough', {
                  time: formatTime(data.through),
                })}
              </>
            )}
            {data.fetchedAt && (
              <>
                {' '}
                ·{' '}
                {tr('analytics.reportFetched', {
                  time: formatTime(data.fetchedAt),
                })}
                {!data.hourly && ' (' + timezone + ')'}
              </>
            )}
            {' · '}
            {hoursBehind > 0 &&
            ['today', '24h', '7d'].includes(params.period) &&
            !params.offset
              ? tr('analytics.searchLag', { hours: hoursBehind })
              : tr('analytics.searchFresh')}
          </p>
          {data.partial && (
            <p className="text-xs text-muted-foreground">
              {tr('analytics.searchPartial')}
            </p>
          )}
          {data.error === 'hourlyUnavailable' ? (
            <p>{tr('analytics.searchHourlyUnavailable')}</p>
          ) : data.error ? (
            <p role="alert" className="text-amber-800">
              {data.error === 'revoked'
                ? tr('analytics.googleAuthorizationExpiredPleaseReconnect')
                : tr('analytics.couldntLoadSearchPerformance')}
              <Button variant="link" size="xs" onClick={() => void refetch()}>
                {tr('common.retry')}
              </Button>
            </p>
          ) : !totals ? (
            <p>{tr('analytics.noSearchDataForTheseDates')}</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {Object.entries({
                  [tr('analytics.clicks')]: <CompactCount value={totals.clicks} />,
                  [tr('analytics.impressions')]: <CompactCount value={totals.impressions} />,
                  [tr('analytics.clickThroughRateCtr')]: pct(totals.ctr),
                  [tr('exports.averagePosition')]:
                    totals.position?.toFixed(1) ?? '—',
                }).map(([key, value]) => (
                  <div key={key}>
                    <p className="text-xs text-muted-foreground">{key}</p>
                    <strong className="text-lg tabular-nums">{value}</strong>
                  </div>
                ))}
              </div>
              <div className="relative max-h-80 overflow-auto">
                <table className="w-full whitespace-nowrap text-right text-xs tabular-nums [&_td]:p-2 [&_th]:p-2">
                  <thead className="sticky top-0 bg-card">
                    <tr>
                      <th className="text-left">
                        {pages ? tr('metrics.pages') : tr('metrics.keyword')}{' '}
                        {tr('analytics.top50')}
                      </th>
                      {(
                        [
                          ['clicks', tr('analytics.clicks')],
                          ['impressions', tr('analytics.impressions')],
                          ['ctr', tr('analytics.ctr')],
                          ['position', tr('analytics.position')],
                          ...(pages
                            ? ([
                                ['entries', tr('analytics.entryVisits')],
                                ['converted', tr('behavior.convertedVisits')],
                              ] as const)
                            : []),
                        ] as const
                      ).map(([key, label]) => (
                        <th key={key}>
                          <button
                            type="button"
                            onClick={() => toggleSort(key)}
                            className={
                              sortBy === key
                                ? 'font-semibold text-foreground'
                                : 'text-muted-foreground hover:text-foreground'
                            }
                          >
                            {label}
                            {sortBy === key && (asc ? ' ↑' : ' ↓')}
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {activeRows.map((r) => {
                      const pageRow = pages
                        ? (r as (typeof data.pages)[number])
                        : undefined
                      return (
                        <tr key={r.label} className="border-t">
                          <td
                            className="max-w-72 truncate text-left"
                            title={r.label}
                          >
                            {r.label}
                          </td>
                          <td><CompactCount value={r.clicks} /></td>
                          <td><CompactCount value={r.impressions} /></td>
                          <td>{pct(r.ctr)}</td>
                          <td>{r.position?.toFixed(1) ?? '—'}</td>
                          {pageRow && (
                            <>
                              <td><CompactCount value={pageRow.entries} /></td>
                              <td><CompactCount value={pageRow.converted} /></td>
                            </>
                          )}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
