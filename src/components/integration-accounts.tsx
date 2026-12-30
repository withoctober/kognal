import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  ChevronRight,
  Download,
  Ellipsis,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { changeAccount } from '../api/integration-accounts'
import {
  providers,
  type IntegrationAccount,
  type Provider,
} from '../lib/integration-accounts'
import {
  ProviderIcon,
  providerName,
  useAccounts,
  useGoogleCallback,
} from './integration-picker'
import { ImportSites } from './import-sites'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { LoadingStatus } from './loading'
import { confirmAction } from './ui/confirm'
import { toast } from './ui/toast'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from './ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from './ui/dropdown-menu'

type Action = Parameters<typeof changeAccount>[0]['data']
type Editor = {
  provider: Provider
  account?: IntegrationAccount
  rename?: boolean
}

export function IntegrationAccounts({ timezone }: { timezone: string }) {
  const { t, i18n } = useTranslation()
  const client = useQueryClient()
  const { data, refetch, isError } = useAccounts()
  const [editor, setEditor] = useState<Editor>()
  const [mode, setMode] = useState<'create' | 'match'>()
  const [busy, setBusy] = useState<Action>()
  const [error, setError] = useState('')
  useGoogleCallback()
  if (!data)
    return isError ? (
      <Button onClick={() => refetch()}>{t('common.couldntLoadRetry')}</Button>
    ) : (
      <LoadingStatus>{t('common.loading')}</LoadingStatus>
    )
  const { accounts, sites } = data
  const importable = accounts.filter((a) => a.provider !== 'adsense')

  async function run(action: Action) {
    setBusy(action)
    setError('')
    try {
      const result = await changeAccount({ data: action })
      if (result.duplicate) {
        setError(t('settings.googleAccountDuplicate'))
        void refetch()
        return
      }
      if (result.url) {
        location.assign(result.url)
        return
      }
      setEditor(undefined)
      await refetch()
      void client.invalidateQueries({ queryKey: ['integrations'] })
      void client.invalidateQueries({ queryKey: ['cloudflare'] })
      if (result.failed) toast.error(t('settings.refreshFailed'))
      else
        toast.success(
          t(
            action.kind === 'refresh'
              ? 'settings.resourcesUpdated'
              : 'settings.settingsSaved',
          ),
        )
    } catch {
      const message = t(
        action.kind === 'cloudflare'
          ? 'settings.accountCFError'
          : 'common.couldntSavePleaseTryAgain',
      )
      if (editor) setError(message)
      else toast.error(message)
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <>
      <div className="panel space-y-4 p-5">
        <h2 className="text-base font-semibold">{t('sites.integrations')}</h2>
        <p className="text-muted-foreground">{t('settings.accountsHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!importable.length}
            onClick={() => setMode('create')}
          >
            <Download />
            {t('settings.importSites')}
          </Button>
          <Button
            variant="outline"
            disabled={!importable.length || !sites.length}
            onClick={() => setMode('match')}
          >
            <Link2 />
            {t('settings.matchSites')}
          </Button>
        </div>
      </div>
      {providers.map((provider) => {
        const rows = accounts.filter((a) => a.provider === provider)
        const ready = provider !== 'cloudflare' ? data.google : data.ready
        return (
          <section key={provider} className="panel space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <ProviderIcon provider={provider} />
                {providerName[provider]}
              </h2>
              <Button
                size="sm"
                variant="outline"
                disabled={!ready || !!busy}
                onClick={() => {
                  setError('')
                  setEditor({ provider })
                }}
              >
                <Plus />
                {t('settings.addAccount')}
              </Button>
            </div>
            {!ready ? (
              <p className="text-muted-foreground">
                {t(
                  provider !== 'cloudflare'
                    ? 'settings.configureTheIntegrationKeyAndGoogle'
                    : 'settings.configureIntegrationKeyOnTheServer',
                )}
              </p>
            ) : (
              !rows.length && (
                <p className="text-muted-foreground">
                  {t(
                    provider === 'adsense'
                      ? 'settings.adsenseHint'
                      : provider === 'google'
                        ? 'settings.googleHint'
                        : 'settings.cfHint',
                  )}
                </p>
              )
            )}
            {rows.map((account) => {
              const { id, name, resources } = account
              const linked = sites.flatMap((site) => {
                const connection = site.connections[provider]
                return connection?.accountId === id
                  ? [{ ...site, resource: connection.resource }]
                  : []
              })
              const keys = new Set(resources.map((r) => r.key))
              const missing = linked.some(
                (s) => !s.resource || !keys.has(s.resource),
              )
              const refreshing = busy?.kind === 'refresh' && busy.id === id
              return (
                <div key={id} className="relative border-t pt-4">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none items-center gap-2 pr-20 [&::-webkit-details-marker]:hidden">
                      <ChevronRight
                        size={15}
                        className="shrink-0 text-muted-foreground group-open:rotate-90"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium">{name}</span>
                          <span
                            className={
                              'size-1.5 shrink-0 rounded-full ' +
                              (account.error || missing
                                ? 'bg-amber-500'
                                : 'bg-emerald-500')
                            }
                          />
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {t('settings.resourceCount', {
                            resources: resources.length,
                            sites: linked.length,
                          })}{' '}
                          ·{' '}
                          {account.synced_at.toLocaleString(i18n.language, {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </p>
                        {(account.error || missing) && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                            {t(
                              account.error
                                ? 'settings.refreshFailed'
                                : 'settings.missingResource',
                            )}
                          </p>
                        )}
                      </div>
                    </summary>
                    <div className="mt-3 max-h-64 space-y-2 overflow-auto rounded-md bg-muted/50 p-3 text-xs">
                      {linked.map((site) => (
                        <a
                          key={site.id}
                          className="flex flex-wrap justify-between gap-1 break-all text-primary hover:underline"
                          href={'/sites/' + site.id + '/settings#integrations'}
                        >
                          {site.host}
                          <span>
                            {provider === 'cloudflare'
                              ? (resources.find((r) => r.key === site.resource)
                                  ?.host ?? site.resource)
                              : site.resource}
                          </span>
                        </a>
                      ))}
                      <div className="font-medium text-muted-foreground">
                        {t('settings.resources')}
                      </div>
                      {resources.map((r) => (
                        <div className="break-all" key={r.key}>
                          {provider === 'google'
                            ? r.key
                            : provider === 'adsense'
                              ? r.host + ' · ' + r.key.split('/')[1]
                              : r.host}
                        </div>
                      ))}
                    </div>
                  </details>
                  <div className="absolute top-4 right-0 flex text-muted-foreground">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      title={t('common.refresh')}
                      aria-label={t('common.refresh')}
                      disabled={!!busy || !ready}
                      onClick={() => run({ kind: 'refresh', id })}
                    >
                      {refreshing ? (
                        <LoadingStatus>{t('common.loading')}</LoadingStatus>
                      ) : (
                        <RefreshCw />
                      )}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          disabled={!!busy}
                          aria-label={t('settings.manageAccounts')}
                        >
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem
                          onSelect={() => {
                            setError('')
                            setEditor({ provider, account, rename: true })
                          }}
                        >
                          <Pencil />
                          {t('common.rename')}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={!ready}
                          onSelect={() => {
                            setError('')
                            setEditor({ provider, account })
                          }}
                        >
                          <KeyRound />
                          {t(
                            provider !== 'cloudflare'
                              ? 'settings.reauthorize'
                              : 'settings.replaceToken',
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          disabled={!!linked.length}
                          onSelect={async () => {
                            if (
                              await confirmAction({
                                title: t('settings.removeAccount', { name }),
                                confirmText: t('common.delete'),
                                destructive: true,
                              })
                            )
                              void run({ kind: 'remove', id })
                          }}
                        >
                          <Trash2 />
                          {t(
                            linked.length
                              ? 'settings.unlinkFirst'
                              : 'common.delete',
                          )}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
              )
            })}
          </section>
        )
      })}
      {editor && (
        <Dialog open onOpenChange={() => !busy && setEditor(undefined)}>
          <DialogContent className="text-sm">
            <DialogTitle className="flex items-center gap-2">
              <ProviderIcon provider={editor.provider} />
              {providerName[editor.provider]}
            </DialogTitle>
            <DialogDescription>
              {t(
                editor.rename
                  ? 'common.rename'
                  : editor.provider === 'adsense'
                    ? 'settings.adsenseHint'
                    : editor.provider === 'google'
                      ? 'settings.googleHint'
                      : 'settings.cfHint',
              )}
            </DialogDescription>
            <form
              className="grid min-w-0 gap-4"
              onSubmit={(e) => {
                e.preventDefault()
                const fields = new FormData(e.currentTarget)
                const name = String(fields.get('name')).trim()
                const id = editor.account?.id
                if (!name) return setError(t('settings.uniqueName'))
                if (
                  accounts.some(
                    (a) =>
                      a.name === name &&
                      a.provider === editor.provider &&
                      a.id !== id,
                  )
                )
                  return setError(
                    t(
                      editor.provider === 'cloudflare' || editor.rename
                        ? 'settings.uniqueName'
                        : 'settings.googleAccountDuplicate',
                    ),
                  )
                if (editor.rename && id) void run({ kind: 'rename', id, name })
                else if (editor.provider !== 'cloudflare')
                  void run({ kind: editor.provider, name, id })
                else
                  void run({
                    kind: 'cloudflare',
                    name,
                    id,
                    token: String(fields.get('token')),
                  })
              }}
            >
              <label className="grid gap-2">
                {t('settings.accountAlias')}
                <Input
                  name="name"
                  defaultValue={editor.account?.name}
                  required
                  maxLength={64}
                />
              </label>
              {!editor.rename && editor.provider === 'cloudflare' && (
                <label className="grid gap-2">
                  API Token
                  <Input
                    type="password"
                    name="token"
                    autoComplete="off"
                    required
                    maxLength={1024}
                  />
                </label>
              )}
              {editor.account && !editor.rename && (
                <p className="text-muted-foreground">
                  {t('settings.replaceHint')}
                </p>
              )}
              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={!!busy}
                  onClick={() => setEditor(undefined)}
                >
                  {t('common.cancel')}
                </Button>
                <Button disabled={!!busy}>
                  {busy ? (
                    <LoadingStatus>{t('common.loading')}</LoadingStatus>
                  ) : (
                    t(
                      editor.rename
                        ? 'common.rename'
                        : editor.provider !== 'cloudflare'
                          ? 'settings.continueGoogle'
                          : editor.account
                            ? 'settings.replaceToken'
                            : 'settings.connectCloudflare',
                    )
                  )}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {mode && (
        <ImportSites
          mode={mode}
          data={{ ...data, accounts: importable }}
          timezone={timezone}
          close={() => setMode(undefined)}
        />
      )}
    </>
  )
}
