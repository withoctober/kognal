import { filterLabel } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Trash2, Pencil, Copy } from 'lucide-react'
import {
  dimensionKeys,
  dimensions,
  operators,
  searchSchema,
  unpack,
  type Filters,
  type ReportOverview,
  type Segment,
} from '../model'
import { saveSegment, deleteAnalysis } from '../api/analytics'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import { HelpTip } from './common'
import { confirmAction } from './ui/confirm'
import { clearConditions } from './filters'
import type { Apply } from './rankings'

export function usePreferences(
  siteId: string,
  filters: Filters,
  enabled: boolean,
  restore: Apply,
) {
  const key = 'kognal.prefs.' + siteId
  const [remember, setRemember] = useState(enabled)
  const initial = useRef(true)
  useEffect(() => {
    if (!enabled) return
    try {
      if (initial.current) {
        initial.current = false
        if (localStorage.getItem(key + '.off')) {
          setRemember(false)
          return
        }
        const stored = localStorage.getItem(key)
        if (!location.search && stored) {
          const parsed = searchSchema.safeParse(JSON.parse(stored))
          if (parsed.success) {
            restore(parsed.data)
            return
          }
        }
      }
      if (remember && location.search) localStorage.setItem(key, JSON.stringify(filters))
    } catch {}
  }, [key, filters, remember, enabled])
  return {
    enabled,
    remember,
    toggle: () => {
      if (remember) {
        localStorage.setItem(key + '.off', '1')
        localStorage.removeItem(key)
      } else localStorage.removeItem(key + '.off')
      setRemember(!remember)
    },
    reset: () => {
      localStorage.removeItem(key)
      restore({})
    },
  }
}
const builtin: Record<string, Partial<Filters>> = {
  'behavior.organicSearch': { channel: '自然搜索' },
  'metrics.aiReferrals': { channel: 'AI 推荐' },
  'behavior.mobileDevices': { device: '手机' },
  'behavior.ads': { channel: '付费广告' },
  'analytics.social': { channel: '社交' },
  'behavior.converted': { goal: '任意目标' },
}
export function Segments({
  siteId,
  filters,
  report,
  apply,
  close,
  restoreFocus,
}: {
  siteId: string
  filters: Filters
  report?: ReportOverview
  apply: Apply
  close: () => void
  restoreFocus: () => void
}) {
  const { t: tr, i18n } = useTranslation()
  const client = useQueryClient()
  const firstSegment = useRef<HTMLButtonElement>(null)
  const [label, setLabel] = useState('')
  const [edit, setEdit] = useState<Segment>()
  const [replace, setReplace] = useState(false)
  const [copy, setCopy] = useState<Partial<Filters>>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const current = Object.fromEntries(
    dimensionKeys.filter((k) => filters[k]).map((k) => [k, filters[k]]),
  )
  const conditions = copy ?? (edit && !replace ? edit.conditions : current)
  const select = (values: Partial<Filters>) => {
    apply({ ...clearConditions, ...values })
    close()
  }
  function start(s?: Segment) {
    setEdit(s)
    setLabel(s?.label ?? '')
    setError('')
    setReplace(false)
    setCopy(undefined)
  }
  async function mutate(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
      start()
      await client.invalidateQueries({ queryKey: ['report', siteId] })
    } catch {
      setError('common.couldntSavePleaseTryAgain')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          firstSegment.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
        className="filter-sheet max-h-[88dvh] grid-cols-1 overflow-y-auto"
      >
        <div className="flex items-center gap-1.5 pr-6">
          <DialogTitle>{tr('behavior.audienceSegments')}</DialogTitle>
          <HelpTip label={tr('behavior.audienceSegments')}>
            {tr('behavior.applyingReplacesVisitFiltersAndKeeps')}
          </HelpTip>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {Object.entries(builtin).map(([name, rules], index) => (
            <div key={name} className="flex items-center rounded border">
              <button
                ref={index === 0 ? firstSegment : undefined}
                className="flex-1 py-2 text-xs hover:text-primary"
                onClick={() => select(rules)}
              >
                {tr(name)}
              </button>
              <Tip label={tr('common.copy') + ' ' + tr(name)}>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={tr('common.copy') + ' ' + tr(name)}
                  onClick={() => {
                    start()
                    setCopy(rules)
                    setLabel(tr(name) + tr('behavior.copy'))
                  }}
                >
                  <Copy />
                </Button>
              </Tip>
            </div>
          ))}
        </div>
        <div className="divide-y">
          {report?.segments.map((s) => (
            <div key={s.id} className="flex items-center gap-1 py-1">
              <button
                className="min-w-0 flex-1 truncate text-left text-primary"
                onClick={() => select(s.conditions)}
              >
                {s.label}
              </button>
              <Tip label={tr('common.edit') + ' ' + s.label}>
                <Button
                  aria-label={tr('common.edit') + ' ' + s.label}
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => start(s)}
                >
                  <Pencil />
                </Button>
              </Tip>
              <Tip label={tr('common.delete') + ' ' + s.label}>
                <Button
                  aria-label={tr('common.delete') + ' ' + s.label}
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: tr('behavior.deleteSegment'),
                        description: tr('behavior.deleteSegmentPrompt',{name:s.label}),
                        confirmText: tr('common.delete'),
                      })
                    )
                      void mutate(() =>
                        deleteAnalysis({
                          data: { siteId, id: s.id, kind: 'segments' },
                        }),
                      )
                  }}
                >
                  <Trash2 />
                </Button>
              </Tip>
            </div>
          ))}
        </div>
        <form
          className="grid gap-3 border-t pt-4"
          onSubmit={(e) => {
            e.preventDefault()
            void mutate(() =>
              saveSegment({
                data: { siteId, label, conditions, id: edit?.id },
              }),
            )
          }}
        >
          <strong>
            {edit ? tr('behavior.editSegment') : copy ? tr('behavior.savePresetAsANewSegment') : tr('behavior.saveCurrentFilters')}
          </strong>
          {edit && (
            <label className="flex gap-2">
              <input
                type="checkbox"
                checked={replace}
                onChange={(e) => setReplace(e.target.checked)}
              />
              {tr('behavior.updateWithCurrentFilters')}
            </label>
          )}
          <p className="break-all text-xs text-muted-foreground">
            {dimensionKeys
              .filter((k) => conditions[k])
              .map(
                (k) =>
                  tr(dimensions[k]) +
                  ' ' +
                  tr(operators[unpack(conditions[k]!).op]) +
                  ' ' +
                  unpack(conditions[k]!)
                    .values.map((value) =>
                      filterLabel(i18n, k, value, report?.goals),
                    )
                    .join(' / '),
              )
              .join(tr('common.listSeparator')) || tr('behavior.addFiltersFirst')}
          </p>
          <Input
            aria-label={tr('behavior.segmentName')}
            placeholder={tr('behavior.segmentName')}
            required
            maxLength={64}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
          {error && <p role="alert">{tr(error)}</p>}
          <div className="flex gap-2">
            <Button
              disabled={
                busy || !Object.keys(conditions).length || !label.trim()
              }
            >
              {tr('behavior.saveSegment')}
            </Button>
            {(edit || copy) && (
              <Button type="button" variant="ghost" onClick={() => start()}>
                {tr('behavior.cancelEditing')}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
