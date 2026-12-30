import type { i18n } from 'i18next'
import { labelFor } from '../lib/country.ts'

// Use the same K/M/B scale in both languages.
export const compactCountOptions = {
  locale: 'en',
  notation: 'compact',
  maximumFractionDigits: 1,
} as const
export const compactCount = new Intl.NumberFormat('en', compactCountOptions).format

// Report dates already refer to calendar days in the site's time zone.
export function formatRange(i18n: i18n, caption: string) {
  const date = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  })
  return caption
    .replace(/\d{4}-\d{2}-\d{2}/g, (day) => date.format(new Date(day)))
    .replace(' 截至 ', ' ' + i18n.t('metrics.until') + ' ')
}

export function alertText(i18n: i18n, kind: string, message: string) {
  // Historical alerts contain a sentence. New alerts store template arguments.
  if (!message.startsWith('{')) return message
  const args: Record<string, string | number | boolean> = JSON.parse(message)
  if (kind === 'anomaly:source')
    args.source = labelFor(i18n, 'source', String(args.source))
  if (kind === 'anomaly:traffic')
    args.direction = i18n.t(args.up ? 'sites.up' : 'sites.down')
  return i18n.t('alerts.' + kind.replace('anomaly:', ''), args)
}

export function siteTime(
  language: string,
  timeZone: string | undefined,
  full = false,
) {
  return new Intl.DateTimeFormat(language, {
    timeZone,
    year: full ? 'numeric' : undefined,
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: full ? '2-digit' : undefined,
    hourCycle: 'h23',
  })
}
