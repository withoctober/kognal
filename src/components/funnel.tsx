import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Plus,
  Pencil,
  Trash2,
  X,
  ArrowDown,
  ArrowUp,
  ChartNoAxesColumn,
  Clock3,
  TriangleAlert,
  ChevronRight,
} from 'lucide-react'
import { PanelContent } from './loading'
import { getPageDetails, getFunnelResult, saveFunnel, deleteAnalysis } from '../api/analytics'
import { parseProps, propText, type Funnel, type Step } from '../lib/collection'
import { funnelEntrants, type FunnelMode, type FunnelScope } from '../lib/funnel'
import { Exploration } from './exploration'
import { dimensions, type Report, type ReportOverview, type StatsQuery } from '../model'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { confirmAction } from './ui/confirm'
import { toast } from './ui/toast'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from './ui/dialog'
import { compactCount } from '../i18n/format'
import { CompactCount, HelpTip, Picker } from './common'
import type { Apply } from './rankings'
import { RowIcon } from './row-icon'
import { labelFor } from '../lib/country'
import { rate } from './behavior'

type Draft = { kind: Step['kind']; value: string; prop: string }
type FunnelReport = Pick<ReportOverview, 'funnels' | 'at' | 'events' | 'goals'> & Pick<Report, 'eventStats'>

