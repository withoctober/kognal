import { TokenPanel } from './token-panel'
import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ProviderIcon,
  ResourceSelect,
  useAccounts,
  useGoogleCallback,
} from './integration-picker'
import {
  resourceIndex,
  type Candidate,
  type Choice,
  type Provider,
} from '../lib/integration-accounts'
import { Terminal } from 'lucide-react'
import { getIntegrations, changeIntegration } from '../api/integrations'
import { Button } from './ui/button'
import { confirmAction } from './ui/confirm'
import { Input } from './ui/input'
import { HelpTip, type Site } from './common'

type Action = Parameters<typeof changeIntegration>[0]['data']['action']
export function Integrations({ site }: { site: Site }) {
  const { t: tr } = useTranslation()
  const { data: library } = useAccounts()
  const matches = resourceIndex(library?.accounts ?? [])(site.host)
  const siteId = site.id
  const client = useQueryClient()
  const { data, isError, refetch } = useQuery({
    queryKey: ['integrations', siteId],
    queryFn: () => getIntegrations({ data: siteId }),
  })
  const [busy, setBusy] = useState<Action['kind']>()
  const [message, setMessage] = useState('')
  useGoogleCallback(site.host)
  async function run(action: Action) {
    setBusy(action.kind)
    setMessage('')
    try {
      const result = await changeIntegration({ data: { siteId, action } })
      if (result.url) {
        window.location.assign(result.url)
        return
      }
      await refetch()
      void client.invalidateQueries({ queryKey: ['integration-accounts'] })
      void client.invalidateQueries({ queryKey: ['report', siteId] })
      void client.invalidateQueries({ queryKey: ['search', siteId] })
      void client.invalidateQueries({ queryKey: ['adsense', siteId] })
      void client.invalidateQueries({ queryKey: ['cloudflare', siteId] })
      return true
    } catch {
      setMessage(
        action.kind === 'cloud'
          ? 'settings.cloudflareError'
          : 'settings.checkTheConfigurationAndTryAgain',
      )
    } finally {
      setBusy(undefined)
    }
  }
  if (!data)
    return (
      <div className="panel p-6">
        {isError ? (
          <Button onClick={() => refetch()}>
            {tr('common.couldntLoadRetry')}
          </Button>
        ) : (
          <LoadingStatus className="flex justify-center">
            {tr('settings.checkingIntegrations')}
          </LoadingStatus>
        )}
      </div>
    )
  const { cloud, search, tokens } = data
  function binding(
    provider: Provider,
    accountId?: string | null,
    resource?: string | null,
  ) {
    const account = library?.accounts.find((a) => a.id === accountId)
    const current = accountId && resource ? { accountId, resource } : undefined
    return (
      <SiteBinding
        key={provider + (accountId ?? '') + resource + !!library}
        provider={provider}
        current={current}
        options={matches[provider]}
        disabled={!!busy}
        account={account?.name}
        onBind={async (choice) => {
          if (
            provider === 'google' &&
            search?.property &&
            search.property !== choice.resource &&
            !(await confirmAction({
              title: tr('settings.switchSearchConsoleProperty'),
              description: tr(
                'settings.switchingPropertiesDeletesPreviouslySyncedData',
              ),
              confirmText: tr('settings.switch'),
            }))
          )
            return
          await run({ kind: 'bind', bindings: { [provider]: choice } })
        }}
      />
    )
  }
  return (
    <div className="space-y-5 text-sm">
      {message && (
        <p role="alert" className="rounded-md bg-amber-50 p-3 text-amber-900">
          {tr(message)}
        </p>
      )}
      <section className="panel space-y-4 p-5">
        <div className="flex items-center gap-1.5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ProviderIcon provider="cloudflare" />
            Cloudflare
          </h2>
          <HelpTip label="Cloudflare">
            {tr('settings.read')} {site.host}{' '}
            {tr('settings.aiCrawlerTrafficAnd404And')}
          </HelpTip>
        </div>
        {binding('cloudflare', data.cloudAccount, cloud)}
        {cloud ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-all text-muted-foreground">
              {tr('settings.connectedLabel')}{' '}
              {library?.accounts
                .find((a) => a.id === data.cloudAccount)
                ?.resources.find((r) => r.key === cloud)?.host ?? cloud}
            </span>
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => run({ kind: 'disconnect', service: 'cloud' })}
            >
              {tr('settings.disconnectCloudflare')}
            </Button>
          </div>
        ) : !data.ready ? (
          <p>{tr('settings.configureIntegrationKeyOnTheServer')}</p>
        ) : (
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              {tr('settings.manualConnection')}
            </summary>
            <form
              className="mt-3 grid gap-3 sm:grid-cols-2"
              onSubmit={async (e) => {
                e.preventDefault()
                const form = e.currentTarget
                const fields = new FormData(form)
                if (
                  await run({
                    kind: 'cloud',
                    zone: String(fields.get('zone')),
                    token: String(fields.get('token')),
                  })
                )
                  form.reset()
              }}
            >
              <Input
                name="zone"
                placeholder="Zone ID"
                aria-label="Zone ID"
                required
                pattern="[A-Fa-f0-9]{32}"
              />
              <Input
                name="token"
                placeholder="API Token · Analytics Read"
                type="password"
                aria-label="Cloudflare API Token"
                autoComplete="off"
                required
              />
              <Button className="justify-self-start" disabled={!!busy}>
                {busy === 'cloud' ? (
                  <LoadingStatus>{tr('settings.verifying')}</LoadingStatus>
                ) : (
                  tr('settings.connectCloudflare')
                )}
              </Button>
            </form>
          </details>
        )}
      </section>
      <section className="panel space-y-4 p-5">
        <div className="flex items-center gap-1.5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ProviderIcon provider="google" />
            Google Search Console
          </h2>
          <HelpTip label="Google Search Console">
            {tr('settings.searchSyncHint')}
          </HelpTip>
        </div>
        {binding('google', search?.account_id, search?.property)}
        {!data.google && (
          <p>{tr('settings.configureTheIntegrationKeyAndGoogle')}</p>
        )}
        {search && (
          <>
            {!search.account_id && (
              <form
                className="flex flex-wrap gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  const property = String(
                    new FormData(e.currentTarget).get('property'),
                  )
                  if (
                    search.property &&
                    property !== search.property &&
                    !(await confirmAction({
                      title: tr('settings.switchSearchConsoleProperty'),
                      description: tr(
                        'settings.switchingPropertiesDeletesPreviouslySyncedData',
                      ),
                      confirmText: tr('settings.switch'),
                    }))
                  )
                    return
                  void run({ kind: 'select', property })
                }}
              >
                <select
                  key={search.property}
                  name="property"
                  className="h-9 min-w-0 max-w-full rounded-md border px-2"
                  aria-label={tr('settings.searchConsoleProperty')}
                  defaultValue={search.property ?? undefined}
                >
                  {search.properties.map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <Button variant="outline" disabled={!!busy}>
                  {tr('settings.saveProperty')}
                </Button>
              </form>
            )}
            {search.property && (
              <div className="space-y-2 break-all">
                <p>
                  {tr('settings.currentProperty')} {search.property}
                </p>
                <p className="text-muted-foreground">
                  {tr('settings.connectedFetchedOnDemand')}
                </p>
              </div>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {data.google && !search?.account_id && (
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => run({ kind: 'google' })}
            >
              {search
                ? tr('settings.reauthorize')
                : tr('settings.manualConnection')}
            </Button>
          )}
          {search && (
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={async () => {
                if (
                  await confirmAction({
                    title: tr('settings.disconnectGoogleAccount'),
                    description: tr('settings.disconnectGooglePrompt'),
                    confirmText: tr('settings.disconnect'),
                  })
                )
                  void run({ kind: 'disconnect', service: 'google' })
              }}
            >
              {tr('settings.disconnectGoogle')}
            </Button>
          )}
        </div>
      </section>
      <section className="panel space-y-4 p-5">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <ProviderIcon provider="adsense" />
          Google AdSense
        </h2>
        <p className="text-muted-foreground">
          {tr('settings.adsenseSite', { host: site.host })}
        </p>
        {binding('adsense', data.adsense?.account_id, data.adsense?.resource)}
        {data.adsense && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="break-all text-muted-foreground">
              {data.adsense.resource}
            </span>
            <Button
              variant="outline"
              disabled={!!busy}
              onClick={() => run({ kind: 'disconnect', service: 'adsense' })}
            >
              {tr('settings.disconnect')}
            </Button>
          </div>
        )}
      </section>
      <section className="panel space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <Terminal className="size-5 shrink-0 text-muted-foreground" />
            {tr('settings.statsApiAndSkill')}
          </h2>
          <HelpTip label={tr('settings.statsApiAndSkill')}>
            {tr('settings.thisTokenCanOnlyRead')} {site.host}{' '}
            {tr('settings.summaryReportsSiteId')} {siteId}
          </HelpTip>
          <code className="ml-auto rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground select-all">
            {siteId}
          </code>
        </div>
        <TokenPanel tokens={tokens} siteId={siteId} refetch={refetch} />
      </section>
    </div>
  )
}

