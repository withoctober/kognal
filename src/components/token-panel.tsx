import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useEffect, useState } from 'react'
import { Check, CheckCircle2, Copy, Trash2, X } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { HelpTip } from './common'
import { changeAccountToken, changeIntegration, getAccountTokens } from '../api/integrations'
import type { TokenScope } from '../server/tokens.server'
import { Button } from './ui/button'
import { confirmAction } from './ui/confirm'
import { Input } from './ui/input'
import { Tip } from './ui/tooltip'

function CreatedToken({ token, onClose }: { token: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copied = copyState === 'copied'
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopyState('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 dark:border-emerald-900 dark:bg-emerald-950/20">
      <div className="flex items-center justify-between gap-2">
        <p role="status" className="flex items-center gap-2 font-semibold">
          <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
          {t('settings.tokenCreated')}
        </p>
        <Tip label={t('common.close')}>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('common.close')}
            className="-mr-1 text-muted-foreground"
            onClick={onClose}
          >
            <X />
          </Button>
        </Tip>
      </div>
      <div className="flex items-center gap-1 rounded-md border bg-background p-1 focus-within:border-ring">
        <input
          readOnly
          aria-label={t('settings.tokenValue')}
          value={token}
          onClick={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 truncate bg-transparent px-2 font-mono text-[13px] outline-none"
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-w-22"
          aria-live="polite"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(token)
              setCopyState('copied')
            } catch {
              setCopyState('failed')
            }
          }}
        >
          {copied ? <Check className="text-emerald-600 dark:text-emerald-400" /> : <Copy />}
          {copied ? t('common.copied') : t('common.copy')}
        </Button>
      </div>
      {copyState === 'failed' && (
        <p role="alert" className="text-xs text-destructive">
          {t('settings.tokenCopyFailed')}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t('settings.saveTheTokenNowItWill')}
      </p>
    </div>
  )
}

