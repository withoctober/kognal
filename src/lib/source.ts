import type { ClickSource } from './collect-protocol'

const aliases: Record<string, string> = {
  'chatgpt.com': 'ChatGPT',
  'chat.openai.com': 'ChatGPT',
  'claude.ai': 'Claude',
  'perplexity.ai': 'Perplexity',
  'gemini.google.com': 'Gemini',
  'deepseek.com': 'DeepSeek',
  'grok.com': 'Grok',
  'copilot.microsoft.com': 'Copilot',
  'facebook.com': 'Facebook',
  'instagram.com': 'Instagram',
  'linkedin.com': 'LinkedIn',
  'tiktok.com': 'TikTok',
  'duckduckgo.com': 'DuckDuckGo',
  'baidu.com': 'Baidu',
  'yahoo.com': 'Yahoo',
  'bing.com': 'Bing',
  'yandex.ru': 'Yandex',
  'yandex.com': 'Yandex',
  'naver.com': 'Naver',
  'ecosia.org': 'Ecosia',
  'search.brave.com': 'Brave',
  'sogou.com': 'Sogou',
  'so.com': '360',
  'kagi.com': 'Kagi',
  'startpage.com': 'Startpage',
  'qwant.com': 'Qwant',
  'github.com': 'GitHub',
  'youtube.com': 'YouTube',
  'x.com': 'X',
  'twitter.com': 'X',
  'reddit.com': 'Reddit',
  'google.com': 'Google',
  'threads.net': 'Threads',
  'bsky.app': 'Bluesky',
  'pinterest.com': 'Pinterest',
  't.me': 'Telegram',
  'discord.com': 'Discord',
  'discord.gg': 'Discord',
  'xiaohongshu.com': '小红书',
  'zhihu.com': '知乎',
  'weibo.com': '微博',
  'bilibili.com': 'Bilibili',
  'weixin.qq.com': '微信',
  'mp.weixin.qq.com': '微信',
  'douyin.com': '抖音',
  'news.ycombinator.com': 'Hacker News',
  'producthunt.com': 'Product Hunt',
  'v2ex.com': 'V2EX',
  'juejin.cn': '掘金',
  'medium.com': 'Medium',
  'substack.com': 'Substack',
}

const AI_SOURCES = new Set([
  'ChatGPT',
  'Claude',
  'Gemini',
  'DeepSeek',
  'Perplexity',
  'Grok',
  'Copilot',
])

const SEARCH_SOURCES = new Set([
  'Google',
  'Bing',
  'DuckDuckGo',
  'Baidu',
  'Yahoo',
  'Yandex',
  'Naver',
  'Ecosia',
  'Brave',
  'Sogou',
  '360',
  'Kagi',
  'Startpage',
  'Qwant',
])

const SOCIAL_SOURCES = new Set([
  'X',
  'GitHub',
  'YouTube',
  'Reddit',
  'Facebook',
  'Instagram',
  'LinkedIn',
  'TikTok',
  'Threads',
  'Bluesky',
  'Pinterest',
  'Telegram',
  'Discord',
  '小红书',
  '知乎',
  '微博',
  'Bilibili',
  '微信',
  '抖音',
])

export function sourceFor(raw: string) {
  const key = raw.toLowerCase().replace(/^www\./, '')
  if (/^google\.[a-z.]+$/.test(key)) return 'Google'
  for (const [domain, name] of Object.entries(aliases)) {
    if (
      key === domain ||
      key.endsWith('.' + domain) ||
      key === name.toLowerCase()
    )
      return name
  }
  return raw || '直接或未知'
}

export function clickSourceAttribution(
  clickSource?: ClickSource,
): { source: string; medium: string } | undefined {
  switch (clickSource) {
    case 'gclid':
    case 'gbraid':
    case 'wbraid':
      return { source: 'Google', medium: 'cpc' }
    case 'fbclid':
      return { source: 'Facebook', medium: 'paid_social' }
    case 'msclkid':
      return { source: 'Bing', medium: 'cpc' }
    case 'ttclid':
      return { source: 'TikTok', medium: 'paid_social' }
    default:
      return undefined
  }
}

export function isExcludedReferrer(host: string, excluded: string[]) {
  const h = host.toLowerCase().replace(/^www\./, '')
  if (!h || !excluded.length) return false
  return excluded.some((item) => {
    const rule = item.toLowerCase().replace(/^www\./, '')
    return h === rule || h.endsWith('.' + rule)
  })
}

export function channelFor(source: string, medium: string) {
  const m = medium.toLowerCase()
  if (m === 'display' || m === 'cpm' || m === 'banner') return '展示广告'
  if (m === 'paid_search') return '付费搜索'
  if (m === 'paid_social') return '付费社交'
  if (['cpc', 'ppc', 'paid', 'cpa', 'ads'].includes(m)) {
    if (SEARCH_SOURCES.has(source)) return '付费搜索'
    if (SOCIAL_SOURCES.has(source)) return '付费社交'
    return '付费广告'
  }
  if (
    ['email', 'newsletter'].includes(m) ||
    ['email', 'newsletter'].includes(source.toLowerCase())
  )
    return '邮件'
  if (AI_SOURCES.has(source)) return 'AI 推荐'
  if (SEARCH_SOURCES.has(source) || m === 'organic') return '自然搜索'
  if (SOCIAL_SOURCES.has(source) || m === 'social') return '社交'
  return source === '直接或未知' ? source : '引荐'
}
