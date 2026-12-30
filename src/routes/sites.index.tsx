import { useTranslation } from 'react-i18next'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowUpDown,
  Check,
  EllipsisVertical,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react'
import { listSiteSummaries } from '../api/sites'
import type { SiteSummary } from '../model'
import { usePinnedSites } from '../components/common'
import { SiteIcon } from '../components/site-icon'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Tip } from '../components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '../components/ui/dropdown-menu'

export const Route = createFileRoute('/sites/')({ component: Sites })

const sorts = ['sites.visitors', 'sites.domainAZ', 'sites.domainZA']
const empty: SiteSummary = {
  id: '',
  uv: 0,
  previousUv: 0,
  hourly: Array(24).fill(0),
}

function Sparkline({ values }: { values: number[] }) {
  const { t: tr } = useTranslation()
  const gradient = useId()
  const peak = Math.max(1, ...values)
  const line = values
    .map((v, i) => `${(i * 300) / 23},${54 - (51 * v) / peak}`)
    .join(' ')
  return (
    <svg
      className="h-15 w-full overflow-visible"
      viewBox="0 0 300 60"
      preserveAspectRatio="none"
      role="img"
      aria-label={tr('sites.hourlyVisitorsOverTheLast24')}
    >
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#6557e6" stopOpacity=".17" />
          <stop offset="1" stopColor="#6557e6" stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,60 ${line} 300,60`} fill={`url(#${gradient})`} />
      <polyline
        points={line}
        fill="none"
        stroke="#6459cd"
        strokeWidth="1.7"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

function Change({ current, previous }: { current: number; previous: number }) {
  const { t: tr, i18n } = useTranslation()
  const delta = previous ? Math.round((current / previous - 1) * 100) : 0
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[13px] text-muted-foreground"
      title={tr('sites.previousDay', {total:previous.toLocaleString(i18n.language, { maximumFractionDigits: 2 })})}
    >
      {delta > 0 && (
        <ArrowUpRight aria-label={tr('sites.up')} className="size-4 text-emerald-600" />
      )}
      {delta < 0 && (
        <ArrowDownRight aria-label={tr('sites.down')} className="size-4 text-rose-500" />
      )}
      {previous ? Math.abs(delta) + '%' : current ? tr('sites.new') : '—'}
    </span>
  )
}

function Sites() {
  const { t: tr, i18n } = useTranslation()
  const { user } = Route.useRouteContext()
  const { pinned, togglePin, byPin } = usePinnedSites()
  const { data, isError, isPending, refetch } = useQuery({
    queryKey: ['sites'],
    queryFn: () => listSiteSummaries(),
    refetchInterval: 60000,
  })
  const [search, setSearch] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [sort, setSort] = useState(0)
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.key === '/' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        document.activeElement !== input.current
      ) {
        e.preventDefault()
        input.current?.focus()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [])
  const summaries = new Map(data?.map((row) => [row.id, row]))
  const get = (id: string) => summaries.get(id) ?? empty
  const term = search.trim().toLowerCase()
  const sites = user!.sites
    .filter((s) => s.host.includes(term))
    .sort(
      (a, b) =>
        byPin(a, b) ||
        (sort === 0 && get(b.id).uv - get(a.id).uv) ||
        (sort === 2 ? -1 : 1) * a.host.localeCompare(b.host),
    )
  return (
    <main className="pt-1">
      <h1 className="sr-only">{tr('sites.sites')}</h1>
      <div className="mb-3 flex items-center gap-2 md:mb-4 md:gap-3 lg:mb-5">
        <div className="relative mr-auto w-60 min-w-0">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
          <Input
            ref={input}
            className="bg-card px-9"
            placeholder={tr('sites.searchSites')}
            aria-label={tr('sites.searchSites')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSearch('')
                e.currentTarget.blur()
              }
            }}
          />
          {search ? (
            <Tip label={tr('sites.clearSearch')}>
              <Button
                variant="ghost"
                size="icon-xs"
                className="absolute top-1.5 right-2"
                aria-label={tr('sites.clearSearch')}
                onClick={() => {
                  setSearch('')
                  input.current?.focus()
                }}
              >
                <X />
              </Button>
            </Tip>
          ) : (
            <kbd className="absolute top-2 right-2.5 hidden rounded border px-1.5 text-xs leading-[18px] text-muted-foreground sm:block">
              /
            </kbd>
          )}
        </div>
        <DropdownMenu>
          <Tip label={`${tr('sites.sortSites')} · ${tr(sorts[sort])}`}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={`${tr('sites.sortSites')} · ${tr(sorts[sort])}`}
              >
                <ArrowUpDown />
              </Button>
            </DropdownMenuTrigger>
          </Tip>
          <DropdownMenuContent align="end">
            {sorts.map((label, i) => (
              <DropdownMenuItem key={label} onSelect={() => setSort(i)}>
                {i === 0 ? tr('sites.visitorsInTheLast24Hours') : tr(label)}
                {i === sort && <Check className="ml-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Tip label={tr('sites.addSite')}>
          <Button size="icon-sm" asChild aria-label={tr('sites.addSite')}>
            <Link to="/sites/new" aria-label={tr('sites.addSite')}>
              <Plus />
            </Link>
          </Button>
        </Tip>
      </div>
      {isError && (
        <p role="alert" className="mb-4">
          {tr('sites.couldntLoadStatistics')}{' '}
          <Button variant="link" onClick={() => refetch()}>
            {tr('common.retry')}
          </Button>
        </p>
      )}
      <div
        aria-busy={isPending}
        className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 lg:grid-cols-3 lg:gap-5"
      >
        {sites.map((site) => {
          const stats = get(site.id)
          const fixed = pinned.includes(site.id)
          return (
            <article
              key={site.id}
              className="panel relative min-w-0 transition-shadow hover:shadow-md"
            >
              <Link
                to="/sites/$siteId/analytics"
                params={{ siteId: site.id }}
                className="flex min-h-44 flex-col justify-between gap-3 rounded-xl p-4 sm:min-h-52 sm:gap-4 focus-visible:ring-2 focus-visible:ring-primary sm:p-6"
              >
                <h2 className="flex items-center gap-2.5 pr-6 text-base font-semibold">
                  <SiteIcon site={site} />
                  <span className="truncate" title={site.host}>
                    {site.host}
                  </span>
                  {fixed && (
                    <Tip label={tr('sites.pinned')}>
                      <Pin
                        className="size-3.5 shrink-0 text-primary"
                        aria-label={tr('sites.pinned')}
                      />
                    </Tip>
                  )}
                </h2>
                {isPending ? (
                  <div className="grid gap-4 motion-safe:animate-pulse">
                    <div className="h-14 rounded bg-muted" />
                    <div className="h-5 w-16 rounded bg-muted" />
                    <div className="h-3 w-28 rounded bg-muted" />
                  </div>
                ) : data ? (
                  <>
                    <Sparkline values={stats.hourly} />
                    <div>
                      <strong className="text-xl tracking-tight">
                        {stats.uv.toLocaleString(i18n.language)}
                      </strong>
                      <div className="flex items-center justify-between text-[13px] text-muted-foreground">
                        {tr('sites.visitorsLast24Hours')}
                        <Change
                          current={stats.uv}
                          previous={stats.previousUv}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <span className="text-muted-foreground">{tr('sites.noStatisticsYet')}</span>
                )}
              </Link>
              <DropdownMenu>
                <Tip label={site.host + tr('sites.moreActions')}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="absolute top-4 right-3 text-muted-foreground sm:top-5 sm:right-4"
                      aria-label={site.host + tr('sites.moreActions')}
                    >
                      <EllipsisVertical className="size-5" />
                    </Button>
                  </DropdownMenuTrigger>
                </Tip>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => togglePin(site.id)}>
                    {fixed ? <PinOff /> : <Pin />}
                    {fixed ? tr('sites.unpin') : tr('sites.pinSite')}
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/sites/$siteId/settings" params={{ siteId: site.id }}>
                      <Settings />
                      {tr('sites.siteSettings')}
                    </Link>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </article>
          )
        })}
      </div>
      {!sites.length && (
        <p className="panel p-10 text-center text-muted-foreground">
          {term ? tr('sites.noMatchingSites') : tr('sites.addASiteToGetStarted')}
        </p>
      )}
    </main>
  )
}
