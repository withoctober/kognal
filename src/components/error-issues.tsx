import { siteTime } from '../i18n/format'
import { labelFor } from '../lib/country'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleDot,
  CircleMinus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react'
import { setIssueStatus, type getSignals } from '../api/signals'
import {
  issueLabels,
  issuePageSize,
  type IssueStatus,
  type IssueSearch,
} from '../lib/issues'
import type { ReplayPoint } from '../server/signals.server'
import { LoadingStatus } from './loading'
import { RowIcon } from './row-icon'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { cn } from '../lib/utils'

type Data = Extract<Awaited<ReturnType<typeof getSignals>>, { mode: 'errors' }>
type Issue = Data['issues'][number]
type Query = IssueSearch & { selected?: string }
type Props = {
  siteId: string
  data: Data
  pending: boolean
  search: Query
  apply: (patch: Query) => void
  zone: string
  play: (point?: ReplayPoint) => ReactNode
}

const orders = {
  occurrences: 'errors.occurrences',
  visits: 'errors.affectedVisits',
  visitors: 'errors.affectedVisitors',
  latest: 'errors.lastSeen',
  first: 'errors.firstSeen',
}
function Status({ value }: { value: IssueStatus }) {
  const { t: tr } = useTranslation()
  const Icon = {
    active: CircleDot,
    resolved: CircleCheck,
    ignored: CircleMinus,
  }[value]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-xs font-medium',
        {
          active: 'text-amber-700',
          resolved: 'text-emerald-700',
          ignored: 'text-muted-foreground',
        }[value],
      )}
    >
      <Icon size={14} />
      {tr(issueLabels[value])}
    </span>
  )
}

function Trend({
  values,
  data,
  zone,
  small = false,
}: {
  values: number[]
  data: Data
  zone: string
  small?: boolean
}) {
  const { t: tr, i18n } = useTranslation()
  const peak = Math.max(...values, 1)
  const formatter = siteTime(i18n.language, zone)
  const time = (i: number) =>
    formatter.format(data.start + ((data.end - data.start) * i) / values.length)
  return (
    <div
      className={cn('flex items-end gap-px', small ? 'h-7' : 'h-12 gap-1')}
      aria-label={tr('errors.occurrencesOverTime')}
    >
      {values.map((n, i) => (
        <span
          key={i}
          className="flex h-full flex-1 items-end"
          title={
            time(i) +
            tr('errors.to') +
            time(i + 1) +
            ' · ' +
            n +
            tr('errors.occurrencesSuffix')
          }
        >
          <span
            className={cn(
              'min-h-0.5 w-full rounded-t-sm',
              n ? 'bg-indigo-400 hover:bg-indigo-600' : 'bg-zinc-200',
            )}
            style={{ height: (n * 100) / peak + '%' }}
          />
        </span>
      ))}
    </div>
  )
}

function Counts({
  row,
  data,
  zone,
}: {
  row: Issue | NonNullable<Data['summary']>
  data: Data
  zone: string
}) {
  const { t: tr, i18n } = useTranslation()
  const compactTime = siteTime(i18n.language, zone)
  const metrics = 'total' in row ? [[tr('errors.issues'), row.total]] : []
  metrics.push(
    [tr('errors.occurrences'), row.occurrences],
    [tr('errors.affectedVisits'), row.visits],
    [tr('errors.affectedVisitors'), row.visitors],
  )
  return (
    <section className="panel flex flex-wrap items-center gap-y-5 py-5">
      <div className="flex w-full divide-x md:w-auto">
        {metrics.map(([name, n]) => (
          <div
            key={name}
            className="flex-1 text-center md:min-w-28 md:px-5 lg:min-w-32 lg:text-left"
          >
            <p className="text-xs text-muted-foreground">{name}</p>
            <p className="mt-1 text-xl font-semibold tracking-tight tabular-nums md:text-2xl">
              {n.toLocaleString(i18n.language)}
            </p>
          </div>
        ))}
      </div>
      <div className="min-w-0 grow px-5 md:border-l">
        <Trend values={row.trend} data={data} zone={zone} />
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
          <span>{compactTime.format(data.start)}</span>
          <span>{compactTime.format(data.end)}</span>
        </div>
      </div>
    </section>
  )
}

