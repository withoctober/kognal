import { useTranslation } from 'react-i18next'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import { z } from 'zod'
import { ChevronLeft, ChevronRight, Play, Trash2, Video, ArrowRight, Timer, Ellipsis } from 'lucide-react'
import { listReplays, deleteReplay } from '../api/replays'
import { signalSearch } from '../api/signals'
import {
  replaySearch,
  sharedSearch,
  clock,
  visitTime,
  eventLabel,
} from '../lib/replays'
import { dimensions, searchSchema, type Dimension } from '../model'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../components/ui/dropdown-menu'
import { LoadingStatus } from '../components/loading'
import { Button } from '../components/ui/button'
import { Tip } from '../components/ui/tooltip'
import { confirmAction } from '../components/ui/confirm'
import { toast } from '../components/ui/toast'
import { DateControls } from '../components/date-controls'
import { FilterButton, FilterEditor, FilterTags } from '../components/filters'
import { countryName, labelFor } from '../lib/country'
import { RowIcon } from '../components/row-icon'
import { ReplayTabs, ReportOption } from '../components/report-tabs'

const Signals = lazy(() =>
  import('../components/signals').then((m) => ({ default: m.Signals })),
)

export const Route = createFileRoute('/sites/$siteId/replays/')({
  validateSearch: replaySearch.extend({
    tab: z.literal('heatmaps').optional().catch(undefined),
    selected: signalSearch.shape.selected,
  }),
  component: Page,
})

function Page() {
  const { t: tr } = useTranslation()
  const { siteId } = Route.useParams()
  const { user } = Route.useRouteContext()
  const zone = user!.sites.find((s) => s.id === siteId)!.timezone
  const { tab, ...search } = Route.useSearch()
  const navigate = Route.useNavigate()
  if (tab === 'heatmaps')
    return (
      <Suspense
        fallback={
          <LoadingStatus className="flex justify-center py-16">
            {tr('common.reading')}
          </LoadingStatus>
        }
      >
        <Signals
          siteId={siteId}
          mode="heatmaps"
          zone={zone}
          search={search}
          apply={(values) =>
            void navigate({
              search: { ...search, ...values, tab },
              resetScroll: false,
            })
          }
        />
      </Suspense>
    )
  return <Replays siteId={siteId} zone={zone} />
}

const columns =
  'grid-cols-[30px_minmax(0,1fr)_auto_32px] items-center gap-x-2 gap-y-1 px-3 sm:grid-cols-[32px_82px_minmax(0,1fr)_130px_auto_32px] sm:gap-3 sm:px-4 lg:grid-cols-[32px_100px_minmax(0,1fr)_170px_72px_65px_32px] lg:gap-4 lg:px-5'
