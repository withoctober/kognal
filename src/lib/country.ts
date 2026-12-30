import type { i18n } from 'i18next'
import codes from 'i18n-iso-countries/codes.json' with { type: 'json' }
import type { GoalRule, Row } from '../model'

const names = {
  en: new Intl.DisplayNames('en', { type: 'region' }),
  'zh-CN': new Intl.DisplayNames('zh-CN', { type: 'region' }),
}
export function countryName(i18n: i18n, code: string) {
  const regions = names[i18n.language === 'zh-CN' ? 'zh-CN' : 'en']
  return code === 'ZZ' || !/^[A-Z]{2}$/.test(code)
    ? i18n.t('common.unknown')
    : (regions.of(code) ?? code)
}

// These values also occur in saved filters and ClickHouse. Translate only
// system values in the appropriate dimension, never arbitrary visitor data.
const channel = {
  自然搜索: 'behavior.organicSearch',
  'AI 推荐': 'metrics.aiReferrals',
  付费搜索: 'analytics.paidSearch',
  付费社交: 'analytics.paidSocial',
  展示广告: 'analytics.displayAds',
  付费广告: 'analytics.paidAds',
  邮件: 'metrics.emailChannel',
  社交: 'analytics.social',
  引荐: 'metrics.referral',
  直接或未知: 'analytics.directOrUnknown',
  未知: 'common.unknown',
}
const source = {
  直接或未知: 'analytics.directOrUnknown',
  未知: 'common.unknown',
}
const empty = { 未知: 'common.unknown', 无: 'metrics.none' }
// These dimensions also accept user data, including literal "None" or "Unknown".
const placeholders: Record<string, Record<string, string>> = {
  source,
  first_source: source,
  first_medium: empty,
  first_campaign: empty,
  browser: { 未知: 'common.unknown' },
  os: { 未知: 'common.unknown' },
}
const fixed: Record<string, Record<string, string>> = {
  channel,
  first_channel: channel,
  device: {
    手机: 'analytics.mobile',
    平板: 'heatmaps.tablet',
    桌面端: 'heatmaps.desktop',
    其他: 'heatmaps.other',
    未知: 'common.unknown',
  },
  login_status: {
    已登录: 'metrics.signedIn',
    匿名: 'analytics.anonymous',
    未知: 'common.unknown',
  },
  visitor_type: {
    新访客: 'analytics.newVisitor',
    回访访客: 'analytics.returningVisitor',
    未知: 'common.unknown',
  },
  identity_type: {
    推定真人: 'metrics.likelyHuman',
    可疑: 'metrics.suspicious',
    未知: 'common.unknown',
  },
  screen_size: {
    '小屏 (<768)': 'metrics.small',
    '中屏 (768–1279)': 'metrics.mediumScreen',
    '大屏 (1280–1919)': 'metrics.large',
    '超大屏 (≥1920)': 'metrics.xl',
  },
}
const labels: Record<string, Record<string, string>> = {
  ...fixed,
  ...placeholders,
  goal: { 任意目标: 'behavior.anyGoal' },
  purpose: {
    训练抓取: 'metrics.training',
    搜索索引: 'metrics.indexing',
    用户触发检索: 'metrics.retrieval',
  },
  verification: {
    verified: 'metrics.verified',
    declared: 'metrics.unverified',
    mismatch: 'metrics.ipMismatch',
  },
  bot: { 其他已知机器人: 'metrics.otherBots' },
  reason: {
    浏览器自动化标记: 'metrics.automation',
    '10 秒内同一路径 ≥ 8 PV': 'metrics.rapidPath',
    '60 秒内 ≥ 30 PV': 'metrics.rapid',
  },
}

export function labelFor(i18n: i18n, dim: string, value: string) {
  if (dim === 'country') return countryName(i18n, value)
  const key = labels[dim]?.[value]
  return typeof key === 'string' ? i18n.t(key) : value
}

export function isDirectSource(dim: string, value: string) {
  return labels[dim]?.[value] === 'analytics.directOrUnknown'
}

export function filterLabel(
  i18n: i18n,
  dim: string,
  value: string,
  goals?: GoalRule[],
) {
  if (dim === 'goal') {
    const goal = goals?.find((g) => g.id === value)
    if (goal) return goal.label
  }
  const label = labelFor(i18n, dim, value)
  return typeof placeholders[dim]?.[value] === 'string'
    ? i18n.t('analytics.systemValue', { value: label })
    : label
}

export function selectionOnly(dim: string) {
  return !!fixed[dim] || dim === 'country' || dim === 'goal'
}

export function filterPresets(i18n: i18n, dim: string) {
  if (dim === 'country') {
    const collator = new Intl.Collator(i18n.language)
    const countries = codes.map(([code]) => ({
      value: code,
      label: countryName(i18n, code),
    }))
    countries.sort((a, b) => collator.compare(a.label, b.label))
    countries.push({ value: 'ZZ', label: countryName(i18n, 'ZZ') })
    return countries
  }
  return Object.keys(fixed[dim] ?? placeholders[dim] ?? {}).map((value) => ({
    value,
    label: filterLabel(i18n, dim, value),
  }))
}

export function filterCandidates(
  i18n: i18n,
  dim: string,
  rows: Row[],
  input: string,
  goals?: GoalRule[],
) {
  const term = input.toLowerCase()
  const matches = rows.filter(
    ({ label }) =>
      label.toLowerCase().includes(term) ||
      filterLabel(i18n, dim, label, goals).toLowerCase().includes(term),
  )
  // Localized search only narrows the list. Selections always use the row key.
  const custom =
    !selectionOnly(dim) && !matches.some((r) => r.label === input) ? input : ''
  return { matches, custom }
}
