import { useTranslation } from 'react-i18next'
import {
  createFileRoute,
  Outlet,
  Link,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router'
import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, LayoutGrid, Pin, Plus, Settings } from 'lucide-react'
import { rememberSite } from '../api/auth'
import { getOnline } from '../api/analytics'
import { AccountMenu, LogoMark, usePinnedSites } from '../components/common'
import { SiteIcon } from '../components/site-icon'
import { Tip } from '../components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
} from '../components/ui/dropdown-menu'
import { sharedSearch } from '../lib/replays'
export const Route = createFileRoute('/sites/$siteId')({
  component: SiteLayout,
})
function SiteLayout() {
  const { t: tr } = useTranslation()
  const { user } = Route.useRouteContext()
  const { siteId } = Route.useParams()
  const { pinned, byPin } = usePinnedSites()
  const site = user!.sites.find((s) => s.id === siteId)!
  const navigate = useNavigate()
  const search = useRouterState({ select: (s) => s.location.search })
  const shared = sharedSearch.parse(search)
  const switchSearch = {
    ...(shared.period != null ? { period: shared.period } : {}),
    ...(shared.from != null ? { from: shared.from } : {}),
    ...(shared.to != null ? { to: shared.to } : {}),
    ...(shared.offset != null ? { offset: shared.offset } : {}),
  }
  useEffect(() => {
    void rememberSite({ data: siteId })
  }, [siteId])
  const { data: current } = useQuery({
    queryKey: ['online', siteId],
    queryFn: () => getOnline({ data: siteId }),
    refetchInterval: shared.period === 'realtime' ? 10000 : 30000,
  })
  return (
    <>
      <header className="flex h-12 items-center gap-1 border-b min-[375px]:gap-2 md:h-[54px] md:gap-7">
        <Tip label={tr('sites.allSites')}>
          <Link
            to="/sites"
            aria-label={tr('sites.allSites')}
            className="flex shrink-0 items-center gap-2 rounded-[8.5px] text-[21px] font-bold tracking-[-0.04em] text-[#1e2252] focus-visible:outline-2 focus-visible:outline-ring dark:text-foreground"
          >
            <LogoMark className="size-6 rounded-[7.5px] md:size-7 shadow-[0_2px_6px_rgba(82,57,246,0.22)]" />
            <span className="hidden md:inline">Kognal</span>
          </Link>
        </Tip>
        <nav
          aria-label={tr('sites.siteNavigation')}
          className="flex min-w-0 flex-1 items-center justify-evenly md:justify-start md:gap-1"
        >
          {(
            [
              ['analytics', tr('sites.analytics')],
              ['replays', tr('replays.title')],
              ['performance', tr('performance.title')],
            ] as const
          ).map(([key, label]) => (
            <Link
              key={key}
              to={`/sites/$siteId/${key}`}
              params={{ siteId }}
              search={shared}
              className="rounded-md px-1 py-2 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground min-[375px]:px-1.5 md:px-3 md:text-[13px]"
              activeProps={{
                className: 'bg-primary/10 text-primary font-medium hover:bg-primary/10 hover:text-primary',
              }}
            >
              {label}
            </Link>
          ))}
        </nav>

        <div className="shrink-0">
          <AccountMenu email={user!.email} name={user!.display_name} />
        </div>
      </header>
      <div className="flex h-11 items-center gap-2 pt-1.5 md:h-[52px] md:gap-3">
        <DropdownMenu>
          <DropdownMenuTrigger
            title={site.host}
            className="flex min-w-0 items-center gap-1.5 rounded-md py-1 text-[17px] font-semibold tracking-tight hover:bg-muted md:text-[21px]"
          >
            <span className="truncate">{site.host}</span>
            <ChevronDown size={16} className="shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="max-w-[min(24rem,calc(100vw-1.5rem))]"
          >
            {[...user!.sites].sort(byPin).map((s) => (
              <DropdownMenuItem key={s.id} asChild>
                <Link
                  to="/sites/$siteId/analytics"
                  params={{ siteId: s.id }}
                  search={switchSearch}
                >
                  <SiteIcon site={s} />
                  <span className="min-w-0 wrap-anywhere">{s.host}</span>
                  {pinned.includes(s.id) && <Pin className="ml-auto" />}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/sites">
                <LayoutGrid />
                {tr('sites.allSites')}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/sites/new">
                <Plus />
                {tr('sites.addSite')}
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tip label={tr('sites.siteVisitorsInTheLast5')}>
          <button
            className="flex shrink-0 items-center gap-1.5 rounded-full py-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            aria-label={tr('sites.siteVisitorsInTheLast5')}
            onClick={() =>
              void navigate({
                to: '/sites/$siteId/analytics',
                params: { siteId },
                search: { period: 'realtime' },
              })
            }
          >
            <span className="size-2 rounded-full bg-emerald-500" />
            <span>
              {current ?? '—'} {tr('analytics.online')}
            </span>
          </button>
        </Tip>

        <Tip label={tr('sites.siteSettings')}>
          <Link
            to="/sites/$siteId/settings"
            params={{ siteId }}
            aria-label={tr('sites.siteSettings')}
            className="ml-auto grid size-9 shrink-0 place-items-center rounded-md text-foreground/75 transition-colors hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:text-primary"
          >
            <Settings size={18} />
          </Link>
        </Tip>
      </div>
      <Outlet />
    </>
  )
}
