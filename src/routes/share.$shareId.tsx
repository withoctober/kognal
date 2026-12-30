import { formatRange } from '../i18n/format'
import {
  filterLabel,
  filterPresets,
  labelFor,
  selectionOnly,
} from '../lib/country'
import { LanguageMenu } from '../components/language'
import { useTranslation } from 'react-i18next'
import { LoadingStatus } from '../components/loading'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState, useRef } from 'react'
import { Plus, X } from 'lucide-react'
import { DateControls } from '../components/date-controls'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Tip } from '../components/ui/tooltip'
import { guestKeys, guestQuery, sections } from '../lib/shares'
import {
  dimensions,
  metrics,
  searchSchema,
  type Filters,
  type Metric,
} from '../model'
import type { PublicReport } from '../server/shares.server'

export const Route = createFileRoute('/share/$shareId')({
  head: () => ({
    meta: [
      { name: 'referrer', content: 'no-referrer' },
      { name: 'robots', content: 'noindex, nofollow' },
    ],
  }),
  component: SharedRoute,
})
function SharedRoute() {
  const { shareId } = Route.useParams()
  return <Shared key={shareId} id={shareId} />
}

function Shared({ id }: { id: string }) {
  const { t: tr, i18n } = useTranslation()
  const [filters, update] = useState<Partial<Filters>>({})
  const [result, set] = useState<PublicReport>()
  const [status, setStatus] = useState(0)
  const [attempt, retry] = useState(0)
  const password = useRef('')
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let expiry: ReturnType<typeof setTimeout>
    set(undefined)
    setStatus(0)
    async function load(password?: string) {
      try {
        const res = await fetch('/api/v1/share/' + encodeURIComponent(id), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            filters: guestQuery.parse(filters),
            password,
          }),
          signal: controller.signal,
        })
        const data: PublicReport | undefined = res.ok
          ? await res.json()
          : undefined
        if (controller.signal.aborted) return
        set(data)
        setStatus(res.status)
        if (data) {
          timer = setTimeout(() => load(), 30000)
          if (data.expires && data.expires - Date.now() < 31000)
            expiry = setTimeout(
              () => {
                controller.abort()
                clearTimeout(timer)
                set(undefined)
                setStatus(404)
              },
              Math.max(0, data.expires - Date.now()),
            )
        }
      } catch {
        if (!controller.signal.aborted) {
          set(undefined)
          setStatus(503)
        }
      }
    }
    void load(password.current || undefined)
    password.current = ''
    return () => {
      controller.abort()
      clearTimeout(timer)
      clearTimeout(expiry)
    }
  }, [filters, attempt, id])
  if (!result)
    return (
      <main className="panel mx-auto mt-24 max-w-sm space-y-4 p-6">
        <div className="absolute right-4 top-4">
          <LanguageMenu />
        </div>
        <h1 className="font-semibold">{tr('share.kognalSharedReport')}</h1>
        {status === 401 ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              password.current = String(
                new FormData(e.currentTarget).get('password'),
              )
              retry((n) => n + 1)
            }}
          >
            {attempt > 0 && (
              <p role="alert">{tr('share.incorrectPasswordOrExpiredAccess')}</p>
            )}
            <Input
              name="password"
              type="password"
              aria-label={tr('share.reportPassword')}
              placeholder={tr('share.enterTheReportPassword')}
              required
              maxLength={128}
            />
            <Button>{tr('share.viewReport')}</Button>
          </form>
        ) : status === 404 ? (
          <p>{tr('share.thisLinkHasExpiredOrDoesnt')}</p>
        ) : status ? (
          <Button
            onClick={() => {
              update({})
              retry((n) => n + 1)
            }}
          >
            {tr('share.resetFiltersAndRetry')}
          </Button>
        ) : (
          <LoadingStatus className="flex justify-center">{tr('common.loading')}</LoadingStatus>
        )}
      </main>
    )
  const choices = guestKeys.filter(
    (k) => !result.locked.includes(k) && !filters[k],
  )
  const apply = (changes: Partial<Filters>) =>
    update(guestQuery.strip().parse({ ...filters, ...changes }))
  const maxVisitors = Math.max(1, ...(result.series ?? []).map((p) => p.uv))
  return (
    <main className="mx-auto max-w-5xl space-y-4 px-4 py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 break-all">
          <p className="text-xs text-muted-foreground">
            {tr('share.kognalSharedReportLabel')} {result.host}
          </p>
          <h1 className="my-2 text-xl font-semibold">{result.label}</h1>
          <p className="text-xs text-muted-foreground">
            {formatRange(i18n, result.caption)} · {result.timezone}
          </p>
        </div>
        <LanguageMenu />
        <DateControls
          zone={result.timezone}
          simple
          filters={searchSchema.parse(filters)}
          apply={apply}
        />
      </header>
      <div className="flex flex-wrap gap-2">
        {result.locked.length > 0 && (
          <span className="self-center text-xs text-muted-foreground">
            {tr('share.limitedReportScope')}
          </span>
        )}
        {guestKeys.map(
          (k) =>
            filters[k] && (
              <Tip key={k} label={tr('analytics.remove') + tr(dimensions[k])}>
                <Button
                  variant="outline"
                  size="sm"
                  className="max-w-full"
                  aria-label={tr('analytics.remove') + tr(dimensions[k])}
                  onClick={() => apply({ [k]: undefined })}
                >
                  <span className="truncate">
                    {tr(dimensions[k])} ·{' '}
                    {filterLabel(i18n, k, String(filters[k]))}
                  </span>
                  <X className="size-3.5 shrink-0" />
                </Button>
              </Tip>
            ),
        )}
        {!!choices.length && <GuestFilter choices={choices} apply={apply} />}
      </div>
      {result.totals && (
        <section className="panel grid grid-cols-2 gap-4 p-5 sm:grid-cols-3 lg:grid-cols-6">
          {(Object.keys(metrics) as Metric[]).map((k) => (
            <div key={k}>
              <p className="text-xs text-muted-foreground">{tr(metrics[k])}</p>
              <strong className="text-xl">
                {Number(result.totals![k].toFixed(2)).toLocaleString(
                  i18n.language,
                )}
                {k === 'bounce'
                  ? '%'
                  : k === 'duration'
                    ? tr('share.secondsSuffix')
                    : ''}
              </strong>
            </div>
          ))}
        </section>
      )}
      {result.series && (
        <section className="panel space-y-3 p-5">
          <h2 className="font-semibold">{tr('share.trendVisitors')}</h2>
          <div className="flex h-36 items-end gap-px border-b">
            {result.series.map((p, i) => (
              <div
                key={i}
                className="flex-1 rounded-t bg-indigo-500"
                style={{ height: (100 * p.uv) / maxVisitors + '%' }}
                title={p.label + ' · ' + p.uv}
              />
            ))}
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>{result.series[0]?.label}</span>
            <span>{result.series.at(-1)?.label}</span>
          </div>
        </section>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {(['source', 'path'] as const).map(
          (k) =>
            result.rows[k] && (
              <Rows
                key={k}
                title={tr(sections[k]) + tr('share.visitorsCount')}
                rows={result.rows[k]!.map((r) => [
                  labelFor(i18n, k, r.label),
                  r.visitors + ' / ' + r.count,
                ])}
              />
            ),
        )}
        {result.events && (
          <Rows
            title={tr('share.eventsCount')}
            rows={result.events.map((r) => [r.name, String(r.hits)])}
          />
        )}
        {result.conversions && (
          <Rows
            title={tr('share.goalsConvertedVisitsVisits')}
            rows={result.conversions.map((r) => [
              r.label,
              r.converted + ' / ' + r.visits,
            ])}
          />
        )}
        {result.reports.includes('funnel') && (
          <Rows
            title={tr('share.funnel') + (result.funnel?.label ?? '')}
            rows={
              result.funnel?.windows.map((w) => [
                w.window,
                w.totals.join(' → '),
              ]) ?? []
            }
          />
        )}
      </div>
    </main>
  )
}
type GuestKey = (typeof guestKeys)[number]

function GuestFilter({
  choices,
  apply,
}: {
  choices: GuestKey[]
  apply: (changes: Partial<Filters>) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const [dim, setDim] = useState(choices[0])
  const [preset, setPreset] = useState('')
  const presets = filterPresets(i18n, dim)
  const fixed = selectionOnly(dim)
  return (
    <form
      className="flex min-w-0 flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const value = String(form.get('value') ?? '').trim()
        if (value) apply({ [dim]: value })
      }}
    >
      <select
        className="h-9 rounded-md border bg-white px-2 text-sm"
        aria-label={tr('share.filterBy')}
        value={dim}
        onChange={(e) => {
          setDim(e.target.value as GuestKey)
          setPreset('')
        }}
      >
        {choices.map((k) => (
          <option key={k} value={k}>
            {tr(dimensions[k])}
          </option>
        ))}
      </select>
      {!!presets.length && (
        <select
          className="h-9 max-w-48 rounded-md border bg-white px-2 text-sm"
          aria-label={tr(dimensions[dim])}
          name={fixed || preset ? 'value' : undefined}
          required={fixed}
          value={preset}
          onChange={(e) => setPreset(e.target.value)}
        >
          <option value="" disabled={fixed}>
            {fixed ? tr('share.equals') : tr('analytics.customValue')}
          </option>
          {presets.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      )}
      {!fixed && !preset && (
        <Input
          key={dim}
          className="max-w-48 bg-white"
          name="value"
          required
          maxLength={1024}
          placeholder={tr('share.equals')}
        />
      )}
      <Tip label={tr('share.addFilter')}>
        <Button size="icon" aria-label={tr('share.addFilter')}>
          <Plus />
        </Button>
      </Tip>
    </form>
  )
}

function Rows({ title, rows }: { title: string; rows: string[][] }) {
  const { t: tr } = useTranslation()
  return (
    <section className="panel min-w-0 p-5">
      <h2 className="mb-2 font-semibold">{title}</h2>
      <div className="max-h-72 overflow-auto">
        {rows.map(([label, value], i) => (
          <div
            className="flex items-center justify-between gap-3 border-t py-2 text-sm"
            key={i}
          >
            <span className="truncate" title={label}>
              {label}
            </span>
            <span>{value}</span>
          </div>
        ))}
        {!rows.length && (
          <p className="text-sm text-muted-foreground">{tr('common.noData')}</p>
        )}
      </div>
    </section>
  )
}
