import assert from 'node:assert/strict'
import { test } from 'node:test'
import en from '../src/i18n/locales/en/public.json' with { type: 'json' }
import zh from '../src/i18n/locales/zh-CN/public.json' with { type: 'json' }

test('public pages have matching English and Chinese translations', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  for (const text of [...Object.values(en), ...Object.values(zh)]) {
    assert.ok(text.trim())
  }
})

const base = process.env.TEST_STATS_URL
test(
  'visitors can read localized public pages while sites require sign-in',
  { skip: !base },
  async () => {
    for (const [locale, copy] of Object.entries({ en, 'zh-CN': zh })) {
      for (const [path, title] of Object.entries({
        '/': copy.title,
        '/privacy': copy.privacy,
        '/terms': copy.terms,
      })) {
        const response = await fetch(new URL(path, base), {
          redirect: 'manual',
          headers: { cookie: 'kognal.locale=' + locale },
        })
        assert.equal(response.status, 200)
        const html = await response.text()
        assert.ok(html.includes('<html lang="' + locale + '"'))
        assert.ok(html.includes('<title>' + title + ' · Kognal</title>'))
        assert.ok(html.includes('mailto:support@kognal.com'))
        assert.ok(html.includes('href="/privacy"'))
        assert.ok(html.includes('href="/terms"'))
      }
    }
    const sites = await fetch(new URL('/sites', base), { redirect: 'manual' })
    assert.equal(
      new URL(sites.headers.get('location'), base).pathname,
      '/login',
    )
  },
)
