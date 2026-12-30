import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { Zap, FileText, ListFilter } from 'lucide-react'
import type { Report } from '../model'
import { Button } from './ui/button'
import { CompactCount } from './common'
import { Tip } from './ui/tooltip'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import type { Apply } from './rankings'

export function TrendBars({
  values,
  report,
  prior,
}: {
  values: number[]
  report: { series: { label: string }[] }
  prior?: number[]
}) {
  const { t: tr } = useTranslation()
  const max = Math.max(1, ...values, ...(prior ?? []))
  return (
    <div className="space-y-1 py-2">
      <div className="flex h-20 items-end gap-px border-b overflow-x-auto">
        {values.map((value, i) => (
          <div
            key={i}
            className="flex h-full min-w-px flex-1 items-end gap-px"
            title={
              report.series[i]?.label +
              ' · ' +
              value +
              (prior ? tr('analytics.comparison') + (prior[i] ?? '—') : '')
            }
          >
            <div
              className="flex-1 rounded-t-sm bg-indigo-500"
              style={{ height: (value / max) * 100 + '%' }}
            />
            {prior && (
              <div
                className="flex-1 rounded-t-sm bg-zinc-300"
                style={{ height: ((prior[i] ?? 0) / max) * 100 + '%' }}
              />
            )}
          </div>
        ))}
      </div>
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{report.series[0]?.label}</span>
        <span>{report.series.at(-1)?.label}</span>
      </div>
    </div>
  )
}
export const rate = (count: number, total: number) =>
  total ? Number(((100 * count) / total).toFixed(2)) + '%' : '—'

export const metricGrid =
  'grid w-full grid-cols-[minmax(0,1fr)_68px_60px] items-center text-right sm:grid-cols-[minmax(0,1fr)_100px_96px_84px]'

export function MetricLabel({
  label,
  share,
  page,
}: {
  label: string
  share: number
  page?: boolean
}) {
  const Icon = page ? FileText : Zap
  return (
    <span
      title={label}
      className="relative flex h-8 items-center gap-2 rounded-sm px-2 text-left"
    >
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 rounded-sm bg-primary/8 group-hover:bg-primary/15"
        style={{ width: share * 100 + '%' }}
      />
      <Icon className="relative size-3.5 shrink-0 text-primary" />
      <span className="relative truncate">{label}</span>
    </span>
  )
}

export function DetailStats({
  values,
}: {
  values: Record<string, number | string>
}) {
  const { i18n } = useTranslation()
  const entries = Object.entries(values)
  return (
    <dl
      className={
        entries.length > 3
          ? 'grid grid-cols-2 gap-y-3 border-y py-3 sm:grid-cols-3 sm:divide-x'
          : 'grid grid-cols-3 divide-x border-y py-3'
      }
    >
      {entries.map(([label, value]) => (
        <div key={label} className="px-3 first:pl-0 last:pr-0 sm:px-5">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="mt-1 text-base font-semibold sm:text-lg">
            {value.toLocaleString(i18n.language)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function refreshGoalReports(client: QueryClient, siteId: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: ['report', siteId] }),
    client.invalidateQueries({ queryKey: ['search', siteId] }),
  ])
}

export function Events({
  report,
  apply,
}: {
  report: Pick<Report, 'eventStats'> & { series: { label: string }[] }
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const [selected, set] = useState('')
  const event = report.eventStats.find((e) => e.name === selected)
  return (
    <>
      <div className={metricGrid + ' mb-1 text-xs text-muted-foreground'}>
        <span className="text-left">{tr('analytics.eventName')}</span>
        <span title={tr('analytics.occurrences')}>{tr('common.count')}</span>
        <span className="hidden sm:block">{tr('metrics.visitors')}</span>
        <span>{tr('analytics.visits')}</span>
      </div>
      <div className="max-h-80 space-y-1 overflow-auto">
        {report.eventStats.map((e) => (
          <button
            key={e.name}
            onClick={() => set(e.name)}
            className={metricGrid + ' group min-w-0 hover:text-primary'}
          >
            <MetricLabel
              label={e.name}
              share={e.hits / report.eventStats[0].hits}
            />
            <span><CompactCount value={e.hits} /></span>
            <span className="hidden sm:block">
              <CompactCount value={e.visitors} />
            </span>
            <span className="text-muted-foreground">
              <CompactCount value={e.visits} />
            </span>
          </button>
        ))}
      </div>
      {!report.eventStats.length && (
        <p className="py-6 text-center text-muted-foreground">
          {tr('analytics.noMatchingEvents')}
        </p>
      )}
      <Dialog
        open={!!event}
        onOpenChange={(open) => {
          if (!open) set('')
        }}
      >
        {event && (
          <DialogContent
            aria-describedby={undefined}
            className="max-h-[90svh] grid-cols-1 overflow-y-auto p-4 sm:p-6"
          >
            <DialogTitle className="break-all pr-6">{event.name}</DialogTitle>
            <DetailStats
              values={{
                [tr('analytics.occurrences')]: event.hits,
                [tr('metrics.visitors')]: event.visitors,
                [tr('analytics.visits')]: event.visits,
                ...(event.totalValue != null
                  ? {
                      [tr('analytics.totalValue')]: event.totalValue,
                      [tr('analytics.avgValue')]: event.avgValue ?? 0,
                    }
                  : {}),
              }}
            />
            <TrendBars values={event.series} report={report} />
            <Tip label={tr('analytics.filterVisitsWithThisEvent')}>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={tr('analytics.filterVisitsWithThisEvent')}
                className="justify-self-start"
                onClick={() => {
                  apply({ event_name: event.name })
                  set('')
                }}
              >
                <ListFilter />
              </Button>
            </Tip>
            {(['properties', 'pages'] as const)
              .filter((key) => Object.keys(event[key]).length)
              .map((key) => (
                <div key={key}>
                  <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                    {key === 'pages'
                      ? tr('analytics.pagesWithThisEvent')
                      : tr('analytics.propertiesClickToFilter')}
                    {Object.keys(event[key]).length === 100
                      ? tr('analytics.top100')
                      : ''}
                  </h3>
                  {Object.entries(event[key]).map(([label, count]) => (
                    <button
                      key={label}
                      disabled={key === 'pages'}
                      className="flex w-full items-center justify-between gap-2 border-t py-2 text-left enabled:text-primary"
                      onClick={() => {
                        apply({ event_name: event.name, property: label })
                        set('')
                      }}
                    >
                      <span className="break-all">{label}</span>
                      <span>{count.toLocaleString(i18n.language)}</span>
                    </button>
                  ))}
                </div>
              ))}
          </DialogContent>
        )}
      </Dialog>
    </>
  )
}
