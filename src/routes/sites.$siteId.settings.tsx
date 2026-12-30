import { useTranslation } from 'react-i18next'
import { Integrations } from '../components/integrations'
import { Diagnostics } from '../components/diagnostics'
import { EventManagement } from '../components/event-management'
import { CollectionSettings } from '../components/collection-settings'
import {
  createFileRoute,
  useHydrated,
  useLocation,
} from '@tanstack/react-router'
import { BotInstall } from '../components/bot-install'
import { Install } from '../components/install'
import { LoadingStatus } from '../components/loading'
import { Button } from '../components/ui/button'
import { useQuery } from '@tanstack/react-query'
import { Goals } from '../components/goals'
import { getSettingsReport } from '../api/analytics'
import { SettingsLayout } from '../components/settings-layout'
import {
  Activity,
  Ban,
  Bell,
  Bot,
  CodeXml,
  MousePointerClick,
  Plug,
  SquarePlay,
  Target,
} from 'lucide-react'

export const Route = createFileRoute('/sites/$siteId/settings')({
  component: Settings,
})

const menu = [
  ['general', 'sites.tracking', CodeXml],
  ['diagnostics', 'sites.diagnostics', Activity],
  ['events', 'sites.events', MousePointerClick],
  ['replay', 'metrics.sessionReplays', SquarePlay],
  ['bots', 'metrics.aiCrawlers', Bot],
  ['exclusions', 'sites.exclusions', Ban],
  ['alerts', 'sites.alerts', Bell],
  ['goals', 'metrics.goals', Target],
  ['integrations', 'sites.integrations', Plug],
] as const
type Tab = (typeof menu)[number][0]

function tabForHash(hash: string): Tab {
  if (hash === 'rules') return 'exclusions'
  return menu.find(([key]) => key === hash)?.[0] ?? 'general'
}

function Settings() {
  const { t: tr } = useTranslation()
  const { siteId } = Route.useParams()
  const { user } = Route.useRouteContext()
  const site = user!.sites.find((s) => s.id === siteId)!
  const navigate = Route.useNavigate()
  const hash = useLocation({ select: (location) => location.hash })
  const tab = tabForHash(useHydrated() ? hash : '')
  const selectTab = (hash: string) =>
    void navigate({ hash, hashScrollIntoView: false, resetScroll: false })
  const reportTab = tab === 'bots' || tab === 'goals'
  const { data, isError, refetch } = useQuery({
    queryKey: ['report', siteId, 'settings'],
    queryFn: () => getSettingsReport({ data: siteId }),
    enabled: reportTab,
  })
  return (
    <SettingsLayout
      heading={tr('sites.siteSettings')}
      detail={site.timezone}
      tabs={menu}
      value={tab}
      onChange={selectTab}
    >
      {tab === 'general' && (
        <div id="install">
          <Install key={siteId} site={site} />
        </div>
      )}
      <CollectionSettings
        site={site}
        section={reportTab || tab === 'integrations' || tab === 'diagnostics' || tab === 'events' ? undefined : tab}
      />
      {tab === 'diagnostics' && <Diagnostics site={site} />}
      {tab === 'events' && <EventManagement key={siteId} site={site} />}
      {tab === 'integrations' && <Integrations key={siteId} site={site} />}
      {tab === 'bots' && data && <BotInstall site={site} report={data} />}
      {tab === 'goals' && data && (
        <div id="goals">
          <Goals siteId={siteId} report={data} />
        </div>
      )}
      {reportTab &&
        !data &&
        (isError ? (
          <div className="panel p-6" role="alert">
            {tr('common.couldntLoadData')}{' '}
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              {tr('common.retry')}
            </Button>
          </div>
        ) : (
          <div className="panel grid place-items-center py-12">
            <LoadingStatus>
              {tab === 'bots'
                ? tr('sites.checkingServerTracking')
                : tr('sites.loadingGoals')}
            </LoadingStatus>
          </div>
        ))}
    </SettingsLayout>
  )
}
