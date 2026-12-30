import {
  createFileRoute,
  useHydrated,
  useLocation,
  useRouter,
} from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { LoadingStatus } from '../components/loading'
import {
  KeyRound,
  Plug,
  LockKeyhole,
  SlidersHorizontal,
  Settings as SettingsIcon,
  Trash2,
  Eye,
  EyeOff,
} from 'lucide-react'
import {
  saveName,
  updateCredentials,
  logoutOthers,
  saveHome,
  saveDefaults,
  getGlobalIPs,
  changeGlobalIP,
} from '../api/settings'
import { Picker, useTheme } from '../components/common'
import { useLanguage } from '../components/language'
import { AccountTokens } from '../components/token-panel'
import { IntegrationAccounts } from '../components/integration-accounts'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { confirmAction } from '../components/ui/confirm'
import { toast } from '../components/ui/toast'
import { SettingsLayout } from '../components/settings-layout'
import { defaultsSchema } from '../lib/settings'
import { comparisons, periods } from '../model'

export const Route = createFileRoute('/settings')({ component: Settings })

const tabs = [
  ['appearance', 'settings.preferences', SettingsIcon],
  ['account', 'settings.security', LockKeyhole],
  ['global', 'settings.general', SlidersHorizontal],
  ['integrations', 'sites.integrations', Plug],
  ['tokens', 'settings.apiTokens', KeyRound],
] as const

function Settings() {
  const { user } = Route.useRouteContext()
  const { t } = useTranslation()
  const hash = useLocation({ select: (location) => location.hash })
  const tab =
    useHydrated() && tabs.some(([key]) => key === hash) ? hash : 'appearance'
  const navigate = Route.useNavigate()
  const selectTab = (hash: string) =>
    void navigate({ hash, hashScrollIntoView: false, resetScroll: false })
  return (
    <SettingsLayout
      pageTitle={t('settings.title')}
      heading={t('settings.account')}
      detail={user!.email}
      tabs={tabs}
      value={tab}
      onChange={selectTab}
    >
      {tab === 'appearance' && <Preferences />}
      {tab === 'account' && <Security />}
      {tab === 'global' && <Global />}
      {tab === 'integrations' && <IntegrationAccounts timezone={user!.defaults.timezone} />}
      {tab === 'tokens' && <AccountTokens />}
    </SettingsLayout>
  )
}

function SettingsForm({
  title,
  children,
  submit,
  button,
  confirm,
  resetOnSuccess,
}: {
  title: string
  children: ReactNode
  submit: (fields: FormData) => Promise<string | null | void>
  button?: string
  confirm?: string
  resetOnSuccess?: boolean
}) {
  const { t } = useTranslation()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <form
      className="panel space-y-4 p-5 sm:p-6"
      onSubmit={async (event) => {
        event.preventDefault()
        const form = event.currentTarget
        if (confirm && !(await confirmAction(confirm))) return
        const fields = new FormData(form)
        setBusy(true)
        setError('')
        try {
          const message = await submit(fields)
          if (message) {
            setError(message)
            return
          }
          await router.invalidate()
          if (resetOnSuccess) form.reset()
          toast.success(t('settings.settingsSaved'))
        } catch {
          setError('common.couldntSavePleaseTryAgain')
        } finally {
          setBusy(false)
        }
      }}
    >
      <h2 className="text-base font-semibold">{title}</h2>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {children}
      </fieldset>
      <div className="flex flex-wrap items-center justify-end gap-3">
        {error && (
          <p className="mr-auto" role="alert">
            {t(error)}
          </p>
        )}
        <Button disabled={busy} variant={confirm ? 'outline' : 'default'}>
          {button ?? t('settings.saveSettings')}
        </Button>
      </div>
    </form>
  )
}

function Password({ name, label }: { name: string; label: string }) {
  const { t } = useTranslation()
  const [show, setShow] = useState(false)
  const current = name === 'currentPassword'
  return (
    <label className="grid gap-2">
      {label}
      <span className="relative">
        <Input
          className="pr-10"
          name={name}
          type={show ? 'text' : 'password'}
          required
          maxLength={512}
          minLength={current ? 1 : 12}
          autoComplete={current ? 'current-password' : 'new-password'}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-3 text-muted-foreground"
          aria-label={t(show ? 'auth.hidePassword' : 'auth.showPassword')}
          onClick={() => setShow(!show)}
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </span>
    </label>
  )
}