function FunnelEditor({
  siteId,
  funnel,
  report,
  apply,
}: {
  siteId: string
  funnel?: Funnel
  report: FunnelReport
  apply: Apply
}) {
  const { t: tr } = useTranslation()
  const [open, setOpen] = useState(false)
  const [steps, setSteps] = useState<Draft[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  const empty: Draft = { kind: 'event', value: '', prop: '' }
  function change(i: number, patch: Partial<Draft>) {
    setSteps(steps.map((s, index) => (i === index ? { ...s, ...patch } : s)))
  }
  function move(i: number, j: number) {
    const next = steps.slice()
    next[i] = steps[j]
    next[j] = steps[i]
    setSteps(next)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        setOpen(v)
        setError('')
        if (v)
          setSteps(
            funnel?.steps.map((s) => ({
              kind: s.kind,
              value: s.value,
              prop: propText(s.props),
            })) ?? [{ ...empty, kind: 'pageview', value: '/' }, empty],
          )
      }}
    >
      <Tip label={funnel ? tr('behavior.editFunnel') : tr('behavior.newFunnel')}>
        <DialogTrigger asChild>
          {funnel ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={tr('behavior.editFunnel')}
              className="text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
            >
              <Pencil />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={tr('behavior.newFunnel')}
              className="text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
            >
              <Plus />
            </Button>
          )}
        </DialogTrigger>
      </Tip>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90svh] grid-cols-1 overflow-auto sm:max-w-xl"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <DialogTitle>
            {funnel ? tr('behavior.editFunnel') : tr('behavior.newFunnel')}
          </DialogTitle>
          <HelpTip label={tr('behavior.conversionFunnels')}>
            {tr('behavior.funnelStepsHint')}
          </HelpTip>
        </div>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError('')
            try {
              const label = String(new FormData(e.currentTarget).get('label'))
              const id = await saveFunnel({
                data: {
                  siteId,
                  label,
                  id: funnel?.id,
                  steps: steps.map((s) => ({
                    kind: s.kind,
                    value: s.value,
                    props: parseProps(s.prop),
                  })),
                },
              })
              setOpen(false)
              apply({ funnel: id })
              await client.invalidateQueries({ queryKey: ['report', siteId] })
            } catch {
              setError('behavior.checkStepNamesPathsAndProperty')
            } finally {
              setBusy(false)
            }
          }}
        >
          <Input
            required
            name="label"
            defaultValue={funnel?.label}
            placeholder={tr('behavior.funnelName')}
            maxLength={64}
          />
          <datalist id="event-options">
            {report.events.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </datalist>
          {steps.map((s, i) => (
            <div key={i} className="space-y-2 border-t pt-3">
              <div className="flex items-center gap-1">
                <span className="mr-auto text-xs font-medium text-muted-foreground">
                  {tr('behavior.step')} {i + 1}
                </span>
                <Tip label={tr('behavior.moveUp')}>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={!i}
                    aria-label={tr('behavior.moveUp')}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp />
                  </Button>
                </Tip>
                <Tip label={tr('behavior.moveDown')}>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={i === steps.length - 1}
                    aria-label={tr('behavior.moveDown')}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </Button>
                </Tip>
                <Tip label={tr('behavior.deleteStep')}>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={steps.length <= 2}
                    aria-label={tr('behavior.deleteStep')}
                    onClick={() => setSteps(steps.filter((_, j) => i !== j))}
                  >
                    <X />
                  </Button>
                </Tip>
              </div>
              <div className="grid grid-cols-[95px_1fr] gap-2">
                <Picker
                  label={tr('behavior.stepLabel') + (i + 1)}
                  value={s.kind}
                  options={{
                    event: tr('metrics.events'),
                    pageview: tr('metrics.pages'),
                  }}
                  onChange={(v) =>
                    change(i, { kind: v as Step['kind'], value: '', prop: '' })
                  }
                />
                <Input
                  required
                  list={s.kind === 'event' ? 'event-options' : undefined}
                  placeholder={
                    s.kind === 'event'
                      ? tr('behavior.eventName')
                      : tr('behavior.exactPath')
                  }
                  pattern={s.kind === 'event' ? undefined : '/.*'}
                  value={s.value}
                  onChange={(e) => change(i, { value: e.target.value })}
                />
              </div>
              {s.kind === 'event' && (
                <Input
                  placeholder={tr('behavior.optionalPropertyEGPlanPro')}
                  value={s.prop}
                  onChange={(e) => change(i, { prop: e.target.value })}
                />
              )}
            </div>
          ))}
          {error && <p role="alert">{tr(error)}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              disabled={steps.length >= 8}
              onClick={() => setSteps([...steps, empty])}
            >
              {tr('behavior.addStep')}
            </Button>
            {funnel && (
              <Tip label={tr('behavior.deleteFunnel')}>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-red-600"
                  aria-label={tr('behavior.deleteFunnel')}
                  disabled={busy}
                  onClick={async () => {
                    if (
                      !(await confirmAction({
                        title: tr('behavior.deleteFunnel'),
                        description: tr('behavior.deleteFunnelPrompt', {
                          name: funnel.label,
                        }),
                        confirmText: tr('common.delete'),
                      }))
                    )
                      return
                    setBusy(true)
                    try {
                      await deleteAnalysis({
                        data: { siteId, id: funnel.id, kind: 'funnels' },
                      })
                      setOpen(false)
                      toast.success(tr('behavior.funnelDeleted'))
                      apply({ funnel: undefined })
                      await client.invalidateQueries({
                        queryKey: ['report', siteId],
                      })
                    } catch {
                      setError('common.couldntDeletePleaseTryAgainLater')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  <Trash2 />
                </Button>
              </Tip>
            )}
            <Button className="ml-auto" disabled={busy}>
              {tr('behavior.saveFunnel')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type Result = NonNullable<Report['funnelResult']>['windows'][number]

function stepRows(
  tr: TFunction,
  funnel: Funnel,
  report: FunnelReport,
  pages: Report['pages'],
  { totals, losses, entries }: Result,
) {
  const entrants = funnelEntrants(totals, entries)
  return funnel.steps.map((step, i) => {
    const props = propText(step.props)
    const goal = report.goals.find(
      (g) =>
        g.kind === step.kind &&
        g.value === step.value &&
        propText(g.props) === props,
    )
    const page = step.kind === 'pageview'
    const title = page && pages.find((p) => p.path === step.value)?.title
    const label =
      goal?.label || title || (page ? tr('behavior.pageVisit') : step.value)
    const detail = page
      ? step.value
      : [goal ? step.value : tr('settings.customEvents'), props]
          .filter(Boolean)
          .join(' · ')
    const count = totals[i]
    const previous = totals[i - 1] ?? count
    return {
      label,
      detail,
      count,
      previous,
      entrants,
      entered: entries?.[i],
      number: String(i + 1).padStart(2, '0'),
      lost: losses[i],
      cumulative: rate(count, entrants),
    }
  })
}
type Row = ReturnType<typeof stepRows>[number]

function StepBar({
  row,
  plot = false,
}: {
  row: Row
  plot?: boolean
}) {
  const portion = (n: number) =>
    n ? Math.max(1, (100 * n) / row.entrants) + '%' : '0%'
  return (
    <div
      aria-hidden
      className={
        'relative h-2 overflow-hidden rounded-full bg-muted ' +
        (plot ? 'sm:h-20 sm:rounded-sm' : '')
      }
    >
      {[row.count + row.lost, row.count].map((value, i) => (
        <div
          key={i}
          style={{ '--portion': portion(value) } as React.CSSProperties}
          className={
            'absolute bottom-0 left-0 h-full w-(--portion) rounded-full ' +
            (i ? 'bg-indigo-500 ' : 'bg-indigo-200 ') +
            (plot ? 'sm:h-(--portion) sm:w-full sm:rounded-sm' : '')
          }
        />
      ))}
    </div>
  )
}

function elapsed(tr: TFunction, value: number | null) {
  if (value === null) return '—'
  if (value > 0 && value < 1) return tr('behavior.1s')
  const seconds = Math.round(value)
  const hours = Math.floor(seconds / 3600)
  if (hours >= 24)
    return (
      Math.floor(hours / 24) +
      tr('behavior.days') +
      (hours % 24) +
      tr('behavior.hours')
    )
  if (hours)
    return (
      hours +
      tr('behavior.hoursAnd') +
      (Math.floor(seconds / 60) % 60) +
      tr('behavior.minutes')
    )
  return seconds < 60
    ? seconds + tr('share.secondsSuffix')
    : Math.floor(seconds / 60) +
        tr('behavior.minutesAnd') +
        (seconds % 60) +
        tr('share.secondsSuffix')
}

function Comparison({ result, steps }: { result: Result; steps: Row[] }) {
  const { t: tr, i18n } = useTranslation()
  const [selected, setSelected] = useState(0)
  const { dim, rows: groups } = result.breakdown[selected]
  const rows = groups.map(({ label, counts, entries }) => ({
    label, counts, entrants: funnelEntrants(counts, entries),
  }))
  return (
    <section className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <h3 className="text-[13px] font-semibold">
          {tr('behavior.conversionByGroup')}
        </h3>
        <div className="flex rounded-md bg-muted p-0.5">
          {result.breakdown.map(({ dim }, i) => (
            <button
              key={dim}
              aria-pressed={selected === i}
              onClick={() => setSelected(i)}
              className="rounded px-2 py-1 text-xs text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              {tr(dimensions[dim])}
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-[1fr_18%_18%_22%] py-2 text-right text-xs text-muted-foreground">
        <span className="text-left">
          {tr(dimensions[dim])}
          {rows.length === 100 && tr('analytics.top100')}
        </span>
        <span>{tr('behavior.entered')}</span>
        <span>{tr('behavior.completed')}</span>
        <span>{tr('behavior.conversionRate')}</span>
      </div>
      <div key={dim} className="max-h-80 overflow-auto text-[13px]">
        {rows.map(({ label, counts, entrants }) => (
          <details key={label} className="group border-t">
            <summary className="grid cursor-pointer list-none grid-cols-[1fr_18%_18%_22%] items-center py-2.5 text-right hover:bg-muted">
              <span className="flex min-w-0 items-center gap-1.5 text-left">
                <ChevronRight className="size-3 shrink-0 text-muted-foreground group-open:rotate-90" />
                <RowIcon dim={dim} label={label} />
                <span className="truncate" title={label}>
                  {labelFor(i18n, dim, label)}
                </span>
              </span>
              <span>{entrants.toLocaleString(i18n.language)}</span>
              <span>{counts.at(-1)!.toLocaleString(i18n.language)}</span>
              <span className="font-medium">
                {rate(counts.at(-1)!, entrants)}
              </span>
            </summary>
            <div className="space-y-2 bg-muted p-3 text-xs">
              {steps.map((step, i) => (
                <div key={i} className="flex justify-between gap-2">
                  <span className="truncate">
                    {step.number}　{step.label}
                  </span>
                  <span className="shrink-0">
                    {counts[i].toLocaleString(i18n.language)} ·{' '}
                    {rate(counts[i], entrants)}
                  </span>
                </div>
              ))}
            </div>
          </details>
        ))}
        {!rows.length && (
          <p className="border-t py-6 text-center text-muted-foreground">
            {tr('behavior.noVisitorsEnteredTheFunnel')}
          </p>
        )}
      </div>
    </section>
  )
}

function Diagnosis({
  funnel,
  steps,
  result,
}: {
  funnel: Funnel
  steps: Row[]
  result: Result
}) {
  const { t: tr, i18n } = useTranslation()
  const biggest = steps.reduce((a, b) => (b.lost > a.lost ? b : a))
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs [&_svg]:size-3.5"
        >
          <ChartNoAxesColumn />
          {tr('behavior.bottleneckAnalysis')}
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="report-detail max-h-[90svh] grid-cols-1 gap-5 overflow-auto p-4 sm:max-w-[min(960px,94vw)] sm:p-7"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <DialogTitle className="break-all leading-snug">
            {funnel.label} {tr('behavior.bottleneckAnalysisLabel')}
          </DialogTitle>
          <HelpTip label={tr('behavior.conversionWindow')}>
            {tr('behavior.conversionWindow')} {result.window}
            {tr('behavior.conversionWindowDetails')}
          </HelpTip>
        </div>
        <dl className="grid grid-cols-2 gap-y-4 border-y py-4 sm:grid-cols-4 sm:divide-x">
          {[
            [tr('behavior.overallConversion'), steps.at(-1)!.cumulative],
            [
              tr('behavior.completions'),
              steps.at(-1)!.count.toLocaleString(i18n.language),
            ],
            [
              tr('behavior.medianTimeToComplete'),
              elapsed(tr, result.totalSeconds),
            ],
            [
              tr('behavior.largestDropOffStep'),
              biggest.lost ? biggest.number + ' · ' + biggest.label : '—',
            ],
          ].map(([title, value], i) => (
            <div
              key={title}
              className="min-w-0 pr-2 sm:px-4 sm:first:pl-0 sm:last:pr-0"
            >
              <dt className="text-xs text-muted-foreground">{title}</dt>
              <dd
                title={value}
                className={
                  'mt-1 truncate font-semibold ' +
                  (i === 3 ? 'text-sm leading-7 text-rose-600' : 'text-lg')
                }
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-[1.3fr_1fr]">
          <section className="min-w-0">
            <h3 className="pb-2 text-[13px] leading-7 font-semibold">
              {tr('behavior.dropOffAndMedianTimePer')}
            </h3>
            {steps.map((row, i) => (
              <div className="space-y-2 border-t py-4" key={i}>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-muted-foreground">
                    {row.number}
                  </span>
                  <span
                    className="truncate font-medium"
                    title={row.label + ' · ' + row.detail}
                  >
                    {row.label}
                  </span>
                  {row === biggest && row.lost > 0 && (
                    <span className="flex shrink-0 items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[11px] text-rose-700">
                      <TriangleAlert size={12} />
                      {tr('behavior.largestDropOff')}
                    </span>
                  )}
                  <strong className="ml-auto">
                    {row.count.toLocaleString(i18n.language)}
                  </strong>
                  <span className="text-xs text-muted-foreground">
                    {row.cumulative}
                  </span>
                </div>
                <StepBar row={row} />
                {i > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground sm:gap-x-4">
                    <span>
                      {tr('behavior.stepConversion')}{' '}
                      {rate(row.previous - row.lost, row.previous)}
                    </span>
                    <span>
                      {tr('behavior.dropOff')}{' '}
                      <span className={row.lost ? 'text-rose-600' : ''}>
                        {row.lost.toLocaleString(i18n.language)} (
                        {rate(row.lost, row.previous)})
                      </span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock3 size={12} />
                      {elapsed(tr, result.stepSeconds[i])}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </section>
          <Comparison result={result} steps={steps} />
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function FunnelPanel({
  report,
  params,
  analysis,
  funnel,
  refreshInterval,
  apply,
}: {
  report: FunnelReport
  params: StatsQuery
  analysis: StatsQuery['analysis']
  funnel?: string
  refreshInterval: number | false
  apply: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const { siteId } = params
  const [windowIndex, setWindowIndex] = useState(0)
  const [funnelScope, setFunnelScope] = useState<FunnelScope>('visitor')
  const [funnelMode, setFunnelMode] = useState<FunnelMode>('closed')
  const [funnelStrict, setFunnelStrict] = useState(false)
  const active = report.funnels.find((f) => f.id === funnel) ?? report.funnels[0]
  const pages = useQuery({
    queryKey: ['report', siteId, 'pages', params, report.at],
    queryFn: ({ signal }) =>
      getPageDetails({ data: { query: params, at: report.at }, signal }),
    enabled:
      analysis === 'journeys' ||
      (!analysis && !!active?.steps.some((step) => step.kind === 'pageview')),
    staleTime: 30000,
    refetchOnWindowFocus: false,
  })
  const detail = useQuery({
    queryKey: [
      'report',
      siteId,
      'funnel',
      params,
      active?.id,
      funnelScope,
      funnelMode,
      funnelStrict,
      report.at,
    ],
    enabled: !!active && !analysis,
    staleTime: Infinity,
    queryFn: ({ signal }) =>
      getFunnelResult({
        data: {
          ...params,
          funnel: active!.id,
          funnelScope,
          funnelMode,
          funnelStrict,
          at: report.at,
        },
        signal,
      }),
  })
  const windows = detail.data
  const result = windows?.[windowIndex]
  const steps =
    active && result
      ? stepRows(tr, active, report, pages.data ?? [], result)
      : []
  useEffect(() => {
    if (location.hash === '#funnels')
      document.getElementById('funnels')?.scrollIntoView()
  }, [])
  return (
    <section
      id="funnels"
      className="panel min-w-0 scroll-mt-40 px-3 pb-4 md:px-4 lg:px-5 lg:pb-5"
    >
      <div className="mb-3 flex items-center justify-between gap-1 border-b">
        <nav aria-label={tr('behavior.behavior')} className="card-tabs">
          {(['funnels', 'journeys', 'retention'] as const).map((key) => (
            <button
              key={key}
              aria-pressed={(analysis ?? 'funnels') === key}
              onClick={() => apply({ analysis: key === 'funnels' ? undefined : key })}
            >
              {tr(key === 'funnels' ? 'behavior.conversionFunnels' : 'metrics.' + key, { context: 'tab' })}
            </button>
          ))}
        </nav>
        {!analysis && (
          <div className="flex items-center">
            {active && (
              <FunnelEditor
                key={active.id}
                siteId={siteId}
                report={report}
                apply={apply}
                funnel={active}
              />
            )}
            <FunnelEditor siteId={siteId} report={report} apply={apply} />
          </div>
        )}
      </div>
      {!analysis && report.funnels.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {report.funnels.map((f) => (
            <button
              key={f.id}
              aria-pressed={active?.id === f.id}
              onClick={() => apply({ funnel: f.id })}
              className="max-w-full truncate rounded-md px-2.5 py-1 text-[13px] text-muted-foreground hover:bg-muted aria-pressed:bg-muted aria-pressed:font-medium aria-pressed:text-foreground"
              title={f.label}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}
      {analysis ? (
        <Exploration
          key={analysis}
          kind={analysis}
          params={params}
          report={{ pages: pages.data ?? [], eventStats: report.eventStats }}
          refreshInterval={refreshInterval}
        />
      ) : active ? (
        <PanelContent
          pending={!result && detail.isPending}
          retry={
            detail.isError
              ? () => void detail.refetch()
              : undefined
          }
        >
          {result && (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b pb-3 text-xs sm:pt-2">
                <div
                  role="group"
                  aria-label={tr('behavior.conversionWindow')}
                  className="flex gap-0.5 rounded-md bg-muted p-0.5"
                >
                  {windows?.map(({ window }, i) => (
                    <button
                      key={window}
                      aria-pressed={windowIndex === i}
                      onClick={() => setWindowIndex(i)}
                      className="rounded px-2 py-1 font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    >
                      {window}
                    </button>
                  ))}
                </div>
                <HelpTip label={tr('behavior.aboutConversionWindows')}>
                  {tr('behavior.conversionWindowHint')}
                </HelpTip>
                <div className="flex gap-0.5 rounded-md bg-muted p-0.5">
                  {(
                    [
                      ['visitor', tr('behavior.funnelScopeVisitor')],
                      ['visit', tr('behavior.funnelScopeVisit')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      aria-pressed={funnelScope === val}
                      onClick={() => setFunnelScope(val)}
                      className="rounded px-2 py-1 font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex gap-0.5 rounded-md bg-muted p-0.5">
                  {(
                    [
                      ['closed', tr('behavior.funnelModeClosed')],
                      ['open', tr('behavior.funnelModeOpen')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      aria-pressed={funnelMode === val}
                      onClick={() => setFunnelMode(val)}
                      className="rounded px-2 py-1 font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  aria-pressed={funnelStrict}
                  onClick={() => setFunnelStrict((v) => !v)}
                  className="flex h-7 items-center rounded-md border px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50 aria-pressed:text-primary"
                >
                  {tr('behavior.funnelStrict')}
                </button>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-indigo-50 px-2.5 py-1.5 text-indigo-950">
                  <span>
                    {tr('behavior.overallConversion')}{' '}
                    <strong>{steps.at(-1)!.cumulative}</strong>
                  </span>
                  <span className="border-l border-indigo-200 pl-2">
                    <CompactCount value={steps[0].entrants} /> →{' '}
                    <CompactCount value={steps.at(-1)!.count} />
                  </span>
                </span>
                <Diagnosis
                  key={active.id}
                  steps={steps}
                  funnel={active}
                  result={result}
                />
                <div className="flex items-center gap-3 text-muted-foreground sm:ml-auto">
                  <span className="flex items-center gap-1">
                    <i className="size-2 rounded-sm bg-indigo-500" />
                    {tr('behavior.reached')}
                  </span>
                  <span className="flex items-center gap-1">
                    <i className="size-2 rounded-sm bg-indigo-200" />
                    {tr('behavior.dropOff')}
                  </span>
                </div>
              </div>
              <div className="divide-y sm:mt-4 sm:flex sm:divide-x sm:divide-y-0 sm:overflow-x-auto">
                {steps.map((row, i) => (
                  <div
                    key={i}
                    className="min-w-0 flex-1 space-y-2 py-3 last:pb-0 sm:min-w-44 sm:space-y-3 sm:px-4 sm:py-1 sm:first:pl-0 sm:last:pr-0"
                  >
                    <div>
                      <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                        <span className="font-mono">{row.number}</span>
                        <span
                          title={
                            i
                              ? tr('behavior.lostSincePreviousStep') +
                                row.lost.toLocaleString(i18n.language) +
                                tr(funnelScope === 'visit' ? 'behavior.visits' : 'behavior.visitors')
                              : undefined
                          }
                          className={row.lost ? 'text-rose-600' : ''}
                        >
                          {i === 0
                            ? tr('behavior.entryLabel')
                            : !row.previous
                              ? '—'
                              : row.lost
                                ? '−' + rate(row.lost, row.previous)
                                : '0%'}
                        </span>
                      </div>
                      <h3 className="truncate font-semibold" title={row.label}>
                        {row.label}
                      </h3>
                      <p
                        title={row.detail}
                        className="mt-0.5 truncate font-mono text-xs text-muted-foreground"
                      >
                        {row.detail}
                      </p>
                    </div>
                    <StepBar row={row} plot />
                    {row.entered != null && (
                      <p className="text-xs text-muted-foreground" title={row.entered.toLocaleString(i18n.language)}>
                        {tr('behavior.enteredAtStep', { count: compactCount(row.entered) })}
                      </p>
                    )}
                    <div className="flex items-center justify-between">
                      <strong className="text-base font-semibold">
                        <CompactCount value={row.count} />
                      </strong>
                      <span
                        className="text-xs text-muted-foreground"
                        title={tr('behavior.cumulativeConversionFromEntry')}
                      >
                        {row.cumulative}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </PanelContent>
      ) : (
        <p className="py-6 text-center text-muted-foreground">
          {tr('behavior.funnelEmptyHint')}
        </p>
      )}
    </section>
  )
}
