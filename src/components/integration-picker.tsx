import { useEffect } from 'react'
import { toast } from './ui/toast'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import cloudflare from '~icons/logos/cloudflare-icon'
import adsense from '~icons/logos/google-adsense'
import google from '~icons/logos/google-icon'
import { getAccounts } from '../api/integration-accounts'
import {
  importProviders,
  type Bindings,
  type Candidate,
  type Choice,
  type Provider,
} from '../lib/integration-accounts'

export type Library = Awaited<ReturnType<typeof getAccounts>>
export function useAccounts() {
  return useQuery({
    queryKey: ['integration-accounts'],
    queryFn: () => getAccounts(),
  })
}

export const providerName = {
  cloudflare: 'Cloudflare',
  google: 'Google Search Console',
  adsense: 'Google AdSense',
}

export function useGoogleCallback(host?: string) {
  const { t } = useTranslation()
  useEffect(() => {
    const url = new URL(window.location.href)
    const provider =
      !host && url.searchParams.has('adsense') ? 'adsense' : 'google'
    const status = url.searchParams.get(provider)
    if (!status) return
    url.searchParams.delete(provider)
    window.history.replaceState(window.history.state, '', url)

    const label = providerName[provider] + ' · '
    switch (status) {
      case 'connected':
        toast.success(label + t('settings.connected'))
        break
      case 'canceled':
        toast(label + t('settings.googleAccountCanceled'))
        break
      case 'empty':
        toast.error(
          label +
            (host
              ? t('settings.noMatchingProperty', { host })
              : t(
                  provider === 'adsense'
                    ? 'settings.noAdSites'
                    : 'settings.noGoogleResources',
                )),
        )
        break
      case 'duplicate':
        toast.error(label + t('settings.googleAccountDuplicate'))
        break
      case 'missing':
        toast.error(label + t('settings.googleAccountMissing'))
        break
      case 'save_failed':
        toast.error(label + t('settings.googleAccountSaveFailed'))
        break
      case 'failed':
        toast.error(label + t('settings.googleAccountFailed'))
        break
    }
  }, [host, t])
}

export function ProviderIcon({ provider }: { provider: Provider }) {
  return (
    <img
      alt=""
      src={
        'data:image/svg+xml,' +
        encodeURIComponent({ google, cloudflare, adsense }[provider])
      }
      className="h-5 w-6 shrink-0 object-contain"
    />
  )
}

export function ResourceSelect({
  provider,
  options,
  value,
  onChange,
}: {
  provider: Provider
  options: Candidate[]
  value?: Choice
  onChange: (choice?: Choice) => void
}) {
  const { t } = useTranslation()
  const selected = options.find(
    (c) => c.accountId === value?.accountId && c.resource === value.resource,
  )
  const ambiguous = options.filter((c) => c.automatic).length > 1
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <select
        className="h-9 w-full min-w-0 truncate rounded-md border bg-background px-2 text-sm"
        aria-label={providerName[provider]}
        value={selected ? options.indexOf(selected) : ''}
        onChange={(e) => {
          const item = options[Number(e.target.value)]
          onChange(
            e.target.value
              ? { accountId: item.accountId, resource: item.resource }
              : undefined,
          )
        }}
      >
        <option value="">
          {t(ambiguous ? 'settings.chooseOrSkip' : 'settings.skipBinding')}
        </option>
        {options.map((item, i) => (
          <option key={i} value={i}>
            {item.name} ·{' '}
            {provider === 'google'
              ? item.resource
              : provider === 'adsense'
                ? item.host + ' · ' + item.resource.split('/')[1]
                : item.host}
          </option>
        ))}
      </select>
      {provider === 'google' && selected && !selected.automatic && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {t(
            selected.resource.startsWith('sc-domain:')
              ? 'settings.parentProperty'
              : 'settings.pathProperty',
          )}
        </p>
      )}
    </div>
  )
}

export function BindingFields({
  matches,
  value,
  onChange,
}: {
  matches: Record<Provider, Candidate[]>
  value: Bindings
  onChange: (bindings: Bindings) => void
}) {
  return (
    <>
      {importProviders.map(
        (provider) =>
          matches[provider].length > 0 && (
            <div key={provider} className="flex min-w-0 items-start gap-2">
              <span className="pt-2">
                <ProviderIcon provider={provider} />
              </span>
              <ResourceSelect
                provider={provider}
                options={matches[provider]}
                value={value[provider]}
                onChange={(choice) => {
                  const next = { ...value }
                  if (choice) next[provider] = choice
                  else delete next[provider]
                  onChange(next)
                }}
              />
            </div>
          ),
      )}
    </>
  )
}