const fields = Object.fromEntries(
  Object.entries(dimensions).filter(([key]) => key in sharedSearch.shape),
)
function Replays({ siteId, zone }: { siteId: string; zone: string }) {
  const { t: tr, i18n } = useTranslation()
  const search = replaySearch.parse(Route.useSearch())
  const navigate = Route.useNavigate()
  const [editing, edit] = useState<Dimension>()
  const [error, message] = useState('')
  const client = useQueryClient()
  const filters = searchSchema.parse(search)
  const apply = (values: Partial<typeof search>) =>
    void navigate({
      resetScroll: false,
      search: replaySearch.parse({ ...search, cursor: undefined, ...values }),
    })
  const { data, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: ['replays', siteId, search],
    queryFn: ({ signal }) =>
      listReplays({ data: { siteId, ...search }, signal }),
    placeholderData: (previous, query) =>
      query?.queryKey[1] === siteId ? previous : undefined,
    refetchInterval: filters.period === 'realtime' ? 10000 : 60000,
  })
  const cursor = search.cursor ?? 0
  const total = data?.total ?? 0
  const minDuration = search.minDuration ?? 0
  async function remove(visitId: string) {
    if (
      !(await confirmAction({
        title: tr('replays.deleteSessionReplay'),
        description: tr('replays.deleteConfirmation'),
        confirmText: tr('common.delete'),
      }))
    )
      return
    try {
      await deleteReplay({ data: { siteId, visitId } })
      client.removeQueries({ queryKey: ['replay', siteId, visitId] })
      toast.success(tr('replays.replayDeleted'))
      await Promise.all(
        [['sites'], ['replays', siteId]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      )
      if (data?.rows.length === 1 && cursor)
        apply({ cursor: Math.max(0, cursor - 25) })
    } catch {
      message('common.couldntDeletePleaseTryAgain')
    }
  }
  return (
    <main>
      <h1 className="sr-only">{tr('replays.title')}</h1>
      <div className="report-tools">
        <div className="report-bar">
          <ReplayTabs />
          <div className="report-actions">
            <FilterButton onClick={() => edit('path')} />
            <DateControls zone={zone} filters={filters} apply={apply} simple />
            <ReportOption
              icon={<Timer className={minDuration ? 'size-4 text-primary' : 'size-4'} />}
              label={tr('replays.minimumRecordingLength')}
              value={String(minDuration)}
              customLabel={tr('replays.minimumSeconds', { count: minDuration })}
              onChange={(v) => apply({ minDuration: Number(v) || undefined })}
              options={{
                '0': tr('replays.anyDuration'),
                '10': tr('replays.minimumSeconds', { count: 10 }),
                '30': tr('replays.minimumSeconds', { count: 30 }),
                '60': tr('replays.1Minute'),
                '300': tr('replays.5Minutes'),
              }}
            />
          </div>
        </div>
        <FilterTags filters={filters} apply={apply} edit={edit} />
      </div>
      {editing && (
        <FilterEditor
          siteId={siteId}
          fields={fields}
          initial={editing}
          filters={filters}
          apply={apply}
          close={() => edit(undefined)}
        />
      )}
      {error && <p role="alert">{tr(error)}</p>}
      {data && !data.enabled && (
        <div className="panel mb-3 flex flex-wrap items-center gap-4 p-4 md:p-6">
          <Video className="text-primary" />
          <div className="mr-auto">
            <h2 className="font-semibold">{tr('replays.sessionReplayIsOff')}</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr('replays.recorderHint')}
            </p>
          </div>
          <Button asChild>
            <Link
              to="/sites/$siteId/settings"
              params={{ siteId }}
              hash="replay"
            >
              {tr('replays.setUpSessionReplay')}
            </Link>
          </Button>
        </div>
      )}
      {isError ? (
        <div className="panel p-6" role="alert">
          {tr('common.couldntLoadData')}{' '}
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            {tr('common.retry')}
          </Button>
        </div>
      ) : !data ? (
        <div className="panel grid place-items-center py-16">
          <LoadingStatus>{tr('replays.loadingReplays')}</LoadingStatus>
        </div>
      ) : data.rows.length ? (
        <section
          className="panel overflow-hidden aria-busy:opacity-50"
          aria-busy={isPlaceholderData}
          inert={isPlaceholderData}
        >
          <div
            className={
              columns +
              ' hidden bg-muted/60 py-3 text-xs text-muted-foreground sm:grid'
            }
          >
            <span />
            <span>{tr('replays.startTime')}</span>
            <span>{tr('replays.visitPath')}</span>
            <span>{tr('replays.environment')}</span>
            <span className="max-lg:hidden">{tr('replays.pages')}</span>
            <span className="text-right">{tr('replays.duration')}</span>
            <span />
          </div>
          {data.rows.map((row) => {
            const { day, time } = visitTime(tr, row.started, zone)
            const source = labelFor(i18n, 'source', row.source)
            return (
              <div
                key={row.id}
                className={
                  columns +
                  ' group relative grid py-3.5 text-[13px] hover:bg-primary/5 focus-within:bg-primary/5 not-first:border-t max-sm:[&:nth-child(2)]:border-t-0'
                }
              >
                <Tip label={tr('replays.playFor', { time: day + ' ' + time })}>
                  <Link
                    to="/sites/$siteId/replays/$visitId"
                    params={{ siteId, visitId: row.id }}
                    search={search}
                    aria-label={tr('replays.playFor', { time: day + ' ' + time })}
                    className="grid size-7 place-items-center max-sm:row-span-2 rounded-md bg-primary/10 text-primary after:absolute after:inset-0 group-hover:bg-primary group-hover:text-white focus-visible:bg-primary focus-visible:text-white sm:size-8"
                  >
                    <Play size={14} fill="currentColor" strokeWidth={1} />
                  </Link>
                </Tip>
                <div className="max-sm:hidden">
                  {time}
                  <div className="mt-1 text-xs text-muted-foreground">
                    {day}
                  </div>
                </div>
                <div className="min-w-0 max-sm:contents">
                  <div className="flex min-w-0 items-center gap-1 sm:gap-2">
                    <span className="truncate font-medium" title={row.entry}>{row.entry}</span>
                    {row.count > 1 && (
                      <>
                        <ArrowRight
                          size={13}
                          className="shrink-0 text-muted-foreground max-sm:hidden"
                        />
                        <span className="truncate max-sm:hidden" title={row.exit}>{row.exit}</span>
                      </>
                    )}
                  </div>
                  <div className="truncate text-xs text-muted-foreground max-sm:col-span-2 sm:mt-1">
                    {!!row.incomplete && (
                      <span className="block text-amber-700 dark:text-amber-400 sm:mr-2 sm:inline">
                        {tr('replays.incompleteRecording')}
                      </span>
                    )}
                    <span className="sm:hidden">
                      {day} {time.slice(0, 5)} · {row.count} {tr('replays.pagesLabel')} · {source}
                    </span>
                    <span className="hidden sm:inline">
                      <span className="lg:hidden">{row.count} {tr('replays.pagesLabel')} · </span>
                      {row.last_event ? eventLabel(tr, row.last_event) : tr('replays.noEvents')}
                    </span>
                  </div>
                </div>
                <div className="min-w-0 max-sm:hidden">
                  <div className="truncate">
                    {labelFor(i18n, 'browser', row.browser)} · {labelFor(i18n, 'os', row.os)}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <RowIcon dim="device" label={row.device} />
                    <RowIcon dim="country" label={row.country} />
                    <span className="truncate" title={countryName(i18n, row.country) + ' · ' + source}>
                      <span className="hidden lg:inline">{countryName(i18n, row.country)} · </span>
                      {source}
                    </span>
                  </div>
                </div>
                <span className="max-lg:hidden">{row.count} {tr('replays.pagesLabel')}</span>
                <span className="text-right font-medium max-sm:col-start-3 max-sm:row-start-1">{clock(row.duration)}</span>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="relative text-muted-foreground max-sm:col-start-4 max-sm:row-span-2 max-sm:row-start-1"
                      aria-label={tr('analytics.moreOptions') + ' · ' + day + ' ' + time}
                    >
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem variant="destructive" onSelect={() => void remove(row.id)}>
                      <Trash2 /> {tr('replays.deleteReplay')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )
          })}
        </section>
      ) : (
        data.enabled && (
          <div className="panel p-12 text-center text-muted-foreground">
            {tr('replays.noMatchingReplays')}
          </div>
        )
      )}
      {(total > 0 || cursor > 0) && (
        <div className="mt-3 flex items-center justify-end gap-2">
          {total > 0 && (
            <span className="mr-auto text-xs text-muted-foreground">
              {tr('replays.totalReplays', { total: total.toLocaleString(i18n.language) })}
            </span>
          )}
          {isPlaceholderData && <LoadingStatus>{tr('common.updating')}</LoadingStatus>}
          {(cursor > 0 || total > 25) && (
            <>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={tr('common.previousPage')}
                disabled={isPlaceholderData || !cursor}
                onClick={() => apply({ cursor: Math.max(0, cursor - 25) })}
              >
                <ChevronLeft />
              </Button>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={tr('common.nextPage')}
                disabled={isPlaceholderData || cursor + 25 >= total}
                onClick={() => apply({ cursor: cursor + 25 })}
              >
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
      )}
    </main>
  )
}
