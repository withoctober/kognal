import { labelFor } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { ArrowLeft, X } from 'lucide-react'
import {
  machineFields,
  views,
  type View,
  type Filters,
  type MachineField,
  type ReportOverview,
} from '../model'
import { cn } from '../lib/utils'
import { ReportTabs } from './report-tabs'
import { compactCountOptions } from '../i18n/format'
import { CompactCount, HelpTip } from './common'
import type { Apply } from './rankings'
import { RowIcon } from './row-icon'
import { LoadingStatus } from './loading'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'

const viewTips: Partial<Record<View, string>> = {
  human: 'analytics.humanViewHint',
  ai: 'analytics.aiViewHint',
  bots: 'analytics.botsViewHint',
  quality: 'analytics.qualityViewHint',
}

export function ViewTabs({
  filters,
  apply,
  updating,
}: {
  filters: Filters
  apply: Apply
  updating: boolean
}) {
  const { t: tr } = useTranslation()
  const current: View = filters.view ?? 'all'
  const tip = viewTips[current]
  return (
    <nav
      aria-label={tr('analytics.trafficView')}
      className="flex min-w-0 items-center gap-1.5"
    >
      {current === 'bots' || current === 'quality' ? (
        <>
          <Button
            variant="ghost"
            size="sm"
            aria-label={tr('analytics.allTraffic')}
            className="px-0 text-muted-foreground"
            onClick={() => apply({ view: undefined })}
          >
            <ArrowLeft /> <span className="hidden sm:inline">{tr(views.all)}</span>
          </Button>
          <span className="truncate text-[13px] font-medium">{tr(views[current])}</span>
        </>
      ) : (
        <ReportTabs<View>
          options={[
            ['all', tr('analytics.allTraffic')],
            ['human', tr(views.human)],
            ['ai', tr(views.ai)],
          ]}
          active={current}
          onChange={(view) => apply({ view: view === 'all' ? undefined : view })}
        />
      )}
      {tip && (
        <HelpTip label={tr(views[current]) + tr('analytics.detailsSuffix')}>
          {tr(tip)}
        </HelpTip>
      )}
      {updating && (
        <LoadingStatus className="ml-1 shrink-0 motion-safe:animate-in motion-safe:fade-in">
          {tr('common.updating')}
        </LoadingStatus>
      )}
    </nav>
  )
}