function origin(tr: TFunction, issue: Issue) {
  const pos = issue.line
    ? ' · ' + issue.line + (issue.col ? ':' + issue.col : '')
    : ''
  return (issue.script || tr('errors.scriptLocationUnavailable')) + pos
}

export function ErrorIssues(props: Props) {
  const { t: tr, i18n } = useTranslation()
  const { data, search, apply, zone } = props
  const compactTime = siteTime(i18n.language, zone)
  const fullTime = siteTime(i18n.language, zone, true)
  if (search.selected) return <IssueDetail key={search.selected} {...props} />
  const { summary, issues } = data
  const index = search.pageIndex ?? 0
  const state = search.state ?? 'active'
  const change = (patch: Query) => apply({ pageIndex: undefined, ...patch })
  const total = summary?.total ?? 0
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex rounded-lg border bg-card p-1">
          {(['active', 'resolved', 'ignored', 'all'] as const).map((s) => (
            <button
              key={s}
              aria-pressed={s === state}
              onClick={() => change({ state: s })}
              className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary sm:text-sm"
            >
              {s === 'all' ? tr('common.all') : tr(issueLabels[s])}
            </button>
          ))}
        </div>
        <form
          key={search.keyword}
          className="relative min-w-36 flex-1 sm:max-w-72"
          onSubmit={(e) => {
            e.preventDefault()
            const input = String(
              new FormData(e.currentTarget).get('keyword'),
            ).trim()
            change({ keyword: input || undefined })
          }}
        >
          <Input
            defaultValue={search.keyword}
            className="bg-card px-9"
            name="keyword"
            maxLength={100}
            aria-label={tr('errors.searchErrors')}
            placeholder={tr('errors.searchErrorsFunctionsOrFiles')}
          />
          <Tip label={tr('common.search')}>
            <button
              type="submit"
              className="absolute inset-y-0 left-0 px-2.5 text-muted-foreground"
              aria-label={tr('common.search')}
            >
              <Search size={16} />
            </button>
          </Tip>
          {search.keyword && (
            <Tip label={tr('sites.clearSearch')}>
              <button
                type="button"
                aria-label={tr('sites.clearSearch')}
                className="absolute inset-y-0 right-0 px-2 text-muted-foreground"
                onClick={() => change({ keyword: undefined })}
              >
                <X size={15} />
              </button>
            </Tip>
          )}
        </form>
        <select
          aria-label={tr('errors.sort')}
          className="h-9 rounded-md border bg-card px-2 text-sm"
          value={search.order ?? 'occurrences'}
          onChange={(e) =>
            change({ order: e.target.value as IssueSearch['order'] })
          }
        >
          {Object.entries(orders).map(([key, name]) => (
            <option key={key} value={key}>
              {tr(name)}
              {key === 'first' ? ' ↑' : ' ↓'}
            </option>
          ))}
        </select>
        {props.pending && (
          <LoadingStatus>{tr('common.updating')}</LoadingStatus>
        )}
      </div>
      {summary && !!total && <Counts row={summary} data={data} zone={zone} />}
      <section
        className="panel overflow-hidden aria-busy:opacity-50"
        aria-busy={props.pending}
        inert={props.pending}
      >
        {!issues.length ? (
          <div className="flex flex-wrap items-center justify-center gap-3 p-10 text-sm text-muted-foreground">
            {index
              ? tr('errors.noIssuesLeftOnThisPage')
              : search.keyword
                ? tr('errors.noMatchingErrors')
                : state === 'active'
                  ? tr('errors.noOpenIssuesMatchTheseFilters')
                  : tr('errors.noRecordsMatchTheseFilters')}
            {index > 0 ? (
              <Button variant="outline" onClick={() => change({})}>
                {tr('errors.firstPage')}
              </Button>
            ) : (
              (state !== 'all' || search.keyword) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => change({ state: 'all', keyword: undefined })}
                >
                  {tr('errors.viewAllIssues')}
                </Button>
              )
            )}
          </div>
        ) : (
          <>
            <div className="hidden items-center gap-4 border-b bg-muted px-5 py-3 text-xs text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_80px_120px_70px_70px_70px_110px_14px]">
              <span>{tr('errors.errorMessage')}</span>
              <span>{tr('common.status')}</span>
              <span>{tr('errors.trend')}</span>
              <span className="text-right">{tr('errors.occurrences')}</span>
              <span className="text-right">{tr('errors.affectedVisits')}</span>
              <span className="text-right">
                {tr('errors.affectedVisitors')}
              </span>
              <span className="text-right">
                {search.order === 'first'
                  ? tr('errors.firstSeen')
                  : tr('errors.lastSeen')}
              </span>
            </div>
            {issues.map((issue) => (
              <button
                key={issue.key}
                onClick={() => apply({ selected: issue.key })}
                className="grid w-full items-center gap-2 border-b px-4 py-4 text-left text-sm hover:bg-primary/5 lg:grid-cols-[minmax(0,1fr)_80px_120px_70px_70px_70px_110px_14px] lg:gap-4 lg:px-5"
              >
                <span className="min-w-0">
                  <span
                    className="line-clamp-2 [overflow-wrap:anywhere] font-medium"
                    title={issue.message}
                  >
                    {issue.message}
                  </span>
                  <span className="mt-1.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                    <span
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[11px] font-semibold',
                        issue.kind === 'error'
                          ? 'bg-rose-50 text-rose-700'
                          : 'bg-violet-50 text-violet-700',
                      )}
                    >
                      {issue.kind === 'error' ? 'JS' : 'Promise'}
                    </span>
                    <span className="truncate font-mono">
                      {origin(tr, issue)}
                    </span>
                  </span>
                </span>
                <Status value={issue.status} />
                <div className="hidden lg:block">
                  <Trend small values={issue.trend} data={data} zone={zone} />
                </div>
                {(['occurrences', 'visits', 'visitors'] as const).map((k) => (
                  <span
                    key={k}
                    className="hidden text-right font-medium tabular-nums lg:block"
                  >
                    {issue[k].toLocaleString(i18n.language)}
                  </span>
                ))}
                <span
                  className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground lg:justify-end"
                  title={
                    tr('errors.first') +
                    fullTime.format(issue.first) +
                    tr('errors.last') +
                    fullTime.format(issue.latest)
                  }
                >
                  <span className="lg:hidden">
                    {issue.occurrences} {tr('errors.occurrencesAnd')}{' '}
                    {issue.visits} {tr('errors.visits')} {issue.visitors}{' '}
                    {tr('errors.visitors')}
                  </span>
                  {compactTime.format(
                    search.order === 'first' ? issue.first : issue.latest,
                  )}
                </span>
                <ChevronRight
                  size={15}
                  className="hidden text-zinc-400 lg:block"
                />
              </button>
            ))}
            <div className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground">
              <span className="mr-auto">
                {tr('settings.total')} {total} {tr('errors.issuesLabel')}
              </span>
              <Tip label={tr('common.previousPage')}>
                <Button
                  size="icon-xs"
                  variant="outline"
                  aria-label={tr('common.previousPage')}
                  disabled={!index}
                  onClick={() => apply({ pageIndex: index - 1 })}
                >
                  <ChevronLeft />
                </Button>
              </Tip>
              {index + 1} / {Math.ceil(total / issuePageSize)}
              <Tip label={tr('common.nextPage')}>
                <Button
                  size="icon-xs"
                  variant="outline"
                  aria-label={tr('common.nextPage')}
                  disabled={(index + 1) * issuePageSize >= total}
                  onClick={() => apply({ pageIndex: index + 1 })}
                >
                  <ChevronRight />
                </Button>
              </Tip>
            </div>
          </>
        )}
      </section>
    </>
  )
}

