import { labelFor } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { Link } from '@tanstack/react-router'
import { hashKey, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import type { z } from 'zod'
import { getSignals, type signalSearch } from '../api/signals'
import type { ReplayPoint } from '../server/signals.server'
import { issueFilters } from '../lib/issues'
import { sharedSearch } from '../lib/replays'
import { dimensions, searchSchema, type Dimension } from '../model'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { DateControls } from './date-controls'
import { ReplayTabs, ReportTabs, ReportOption } from './report-tabs'
import { FilterButton, FilterEditor, FilterTags } from './filters'
import { Performance } from './performance'
import { ErrorIssues } from './error-issues'
import { Heatmap } from './heatmap'
import { Play, MonitorSmartphone } from 'lucide-react'

type Query = z.infer<typeof signalSearch>
type Props = {
  siteId: string
  zone: string
  mode: 'performance' | 'heatmaps'
  search: Query
  apply: (changes: Query) => void
}
const fields = Object.fromEntries(
  Object.entries(dimensions).filter(([key]) => key in sharedSearch.shape),
)

export function Signals({ siteId, zone, mode, search, apply }: Props) {
  const { t: tr, i18n } = useTranslation()
  const [editing, edit] = useState<Dimension>()
  const filters = searchSchema.parse(search)
  const change = (patch: Query) =>
    apply({
      selected: mode === 'performance' ? search.selected : undefined,
      pageIndex: patch.breakdown || patch.vital ? search.pageIndex : undefined,
      ...patch,
    })
  const shared = sharedSearch.parse(search)
  const active = mode === 'heatmaps' ? mode : (search.tab ?? 'performance')
  const request =
    active === 'errors'
      ? {
          ...shared,
          ...issueFilters.parse(search),
          tab: active,
          selected: search.selected,
        }
      : shared
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['signals', siteId, active, request],
    queryFn: async ({ signal }) => ({
      ...(await getSignals({ data: { siteId, mode, ...request }, signal })),
      shared,
    }),
    placeholderData: (previous, query) => {
      if (query?.queryKey[1] !== siteId || previous?.mode !== active) return
      if (previous.mode === 'errors' && (search.selected || !previous.summary))
        return
      return previous
    },
    refetchInterval: filters.period === 'realtime' ? 10000 : 60000,
  })
  const updating = isPlaceholderData && active !== 'errors'
  const page =
    data?.mode === 'heatmaps'
      ? (data.list.find((row) => row.key === search.selected) ?? data.list[0])
      : undefined
  const title =
    mode === 'performance' ? tr('performance.title') : tr('metrics.heatmaps')
  const play = (point?: ReplayPoint) =>
    point?.visit ? (
      <Tip label={tr('heatmaps.findReplay')}>
        <Button
          variant="outline"
          size="icon-xs"
          asChild
          aria-label={tr('heatmaps.findReplay')}
        >
          <Link
            to="/sites/$siteId/replays/$visitId"
            params={{ siteId, visitId: point.visit }}
            search={{
              ...sharedSearch.parse(search),
              page: point.page,
              t: point.ms,
            }}
            aria-label={tr('heatmaps.findReplay')}
          >
            <Play />
          </Link>
        </Button>
      </Tip>
    ) : (
      <span className="text-xs text-muted-foreground">
        {tr('heatmaps.noMatchingReplay')}
      </span>
    )
  return (
    <main>
      <h1 className="sr-only">{mode === 'heatmaps' ? tr('replays.title') : title}</h1>
      <div className="report-tools">
        <div className="report-bar">
          {mode === 'performance' ? (
            <ReportTabs
              options={[
                ['performance', tr('performance.data')],
                ['errors', tr('metrics.javascriptErrors')],
              ]}
              active={search.tab ?? 'performance'}
              onChange={(tab) => apply({ tab })}
            />
          ) : (
            <ReplayTabs />
          )}
          {updating && <LoadingStatus>{tr('common.updating')}</LoadingStatus>}
          <div className="report-actions">
            <FilterButton onClick={() => edit('path')} />
            <DateControls zone={zone} filters={filters} apply={change} simple />
            {mode === 'heatmaps' && (
              <ReportOption
                label={tr('metrics.device')}
                icon={<MonitorSmartphone className="size-4" />}
                value={typeof search.device === 'object' ? 'custom' : (search.device ?? '')}
                customLabel={tr('heatmaps.customDevice')}
                onChange={(device) => apply({ device: device || undefined })}
                options={{
                  '': tr('heatmaps.allDevices'),
                  ...Object.fromEntries(['桌面端', '手机', '平板', '其他'].map(
                    (d) => [d, labelFor(i18n, 'device', d)],
                  )),
                }}
              />
            )}
            <HelpTip label={title} className={mode === 'heatmaps' ? 'max-[350px]:hidden' : ''}>
              {tr('heatmaps.filteredByPageviewDate')} {zone}{' '}
              {tr('heatmaps.keptUpTo90Days')}
            </HelpTip>
          </div>
        </div>
        <FilterTags filters={filters} apply={change} edit={edit} />
        {editing && (
          <FilterEditor
            siteId={siteId}
            fields={fields}
            initial={editing}
            filters={filters}
            apply={change}
            close={() => edit(undefined)}
          />
        )}
      </div>
      {data && !data.enabled && (
        <div className="panel mb-3 flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span>{tr('heatmaps.trackingOff', { title })}</span>
          <Button variant="outline" asChild>
            <Link
              to="/sites/$siteId/settings"
              params={{ siteId }}
              hash="general"
            >
              {tr('heatmaps.trackingSettings')}
            </Link>
          </Button>
        </div>
      )}
      {isError ? (
        <div className="panel p-6" role="alert">
          {tr('common.couldntLoad')}{' '}
          <Button variant="outline" onClick={() => refetch()}>
            {tr('common.retry')}
          </Button>
        </div>
      ) : !data ? (
        <div className="panel grid place-items-center py-16">
          <LoadingStatus>{tr('common.reading')}</LoadingStatus>
        </div>
      ) : data.mode === 'performance' ? (
        <div
          className="space-y-4 aria-busy:opacity-50"
          inert={updating}
          aria-busy={updating}
        >
          <Performance
            key={hashKey([siteId, data.shared])}
            siteId={siteId}
            data={data}
            search={search}
            filters={data.shared}
            apply={change}
            play={play}
          />
        </div>
      ) : data.mode === 'errors' ? (
        <ErrorIssues
          pending={isPlaceholderData}
          siteId={siteId}
          data={data}
          search={search}
          apply={apply}
          zone={zone}
          play={play}
        />
      ) : !page ? (
        <div className="panel p-10 text-center text-muted-foreground">
          {tr('heatmaps.noMatchingData', { title })}
        </div>
      ) : (
        <div
          className="grid items-start gap-4 aria-busy:opacity-50 lg:grid-cols-[264px_minmax(0,1fr)]"
          inert={updating}
          aria-busy={updating}
        >
          <section className="panel min-w-0 overflow-hidden">
            <h2 className="flex items-center justify-between border-b px-4 py-3 font-semibold">
              {tr('metrics.pages')}
              <span className="text-xs font-normal text-muted-foreground">
                {tr('heatmaps.top100')}
              </span>
            </h2>
            <div className="max-h-44 overflow-auto lg:max-h-[70vh]">
              {data.list.map((row) => (
                <button
                  key={row.key}
                  aria-pressed={row.key === page.key}
                  onClick={() => apply({ selected: row.key })}
                  className="block w-full space-y-1 border-b p-4 text-left text-sm last:border-0 hover:bg-muted aria-pressed:bg-primary/10"
                >
                  <p className="truncate font-medium">{row.path}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    <span className="block truncate">{row.host}</span>
                    {row.clicks} {tr('heatmaps.clicksAnd')} {row.samples}{' '}
                    {tr('heatmaps.scrollSamples')}
                  </p>
                </button>
              ))}
            </div>
          </section>
          <Heatmap
            siteId={siteId}
            key={hashKey([siteId, data.shared])}
            active={page}
            filters={data.shared}
            at={data.at}
            play={play}
          />
        </div>
      )}
    </main>
  )
}