export function TokenPanel({
  tokens,
  siteId,
  refetch,
}: {
  tokens: {
    id: string
    name: string
    scope?: TokenScope
    expires: Date | null
    used: Date | null
  }[]
  siteId?: string
  refetch: () => Promise<unknown>
}) {
  const { t: tr, i18n } = useTranslation()
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  async function run(
    action:
      | Parameters<typeof changeAccountToken>[0]['data']
      | {
          kind: 'issue'
          name: string
          scope: 'site' | 'annotations'
          expires?: string
        },
  ) {
    setMessage('')
    setBusy(true)
    try {
      const result = siteId
        ? await changeIntegration({
            data: {
              siteId,
              action: action as
                | {
                    kind: 'issue'
                    name: string
                    scope: 'site' | 'annotations'
                    expires?: string
                  }
                | { kind: 'revoke'; id: string },
            },
          })
        : await changeAccountToken({
            data: action as Parameters<typeof changeAccountToken>[0]['data'],
          })
      setSecret(result.token ?? '')
      await refetch()
      return true
    } catch {
      setMessage('settings.checkTheConfigurationAndTryAgain')
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {message && <p role="alert">{tr(message)}</p>}
      <form
        className={secret ? 'hidden' : 'flex flex-wrap items-end gap-3'}
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          const fields = new FormData(form)
          const date = String(fields.get('expires'))
          const expires = date ? new Date(date).toISOString() : undefined
          if (expires && Date.parse(expires) <= Date.now()) {
            setMessage('settings.chooseAFutureExpirationTime')
            return
          }
          if (
            await run(
              siteId
                ? {
                    kind: 'issue',
                    scope:
                      fields.get('scope') === 'annotations'
                        ? 'annotations'
                        : 'site',
                    name: String(fields.get('name')),
                    expires,
                  }
                : {
                    kind: 'issue',
                    scope: fields.get('scope') === 'manage' ? 'manage' : 'read',
                    name: String(fields.get('name')),
                    expires,
                  },
            )
          )
            form.reset()
        }}
      >
        <label className="grid min-w-36 flex-1 gap-2 text-xs">
          {tr('settings.tokenName')}
          <Input
            className="min-w-36"
            name="name"
            required
            maxLength={64}
            placeholder={tr('settings.eGKognalSkill')}
          />
        </label>
        <label className="grid max-w-full gap-2 text-xs">
          {tr('settings.expiresLocalTimeOptional')}
          <Input name="expires" type="datetime-local" />
        </label>
        <label className="grid gap-2 text-xs">
          {tr('settings.tokenAccess')}
          <select
            name="scope"
            className="h-9 rounded-md border bg-background px-3 text-sm"
          >
            {siteId ? (
              <>
                <option value="site">{tr('settings.tokenRead')}</option>
                <option value="annotations">
                  {tr('settings.tokenAnnotations')}
                </option>
              </>
            ) : (
              <>
                <option value="read">{tr('settings.tokenRead')}</option>
                <option value="manage">{tr('settings.tokenManage')}</option>
              </>
            )}
          </select>
        </label>
        <Button disabled={busy}>
          {tr(siteId ? 'settings.createReadOnlyToken' : 'settings.createToken')}
        </Button>
      </form>
      {secret && (
        <CreatedToken token={secret} onClose={() => setSecret('')} />
      )}
      {tokens.map((t) => (
        <div
          key={t.id}
          className="flex items-center justify-between gap-2 border-t pt-3"
        >
          <div className="min-w-0 space-y-1 break-all">
            <p className="font-medium">
              {t.name}{' '}
              {t.scope && (
                <span className="ml-2 rounded bg-muted px-2 py-1 text-xs">
                  {tr(
                    t.scope === 'manage'
                      ? 'settings.tokenManage'
                      : t.scope === 'annotations'
                        ? 'settings.tokenAnnotations'
                        : 'settings.tokenRead',
                  )}
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {t.expires
                ? (t.expires.getTime() < Date.now()
                    ? tr('settings.expired')
                    : tr('settings.expires')) +
                  t.expires.toLocaleString(i18n.language)
                : tr('settings.neverExpires')}{' '}
              ·{' '}
              {t.used
                ? tr('settings.lastUsed') + t.used.toLocaleString(i18n.language)
                : tr('settings.neverUsed')}
            </p>
          </div>
          <Tip label={tr('settings.revoke')}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-destructive"
              aria-label={`${tr('settings.revoke')} ${t.name}`}
              disabled={busy}
              onClick={async () => {
                if (
                  await confirmAction({
                    title: tr('settings.revokeApiToken'),
                    description: tr(
                      'settings.thisTokenWillStopWorkingImmediately',
                    ),
                    confirmText: tr('settings.revoke'),
                  })
                )
                  void run({ kind: 'revoke', id: t.id })
              }}
            >
              <Trash2 className="size-4" />
            </Button>
          </Tip>
        </div>
      ))}
    </>
  )
}

export function AccountTokens() {
  const { t: tr } = useTranslation()
  const { data, isError, refetch } = useQuery({
    queryKey: ['accountTokens'],
    queryFn: () => getAccountTokens(),
  })
  return (
    <section className="panel space-y-5 p-6 text-sm">
      <div className="flex items-center gap-1.5">
        <h2 className="text-base font-semibold">{tr('settings.accountTokens')}</h2>
        <HelpTip label={tr('settings.accountTokens')}>
          {tr('settings.accountTokenHelp')}
        </HelpTip>
      </div>
      {data ? (
        <TokenPanel tokens={data} refetch={refetch} />
      ) : isError ? (
        <Button onClick={() => refetch()}>
          {tr('common.couldntLoadRetry')}
        </Button>
      ) : (
        <LoadingStatus className="flex justify-center">{tr('settings.checkingIntegrations')}</LoadingStatus>
      )}
    </section>
  )
}
