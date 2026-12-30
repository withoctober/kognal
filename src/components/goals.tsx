import { labelFor } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { CommonProperties } from './common-properties'
import type { StatsQuery } from '../model'
import {
  DetailStats,
  Events,
  MetricLabel,
  metricGrid,
  TrendBars,
  rate,
  refreshGoalReports,
} from './behavior'
import { parseProps, propText } from '../lib/collection'
import type { Apply } from './rankings'
import { useEffect, useState } from 'react'
import { Plus, Trash2, Pencil, ListFilter } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { saveGoal, deleteGoal } from '../api/analytics'
import type { Report, Goal } from '../model'
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
} from './ui/table'
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogTitle,
  DialogClose,
} from './ui/dialog'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { confirmAction } from './ui/confirm'
import { toast } from './ui/toast'
import { CompactCount, HelpTip, Picker } from './common'
import { RowIcon } from './row-icon'

function Editor({
  siteId,
  events,
  goal,
}: {
  siteId: string
  events: string[]
  goal?: Goal
}) {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState(goal?.kind ?? 'event')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tip label={goal ? tr('common.rename') : tr('behavior.addGoal')}>
        <DialogTrigger asChild>
          {goal ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={tr('common.rename')}
            >
              <Pencil />
            </Button>
          ) : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={tr('behavior.addGoal')}
              className="text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
            >
              <Plus />
            </Button>
          )}
        </DialogTrigger>
      </Tip>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>
          {goal ? tr('behavior.renameGoal') : tr('behavior.addGoalLabel')}
        </DialogTitle>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            const fields = new FormData(e.currentTarget)
            setBusy(true)
            try {
              await saveGoal({
                data: {
                  siteId,
                  props:
                    goal?.props ??
                    parseProps(String(fields.get('property') ?? '')),
                  label: String(fields.get('label')),
                  value: String(fields.get('value')),
                  kind,
                },
              })
              await refreshGoalReports(client, siteId)
              setOpen(false)
            } catch {
              setError('behavior.couldntSaveCheckTheGoalName')
            }
            setBusy(false)
          }}
        >
          <label>
            {tr('behavior.goalName')}
            <Input
              name="label"
              className="mt-2"
              defaultValue={goal?.label}
              placeholder={tr('behavior.signUpComplete')}
              maxLength={64}
              required
            />
          </label>
          {!goal && (
            <Picker
              value={kind}
              options={{
                event: tr('settings.customEvents'),
                pageview: tr('behavior.pageview'),
              }}
              label={tr('behavior.goalType')}
              onChange={(v) => setKind(v as Goal['kind'])}
            />
          )}
          <label>
            {kind === 'event'
              ? tr('behavior.eventName')
              : tr('behavior.exactPath')}
            <Input
              key={kind}
              className="mt-2"
              readOnly={!!goal}
              defaultValue={goal?.value}
              name="value"
              required
              list={kind === 'event' ? 'events' : undefined}
              pattern={kind === 'pageview' ? '/.*' : undefined}
              placeholder={kind === 'event' ? 'signup_success' : '/welcome'}
            />
          </label>
          <datalist id="events">
            {events.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </datalist>
          {kind === 'event' && !goal && (
            <label className="grid gap-2">
              {tr('behavior.eventPropertiesOptional')}
              <Input name="property" placeholder="plan=pro" />
            </label>
          )}
          {kind === 'event' && (
            <code className="block rounded bg-muted p-3 text-xs">
              kognal.track('signup_success', {'{'} plan: 'pro' {'}'})
            </code>
          )}
          {error && <p role="alert">{tr(error)}</p>}
          <Button disabled={busy}>{tr('behavior.saveGoal')}</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
type GoalReport = Pick<Report, 'goals' | 'events' | 'baseVisits' | 'priorVisits' | 'eventStats'> & {
  series: { label: string }[]
}

export function Goals({
  params,
  siteId,
  report,
  apply,
}: {
  siteId: string
  report: GoalReport
  apply?: Apply
  params?: StatsQuery
}) {
  const { t: tr, i18n } = useTranslation()
  const tabs = ['metrics.goalConversions', 'metrics.events', 'metrics.commonProperties'] as const
  const [tab, setTab] = useState<(typeof tabs)[number]>(tabs[0])
  useEffect(() => {
    if (location.hash === '#properties') {
      setTab('metrics.commonProperties')
      document.getElementById('properties')?.scrollIntoView()
    }
  }, [])
  const visits = report.baseVisits
  const goals = report.goals.toSorted((a, b) => b.converted - a.converted)
  const showEvents = tab === 'metrics.events' && apply
  return (
    <section id="properties" className="panel min-w-0 scroll-mt-40 px-3 pb-5 md:px-4 lg:px-5">
      <div className="mb-3 flex items-center justify-between gap-1 border-b">
        {apply ? (
          <div className="card-tabs">
            {tabs.map((key) => (
              <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>
                {tr(key, { context: 'tab' })}
              </button>
            ))}
          </div>
        ) : (
          <h2 className="py-4 font-semibold">
            {tr('metrics.goalConversions')}
          </h2>
        )}
        {tab === 'metrics.goalConversions' && (
          <div className="flex items-center gap-0.5">
            {apply && goals.length > 0 && (
              <Tip label={tr('behavior.filterConvertedVisits')}>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="text-muted-foreground hover:text-foreground"
                  aria-label={tr('behavior.filterConvertedVisits')}
                  onClick={() => apply({ goal: '任意目标' })}
                >
                  <ListFilter className="size-3.5" />
                </Button>
              </Tip>
            )}
            <Editor siteId={siteId} events={report.events} />
          </div>
        )}
      </div>
      {tab === 'metrics.commonProperties' && params && apply ? (
        <CommonProperties params={params} apply={apply}/>
      ) : showEvents ? (
        <Events report={report} apply={apply} />
      ) : goals.length ? (
        <>
          <div className={metricGrid + ' mb-1 text-xs text-muted-foreground'}>
            <span className="text-left">{tr('behavior.goal')}</span>
            <span className="hidden sm:block">
              {tr('behavior.completionsLabel')}
            </span>
            <span title={tr('behavior.convertedVisits')}>{tr('behavior.converted')}</span>
            <span className="inline-flex items-center justify-end gap-0.5">
              <span title={tr('behavior.conversionRate')}>{tr('behavior.conversionRate_short')}</span>
              <HelpTip label={tr('behavior.aboutConversionRate')}>
                {tr('behavior.basedOn')} {visits.toLocaleString(i18n.language)}{' '}
                {tr('behavior.visitsBeforeGoalFilters')}
              </HelpTip>
            </span>
          </div>
          <div className="max-h-80 space-y-1 overflow-auto">
            {goals.map((g) => (
              <Dialog key={g.id}>
                <DialogTrigger
                  className={metricGrid + ' group hover:text-primary'}
                >
                  <MetricLabel
                    label={g.label}
                    page={g.kind === 'pageview'}
                    share={g.converted / (goals[0].converted || 1)}
                  />
                  <span className="hidden sm:block">
                    <CompactCount value={g.hits} />
                  </span>
                  <span><CompactCount value={g.converted} /></span>
                  <span className="text-muted-foreground">
                    {rate(g.converted, visits)}
                  </span>
                </DialogTrigger>
                <GoalDetail
                  g={g}
                  siteId={siteId}
                  report={report}
                  apply={apply}
                />
              </Dialog>
            ))}
          </div>
        </>
      ) : (
        <p className="py-6 text-center text-muted-foreground">
          {tr('behavior.goalEmptyHint')}
        </p>
      )}
    </section>
  )
}

function GoalDetail({
  g,
  siteId,
  report,
  apply,
}: {
  g: Report['goals'][number]
  siteId: string
  report: GoalReport
  apply?: Apply
}) {
  const { t: tr, i18n } = useTranslation()
  const [byChannel, setByChannel] = useState(false)
  const client = useQueryClient()
  return (
    <DialogContent
      aria-describedby={undefined}
      className="report-detail max-h-[90svh] grid-cols-1 overflow-y-auto p-4 sm:p-6"
    >
      <DialogTitle className="break-all pr-6">
        {g.label} {tr('behavior.convertedVisitsLabel')}
      </DialogTitle>
      <div className="-mt-2 flex items-center gap-1">
        <code className="mr-auto break-all text-xs text-muted-foreground">
          {g.value} {propText(g.props)}
        </code>
        <Editor goal={g} siteId={siteId} events={report.events} />
        <Tip label={tr('behavior.deleteGoal')}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={tr('behavior.deleteGoal')}
            onClick={async () => {
              if (
                !(await confirmAction({
                  title: tr('behavior.deleteGoal'),
                  description: tr('behavior.deleteGoalPrompt', { name: g.label }),
                  confirmText: tr('common.delete'),
                }))
              )
                return
              await deleteGoal({ data: { siteId, id: g.id } })
              toast.success(tr('behavior.goalDeleted'))
              await refreshGoalReports(client, siteId)
            }}
          >
            <Trash2 />
          </Button>
        </Tip>
      </div>
      <DetailStats
        values={{
          [tr('behavior.completionsLabel')]: g.hits,
          [tr('behavior.convertedVisits')]: g.converted,
          [tr('behavior.conversionRate')]: rate(g.converted, report.baseVisits),
          ...(g.convertedVisitors != null
            ? { [tr('analytics.convertedVisitors')]: g.convertedVisitors }
            : {}),
          ...(g.totalValue != null
            ? { [tr('analytics.totalValue')]: g.totalValue }
            : {}),
        }}
      />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <i className="size-2 rounded-sm bg-indigo-500" />
          {tr('analytics.currentPeriod')}{' '}
          {g.converted.toLocaleString(i18n.language)} /{' '}
          {report.baseVisits.toLocaleString(i18n.language)}
        </span>
        {g.previous && (
          <span className="flex items-center gap-1.5">
            <i className="size-2 rounded-sm bg-zinc-300" />
            {tr('behavior.comparisonPeriod')}{' '}
            {g.previous.converted.toLocaleString(i18n.language)} /{' '}
            {report.priorVisits?.toLocaleString(i18n.language)} ·{' '}
            {rate(g.previous.converted, report.priorVisits ?? 0)}
          </span>
        )}
      </div>
      <TrendBars report={report} values={g.series} prior={g.previous?.series} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={!byChannel ? 'secondary' : 'ghost'}
          onClick={() => setByChannel(false)}
        >
          {tr('metrics.source')}
        </Button>
        <Button
          size="sm"
          variant={byChannel ? 'secondary' : 'ghost'}
          onClick={() => setByChannel(true)}
        >
          {tr('metrics.channel')}
        </Button>
        {apply && (
          <Tip label={tr('behavior.filterConvertedVisitsLabel')}>
            <DialogClose asChild>
              <Button
                size="icon-sm"
                className="ml-auto"
                variant="outline"
                aria-label={tr('behavior.filterConvertedVisitsLabel')}
                onClick={() => apply({ goal: g.id })}
              >
                <ListFilter />
              </Button>
            </DialogClose>
          </Tip>
        )}
      </div>
      <Table className="text-[13px] [&_th]:text-xs [&_th]:text-muted-foreground">
        <TableHeader>
          <TableRow>
            <TableHead>
              {byChannel ? tr('metrics.channel') : tr('metrics.source')}
            </TableHead>
            <TableHead className="text-right">
              {tr('analytics.visits')}
            </TableHead>
            <TableHead className="text-right">
              {tr('behavior.convertedVisits')}
            </TableHead>
            <TableHead className="text-right">
              {tr('behavior.conversionRate')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(byChannel ? g.channels : g.sources).map((row) => (
            <TableRow key={row.source}>
              <TableCell>
                <span className="flex items-center gap-2">
                  <RowIcon
                    dim={byChannel ? 'channel' : 'source'}
                    label={row.source}
                  />
                  {labelFor(i18n, byChannel ? 'channel' : 'source', row.source)}
                </span>
              </TableCell>
              <TableCell className="text-right">
                {row.visits.toLocaleString(i18n.language)}
              </TableCell>
              <TableCell className="text-right">
                {row.converted.toLocaleString(i18n.language)}
              </TableCell>
              <TableCell className="text-right">
                {rate(row.converted, row.visits)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!g.sources.length && <p>{tr('behavior.noVisitsInThisPeriod')}</p>}
    </DialogContent>
  )
}
