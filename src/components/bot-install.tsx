import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import { Download, KeyRound } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { issueBotKey } from '../api/sites'
import { HelpTip, type Site } from './common'
import { Button } from './ui/button'
import { confirmAction } from './ui/confirm'
import { toast } from './ui/toast'
import type { Report } from '../model'

export function BotInstall({ site, report }: { site: Site; report: Report }) {
  const { t: tr } = useTranslation()
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const client = useQueryClient()
  const configured = report.botConfigured || !!secret
  async function generate() {
    if (
      configured &&
      !(await confirmAction({
        title: tr('settings.regenerateTrackingKey'),
        description: tr('settings.theOldKeyWillStopWorking'),
        confirmText: tr('settings.regenerate'),
      }))
    )
      return
    setBusy(true)
    setError(false)
    try {
      setSecret(await issueBotKey({ data: site.id }))
      toast.success(tr('settings.newKeyGenerated'))
      await client.invalidateQueries({ queryKey: ['report', site.id] })
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section id="bots" className="panel space-y-4 p-6">
      <h2 className="flex items-center justify-between font-semibold">
        <span className="flex items-center gap-1.5">
          {tr('settings.aiCrawlersServerTracking')}
          <HelpTip label={tr('settings.aiCrawlersServerTracking')}>
            <span className="block">{tr('settings.middlewareInstructions')}</span>
            <span className="mt-1 block">{tr('settings.proxyInstructions')}</span>
          </HelpTip>
        </span>
        <span className="text-xs font-normal text-muted-foreground">
          {report.botConnected
            ? tr('settings.connected')
            : configured
              ? tr('settings.waitingForConnection')
              : tr('settings.notConnected')}
        </span>
      </h2>
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline">
          <a href="/sdk/bots.mjs" download>
            <Download />
            {tr('settings.downloadMiddleware')}
          </a>
        </Button>
        <Button disabled={busy} onClick={generate}>
          <KeyRound />
          {configured
            ? tr('settings.regenerateKey')
            : tr('settings.generateServerKey')}
        </Button>
      </div>
      {secret && (
        <div className="space-y-2 rounded-md bg-amber-50 p-3 text-xs">
          <p>{tr('settings.saveThisKeyNowItWill')}</p>
          <code className="block select-all break-all">{secret}</code>
          <Button size="sm" variant="outline" onClick={() => setSecret('')}>
            {tr('settings.savedHideKey')}
          </Button>
        </div>
      )}
      {error && (
        <p role="alert">{tr('settings.couldntGenerateKeyPleaseTryAgain')}</p>
      )}
      <p>{tr('settings.registerBeforeExpressRoutesAndStatic')}</p>
      <pre className="rounded-md bg-zinc-50 p-4 font-mono text-xs leading-6 break-all whitespace-pre-wrap text-indigo-800">{`import { kognalBots } from './kognal-bots.mjs'

app.use(kognalBots({
  origin: '${typeof window === 'undefined' ? '' : window.location.origin}',
  host: '${site.host}',
  key: process.env.KOGNAL_BOT_KEY,
  clientIP: req => req.ip,
}))`}</pre>
    </section>
  )
}
