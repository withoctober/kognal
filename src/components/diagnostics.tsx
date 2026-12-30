import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { getDiagnostics } from '../api/analytics'
import { HelpTip, type Site } from './common'
import { LoadingStatus } from './loading'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'

const reasons: Record<number, string> = {
  400: 'settings.invalidDataFormat',
  403: 'settings.domainOrAuthorizationMismatch',
  413: 'settings.requestTooLarge',
  429: 'settings.rateLimitOrQuotaExceeded',
  503: 'settings.serviceUnavailable',
}
const percent = (n: number, total: number) =>
  total ? ((100 * n) / total).toFixed(1) + '%' : '—'

export function Diagnostics({ site }: { site: Site }) {
  const { t: tr, i18n } = useTranslation()
  const { data, refetch, isFetching, isError } = useQuery({
    queryKey: ['diagnostics', site.id],
    queryFn: () => getDiagnostics({ data: site.id }),
    refetchInterval: 30000,
  })
  const time = (value: number | Date, minuteOnly = false) =>
    new Date(value).toLocaleString(i18n.language, {
      timeZone: site.timezone,
      hour12: false,
      dateStyle: 'short',
      timeStyle: minuteOnly ? 'short' : 'medium',
    })
  const counts = data?.counts ?? []
  const lastRequest = Math.max(0, ...counts.map((row) => row.latest.getTime()))
  const total = counts.reduce((sum, row) => sum + row.requests, 0)
  const excluded = counts.reduce((sum, row) => sum + row.excluded, 0)
  const errors = counts.filter((row) => row.status < 200 || row.status >= 300)
  const failed = errors.reduce((sum, row) => sum + row.requests, 0)
  const search = data?.search
  return (
    <div className="space-y-5 text-sm">
      <section className="panel space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <h2 className="font-semibold">
              {tr('settings.collectionDiagnosticsLast24Hours')}
            </h2>
            {data && (
              <HelpTip label={tr('settings.collectionDiagnosticsLast24Hours')}>
                {tr('settings.requestSummary', {
                  total: total.toLocaleString(i18n.language),
                })}
              </HelpTip>
            )}
          </div>
          <Tip label={tr('common.refresh')}>
            <Button
              size="icon-sm"
              variant="outline"
              aria-label={tr('common.refresh')}
              disabled={isFetching}
              onClick={() => refetch()}
            >
              <RefreshCw className={isFetching ? 'animate-spin' : ''} />
            </Button>
          </Tip>
        </div>
        {isError && (
          <p role="alert" className="text-red-700">
            {tr('settings.couldntLoadRefreshAndTryAgain')}
          </p>
        )}
        {!data && isFetching && (
          <LoadingStatus>{tr('settings.checkingTrackingStatus')}</LoadingStatus>
        )}
        {data && (
          <>
            <div className="grid grid-cols-2 gap-4 border-y py-4 sm:grid-cols-4">
              {[
                [
                  tr('settings.validPageviews'),
                  data.pv.toLocaleString(i18n.language),
                ],
                [
                  tr('settings.requestSuccessRate'),
                  percent(total - failed, total),
                ],
                [
                  tr('settings.failedRequests'),
                  failed.toLocaleString(i18n.language),
                ],
                [
                  tr('settings.excludedRecords'),
                  excluded.toLocaleString(i18n.language),
                ],
              ].map(([label, value]) => (
                <div key={label}>
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <strong className="text-xl tabular-nums">{value}</strong>
                </div>
              ))}
            </div>
            <p>
              {lastRequest
                ? tr('settings.latestRequest') + time(lastRequest, true)
                : tr('settings.noRequestsIdentifiedForThisSite')}
            </p>
            <p className="break-words">
              {data.lastPage
                ? tr('settings.lastValidPageview') +
                  time(data.lastPage) +
                  ' · SDK ' +
                  (data.sdk || tr('settings.unknownVersion')) +
                  (data.variant === 'full'
                    ? ' · ' + tr('performance.full')
                    : data.variant === 'lite' ? ' · Lite' : '')
                : tr('settings.noValidPageviewsYetCheckInstallation')}
            </p>
            {errors.map((row) => (
              <p
                key={row.endpoint + row.status}
                className="flex justify-between gap-2 text-amber-800"
              >
                <span>
                  {row.endpoint === 'events'
                    ? tr('metrics.events')
                    : tr('settings.replays')}{' '}
                  · {row.status}{' '}
                  {reasons[row.status] && tr(reasons[row.status])}
                </span>
                <span>
                  {row.requests} {tr('settings.requests')}
                </span>
              </p>
            ))}
          </>
        )}
      </section>
      {data && (
        <>
          <section className="panel space-y-3 p-5">
            <h2 className="font-semibold">{tr('settings.customEvents')}</h2>
            {data.events.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th>{tr('metrics.events')}</th>
                      <th>{tr('settings.storedProperties')}</th>
                      <th>{tr('common.count')}</th>
                      <th>{tr('settings.lastReceived')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.events.map((event) => (
                      <tr key={event.name} className="border-t">
                        <td className="break-all py-3 pr-3 font-medium">
                          {event.name}
                        </td>
                        <td className="break-all pr-3">
                          {event.keys.join(', ') || '—'}
                        </td>
                        <td className="pr-3 tabular-nums">{event.hits}</td>
                        <td>{time(event.latest)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-muted-foreground">
                {tr('settings.noCustomEventsInTheLast')}
              </p>
            )}
          </section>
          <section className="panel space-y-3 p-5">
            <h2 className="font-semibold">
              {tr('settings.replaysAndIntegrations')}
            </h2>
            <p>
              {tr('settings.visitSampling')}{' '}
              {data.sampling ? percent(data.sampling, 1) : tr('settings.off')}
            </p>
            <p>
              {tr('settings.pagesWithAnInitialFrame')} {data.recorded} /{' '}
              {data.pv} ({percent(data.recorded, data.pv)})
            </p>
            <p>
              Cloudflare ·{' '}
              {data.cloud
                ? tr('settings.connectedFetchedOnDemand')
                : tr('settings.disconnected')}
            </p>
            <p>
              Search Console ·{' '}
              {!search
                ? tr('settings.noPropertySelected')
                : tr('settings.connectedFetchedOnDemand')}
            </p>
          </section>
        </>
      )}
    </div>
  )
}
