import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw, Star } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { getManagedEvents, markKeyEvent, unmarkKeyEvent } from '../api/analytics'
import type { GoalRule } from '../model'
import { refreshGoalReports } from './behavior'
import type { Site } from './common'
import { PanelContent } from './loading'
import { Button } from './ui/button'
import { confirmAction } from './ui/confirm'
import { Input } from './ui/input'
import { toast } from './ui/toast'
import { Tip } from './ui/tooltip'

function KeyEventStar({
  siteId,
  name,
  goal,
}: {
  siteId: string
  name: string
  goal?: Pick<GoalRule, 'id' | 'label'>
}) {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  const [busy, setBusy] = useState(false)
  const action = goal ? tr('behavior.unmarkKeyEvent') : tr('behavior.markKeyEvent')

  async function toggle() {
    if (goal && !(await confirmAction({
      title: action,
      description: tr('behavior.unmarkKeyEventPrompt', { name: goal.label }),
      confirmText: action,
    }))) return
    setBusy(true)
    try {
      if (goal) {
        await unmarkKeyEvent({ data: { siteId, name, id: goal.id } })
      } else {
        await markKeyEvent({ data: { siteId, name } })
      }
      await refreshGoalReports(client, siteId)
    } catch {
      toast.error(tr('common.couldntSavePleaseTryAgain'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Tip label={action}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`${action} · ${name}`}
        aria-pressed={!!goal}
        disabled={busy}
        onClick={toggle}
        className="text-muted-foreground hover:text-amber-600 aria-pressed:text-amber-600"
      >
        <Star className={goal ? 'fill-current' : ''} />
      </Button>
    </Tip>
  )
}

export function EventManagement({ site }: { site: Site }) {
  const { t: tr, i18n } = useTranslation()
  const [search, setSearch] = useState('')
  const { data, isPending, isError, refetch, isFetching } = useQuery({
    queryKey: ['report', site.id, 'events'],
    queryFn: () => getManagedEvents({ data: site.id }),
  })
  const term = search.trim().toLowerCase()
  const rows = data?.filter(({ name, keys }) =>
    name.toLowerCase().includes(term) || keys.some((key) => key.toLowerCase().includes(term)),
  )
  const time = new Intl.DateTimeFormat(i18n.language, {
    timeZone: site.timezone,
    hour12: false,
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  return (
    <section className="panel space-y-4 p-4 text-sm sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">{tr('settings.eventManagement')}</h2>
        <Tip label={tr('common.refresh')}>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={tr('common.refresh')}
            disabled={isFetching}
            onClick={() => refetch()}
          >
            <RefreshCw />
          </Button>
        </Tip>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        {tr('behavior.keyEventHint')}
      </p>
      <Input
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label={tr('settings.searchEvents')}
        placeholder={tr('settings.searchEvents')}
      />
      <PanelContent pending={isPending} retry={isError ? () => refetch() : undefined}>
        {rows?.length ? (
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr className="whitespace-nowrap [&>th]:pb-2 [&>th]:font-medium">
                <th>{tr('analytics.eventName')}</th>
                <th className="w-px text-right">{tr('common.count')}</th>
                <th className="hidden w-px pl-5 sm:table-cell">{tr('settings.lastReceived')}</th>
                <th className="w-px pl-3 text-center">{tr('settings.keyEvent')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ name, keys, hits, latest, goal }) => {
                const received = latest ? time.format(latest) : '—'
                return (
                  <tr key={name} className="border-t hover:bg-muted/40">
                    <td className="space-y-1 py-3 pr-2 break-all">
                      <div className="text-sm font-medium">{name}</div>
                      {keys.length > 0 && (
                        <div className="text-muted-foreground">
                          {tr('settings.storedProperties')} · {keys.join(', ')}
                        </div>
                      )}
                      <div className="text-muted-foreground sm:hidden">
                        {tr('settings.lastReceived')} · {received}
                      </div>
                    </td>
                    <td className="text-right tabular-nums">{hits.toLocaleString(i18n.language)}</td>
                    <td className="hidden pl-5 whitespace-nowrap tabular-nums sm:table-cell">{received}</td>
                    <td className="pl-3 text-center">
                      <KeyEventStar siteId={site.id} name={name} goal={goal} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <p className="py-6 text-center text-muted-foreground">
            {tr(data?.length ? 'settings.noMatchingEvents' : 'analytics.noMatchingEvents')}
          </p>
        )}
      </PanelContent>
    </section>
  )
}
