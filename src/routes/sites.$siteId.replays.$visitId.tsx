import { useTranslation } from 'react-i18next'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react'
import { getReplayDetail, listReplays } from '../api/replays'
import { playerSearch, replaySearch, visitTime } from '../lib/replays'
import { ReplayPlayer } from '../components/replay-player'
import { LoadingStatus } from '../components/loading'
import { RowIcon } from '../components/row-icon'
import { countryName, labelFor } from '../lib/country'
import { Button } from '../components/ui/button'
import { Tip } from '../components/ui/tooltip'

export const Route = createFileRoute('/sites/$siteId/replays/$visitId')({
  validateSearch: playerSearch,
  component: Player,
})
function Player() {
  const { t: tr, i18n } = useTranslation()
  const { siteId, visitId } = Route.useParams()
  const { user } = Route.useRouteContext()
  const zone = user!.sites.find((s) => s.id === siteId)!.timezone
  const search = Route.useSearch()
  const filters = replaySearch.parse(search)
  const navigate = Route.useNavigate()
  const client = useQueryClient()
  const { data, isError } = useQuery({
    queryKey: ['replay', siteId, visitId],
    queryFn: () => getReplayDetail({ data: { siteId, visitId } }),
    refetchOnWindowFocus: false,
  })
  const first = data?.pages[0]
  const start = first && visitTime(tr, first.started, zone)
  const listOptions = (params: typeof filters) => ({
    queryKey: ['replays', siteId, params],
    queryFn: () => listReplays({ data: { siteId, ...params } }),
    staleTime: 60000,
  })
  const { data: list } = useQuery({
    ...listOptions(filters),
    refetchOnWindowFocus: false,
  })
  const index = list?.rows.findIndex((row) => row.id === visitId) ?? -1
  const [moveFailed, setMoveFailed] = useState(false)
  const [moving, setMoving] = useState(false)
  const position = (filters.cursor ?? 0) + index
  async function move(step: number) {
    if (moving) return
    const target = position + step
    const cursor = Math.floor(target / 25) * 25
    const params = { ...filters, cursor: cursor || undefined }
    setMoveFailed(false)
    setMoving(true)
    try {
      const page =
        cursor === (filters.cursor ?? 0)
          ? list
          : await client.fetchQuery(listOptions(params))
      const row = page?.rows[target - cursor]
      if (row)
        await navigate({ params: { siteId, visitId: row.id }, search: params })
      else setMoveFailed(true)
    } catch {
      setMoveFailed(true)
    } finally {
      setMoving(false)
    }
  }
  return (
    <main>
      <div className="flex items-center gap-2 py-2.5 text-xs sm:gap-4 sm:text-sm md:py-4 lg:gap-5">
        <Tip label={tr('replays.allReplays')}>
          <Link
            aria-label={tr('replays.allReplays')}
            className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-primary"
            to="/sites/$siteId/replays"
            params={{ siteId }}
            search={filters}
          >
            <ArrowLeft size={18} />
          </Link>
        </Tip>
        {first && start && (
          <>
            <span className="shrink-0 border-l pl-2 font-medium sm:pl-4">
              <span className="max-[370px]:hidden">{start.day} </span>
              {start.time}
            </span>
            <span className="hidden min-w-0 items-center gap-2 text-muted-foreground sm:flex">
              <RowIcon dim="device" label={first.device} />
              <span className="truncate">
                {labelFor(i18n, 'browser', first.browser)} ·{' '}
                {labelFor(i18n, 'os', first.os)}
              </span>
            </span>
            <span className="hidden items-center gap-2 whitespace-nowrap text-muted-foreground md:flex">
              <RowIcon dim="country" label={first.country} />
              {countryName(i18n, first.country)}
            </span>
          </>
        )}
        {list && index !== -1 && (
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <Tip label={tr('replays.previousReplay')}>
              <Button
                size="icon"
                variant="ghost"
                aria-label={tr('replays.previousReplay')}
                disabled={moving || position === 0}
                onClick={() => move(-1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
            </Tip>
            <span>
              {position + 1}{' '}
              <span className="text-muted-foreground">/ {list.total}</span>
            </span>
            <Tip label={tr('replays.nextReplay')}>
              <Button
                size="icon"
                variant="ghost"
                aria-label={tr('replays.nextReplay')}
                disabled={moving || position + 1 >= list.total}
                onClick={() => move(1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </Tip>
          </div>
        )}
      </div>
      {moveFailed && <p role="alert">{tr('replays.switchFailed')}</p>}
      {isError ? (
        <div className="panel p-6" role="alert">
          {tr('replays.couldntLoadReplay')}
        </div>
      ) : !data ? (
        <div className="panel grid place-items-center py-20">
          <LoadingStatus>{tr('replays.loadingReplay')}</LoadingStatus>
        </div>
      ) : !data.pages.length ? (
        <div className="panel p-12 text-center text-muted-foreground">
          {tr('replays.replayDeletedOrExpired')}
        </div>
      ) : (
        <ReplayPlayer
          key={visitId}
          site={siteId}
          {...data}
          initial={search.page}
          time={search.t ?? 0}
        />
      )}
    </main>
  )
}