function SiteBinding({
  provider,
  current,
  account,
  options,
  disabled,
  onBind,
}: {
  provider: Provider
  current?: Choice
  account?: string
  options: Candidate[]
  disabled: boolean
  onBind: (choice: Choice) => Promise<void>
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<Choice | undefined>(
    current ??
      (options.length === 1 && options[0].automatic ? options[0] : undefined),
  )
  const unchanged =
    selected?.accountId === current?.accountId &&
    selected?.resource === current?.resource
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <span className="break-all text-muted-foreground">
          {account ??
            t(
              options.length
                ? 'settings.chooseAccount'
                : 'settings.noLinkedAccount',
            )}
        </span>
        <a
          className="text-primary hover:underline"
          href="/settings#integrations"
        >
          {t('settings.manageAccounts')}
        </a>
      </div>
      {options.some(
        (option) =>
          option.accountId !== current?.accountId ||
          option.resource !== current?.resource,
      ) && (
        <div className="flex items-start gap-2">
          <ResourceSelect
            provider={provider}
            options={options}
            value={selected}
            onChange={setSelected}
          />
          <Button
            variant="outline"
            disabled={disabled || unchanged || !selected}
            onClick={() =>
              selected &&
              onBind({
                accountId: selected.accountId,
                resource: selected.resource,
              })
            }
          >
            {t(current ? 'settings.switch' : 'settings.bindAccount')}
          </Button>
        </div>
      )}
    </div>
  )
}
