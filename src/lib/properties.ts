import type { Options, Props } from './collection'

export const propertyName = /^[a-zA-Z][\w.-]{0,63}$/

type PropertyRules = Pick<
  Options['analytics'],
  'propertyMode' | 'keys' | 'blockedKeys'
>

const automaticKeys: Record<string, string[]> = {
  outbound: ['domain', 'path'],
  download: ['domain', 'path', 'extension'],
  form: ['form_id'],
}

export const propertyDropReasons = [
  'invalid_key',
  'not_in_allowlist',
  'in_blocklist',
  'automatic_key_disallowed',
  'value_too_long',
  'invalid_value_type',
] as const
export type PropertyDropReason = (typeof propertyDropReasons)[number]

export type PropertyDrop = {
  key: string
  reason: PropertyDropReason
}

export function inspectProps(
  props: Record<string, unknown>,
  rules: PropertyRules,
  automaticEvent?: string,
): { props: Props; dropped: PropertyDrop[] } {
  const result: Props = {}
  const dropped: PropertyDrop[] = []
  for (const [key, value] of Object.entries(props)) {
    const safeKey = key.slice(0, 64)
    if (!propertyName.test(key)) {
      dropped.push({ key: safeKey, reason: 'invalid_key' })
      continue
    }
    if (automaticEvent) {
      if (!automaticKeys[automaticEvent]?.includes(key)) {
        dropped.push({ key: safeKey, reason: 'automatic_key_disallowed' })
        continue
      }
    } else {
      if (rules.propertyMode === 'allowlist' && !rules.keys.includes(key)) {
        dropped.push({ key: safeKey, reason: 'not_in_allowlist' })
        continue
      }
      if (
        rules.propertyMode === 'blocklist' &&
        rules.blockedKeys.includes(key)
      ) {
        dropped.push({ key: safeKey, reason: 'in_blocklist' })
        continue
      }
    }
    if (
      typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value)) ||
      (typeof value === 'string' && value.length <= 512)
    ) {
      result[key] = value
    } else if (typeof value === 'string') {
      dropped.push({ key: safeKey, reason: 'value_too_long' })
    } else {
      dropped.push({ key: safeKey, reason: 'invalid_value_type' })
    }
  }
  if (automaticEvent && typeof result.path === 'string')
    result.path = result.path.split(/[?#]/)[0]
  return { props: result, dropped }
}

export function safeProps(
  props: Record<string, unknown>,
  rules: PropertyRules,
  automaticEvent?: string,
): Props {
  return inspectProps(props, rules, automaticEvent).props
}
