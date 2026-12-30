import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, ListFilter, Plus, X } from 'lucide-react'
import { getRanking } from '../api/analytics'
import {
  dimensionKeys,
  dimensions,
  operators,
  unpack,
  type Dimension,
  type Filters,
  type Operator,
  type GoalRule,
  type Report,
  type ReportOverview,
} from '../model'
import { Picker } from './common'
import { RowIcon } from './row-icon'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { Input } from './ui/input'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { filterLabel, filterCandidates, selectionOnly } from '../lib/country'
import type { Apply } from './rankings'
import { cn } from '../lib/utils'

type Props = { filters: Filters; apply: Apply }
export const clearConditions = Object.fromEntries(
  dimensionKeys.map((key) => [key, undefined]),
)
export function FilterTags({
  filters,
  apply,
  edit,
  goals,
  trailing,
}: Props & {
  goals?: GoalRule[]
  edit: (d: Dimension) => void
  trailing?: ReactNode
}) {
  const { t: tr, i18n } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const keys = dimensionKeys.filter((d) => filters[d])
  if (!keys.length) return null
  return (
    <div className="mt-2 flex max-h-[24svh] flex-wrap items-center gap-1.5 overflow-y-auto">
      {keys.length > 1 && (
        <button
          className={cn(
            'flex h-8 items-center gap-1 rounded-md bg-primary/10 px-2 text-xs font-medium text-primary',
            keys.length <= 3 && 'md:hidden',
          )}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {tr('analytics.filterCount', { total: keys.length })}
          <ChevronDown className={cn('size-3.5', expanded && 'rotate-180')} />
        </button>
      )}
      {keys.map((dim) => {
        const { op, values } = unpack(filters[dim]!)
        const text = values
          .map((v) => filterLabel(i18n, dim, v, goals))
          .join(tr('analytics.or'))
        return (
          <div
            key={dim}
            className={cn(
              'flex max-w-full items-stretch rounded-md border border-primary/15 bg-primary/10 text-xs text-foreground',
              !expanded && keys.length > 1 && (keys.length > 3 ? 'hidden' : 'max-md:hidden'),
            )}
          >
            <button
              className="flex min-w-0 items-center gap-1.5 rounded-l-md px-2 py-1.5 hover:bg-primary/10"
              title={text}
              onClick={() => edit(dim)}
            >
              <span className="shrink-0">
                {tr(dimensions[dim])} {tr(operators[op])}
              </span>
              <RowIcon dim={dim} label={values[0]} />
              <span className="truncate font-medium">{text}</span>
            </button>
            <Tip label={tr('analytics.remove') + tr(dimensions[dim])}>
              <button
                className="shrink-0 rounded-r-md px-1.5 hover:bg-primary/10"
                aria-label={tr('analytics.remove') + tr(dimensions[dim])}
                onClick={() =>
                  apply(
                    dim === 'source'
                      ? {
                          source: undefined,
                          referrer_host: undefined,
                          referrer_url: undefined,
                        }
                      : { [dim]: undefined },
                  )
                }
              >
                <X size={14} />
              </button>
            </Tip>
          </div>
        )
      })}
      <Button
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        onClick={() => apply(clearConditions)}
      >
        {tr('common.clear')}
      </Button>
      {trailing}
    </div>
  )
}

export function FilterButton({ onClick }: { onClick: () => void }) {
  const { t: tr } = useTranslation()
  return (
    <Tip label={tr('share.addFilter')}>
      <Button
        variant="toolbar"
        size="sm"
        className="h-9 gap-1 text-xs has-[>svg]:px-2 sm:gap-1.5 sm:text-sm"
        aria-label={tr('share.addFilter')}
        onClick={onClick}
      >
        <ListFilter />
        <span className="max-[370px]:hidden">{tr('analytics.filter')}</span>
      </Button>
    </Tip>
  )
}