function IssueDetail({ data, siteId, zone, apply, play, search }: Props) {
  const { t: tr, i18n } = useTranslation()
  const compactTime = siteTime(i18n.language, zone)
  const fullTime = siteTime(i18n.language, zone, true)
  const { active: issue, occurrences } = data
  const [id, choose] = useState<string>()
  const [properties, showProperties] = useState(false)
  const current = occurrences.find((row) => row.id === id) ?? occurrences[0]
  const client = useQueryClient()
  const update = useMutation({
    mutationFn: (status: IssueStatus) =>
      setIssueStatus({ data: { siteId, key: search.selected!, status } }),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: ['signals', siteId, 'errors'] }),
  })
  const back = (
    <Tip label={tr('errors.allIssues')}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={tr('errors.allIssues')}
        onClick={() => apply({ selected: undefined })}
      >
        <ArrowLeft />
      </Button>
    </Tip>
  )
  if (!issue || !current)
    return (
      <div className="panel p-5 text-sm">
        {back} {tr('errors.noOccurrencesMatchTheseFilters')}
      </div>
    )
  const fields = [
    [tr('metrics.pages'), current.host + current.path],
    [tr('errors.timeOfOccurrence'), fullTime.format(current.at)],
    [tr('metrics.browser'), labelFor(i18n, 'browser', current.browser)],
    [tr('metrics.device'), labelFor(i18n, 'device', current.device)],
    [tr('metrics.operatingSystem'), labelFor(i18n, 'os', current.os)],
    [tr('metrics.appVersion'), current.version],
    [tr('metrics.environment'), current.environment],
  ]
  return (
    <>
      <section className="panel p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {back}
          <Status value={issue.status} />
          <div className="flex flex-wrap gap-1.5 sm:ml-auto">
            {issue.status !== 'active' && (
              <Tip label={tr('errors.reopen')}>
                <Button
                  disabled={update.isPending}
                  size="icon-sm"
                  variant="outline"
                  aria-label={tr('errors.reopen')}
                  onClick={() => update.mutate('active')}
                >
                  <RotateCcw />
                </Button>
              </Tip>
            )}
            {issue.status !== 'ignored' && (
              <Tip label={tr('errors.ignore')}>
                <Button
                  disabled={update.isPending}
                  size="icon-sm"
                  variant="outline"
                  aria-label={tr('errors.ignore')}
                  onClick={() => update.mutate('ignored')}
                >
                  <CircleMinus />
                </Button>
              </Tip>
            )}
            {issue.status !== 'resolved' && (
              <Tip label={tr('errors.markResolved')}>
                <Button
                  disabled={update.isPending}
                  size="icon-sm"
                  aria-label={tr('errors.markResolved')}
                  onClick={() => update.mutate('resolved')}
                >
                  <Check />
                </Button>
              </Tip>
            )}
          </div>
        </div>
        {update.isError && (
          <p role="alert" className="text-sm text-rose-700">
            {tr('errors.couldntUpdateStatusPleaseTryAgain')}
          </p>
        )}
        <h2 className="[overflow-wrap:anywhere] text-lg font-semibold">
          {issue.message}
        </h2>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="break-all">
            {issue.kind === 'error'
              ? tr('errors.javascriptRuntimeError')
              : tr('errors.unhandledPromiseRejection')}{' '}
            · {origin(tr, issue)}
          </span>
          <span>
            {tr('errors.firstLabel')} {fullTime.format(issue.first)}
          </span>
          <span>
            {tr('errors.lastLabel')} {fullTime.format(issue.latest)}
          </span>
          {search.keyword && (
            <Tip label={tr('sites.clearSearch')}>
              <button
                className="inline-flex min-w-0 items-center gap-1 rounded bg-primary/10 px-1.5 py-1 text-primary"
                aria-label={tr('sites.clearSearch')}
                onClick={() =>
                  apply({ keyword: undefined, pageIndex: undefined })
                }
              >
                <Search size={12} />
                <span className="truncate">{search.keyword}</span>
                <X size={12} />
              </button>
            </Tip>
          )}
        </p>
      </section>
      <Counts row={issue} data={data} zone={zone} />
      <div className="grid items-start gap-4 lg:grid-cols-[325px_minmax(0,1fr)]">
        <section className="panel min-w-0 overflow-hidden">
          <h3 className="flex items-center justify-between border-b px-4 py-3 text-sm font-semibold">
            {tr('errors.records')}
            <span className="text-xs font-normal text-muted-foreground">
              {tr('errors.lastLabel')} {occurrences.length}{' '}
              {tr('errors.recordsLabel')}
            </span>
          </h3>
          <div className="max-h-44 overflow-auto lg:max-h-[52vh]">
            {occurrences.map((row) => (
              <button
                key={row.id}
                aria-pressed={current.id === row.id}
                onClick={() => choose(row.id)}
                className="block w-full border-b border-l-2 border-l-transparent px-4 py-3 text-left text-sm last:border-b-0 hover:bg-muted aria-pressed:border-l-primary aria-pressed:bg-primary/10"
              >
                <span
                  className="block truncate font-medium"
                  title={row.host + row.path}
                >
                  {row.path}
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>{compactTime.format(row.at)}</span>
                  <RowIcon
                    dim="browser"
                    label={labelFor(i18n, 'browser', row.browser)}
                  />
                  {labelFor(i18n, 'browser', row.browser)} ·{' '}
                  {labelFor(i18n, 'device', row.device)}
                  {row.visit && (
                    <span className="ml-auto text-primary">
                      {tr('settings.replays')}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </section>
        <section className="panel min-w-0 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <h3 className="break-all text-sm font-semibold">
                {current.host}
                {current.path}
              </h3>
              <p className="mt-1 flex flex-wrap items-center gap-2 break-all text-xs text-muted-foreground">
                {fullTime.format(current.at)}
                <RowIcon dim="browser" label={current.browser} />
                {current.browser} · {current.os}
                {current.version && (
                  <span className="rounded bg-muted px-1.5 py-0.5">
                    {current.version}
                  </span>
                )}
                {current.environment && (
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-primary">
                    {current.environment}
                  </span>
                )}
              </p>
            </div>
            {play(current)}
          </div>
          <div className="flex gap-5 border-b px-4 text-sm">
            {[tr('errors.stackTrace'), tr('metrics.eventProperties')].map(
              (tab, i) => (
                <button
                  key={tab}
                  aria-pressed={properties === !!i}
                  onClick={() => showProperties(!!i)}
                  className="border-b-2 border-transparent py-2 font-medium text-muted-foreground aria-pressed:border-primary aria-pressed:text-primary"
                >
                  {tab}
                </button>
              ),
            )}
          </div>
          {properties ? (
            <dl className="divide-y px-4">
              {fields.map(([name, value]) => (
                <div key={name} className="flex gap-4 py-3 text-sm">
                  <dt className="w-20 shrink-0 text-muted-foreground">
                    {name}
                  </dt>
                  <dd className="break-all">
                    {value || tr('errors.unavailable')}
                  </dd>
                </div>
              ))}
            </dl>
          ) : current.frames.length ? (
            <ol className="divide-y">
              {current.frames.map((frame, i) => (
                <li
                  key={i}
                  className="flex flex-wrap items-center gap-2 px-4 py-3 font-mono text-xs first:bg-amber-50/70"
                >
                  <span className="text-muted-foreground">#{i + 1}</span>
                  <span className="mr-auto break-all font-medium">
                    {frame.name || tr('errors.anonymousFunction')}
                  </span>
                  <span className="break-all text-muted-foreground">
                    {frame.script}:{frame.line}:{frame.col}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="p-5 text-sm text-muted-foreground">
              {tr('errors.noStackTraceAvailable')}
              {issue.script && tr('errors.seeTheErrorLocationAbove')}
            </p>
          )}
        </section>
      </div>
    </>
  )
}