function Security() {
  const { t } = useTranslation()
  const { user } = Route.useRouteContext()
  const { email } = user!
  return (
    <>
      <SettingsForm
        resetOnSuccess
        title={t('settings.loginEmail')}
        button={t('settings.updateEmail')}
        submit={(fields) =>
          updateCredentials({
            data: {
              currentPassword: String(fields.get('currentPassword')),
              change: { email: String(fields.get('email')) },
            },
          })
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2">
            {t('auth.email')}
            <Input
              type="email"
              name="email"
              required
              maxLength={254}
              defaultValue={email}
              autoComplete="username"
            />
          </label>
          <Password
            name="currentPassword"
            label={t('settings.currentPassword')}
          />
        </div>
      </SettingsForm>
      <SettingsForm
        resetOnSuccess
        title={t('settings.changePassword')}
        button={t('settings.changePassword')}
        submit={async (fields) => {
          const password = String(fields.get('password'))
          if (password !== fields.get('repeat')) return 'settings.mismatch'
          return updateCredentials({
            data: {
              currentPassword: String(fields.get('currentPassword')),
              change: { password },
            },
          })
        }}
      >
        <p className="text-muted-foreground">{t('settings.passwordHint')}</p>
        <input type="hidden" autoComplete="username" value={email} />
        <Password
          name="currentPassword"
          label={t('settings.currentPassword')}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Password name="password" label={t('settings.newPassword')} />
          <Password name="repeat" label={t('settings.repeatPassword')} />
        </div>
      </SettingsForm>
      <SettingsForm
        title={t('settings.sessions')}
        button={t('settings.logoutOthers')}
        confirm={t('settings.logoutConfirm')}
        submit={() => logoutOthers()}
      >
        <p className="text-muted-foreground">{t('settings.logoutHint')}</p>
      </SettingsForm>
    </>
  )
}

function Preferences() {
  const { t } = useTranslation()
  const { user } = Route.useRouteContext()
  const { sites, home, email, display_name } = user!
  const theme = useTheme()
  const locale = useLanguage()
  const [destination, setDestination] = useState(
    home === 'all' || sites.some((s) => s.id === home) ? home : 'last',
  )
  return (
    <>
      <SettingsForm
        title={t('settings.profile')}
        submit={(fields) => saveName({ data: String(fields.get('name')) })}
      >
        <div className="flex items-end gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-indigo-100 text-lg font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200">
            {Array.from(display_name || email)[0]?.toUpperCase()}
          </span>
          <label className="grid flex-1 gap-2">
            {t('settings.name')}
            <Input
              key={display_name}
              name="name"
              defaultValue={display_name}
              placeholder={email}
              maxLength={60}
              autoComplete="nickname"
            />
          </label>
        </div>
      </SettingsForm>
      <section className="panel space-y-4 p-5 sm:p-6">
        <h2 className="text-base font-semibold">{t('settings.appearance')}</h2>
        <p className="text-muted-foreground">{t('settings.localHint')}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-2">
            {t('common.language')}
            <Picker
              label={t('common.language')}
              options={{ en: 'English', 'zh-CN': '简体中文' }}
              value={locale.language}
              onChange={locale.change}
            />
          </label>
          <label className="grid gap-2">
            {t('settings.theme')}
            <Picker
              label={t('settings.theme')}
              options={{
                system: t('common.system'),
                light: t('common.light'),
                dark: t('common.dark'),
              }}
              value={theme.mode}
              onChange={(v) => theme.change(v as typeof theme.mode)}
            />
          </label>
        </div>
      </section>
      <SettingsForm
        title={t('settings.home')}
        submit={() => saveHome({ data: destination })}
      >
        <Picker
          label={t('settings.home')}
          value={destination}
          onChange={setDestination}
          options={{
            last: t('settings.lastSite'),
            all: t('sites.allSites'),
            ...Object.fromEntries(sites.map((s) => [s.id, s.host])),
          }}
        />
      </SettingsForm>
    </>
  )
}

function Global() {
  const { t } = useTranslation()
  const { user } = Route.useRouteContext()
  const [values, setValues] = useState(user!.defaults)
  return (
    <>
      <SettingsForm
        title={t('settings.global')}
        submit={() => saveDefaults({ data: values })}
      >
        <label className="grid gap-2">
          {t('settings.timezone')}
          <Picker
            label={t('settings.timezone')}
            value={values.timezone}
            onChange={(timezone) => setValues({ ...values, timezone })}
            options={{
              [values.timezone]: values.timezone,
              browser: t('settings.browserZone'),
              UTC: 'UTC',
              ...Object.fromEntries(
                Intl.supportedValuesOf('timeZone').map((zone) => [zone, zone]),
              ),
            }}
          />
        </label>
        <div className="grid gap-4 border-t pt-4 sm:grid-cols-2">
          <label className="grid gap-2">
            {t('settings.period')}
            <Picker
              label={t('settings.period')}
              value={values.period}
              onChange={(v) =>
                setValues({ ...values, period: v as typeof values.period })
              }
              options={Object.fromEntries(
                defaultsSchema.shape.period
                  .unwrap()
                  .options.map((p) => [p, t(periods[p])]),
              )}
            />
          </label>
          <label className="grid gap-2">
            {t('settings.compare')}
            <Picker
              label={t('settings.compare')}
              value={values.compare}
              onChange={(v) =>
                setValues({ ...values, compare: v as typeof values.compare })
              }
              options={Object.fromEntries(
                defaultsSchema.shape.compare
                  .unwrap()
                  .options.map((c) => [c, t(comparisons[c])]),
              )}
            />
          </label>
        </div>
        <label className="grid gap-2">
          {t('analytics.autoRefresh')}
          <Picker
            label={t('analytics.autoRefresh')}
            value={String(values.refresh)}
            onChange={(v) =>
              setValues({
                ...values,
                refresh: Number(v) as typeof values.refresh,
              })
            }
            options={{
              0: t('settings.off'),
              30: t('analytics.seconds', { seconds: 30 }),
              60: t('settings.oneMinute'),
              300: t('settings.fiveMinutes'),
            }}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            className="size-4 accent-primary"
            type="checkbox"
            checked={values.remember}
            onChange={(e) =>
              setValues({ ...values, remember: e.target.checked })
            }
          />
          {t('settings.remember')}
        </label>
        <p className="text-muted-foreground">{t('settings.defaultsHint')}</p>
      </SettingsForm>
      <GlobalIPs />
    </>
  )
}

function GlobalIPs() {
  const { t } = useTranslation()
  const { data, isError, refetch } = useQuery({
    queryKey: ['globalIPs'],
    queryFn: () => getGlobalIPs(),
  })
  const [busy, setBusy] = useState(false)
  const [ip, setIP] = useState('')
  const [error, setError] = useState('')
  async function change(action: { add: string } | { remove: string }) {
    if ('remove' in action && !(await confirmAction(t('settings.removeIP'))))
      return
    setBusy(true)
    setError('')
    try {
      const message = await changeGlobalIP({ data: action })
      if (message) {
        setError(message)
        return
      }
      if ('add' in action) setIP('')
      await refetch()
      toast.success(t('settings.settingsSaved'))
    } catch {
      setError('common.couldntSavePleaseTryAgain')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel space-y-4 p-5 sm:p-6">
      <h2 className="text-base font-semibold">{t('settings.globalIPs')}</h2>
      <p className="text-muted-foreground">{t('settings.globalIPHint')}</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void change({ add: ip })
        }}
      >
        <Input
          aria-label={t('settings.excludeIpAddress')}
          placeholder={t('settings.exactPublicIpv4OrIpv6Address')}
          required
          maxLength={45}
          value={ip}
          disabled={busy}
          onChange={(e) => setIP(e.target.value)}
        />
        <Button disabled={busy || !data}>{t('settings.addIP')}</Button>
      </form>
      {error && <p role="alert">{t(error)}</p>}
      {isError ? (
        <Button variant="outline" onClick={() => void refetch()}>
          {t('common.couldntLoadRetry')}
        </Button>
      ) : data ? (
        data.map((hash) => (
          <div
            key={hash}
            className="flex items-center justify-between border-t pt-3"
          >
            <span>
              {t('settings.hash')} <code>{hash.slice(0, 12)}…</code>
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t('common.delete')}
              disabled={busy}
              onClick={() => void change({ remove: hash })}
            >
              <Trash2 />
            </Button>
          </div>
        ))
      ) : (
        <LoadingStatus className="flex justify-center">{t('common.loading')}</LoadingStatus>
      )}
    </section>
  )
}