export function FilterEditor({
  siteId,
  filters,
  apply,
  initial,
  close,
  report,
  fields=dimensions,
}: Props & {
  fields?: Partial<typeof dimensions>
  initial: Dimension
  siteId: string
  close: () => void
  report?: ReportOverview & Partial<Pick<Report, 'rows'>>
}) {
  const { t: tr, i18n } = useTranslation()
  const [dim, setDim] = useState(initial)
  const [term, setTerm] = useState('')
  const [rule, setRule] = useState(() =>
    filters[initial]
      ? unpack(filters[initial])
      : { op: 'is' as const, values: [] as string[] },
  )
  const { op, values } = rule
  // Exclude the edited rule so previously unselected values remain available.
  const params = {
    ...filters,
    siteId,
    compare: undefined,
    compareFrom: undefined,
    compareTo: undefined,
    matchDay: undefined,
    [dim]: undefined,
    metric: 'uv' as const,
    ...(dim === 'source'
      ? { referrer_host: undefined, referrer_url: undefined }
      : {}),
  }
  const needsOptions =
    dim !== 'user_id' &&
    (!report?.rows?.[dim] ||
      !!filters[dim] ||
      (dim === 'source' && !!filters.referrer_host))
  const options = useQuery({
    queryKey: ['report', siteId, 'ranking', dim, params],
    queryFn: ({ signal }) =>
      getRanking({ data: { query: params, dimension: dim }, signal }),
    enabled: needsOptions,
  })
  const rows = (needsOptions ? options.data : report?.rows?.[dim]) ?? []
  const show = (v: string) => filterLabel(i18n, dim, v, report?.goals)
  const input = term.trim()
  const { matches, custom } = filterCandidates(
    i18n,
    dim,
    rows,
    input,
    report?.goals,
  )
  const canAdd = custom && !values.includes(custom)
  const negative = op === 'not_contains' || op === 'is_not'
  const toggle = (value: string) => {
    setRule({
      op,
      values: values.includes(value)
        ? values.filter((v) => v !== value)
        : [...values, value],
    })
    setTerm('')
  }
  function submit() {
    const chosen = values.length ? values : canAdd ? [custom] : []
    if (!chosen.length) return
    apply({
      ...(dim !== initial && filters[initial] ? { [initial]: undefined } : {}),
      ...(dim === 'source' || (initial === 'source' && filters[initial])
        ? { referrer_host: undefined, referrer_url: undefined }
        : {}),
      [dim]:
        op === 'is' && chosen.length === 1 ? chosen[0] : { op, values: chosen },
    })
    close()
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="filter-sheet max-h-[90dvh] grid-cols-1 gap-3 overflow-y-auto p-4 sm:p-5"
      >
        <DialogTitle>
          {filters[initial]
            ? tr('analytics.editFilter')
            : tr('share.addFilter')}
        </DialogTitle>
        <div className="grid grid-cols-2 gap-2">
          <Picker
            label={tr('share.filterBy')}
            options={Object.fromEntries(
              Object.entries(fields).map(([key, value]) => [key, tr(value)]),
            )}
            value={dim}
            onChange={(v) => {
              const key = v as Dimension
              setDim(key)
              setTerm('')
              setRule(
                filters[key] ? unpack(filters[key]) : { op: 'is', values: [] },
              )
            }}
          />
          <Picker
            label={tr('analytics.matchType')}
            options={
              dim === 'goal'
                ? {
                    is: tr('metrics.equals'),
                    is_not: tr('metrics.doesNotEqual'),
                  }
                : Object.fromEntries(
                    Object.entries(operators).map(([key, value]) => [
                      key,
                      tr(value),
                    ]),
                  )
            }
            value={op}
            onChange={(v) => setRule({ ...rule, op: v as Operator })}
          />
        </div>
        {!!values.length && (
          <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
            {values.map((value) => (
              <Tip key={value} label={tr('analytics.remove') + show(value)}>
                <button
                  aria-label={tr('analytics.remove') + show(value)}
                  className="flex max-w-full items-center gap-1 rounded bg-primary/10 px-2 py-1 text-xs text-foreground"
                  onClick={() => toggle(value)}
                >
                  <span className="truncate">{show(value)}</span>
                  <X className="size-3 shrink-0" />
                </button>
              </Tip>
            ))}
          </div>
        )}
        <Input
          placeholder={
            dim === 'country'
              ? tr('analytics.searchCountriesOrRegions')
              : selectionOnly(dim)
                ? tr('common.search')
                : tr('analytics.searchOrEnterAValue')
          }
          maxLength={1024}
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              if (canAdd && values.length < 20) toggle(custom)
              else if (!input) submit()
            }
          }}
        />
        <div className="max-h-[32svh] overflow-y-auto">
          {canAdd && (
            <button
              disabled={values.length >= 20}
              className="flex w-full items-center gap-2 rounded p-2 text-primary hover:bg-muted"
              onClick={() => toggle(custom)}
            >
              <Plus size={16} />
              <span className="truncate">
                {tr('analytics.use')}
                {input}”
              </span>
            </button>
          )}
          {matches.map(({ label, visitors }) => {
            const checked = values.includes(label)
            return (
              <button
                key={label}
                role="checkbox"
                aria-checked={checked}
                disabled={!checked && values.length >= 20}
                className="flex w-full items-center gap-2 rounded p-2 text-left hover:bg-muted disabled:opacity-50"
                onClick={() => toggle(label)}
              >
                <span
                  className={cn(
                    'grid size-4 shrink-0 place-items-center rounded border',
                    checked && 'border-primary bg-primary text-white',
                  )}
                >
                  {checked && <Check size={13} />}
                </span>
                <RowIcon dim={dim} label={label} />
                <span className="truncate">{show(label)}</span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {visitors.toLocaleString(i18n.language)}
                </span>
              </button>
            )
          })}
          {!matches.length && !canAdd && (
            <p className="p-4 text-center text-muted-foreground">
              {options.isFetching
                ? <LoadingStatus>{tr('common.loadingOptions')}</LoadingStatus>
                : options.isError
                  ? tr('analytics.couldntLoadOptions')
                  : tr('analytics.noMatches')}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <span className="text-xs text-muted-foreground">
            {values.length === 20
              ? tr('analytics.upTo20Values')
              : negative
                ? tr('analytics.excludeVisitsMatchingAnyValue')
                : tr('analytics.matchAnyValue')}{' '}
            {tr('analytics.selected')} {values.length}
          </span>
          <Button
            size="sm"
            disabled={!values.length && !canAdd}
            onClick={submit}
          >
            {tr('common.apply')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