export function MachineTags({
  filters,
  apply,
}: {
  filters: Filters
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const selected = Object.entries(filters.machine ?? {}).filter(([, v]) => v)
  if (!selected.length) return null
  return (
    <div className="mt-2 flex gap-1.5 overflow-x-auto *:shrink-0">
      {selected.map(([key, value]) => {
        const removeLabel =
          tr('analytics.remove') + tr(machineFields[key as MachineField])
        return (
          <Tip key={key} label={removeLabel}>
            <button
              aria-label={removeLabel}
              onClick={() =>
                apply({ machine: { ...filters.machine, [key]: undefined } })
              }
              className="flex max-w-full items-center gap-2 rounded-md bg-primary/10 px-2 py-1.5 text-xs text-foreground"
            >
              <span className="truncate">
                {tr(machineFields[key as MachineField])} ·{' '}
                {labelFor(i18n, key, value!)}
              </span>
              <X size={14} />
            </button>
          </Tip>
        )
      })}
      <Button
        variant="ghost"
        size="sm"
        onClick={() => apply({ machine: undefined })}
      >
        {tr('common.clear')}
      </Button>
    </div>
  )
}

const qualityFields = {
  source: 'analytics.suspiciousSources',
  reason: 'analytics.suspiciousReasons',
  bot: 'analytics.botAndCrawlerTypes',
}
export function TrafficRanks({
  filters,
  report,
  apply,
}: {
  filters: Filters
  report: ReportOverview
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const machine = filters.view === 'bots'
  const fields: Record<string, string> = machine ? machineFields : qualityFields
  return (
    <div className="mt-3 grid gap-3 md:mt-4 md:grid-cols-2 md:gap-4 lg:mt-5 lg:gap-5">
        {!machine && report.traffic?.cloudflare && (
          <WebsiteErrorCard traffic={report.traffic} />
        )}
        {Object.entries(fields).map(([key, title]) => {
          const rows = report.traffic!.rankings.filter((row) => row.key === key)
          return (
            <section key={key} className="panel min-w-0 p-5">
              <div className="mb-3 flex items-center justify-between border-b pb-3">
                <h2 className="font-semibold">{tr(title)}</h2>
                <span className="text-xs text-muted-foreground">
                  {machine ? tr('analytics.requests') : tr('metrics.pageviews')}
                </span>
              </div>
              <div className="max-h-72 overflow-auto">
                {rows.map(({ label, count }) => {
                  const Tag = machine ? 'button' : 'div'
                  return (
                    <Tag
                      key={label}
                      title={labelFor(i18n, key, label)}
                      className="group flex h-9 w-full items-center gap-3 text-left"
                      onClick={
                        machine
                          ? () =>
                              apply({
                                machine: { ...filters.machine, [key]: label },
                              })
                          : undefined
                      }
                    >
                      <span className="relative flex h-8 min-w-0 flex-1 items-center px-2">
                        <span
                          className="absolute inset-y-0 left-0 rounded bg-primary/7"
                          style={{ width: (100 * count) / rows[0].count + '%' }}
                        />
                        <span className="relative flex min-w-0 items-center gap-2">
                          {['source', 'platform'].includes(key) && (
                            <RowIcon
                              dim="source"
                              label={label === 'Anthropic' ? 'Claude' : label}
                            />
                          )}
                          <span
                            className={cn(
                              'truncate',
                              machine && 'group-hover:underline',
                            )}
                          >
                            {labelFor(i18n, key, label)}
                          </span>
                        </span>
                      </span>
                      <span><CompactCount value={count} /></span>
                    </Tag>
                  )
                })}
                {!rows.length && (
                  <p className="py-8 text-center text-muted-foreground">
                    {tr('common.noData')}
                  </p>
                )}
                {rows.length === 100 && (
                  <p className="text-xs text-muted-foreground">{tr('analytics.top100Label')}</p>
                )}
              </div>
            </section>
          )
        })}
      </div>
  )
}

export function TrafficMetrics({
  report,
  labels,
  selected,
  select,
}: {
  report: ReportOverview
  labels: Record<string, string>
  selected: string
  select: (key: string) => void
}) {
  const { t: tr } = useTranslation()
  const four = Object.keys(labels).length === 4
  return (
    <div className={four ? 'grid grid-cols-2 gap-y-3 sm:grid-cols-4' : 'overview-grid'}>
      {Object.entries(labels).map(([key, label]) => {
        const sum = (values?: number[]) =>
          values?.reduce((a, b) => a + b, 0) ?? 0
        const value = sum(report.traffic!.counts[key])
        const unavailable = report.traffic?.cloudflare === 'ready' &&
          report.traffic.machine && (key === 'verified' || key === 'mismatch')
        return (
          <button
            key={key}
            disabled={unavailable}
            aria-pressed={key === selected}
            onClick={() => select(key)}
            className={four ? 'border-r last:border-0 max-sm:even:border-0' : undefined}
          >
            <span
              className={cn(
                'mx-1.5 flex flex-col gap-1 rounded-md px-2 py-2 text-left hover:bg-muted sm:px-3',
                key === selected && 'bg-muted',
              )}
            >
              <span className="text-xs font-medium">{tr(label)}</span>
              <span className="text-lg font-semibold tracking-tight sm:text-xl">
                {unavailable ? '—' : <CompactCount value={value} />}
              </span>
              {!unavailable && report.priorTraffic && (
                <span className="text-xs text-muted-foreground">
                  {tr('common.comparison')} <CompactCount value={sum(report.priorTraffic.counts[key])} />
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function WebsiteErrorCard({
  traffic,
}: {
  traffic: NonNullable<ReportOverview['traffic']>
}) {
  const { t: tr, i18n } = useTranslation()
  const [status, setStatus] = useState<'404' | '5xx'>('404')
  const data = traffic.websiteErrors?.[status]
  return (
    <section className="panel min-w-0 p-5">
      <div className="mb-3 flex items-center justify-between border-b pb-3">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold">{tr('analytics.websiteErrors')}</h2>
          <HelpTip label={tr('analytics.websiteErrors')}>
            {tr('analytics.cloudflareClientResponsesIncludingBotsTop')}
          </HelpTip>
        </div>
        <div className="flex gap-1">
          {(['404', '5xx'] as const).map((k) => (
            <Button
              key={k}
              size="xs"
              aria-pressed={status === k}
              variant={status === k ? 'secondary' : 'ghost'}
              onClick={() => setStatus(k)}
            >
              {k}
            </Button>
          ))}
        </div>
      </div>
      {data ? (
        <>
          <p className="mb-3 text-lg font-semibold" title={data.total.toLocaleString(i18n.language)}>
            {tr('analytics.requestCount', {
              count: data.total,
              formatParams: { count: compactCountOptions },
            })}
          </p>
          {data.paths.map(({ label, count }) => (
            <div
              key={label}
              className="flex h-9 items-center justify-between gap-3 text-sm"
            >
              <span title={label} className="truncate">
                {label}
              </span>
              <span><CompactCount value={count} /></span>
            </div>
          ))}
        </>
      ) : (
        <p role="alert">{tr('analytics.cloudflareUnavailable')}</p>
      )}
    </section>
  )
}
