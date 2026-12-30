import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy } from 'lucide-react'
import { getSiteOptions, updateSiteOptions } from '../api/sites'
import { sdkFeatures } from '../lib/management'
import { HelpTip, type Site } from './common'
import { LoadingStatus } from './loading'
import { Button } from './ui/button'
import { toast } from './ui/toast'

export function useSiteOptions(siteId: string) {
  return useQuery({
    queryKey: ['options', siteId],
    queryFn: ({ signal }) => getSiteOptions({ data: siteId, signal }),
    refetchOnWindowFocus: false,
  })
}

type Feature = (typeof sdkFeatures)[number]

export function Install({ site }: { site: Site }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { data, isError, refetch } = useSiteOptions(site.id)
  const [copied, setCopied] = useState(false)
  const [pending, setPending] = useState<{
    feature: Feature
    enabled: boolean
  }>()
  async function toggle(feature: Feature, enabled: boolean) {
    setCopied(false)
    setPending({ feature, enabled })
    try {
      const saved = await updateSiteOptions({
        data: {
          siteId: site.id,
          changes: { section: 'feature', feature, enabled },
        },
      })
      if (typeof saved === 'string') return toast.error(t('errors.' + saved))
      // Cancel older reads and fetch the latest settings, including concurrent edits.
      await client.invalidateQueries({ queryKey: ['options', site.id] })
      for (const key of ['signals', 'replays', 'report'])
        void client.invalidateQueries({ queryKey: [key, site.id] })
      void client.invalidateQueries({ queryKey: ['sites'] })
    } catch {
      toast.error(t('settings.saveError'))
    } finally {
      setPending(undefined)
    }
  }
  if (!data || isError)
    return (
      <div className="panel flex items-center justify-center gap-3 p-8">
        {isError ? (
          <>
            {t('settings.couldntLoadSiteSettings')}
            <Button variant="outline" onClick={() => refetch()}>
              {t('common.retry')}
            </Button>
          </>
        ) : (
          <LoadingStatus>{t('settings.loadingTrackingSettings')}</LoadingStatus>
        )}
      </div>
    )

  const labels = {
    performance: t('performance.title'),
    heatmaps: t('settings.clickAndScrollHeatmaps'),
    replay: t('metrics.sessionReplays'),
  }
  const descriptions = {
    performance: t('performance.included'),
    heatmaps: t('performance.heatmapsHint'),
    replay: t('performance.replaySampling', {
      rate: Number((data.replay.sampleRate * 100).toFixed(2)),
    }),
  }
  const enabled = (key: Feature) => {
    if (pending?.feature === key) return pending.enabled
    return key === 'replay' ? data.replay.enabled : data.analytics[key]
  }
  const full = sdkFeatures.some(enabled)
  const file = full ? 'tracker.js' : 'tracker.lite.js'
  const tag = `<script defer src="${window.location.origin}/sdk/${file}?v=4" data-site="${site.public_key}"></script>`
  return (
    <section className="panel space-y-5 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 className="font-semibold">{t('common.installTrackingScript')}</h2>
        <p className="text-sm text-muted-foreground">
          {t('performance.chooseFeatures')}
        </p>
      </div>
      <fieldset disabled={!!pending} className="grid gap-2 sm:grid-cols-3">
        {sdkFeatures.map((key) => (
          <label
            key={key}
            className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm font-medium hover:bg-muted has-checked:border-primary has-checked:bg-indigo-50 has-checked:text-primary"
          >
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              aria-label={labels[key]}
              checked={enabled(key)}
              onChange={(e) => void toggle(key, e.target.checked)}
            />
            <span>
              {labels[key]}
              <span className="mt-1 block text-xs font-normal text-muted-foreground">
                {descriptions[key]}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="space-y-2">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold" aria-live="polite">
            {full ? t('performance.full') : 'Lite'} SDK
          </span>
          <HelpTip label={t('common.installTrackingScript')}>
            <span className="block">{t('performance.configHint')}</span>
            <span className="mt-1 block">{t('settings.errorPrivacyHint')}</span>
            <span className="mt-1 block">{t('settings.samplingHint')}</span>
          </HelpTip>
          <Button
            className="ml-auto"
            size="sm"
            disabled={!!pending}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(tag)
                setCopied(true)
                setTimeout(() => setCopied(false), 2000)
              } catch {
                toast.error(t('performance.copyFailed'))
              }
            }}
          >
            {copied ? <Check /> : <Copy />}
            {t(
              pending
                ? 'common.updating'
                : copied
                  ? 'common.copied'
                  : 'common.copyCode',
            )}
          </Button>
        </div>
        {full && (
          <p className="text-xs text-muted-foreground">
            {t('performance.upgradeHint')}
          </p>
        )}
        <pre className="rounded-lg bg-muted p-4 font-mono text-sm wrap-anywhere whitespace-pre-wrap text-foreground">
          {tag}
        </pre>
        <p className="text-sm text-muted-foreground">
          {t('common.installInstructions', { host: site.host })}
        </p>
      </div>
    </section>
  )
}
