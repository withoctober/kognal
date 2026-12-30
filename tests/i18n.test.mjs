import {
  filterCandidates,
  filterLabel,
  filterPresets,
  labelFor,
} from '../src/lib/country.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createI18n, resolveLocale } from '../src/i18n/index.ts'
import { compactCount, compactCountOptions } from '../src/i18n/format.ts'

test('overview counts use K, M and B with at most one decimal place', () => {
  assert.deepEqual(
    [0, 999, 1000, 1100, 2777, 9762, 10000, 999950, 1280000, 1500000000].map(compactCount),
    ['0', '999', '1K', '1.1K', '2.8K', '9.8K', '10K', '1M', '1.3M', '1.5B'],
  )
  const options = { count: 1100, formatParams: { count: compactCountOptions } }
  assert.equal(createI18n('en').t('analytics.requestCount', options), '1.1K requests')
  assert.equal(createI18n('zh-CN').t('analytics.requestCount', options), '1.1K 次请求')
})

test('English is the default and language selection is isolated per request', async () => {
  assert.equal(resolveLocale(), 'en')
  assert.equal(resolveLocale('fr'), 'en')
  const english = createI18n(resolveLocale())
  const chinese = createI18n(resolveLocale('zh-CN'))
  assert.equal(chinese.t('common.language'), '语言')
  assert.equal(english.t('common.language'), 'Language')
  await chinese.changeLanguage('en')
  assert.equal(chinese.t('common.language'), 'Language')
})

test('system values are localized only for the corresponding dimension', () => {
  const en = createI18n('en')
  assert.equal(labelFor(en, 'channel', '自然搜索'), 'Organic Search')
  assert.equal(labelFor(en, 'event_name', '自然搜索'), '自然搜索')
  assert.equal(labelFor(en, 'title', '未知'), '未知')
  assert.equal(labelFor(en, 'country', 'US'), 'United States')
  assert.equal(labelFor(createI18n('zh-CN'), 'country', 'US'), '美国')
})

test('Direct keeps its stored filter value in both languages', () => {
  const rows = [{ label: '直接或未知' }]
  for (const [language, text] of [['en', 'Direct'], ['zh-CN', '直接访问']]) {
    const i18n = createI18n(language)
    for (const dim of ['source', 'first_source', 'channel', 'first_channel']) {
      assert.equal(labelFor(i18n, dim, rows[0].label), text)
      assert.deepEqual(filterCandidates(i18n, dim, rows, text).matches, rows)
    }
    assert.equal(labelFor(i18n, 'utm_source', rows[0].label), rows[0].label)
  }
})

test('searching translated options keeps only stored keys selectable', () => {
  const en = createI18n('en')
  const rows = [{ label: '自然搜索' }, { label: '社交' }]
  for (const input of ['Search', 'organic search', '自然']) {
    const result = filterCandidates(en, 'channel', rows, input)
    assert.deepEqual(result.matches, [rows[0]])
    assert.equal(result.custom, '')
  }
  assert.equal(filterCandidates(en, 'device', [], 'Mob').custom, '')
  assert.ok(
    filterPresets(en, 'channel').some(
      (option) =>
        option.label === 'Organic Search' && option.value === '自然搜索',
    ),
  )
})

test('custom data stays distinct from translated system values', () => {
  const en = createI18n('en')
  for (const [dim, text, raw] of [
    ['first_campaign', 'None', '无'],
    ['first_medium', 'Unknown', '未知'],
    ['source', 'Direct', '直接或未知'],
  ]) {
    const rows = [{ label: raw }]
    assert.equal(filterCandidates(en, dim, rows, text).custom, text)
    assert.notEqual(filterLabel(en, dim, raw), filterLabel(en, dim, text))
  }
  assert.equal(
    filterCandidates(en, 'event_name', [], 'Organic Search').custom,
    'Organic Search',
  )
  const goals = [{ id: 'signup', label: 'None' }]
  assert.equal(filterLabel(en, 'goal', 'signup', goals), 'None')
})

test('share country options retain the same codes in both languages', () => {
  for (const [language, name] of [
    ['en', 'United States'],
    ['zh-CN', '美国'],
  ]) {
    const i18n = createI18n(language)
    const options = filterPresets(i18n, 'country')
    assert.equal(options.find((o) => o.label === name).value, 'US')
    assert.equal(
      options.find((o) => o.value === 'ZZ').label,
      i18n.t('common.unknown'),
    )
    assert.equal(filterCandidates(i18n, 'country', [], name).custom, '')
  }
})

test('both dictionaries have the same keys and interpolation parameters', () => {
  const i18n = createI18n('en')
  const en = i18n.getResourceBundle('en', 'translation')
  const zh = i18n.getResourceBundle('zh-CN', 'translation')
  const params = (text) => (text.match(/{{[^}]+}}/g) ?? []).sort()
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  for (const [group, messages] of Object.entries(en)) {
    assert.deepEqual(
      Object.keys(messages).sort(),
      Object.keys(zh[group]).sort(),
      group,
    )
    for (const [key, english] of Object.entries(messages)) {
      const chinese = zh[group][key]
      assert.ok(english.trim() && chinese.trim(), group + '.' + key)
      assert.deepEqual(params(english), params(chinese), group + '.' + key)
    }
  }
})

test('date navigation and comparison have distinct menu labels', () => {
  for (const language of ['en', 'zh-CN']) {
    const i18n = createI18n(language)
    assert.notEqual(i18n.t('analytics.previousPeriod'), i18n.t('metrics.previousPeriod'))
  }
})

test('replay duration labels include non-preset values in both languages', () => {
  const en = createI18n('en')
  const zh = createI18n('zh-CN')
  assert.equal(en.t('replays.minimumSeconds', { count: 1 }), '≥ 1 second')
  assert.equal(en.t('replays.minimumSeconds', { count: 15 }), '≥ 15 seconds')
  assert.equal(zh.t('replays.minimumSeconds', { count: 15 }), '≥ 15 秒')
})

test('counts use language-specific plural forms and number formatting', () => {
  const en = createI18n('en')
  assert.equal(en.t('analytics.requestCount', { count: 1 }), '1 request')
  assert.equal(
    en.t('analytics.requestCount', { count: 1050 }),
    '1,050 requests',
  )
  assert.equal(
    createI18n('zh-CN').t('analytics.requestCount', { count: 1 }),
    '1 次请求',
  )
})
