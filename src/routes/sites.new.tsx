import { useTranslation } from 'react-i18next'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useMemo, useState } from 'react'
import { BindingFields, useAccounts } from '../components/integration-picker'
import { ImportSites } from '../components/import-sites'
import { Download } from 'lucide-react'
import {
  defaultBindings,
  resourceIndex,
  siteHost,
  type Bindings,
} from '../lib/integration-accounts'
import { LoadingStatus } from '../components/loading'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Picker } from '../components/common'
import { createSite } from '../api/sites'

export const Route = createFileRoute('/sites/new')({ component: NewSite })
function NewSite() {
  const { t: tr } = useTranslation()
  const { user } = Route.useRouteContext()
  const timezone = user!.defaults.timezone
  const [zone, setZone] = useState(timezone === 'browser' ? 'UTC' : timezone)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { data, isPending } = useAccounts()
  const [importing, setImporting] = useState(false)
  const [host, setHost] = useState('')
  const [custom, setCustom] = useState<Bindings>()
  const lookup = useMemo(() => resourceIndex(data?.accounts ?? []), [data])
  const domain = siteHost(host)
  const matches = lookup(domain ?? '')
  const bindings = custom ?? defaultBindings(matches)
  useEffect(() => {
    if (timezone === 'browser')
      setZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
  }, [timezone])
  return (
    <main className="mx-auto max-w-lg pt-9">
      <form
        className="panel space-y-6 p-8"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          try {
            const result = await createSite({
              data: { host, timezone: zone, bindings },
            })
            if (result.id) {
              location.assign('/sites/' + result.id + '/analytics')
              return
            }
            setError('errors.' + result.error)
          } catch {
            setError('sites.couldntAddSitePleaseTryAgain')
          }
          setBusy(false)
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-semibold">{tr('sites.addSite')}</h1>
          {data?.accounts.length ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setImporting(true)}
            >
              <Download />
              {tr('settings.importSites')}
            </Button>
          ) : null}
        </div>
        <label className="block">
          {tr('sites.websiteDomain')}
          <Input
            className="mt-2"
            name="host"
            value={host}
            onChange={(e) => {
              setHost(e.target.value)
              setCustom(undefined)
            }}
            placeholder="example.com"
            required
          />
        </label>
        <label className="grid gap-2">
          {tr('sites.reportTimeZone')}
          <Picker
            label={tr('sites.reportTimeZone')}
            value={zone}
            onChange={setZone}
            options={Object.fromEntries(
              Array.from(
                new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')]),
              ).map((t) => [t, t]),
            )}
          />
        </label>
        {data?.accounts.length && domain ? (
          <div className="grid min-w-0 gap-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{tr('sites.integrations')}</span>
              <a
                className="text-xs text-primary hover:underline"
                href="/settings#integrations"
              >
                {tr('settings.manageAccounts')}
              </a>
            </div>
            {data.sites.some((s) => s.host === domain) ? (
              <p className="text-muted-foreground">
                {tr('settings.existingSkipped')}
              </p>
            ) : matches.google.length || matches.cloudflare.length ? (
              <BindingFields
                matches={matches}
                value={bindings}
                onChange={setCustom}
              />
            ) : (
              <p className="text-muted-foreground">{tr('settings.noMatch')}</p>
            )}
          </div>
        ) : null}
        {error && <p role="alert">{tr(error)}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" asChild>
            <a href="/sites">{tr('common.cancel')}</a>
          </Button>
          <Button disabled={busy || isPending}>
            {busy || isPending ? (
              <LoadingStatus>{tr('common.loading')}</LoadingStatus>
            ) : (
              tr('sites.addSite')
            )}
          </Button>
        </div>
      </form>
      {importing && data && (
        <ImportSites
          mode="create"
          data={data}
          timezone={zone}
          close={() => setImporting(false)}
        />
      )}
    </main>
  )
}
