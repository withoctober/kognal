import { siteTime } from '../i18n/format'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useQuery } from '@tanstack/react-query'
import { ChevronRight, FileText, Zap, RefreshCw } from 'lucide-react'
import { getSamples } from '../api/analytics'
import type { HitSample, StatsQuery } from '../model'
import type { Apply } from './rankings'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogClose,
} from './ui/dialog'

const visitor = (tr: TFunction, hit: HitSample) =>
  hit.is_new_visitor == null
    ? tr('common.unknown')
    : hit.is_new_visitor
      ? tr('analytics.newVisitor')
      : tr('analytics.returningVisitor')

function Fields({
  title,
  values,
}: {
  title: string
  values: Record<string, unknown>
}) {
  return (
    <section>
      <h3 className="mb-2 font-medium">{title}</h3>
      <dl className="divide-y rounded-md border bg-zinc-50/50 px-3 text-xs">
        {Object.entries(values).map(([key, value]) => (
          <div key={key} className="flex justify-between gap-2 py-2">
            <dt className="shrink-0 text-muted-foreground">{key}</dt>
            <dd className="min-w-0 break-all text-right">
              {value == null || value === '' ? '—' : String(value)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

export function CommonProperties({
  params,
  apply,
}: {
  params: StatsQuery
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['samples', params],
    queryFn: () => getSamples({ data: params }),
    refetchOnWindowFocus: false,
  })
  const clock = siteTime(i18n.language, data?.timezone, true)
  const compactTime = siteTime(i18n.language, data?.timezone)
  const format = (raw: unknown) =>
    typeof raw === 'string' || typeof raw === 'number'
      ? clock.format(new Date(raw))
      : '—'
  return (
    <>
      <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
        <span>{tr('analytics.last30Records')} {data?.timezone}</span>
        <Tip label={tr('analytics.refreshRecords')}>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={tr('analytics.refreshRecords')}
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <RefreshCw className={isFetching ? 'animate-spin' : ''} />
          </Button>
        </Tip>
      </div>
      <div className="max-h-80 divide-y overflow-auto">
        {data?.hits.map((hit) => {
          const Icon = hit.type === 'pageview' ? FileText : Zap
          const c = hit.context
          const title = hit.name || hit.path
          const time = format(hit.received_at)
          return (
            <Dialog key={hit.id}>
              <DialogTrigger className="flex w-full items-center gap-3 py-2 text-left text-[13px] hover:bg-indigo-50/60">
                <Icon className="size-3.5 shrink-0 text-indigo-600" />
                <span className="min-w-0 flex-1 truncate" title={title}>
                  {title}
                </span>
                <span className="hidden w-[15%] truncate sm:block">
                  {c.user_id ?? tr('analytics.anonymous')}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground sm:w-16">
                  {visitor(tr, hit)}
                </span>
                <span className="hidden w-[14%] truncate text-xs text-muted-foreground md:block">
                  {c.environment} {c.app_version}
                </span>
                <time
                  title={time}
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  {compactTime.format(new Date(hit.received_at))}
                </time>
                <ChevronRight
                  size={14}
                  className="shrink-0 text-muted-foreground"
                />
              </DialogTrigger>
              <DialogContent
                aria-describedby={undefined}
                className="max-h-[90svh] grid-cols-1 overflow-y-auto p-4 sm:max-w-xl sm:p-6"
              >
                <DialogTitle className="break-all pr-5">{title}</DialogTitle>
                <div className="flex flex-wrap gap-2">
                  {hit.linked_user_id && (
                    <DialogClose asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => apply({ user_id: hit.linked_user_id! })}
                      >
                        {tr('analytics.filterByThisUser')}
                      </Button>
                    </DialogClose>
                  )}
                  {Object.entries(hit.common).map(([key, value]) => (
                    <DialogClose asChild key={key}>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="max-w-full"
                        onClick={() =>
                          apply({
                            common_property: key + '=' + JSON.stringify(value),
                          })
                        }
                      >
                        <span className="truncate">
                          {key} = {String(value)}
                        </span>
                      </Button>
                    </DialogClose>
                  ))}
                </div>
                <Fields
                  title={tr('analytics.visitorAndVisit')}
                  values={{
                    [tr('analytics.userIdAtEventTime')]: c.user_id,
                    [tr('analytics.linkedUserId')]: hit.linked_user_id,
                    [tr('analytics.anonymousId')]: hit.anonymous_id,
                    [tr('analytics.visitorType')]: visitor(tr, hit),
                    [tr('analytics.firstVisit')]: format(hit.first_seen_at),
                    [tr('analytics.visitNumber')]: hit.visit_count,
                  }}
                />
                <Fields
                  title={tr('analytics.pageAndEnvironment') + data.timezone}
                  values={{
                    [tr('metrics.domain')]: hit.host,
                    [tr('analytics.pagePath')]: hit.path,
                    [tr('metrics.pageTitle')]: hit.page_title,
                    [tr('metrics.previousPage')]: c.previous_path,
                    [tr('metrics.viewport')]: c.viewport_width
                      ? c.viewport_width + ' × ' + c.viewport_height
                      : null,
                    [tr('metrics.visitorTimeZone')]: c.timezone,
                    [tr('metrics.sdkVersion')]: c.sdk_version,
                    [tr('metrics.appVersion')]: c.app_version,
                    [tr('metrics.environment')]: c.environment,
                    [tr('analytics.clientTime')]: format(c.event_ms),
                    [tr('analytics.serverTime')]: format(hit.received_at),
                  }}
                />
                {!!Object.keys(hit.props).length && (
                  <Fields title={tr('analytics.propertiesForThisRecord')} values={hit.props} />
                )}
              </DialogContent>
            </Dialog>
          )
        })}
      </div>
      {!data?.hits.length && (
        <p className="py-8 text-center text-muted-foreground">
          {isError
            ? tr('common.couldntLoadRefreshAndTryAgain')
            : isFetching
              ? <LoadingStatus>{tr('common.reading')}</LoadingStatus>
              : tr('analytics.noMatchingRecords')}
        </p>
      )}
    </>
  )
}
