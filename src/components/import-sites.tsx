import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { batchSites } from '../api/integration-accounts'
import {
  type Bindings,
  defaultBindings,
  resourceIndex,
} from '../lib/integration-accounts'
import { BindingFields, type Library, providerName } from './integration-picker'
import { Picker } from './common'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { LoadingStatus } from './loading'
import { toast } from './ui/toast'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from './ui/dialog'

export function ImportSites({
  mode,
  data,
  timezone,
  close,
}: {
  mode: 'create' | 'match'
  data: Library
  timezone: string
  close: () => void
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const router = useRouter()
  const create = mode === 'create'
  const [zone, setZone] = useState(() =>
    timezone === 'browser'
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : timezone,
  )
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(new Set<string>())
  const [edits, setEdits] = useState(new Map<string, Bindings>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const candidates = useMemo(() => {
    const account = data.accounts.find((a) => a.id === filter)
    const available = data.accounts.filter(
      (a) => !a.error && (a.provider !== account?.provider || a.id === filter),
    )
    const lookup = resourceIndex(available)
    const sites = new Map(data.sites.map((s) => [s.host, s]))
    const hosts = create
      ? new Set(
          (account ? [account] : available).flatMap((a) =>
            a.resources.map((r) => r.host),
          ),
        )
      : sites.keys()
    return [...hosts].sort().flatMap((host) => {
      const site = sites.get(host)
      if (create && site) return []
      const matches = lookup(host)
      if (site?.connections.cloudflare) matches.cloudflare = []
      if (site?.connections.google) matches.google = []
      if (account && !matches[account.provider].length) return []
      if (!matches.google.length && !matches.cloudflare.length) return []
      return [{ host, matches, defaults: defaultBindings(matches) }]
    })
  }, [data, filter, create])
  const visible = candidates.filter((row) =>
    row.host.includes(query.toLowerCase().trim()),
  )
  const all =
    visible.length > 0 && visible.every((row) => selected.has(row.host))
  function select(hosts: string[], checked: boolean) {
    const next = new Set(selected)
    for (const host of hosts) {
      if (checked) next.add(host)
      else next.delete(host)
    }
    setSelected(next)
  }
  const rows = candidates
    .filter((row) => selected.has(row.host))
    .map((row) => ({
      host: row.host,
      bindings: edits.get(row.host) ?? row.defaults,
    }))
  const incomplete =
    !create && rows.some((r) => !r.bindings.cloudflare && !r.bindings.google)
  async function submit() {
    setBusy(true)
    setError(false)
    try {
      const { count } = await batchSites({
        data: create
          ? { mode: 'create', rows, timezone: zone }
          : { mode: 'match', rows },
      })
      await client.invalidateQueries({ queryKey: ['integration-accounts'] })
      void client.invalidateQueries({ queryKey: ['sites'] })
      void client.invalidateQueries({ queryKey: ['integrations'] })
      void client.invalidateQueries({ queryKey: ['report'] })
      await router.invalidate()
      toast.success(
        t(create ? 'settings.sitesCreated' : 'settings.sitesMatched', {
          count,
        }),
      )
      close()
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={() => !busy && close()}>
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto text-sm sm:max-w-2xl">
        <DialogTitle>
          {t(create ? 'settings.importSites' : 'settings.matchSites')}
        </DialogTitle>
        <DialogDescription>
          {t(create ? 'settings.importHint' : 'settings.matchHint')}
        </DialogDescription>
        <div className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label={t('common.search')}
            placeholder={t('settings.searchDomain')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="h-9 min-w-0 rounded-md border bg-background px-2"
            aria-label={t('settings.allAccounts')}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setSelected(new Set())
              setEdits(new Map())
            }}
          >
            <option value="">{t('settings.allAccounts')}</option>
            {data.accounts
              .filter((a) => !a.error)
              .map((a) => (
                <option value={a.id} key={a.id}>
                  {providerName[a.provider]} · {a.name}
                </option>
              ))}
          </select>
        </div>
        {create && (
          <div className="flex items-center justify-between gap-2">
            {t('sites.reportTimeZone')}
            <Picker
              label={t('sites.reportTimeZone')}
              className="max-w-[64%]"
              value={zone}
              onChange={setZone}
              options={Object.fromEntries(
                [
                  ...new Set([
                    zone,
                    'UTC',
                    ...Intl.supportedValuesOf('timeZone'),
                  ]),
                ].map((v) => [v, v]),
              )}
            />
          </div>
        )}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            disabled={!visible.length}
            checked={all}
            onChange={(e) =>
              select(
                visible.map((r) => r.host),
                e.target.checked,
              )
            }
          />
          {t('settings.selectVisible', { count: visible.length })}
        </label>
        <div className="max-h-[42dvh] min-h-20 divide-y overflow-y-auto border-y">
          {visible.map(({ host, matches, defaults }) => (
            <div
              key={host}
              className="grid min-w-0 items-center gap-2 py-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
            >
              <label className="flex items-center gap-2 break-all font-medium">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={selected.has(host)}
                  onChange={(e) => select([host], e.target.checked)}
                />
                {host}
              </label>
              <div className="grid min-w-0 gap-2">
                <BindingFields
                  matches={matches}
                  value={edits.get(host) ?? defaults}
                  onChange={(bindings) => {
                    setEdits(new Map(edits).set(host, bindings))
                    select([host], true)
                  }}
                />
              </div>
            </div>
          ))}
          {!visible.length && (
            <p className="py-6 text-center text-muted-foreground">
              {t('settings.noCandidates')}
            </p>
          )}
        </div>
        {incomplete && (
          <p className="text-amber-700">{t('settings.chooseResource')}</p>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {t('settings.batchFailed')}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={busy || !rows.length || incomplete}
            onClick={submit}
          >
            {busy ? (
              <LoadingStatus>{t('common.loading')}</LoadingStatus>
            ) : (
              t(create ? 'settings.confirmImport' : 'settings.confirmMatch', {
                count: rows.length,
              })
            )}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
