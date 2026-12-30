import type { TFunction } from 'i18next'
import { z } from 'zod'
import { searchSchema } from '../model'

export const sharedSearch = searchSchema
  .pick({
    period: true,
    from: true,
    to: true,
    offset: true,
    path: true,
    host: true,
    device: true,
    browser: true,
    os: true,
    country: true,
    app_version: true,
    environment: true,
  })
  .partial()
export const replaySearch = sharedSearch.extend({
  cursor: z.number().int().nonnegative().optional().catch(undefined),
  minDuration: z.number().nonnegative().optional().catch(undefined),
})
export const playerSearch = replaySearch.extend({
  page: z.uuid().optional().catch(undefined),
  t: z.number().nonnegative().optional().catch(undefined),
})
export function clock(ms: number) {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  return [Math.floor(seconds / 60), seconds % 60]
    .map((x) => String(x).padStart(2, '0'))
    .join(':')
}

export function visitTime(tr: TFunction, started: number, timeZone: string) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'medium',
  })
  const [date, time] = format.format(started).split(' ')
  const today = format.format(Date.now()).split(' ')[0]
  const days = (Date.parse(today) - Date.parse(date)) / 86400000
  return {
    day:
      days === 0
        ? tr('common.today')
        : days === 1
          ? tr('common.yesterday')
          : date,
    time,
  }
}

export function eventLabel(tr: TFunction, name: string) {
  if (name.startsWith('前端错误 · '))
    return (
      tr('replays.javascriptError') +
      name
        .slice('前端错误 · '.length)
        .replaceAll('[隐藏]', tr('metrics.redacted'))
    )
  switch (name) {
    case 'outbound':
      return tr('replays.outboundClick')
    case 'download':
      return tr('replays.fileDownload')
    case 'form':
      return tr('replays.formSubmission')
    default:
      return name
  }
}
