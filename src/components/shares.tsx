import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy, Trash2 } from 'lucide-react'
import { createShare, listShares, revokeShare } from '../api/shares'
import {
  sections,
  sectionKeys,
  lockedFilters,
  type Section,
} from '../lib/shares'
import { dimensions, dimensionKeys, type StatsQuery } from '../model'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { confirmAction } from './ui/confirm'
import { toast } from './ui/toast'
import { Input } from './ui/input'
import { Dialog, DialogTitle, DialogContent } from './ui/dialog'

export function ShareDialog({
  params,
  close,
}: {
  params: StatsQuery
  close: () => void
}) {
  const { t: tr, i18n } = useTranslation()
  const { siteId } = params
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState('')
  const { data, isError, refetch } = useQuery({
    queryKey: ['shares', siteId],
    queryFn: () => listShares({ data: siteId }),
  })
  const locked = dimensionKeys
    .filter((k) => params[k])
    .map((k) => tr(dimensions[k]))
  if (params.view === 'ai' || params.view === 'human')
    locked.push(
      params.view === 'ai' ? tr('metrics.aiReferrals') : tr('metrics.human'),
    )
  const canLock = params.view !== 'bots' && params.view !== 'quality'
  const href = (id: string) => location.origin + '/share/' + id
  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] overflow-y-auto"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <DialogTitle>{tr('analytics.shareReadOnlyReport')}</DialogTitle>
          {canLock && (
            <HelpTip label={tr('analytics.shareReadOnlyReport')}>
              {!locked.length && (
                <span className="block">
                  {tr('share.noFiltersAppliedAllVisitsWill')}
                </span>
              )}
              <span className="block">
                {tr('share.viewersCanChangeDatesAndAdd')}
              </span>
            </HelpTip>
          )}
        </div>
        {canLock ? (
          <form
            className="grid gap-3 text-sm"
            onSubmit={async (e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const reports = form.getAll('reports') as Section[]
              if (!reports.length) {
                setError('share.selectAtLeastOneReport')
                return
              }
              const date = String(form.get('expires'))
              const expires = date ? new Date(date).toISOString() : undefined
              if (expires && Date.parse(expires) <= Date.now()) {
                setError('share.chooseAFutureExpirationTime')
                return
              }
              setBusy(true)
              setError('')
              try {
                const id = await createShare({
                  data: {
                    siteId,
                    label: String(form.get('label')),
                    password: String(form.get('password')) || undefined,
                    expires,
                    reports,
                    conditions: form.has('lock')
                      ? lockedFilters(params)
                      : { funnel: params.funnel },
                  },
                })
                setCreated(id)
                await refetch()
              } catch {
                setError('share.couldntCreateLinkTryAgain')
              } finally {
                setBusy(false)
              }
            }}
          >
            <Input
              name="label"
              aria-label={tr('share.shareName')}
              placeholder={tr('share.shareName')}
              maxLength={80}
              required
            />
            <fieldset className="flex flex-wrap gap-3">
              <legend className="mb-2 font-medium">
                {tr('share.visibleReports')}
              </legend>
              {sectionKeys.map((key) => (
                <label key={key} className="flex items-center gap-1">
                  <input
                    name="reports"
                    type="checkbox"
                    value={key}
                    defaultChecked={[
                      'overview',
                      'trend',
                      'source',
                      'path',
                    ].includes(key)}
                  />
                  {tr(sections[key])}
                </label>
              ))}
            </fieldset>
            {locked.length > 0 && (
              <label>
                <input type="checkbox" defaultChecked name="lock" />{' '}
                {tr('share.lockedFilters')}{' '}
                {locked.join(tr('common.listSeparator'))}
              </label>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-xs">
                {tr('share.passwordOptional')}
                <Input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  maxLength={128}
                />
              </label>
              <label className="grid min-w-0 gap-1 text-xs">
                {tr('share.expiresLocalTimeOptional')}
                <Input name="expires" type="datetime-local" />
              </label>
            </div>
            <Button disabled={busy}>{tr('share.createShareLink')}</Button>
          </form>
        ) : (
          <p className="text-sm">{tr('share.switchToAVisitViewTo')}</p>
        )}
        {error && <p role="alert">{tr(error)}</p>}
        {created && (
          <Input
            readOnly
            aria-label={tr('share.newShareLink')}
            value={href(created)}
            onFocus={(e) => e.target.select()}
          />
        )}
        <div className="space-y-3 border-t pt-4 text-sm">
          <h3 className="font-medium">{tr('share.sharedReports')}</h3>
          {isError
            ? tr('common.couldntLoadData')
            : !data
              ? <LoadingStatus>{tr('common.loadingShares')}</LoadingStatus>
              : !data.length
                ? tr('share.noSharesYet')
                : data.map((r) => (
                    <div key={r.id} className="flex items-center gap-2">
                      <div className="min-w-0 flex-1">
                        <a
                          className="break-all text-primary hover:underline"
                          target="_blank"
                          rel="noreferrer"
                          href={href(r.id)}
                        >
                          {r.label}
                        </a>
                        <p className="text-xs text-muted-foreground">
                          {r.reports
                            .map((k) => tr(sections[k]))
                            .join(tr('common.listSeparator'))}{' '}
                          ·{' '}
                          {r.protected
                            ? tr('share.passwordRequired')
                            : tr('share.noPassword')}{' '}
                          ·{' '}
                          {r.expires
                            ? r.expires.getTime() < Date.now()
                              ? tr('share.expired')
                              : r.expires.toLocaleString(i18n.language)
                            : tr('settings.neverExpires')}
                        </p>
                      </div>
                      <Tip label={tr('common.copy')}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={tr('common.copy') + ' ' + r.label}
                          onClick={async () => {
                            setCreated(r.id)
                            try {
                              await navigator.clipboard?.writeText(href(r.id))
                              toast.success(tr('share.shareLinkCopied'))
                            } catch {
                              toast.error(
                                tr('share.copyFailedCopyTheLinkManually'),
                              )
                            }
                          }}
                        >
                          <Copy className="size-3.5" />
                        </Button>
                      </Tip>
                      <Tip label={tr('settings.revoke')}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={tr('settings.revoke') + ' ' + r.label}
                          disabled={busy}
                          onClick={async () => {
                            if (
                              !(await confirmAction({
                                title: tr('share.revokeShareLink'),
                                description: tr(
                                  'share.thisLinkWillStopWorkingImmediately',
                                ),
                                confirmText: tr('settings.revoke'),
                              }))
                            )
                              return
                            try {
                              await revokeShare({ data: { siteId, id: r.id } })
                              if (created === r.id) setCreated('')
                              toast.success(tr('share.shareLinkRevoked'))
                              await refetch()
                            } catch {
                              setError('share.couldntRevokePleaseTryAgain')
                            }
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </Tip>
                    </div>
                  ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
