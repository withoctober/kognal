import { useTranslation } from 'react-i18next'
import { useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ExternalLink, X } from 'lucide-react'
import { updateSiteOptions } from '../api/sites'
import { useSiteOptions } from './install'
import { Button } from './ui/button'
import { toast } from './ui/toast'
import { Input } from './ui/input'
import { Tip } from './ui/tooltip'
import { LoadingStatus } from './loading'
import { HelpTip, Picker, type Site } from './common'
import type { Options } from '../lib/collection'

const sections = ['general', 'replay', 'exclusions', 'alerts'] as const
type SettingsSection = (typeof sections)[number]

export function CollectionSettings({
  site,
  section,
}: {
  site: Site
  section?: SettingsSection
}) {
  const { t: tr } = useTranslation()
  const config = useSiteOptions(site.id)
  const initial = config.data
  if (!initial && !section) return null
  if (!initial)
    return config.isError ? (
      <div className="panel p-6" role="alert">
        {tr('settings.couldntLoadSiteSettings')}
      </div>
    ) : (
      <div className="panel grid place-items-center py-12">
        <LoadingStatus>{tr('settings.loadingTrackingSettings')}</LoadingStatus>
      </div>
    )
  // Keep the drafts mounted, including uncontrolled text fields.
  return sections.map((key) => (
    <div key={key} hidden={section !== key}>
      <Form
        key={site.id}
        site={site}
        initial={initial}
        section={key}
        visible={section === key}
      />
    </div>
  ))
}
function Form({
  site,
  initial,
  section,
  visible,
}: {
  site: Site
  initial: Options
  section: SettingsSection
  visible: boolean
}) {
  const { t: tr } = useTranslation()
  const client = useQueryClient()
  const [o, set] = useState(initial)
  const showGeneral = section === 'general'
  const showExclusions = section === 'exclusions'
  const showAlerts = section === 'alerts'
  const showReplay = section === 'replay'
  // Untouched fields follow the latest server state, including the install switch.
  const [replayEdits, editReplay] = useState<Partial<Options['replay']>>({})
  const replay = { ...initial.replay, ...replayEdits }
  const [ips, setIps] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, notify] = useState('')
  const [selectedHost, setHost] = useState(site.host)
  const host = initial.site.hosts.includes(selectedHost)
    ? selectedHost
    : site.host
  const link =
    (host === 'localhost' || host === '127.0.0.1' ? 'http://' : 'https://') +
    host +
    '/#kognal-'
  const split = (s: string) =>
    s
      .split(/[,，\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)
  function tipIcon(label: string, content: ReactNode) {
    return visible ? <HelpTip label={label}>{content}</HelpTip> : null
  }
  function list(
    key:
      | 'hosts'
      | 'keys'
      | 'blockedKeys'
      | 'queryKeys'
      | 'sources'
      | 'excludedReferrers'
      | 'paths',
    title: string,
    hint: string,
    tip?: ReactNode,
  ) {
    return (
      <label className="grid min-w-0 gap-1.5">
        <span className="flex items-center gap-1.5">
          {title}
          {tip && tipIcon(title, tip)}
        </span>
        <Input
          name={key}
          defaultValue={(key === 'keys' || key === 'blockedKeys' || key === 'queryKeys'
            ? o.analytics[key]
            : o.site[key]
          ).join(', ')}
          placeholder={hint}
        />
      </label>
    )
  }
  function toggle(
    key:
      | 'retention'
      | 'first'
      | 'form'
      | 'outbound'
      | 'download'
      | 'bots'
      | 'anomalies'
      | 'suspicious',
    title: string,
    tip?: ReactNode,
  ) {
    const isAlert = key === 'bots' || key === 'suspicious' || key === 'anomalies'
    return (
      <div className="flex items-center gap-1.5">
        <label className="flex items-center gap-2 font-normal">
          <input
            className="size-4 accent-primary"
            type="checkbox"
            checked={isAlert ? o.alerts[key] : o.analytics[key]}
            onChange={(e) => {
              const group = isAlert ? 'alerts' : 'analytics'
              set({ ...o, [group]: { ...o[group], [key]: e.target.checked } })
            }}
          />
          {title}
        </label>
        {tip && tipIcon(title, tip)}
      </div>
    )
  }
  function number(
    key: 'minimum' | 'cooldown' | 'suspiciousPct' | 'botCount',
    title: string,
  ) {
    return (
      <label className="grid gap-1">
        {title}
        <Input
          type="number"
          required
          min={key === 'cooldown' ? 0 : 1}
          max={
            key === 'suspiciousPct'
              ? 100
              : key === 'cooldown'
                ? 10080
                : undefined
          }
          value={o.alerts[key]}
          onChange={(e) =>
            set({
              ...o,
              alerts: { ...o.alerts, [key]: Number(e.target.value) },
            })
          }
        />
      </label>
    )
  }
  function changes(form: FormData) {
    const values = (key: string) => split(String(form.get(key) ?? ''))
    switch (section) {
      case 'general':
        return {
          section,
          site: { hosts: values('hosts').map((h) => h.toLowerCase()) },
          analytics: {
            ...o.analytics,
            keys: values('keys'),
            blockedKeys: values('blockedKeys'),
            queryKeys: values('queryKeys'),
          },
        }
      case 'exclusions':
        return {
          section,
          site: {
            paths: values('paths'),
            sources: values('sources'),
            excludedReferrers: values('excludedReferrers').map((h) =>
              h.toLowerCase(),
            ),
            ipHashes: o.site.ipHashes,
          },
          ips: split(ips),
        }
      case 'alerts':
        return { section, alerts: o.alerts }
      case 'replay':
        return { section, replay: replayEdits }
    }
  }
  return (
    <form
      id={showGeneral ? 'collection' : undefined}
      className="panel divide-y"
      onChange={() => notify('')}
      onSubmit={async (e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        try {
          if (showReplay && replay.blockSelector)
            document.querySelector(replay.blockSelector)
        } catch {
          toast.error(tr('settings.invalidMaskingSelector'))
          return notify('settings.invalidMaskingSelector')
        }
        setBusy(true)
        try {
          const saved = await updateSiteOptions({
            data: { siteId: site.id, changes: changes(form) },
          })
          if (typeof saved === 'string') {
            toast.error(tr('errors.'+saved))
            return notify('errors.'+saved)
          }
          set(saved)
          setIps('')
          notify('settings.settingsSaved')
          toast.success(tr('settings.settingsSaved'))
          await Promise.all(
            [
              ['options', site.id],
              ['report', site.id],
              ['cloudflare', site.id],
              ['replays', site.id],
              ['signals', site.id],
              ['sites'],
            ].map((queryKey) => client.invalidateQueries({ queryKey })),
          )
          if (showReplay) editReplay({})
        } catch {
          toast.error(tr('settings.saveError'))
          notify('settings.saveError')
        } finally {
          setBusy(false)
        }
      }}
    >
      {showGeneral && (
      <section className="space-y-4 p-5">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold">{tr('settings.domainAndTracking')}</h2>
          {tipIcon(
            tr('settings.domainAndTracking'),
            <>
              {tr('settings.primaryDomain')} {site.host}{' '}
              {tr('settings.separateValuesWithCommasChangesApply')}
            </>,
          )}
        </div>
        {list('hosts', tr('settings.additionalSubdomains'), 'docs.' + site.host)}
        {list(
          'queryKeys',
          tr('settings.queryParametersToKeepInReferrers'),
          tr('settings.leaveBlankToKeepOnlyThe'),
        )}
        <div className="flex flex-wrap gap-4">
          {toggle('first', tr('settings.trackFirstSourceInFirstParty'))}
          {toggle(
            'retention',
            tr('settings.estimateUniqueVisitorsAndRetentionAcross'),
            tr('settings.fingerprintHint'),
          )}
        </div>
        <div className="grid gap-2">
          <div className="flex items-center gap-1.5">
            {tr('settings.propertyMode')}
            {tipIcon(tr('settings.propertyMode'), tr('settings.propertiesHint'))}
          </div>
          <Picker
            label={tr('settings.propertyMode')}
            value={o.analytics.propertyMode}
            onChange={(value) => {
              const propertyMode = value as Options['analytics']['propertyMode']
              set({ ...o, analytics: { ...o.analytics, propertyMode } })
              notify('')
            }}
            options={{
              auto: tr('settings.propertyAuto'),
              allowlist: tr('settings.propertyAllowlist'),
              blocklist: tr('settings.propertyBlocklist'),
            }}
          />
          <div hidden={o.analytics.propertyMode !== 'allowlist'}>
            {list('keys', tr('settings.allowedCommonAndEventProperties'), 'plan, currency, amount')}
          </div>
          <div hidden={o.analytics.propertyMode !== 'blocklist'}>
            {list('blockedKeys', tr('settings.blockedProperties'), 'email, phone, token')}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {toggle('outbound', tr('settings.outboundClicks'))}
          {toggle('download', tr('settings.fileDownloads'))}
          {toggle('form', tr('settings.formSubmissions'))}
          {tipIcon(
            tr('settings.outboundClicks'),
            tr('settings.automaticEventsHint'),
          )}
        </div>
      </section>
      )}
      {showExclusions && (
      <section className="space-y-4 p-5">
        <h2 className="font-semibold">{tr('sites.exclusions')}</h2>
        {list('sources', tr('settings.excludedSourcesEntireVisit'), 'ChatGPT, spam.example')}
        {list(
          'excludedReferrers',
          tr('settings.excludedReferrers'),
          'checkout.stripe.com, paypal.com',
          tr('settings.excludedReferrersHint'),
        )}
        {list('paths', tr('settings.excludedPathsUseATrailingFor'), '/admin*, /preview')}
        <label className="grid gap-1.5">
          <span className="flex items-center gap-1.5">
            {tr('settings.excludeIpAddress')}
            {tipIcon(
              tr('settings.excludeIpAddress'),
              tr('settings.onlyAHashIsStoredBehind'),
            )}
          </span>
          <Input
            value={ips}
            onChange={(e) => setIps(e.target.value)}
            placeholder={tr('settings.exactPublicIpv4OrIpv6Address')}
          />
        </label>
        <div className="flex flex-wrap gap-1">
          {o.site.ipHashes.map((h) => (
            <Tip key={h} label={visible ? tr('common.delete') : undefined}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`${tr('common.delete')} ${h.slice(0, 10)}`}
                onClick={() =>
                  set({
                    ...o,
                    site: {
                      ...o.site,
                      ipHashes: o.site.ipHashes.filter((v) => v !== h),
                    },
                  })
                }
              >
                {tr('settings.hash')} {h.slice(0, 10)}
                <X className="size-3.5" />
              </Button>
            </Tip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Picker
            label={tr('settings.domainToExcludeThisBrowserFrom')}
            className="w-auto min-w-44"
            value={host}
            onChange={setHost}
            options={Object.fromEntries(
              [site.host, ...initial.site.hosts].map((h) => [h, h]),
            )}
          />
          {(['ignore', 'restore'] as const).map((action) => (
            <a
              className="flex items-center gap-1 text-primary"
              key={action}
              href={link + action + '=' + site.public_key}
              target="_blank"
              rel="noreferrer"
            >
              {action === 'ignore' ? tr('settings.ignoreMyBrowser') : tr('settings.resumeTracking')}
              <ExternalLink size={13} />
            </a>
          ))}
          {tipIcon(
            tr('settings.ignoreMyBrowser'),
            tr('settings.theLinkOpensOnTheTarget'),
          )}
        </div>
      </section>
      )}
      {showAlerts && (
      <section className="space-y-4 p-5">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold">{tr('settings.trafficAlerts')}</h2>
          {tipIcon(tr('settings.trafficAlerts'), tr('settings.alertThresholdHint'))}
        </div>
        <div className="flex flex-wrap gap-5">
          {toggle('suspicious', tr('settings.suspiciousTrafficShareAlert'))}
          {toggle('bots', tr('settings.knownBotVolumeAlert'))}
        </div>
        <div className="border-t pt-4">
          {toggle(
            'anomalies',
            tr('settings.detectAnomaliesInTrafficSourcesConversions'),
            tr('settings.every15MinutesTheLastHour'),
          )}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {number('suspiciousPct', tr('settings.suspiciousShare'))}
          {number('botCount', tr('settings.botPageviews'))}
          {number('minimum', tr('settings.minimumPageviews'))}
          {number('cooldown', tr('settings.cooldownMinutes'))}
        </div>
      </section>
      )}
      {showReplay && (
      <fieldset id="replay" disabled={busy} className="space-y-4 p-5">
        <div className="flex items-center gap-1.5">
          <h2 className="font-semibold">{tr('metrics.sessionReplays')}</h2>
          {tipIcon(
            tr('metrics.sessionReplays'),
            <>
              <span className="block">{tr('settings.samplingHint')}</span>
              <span className="mt-1 block">
                {tr('settings.replayPrivacyHint')}{' '}
                <code>&lt;meta name="kognal-replay" content="off"&gt;</code>
                {tr('settings.turningOffMaskingMayExposePersonal')}
              </span>
            </>,
          )}
        </div>
        <div className="flex flex-wrap gap-4">
          {(
            [
              ['enabled', tr('settings.enableSessionReplay')],
              ['maskAllInputs', tr('settings.maskAllInputValues')],
              ['maskAllText', tr('settings.maskPageText')],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 font-normal">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                checked={replay[key]}
                onChange={(e) =>
                  editReplay({ ...replayEdits, [key]: e.target.checked })
                }
              />
              {label}
            </label>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {(
            [
              ['sampleRate', tr('settings.samplingRate'), [1, 5, 10, 25, 50, 100]],
              ['retentionDays', tr('settings.retentionInDays'), [7, 14, 30, 90]],
            ] as const
          ).map(([key, label, values]) => (
            <label className="grid gap-1.5" key={key}>
              {label}
              <Picker
                label={label}
                value={String(replay[key])}
                onChange={(v) =>
                  editReplay({ ...replayEdits, [key]: Number(v) })
                }
                options={Object.fromEntries(
                  values.map((v) => [
                    String(key === 'sampleRate' ? v / 100 : v),
                    v + (key === 'sampleRate' ? '%' : tr('settings.daysSuffix')),
                  ]),
                )}
              />
            </label>
          ))}
          <label className="grid gap-1.5">
            {tr('settings.maximumRecordingLengthMinutes')}
            <Input
              type="number"
              min="5"
              max="120"
              required
              value={replay.maxDurationMin}
              onChange={(e) =>
                editReplay({
                  ...replayEdits,
                  maxDurationMin: Number(e.target.value),
                })
              }
            />
          </label>
        </div>
        <label className="grid gap-1.5">
          {tr('settings.blockedElementSelectors')}
          <Input
            maxLength={255}
            value={replay.blockSelector}
            onChange={(e) =>
              editReplay({ ...replayEdits, blockSelector: e.target.value })
            }
          />
        </label>
        <label className="grid gap-1.5">
          {tr('settings.pathsToSkip')}
          <Input
            name="excludePaths"
            defaultValue={replay.excludePaths.join(', ')}
            onChange={(e) =>
              editReplay({ ...replayEdits, excludePaths: split(e.target.value) })
            }
            placeholder="/account/*, /payment"
          />
        </label>
      </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-3 p-5">
        <Button disabled={busy}>{tr('settings.saveSettings')}</Button>
        <span role="status" className="text-xs text-muted-foreground">
          {tr(message)}
        </span>
      </div>
    </form>
  )
}
