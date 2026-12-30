/// <reference types="unplugin-icons/types/raw" />
import {
  AppWindow,
  Bot,
  Globe,
  Link2,
  Mail,
  Monitor,
  MonitorSmartphone,
  Search,
  Share2,
  Smartphone,
  Tablet,
  Video,
} from 'lucide-react'
import bytedance from '@lobehub/icons-static-svg/icons/bytedance-color.svg?url&no-inline'
import meta from '@lobehub/icons-static-svg/icons/meta-color.svg?url&no-inline'
import mistral from '@lobehub/icons-static-svg/icons/mistral-color.svg?url&no-inline'
import cohere from '@lobehub/icons-static-svg/icons/cohere-color.svg?url&no-inline'
import android from '~icons/logos/android-icon'
import apple from '~icons/logos/apple'
import arc from '~icons/logos/arc'
import bing from '~icons/logos/bing'
import brave from '~icons/logos/brave'
import chrome from '~icons/logos/chrome'
import duckduckgo from '~icons/logos/duckduckgo'
import edge from '~icons/logos/microsoft-edge'
import facebook from '~icons/logos/facebook'
import firefox from '~icons/logos/firefox'
import github from '~icons/logos/github-icon'
import google from '~icons/logos/google-icon'
import instagram from '~icons/logos/instagram-icon'
import linkedin from '~icons/logos/linkedin-icon'
import linux from '~icons/logos/linux-tux'
import macos from '~icons/logos/macos-icon'
import openai from '~icons/logos/openai-icon'
import opera from '~icons/logos/opera'
import producthunt from '~icons/logos/producthunt'
import reddit from '~icons/logos/reddit-icon'
import safari from '~icons/logos/safari'
import telegram from '~icons/logos/telegram'
import tiktok from '~icons/logos/tiktok-icon'
import vivaldi from '~icons/logos/vivaldi-icon'
import windows from '~icons/logos/microsoft-windows-icon'
import x from '~icons/logos/x'
import youtube from '~icons/logos/youtube-icon'
import samsung from '@browser-logos/samsung-internet/samsung-internet.svg?url&no-inline'
import claude from '@lobehub/icons-static-svg/icons/claude-color.svg?url&no-inline'
import copilot from '@lobehub/icons-static-svg/icons/copilot-color.svg?url&no-inline'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg?url&no-inline'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg?url&no-inline'
import grok from '@lobehub/icons-static-svg/icons/grok.svg?url&no-inline'
import perplexity from '@lobehub/icons-static-svg/icons/perplexity-color.svg?url&no-inline'
import { sourceFor } from '../lib/source'
import type { Dimension } from '../model'

// Keep flags as separate files so the browser only fetches visible 2-letter ISO countries.
const flags = import.meta.glob<string>(
  '/node_modules/flag-icons/flags/4x3/[a-z][a-z].svg',
  {
    eager: true,
    query: '?url&no-inline',
    import: 'default',
  },
)
const svgUriCache = new Map<string, string>()
function iconSrc(asset: string) {
  if (!asset.trimStart().startsWith('<')) return asset
  let cached = svgUriCache.get(asset)
  if (!cached) {
    cached = `data:image/svg+xml,${encodeURIComponent(asset)}`
    svgUriCache.set(asset, cached)
  }
  return cached
}
const sources = new Map(
  Object.entries({
    google,
    bing,
    github,
    youtube,
    x,
    twitter: x,
    reddit,
    producthunt,
    chatgpt: openai,
    openai,
    claude,
    perplexity,
    gemini,
    deepseek,
    grok,
    copilot,
    duckduckgo,
    facebook,
    instagram,
    linkedin,
    tiktok,
    telegram,
    't.co': x,
    't.me': telegram,
    'youtu.be': youtube,
  }),
)
const browsers = new Map(
  Object.entries({
    chrome,
    safari,
    firefox,
    edge,
    'microsoft edge': edge,
    arc,
    opera,
    brave,
    vivaldi,
    'samsung internet': samsung,
    'samsung internet for android': samsung,
    'android browser': android,
    duckduckgo,
    'google search': google,
  }),
)
const systems = new Map(
  Object.entries({
    android,
    windows,
    macos,
    linux,
    ios: apple,
    ipados: apple,
    'chrome os': chrome,
  }),
)
const devices = new Map(
  Object.entries({ 手机: Smartphone, 平板: Tablet, 桌面端: Monitor }),
)
const media = new Map(
  Object.entries({
    email: Mail,
    organic: Search,
    social: Share2,
    video: Video,
    referral: Link2,
  }),
)

export function RowIcon({ dim, label }: { dim: Dimension; label: string }) {
  const key = label.toLowerCase()
  let logo: string | undefined
  let Icon = Globe
  switch (dim) {
    case 'region':
    case 'city':
      return <RowIcon dim="country" label={label.slice(0, 2)} />
    case 'browser_version':
      return <RowIcon dim="browser" label={label.replace(/ \d+$/, '')} />
    case 'os_version':
      return <RowIcon dim="os" label={label.replace(/ \d+$/, '')} />
    case 'country': {
      const flag = flags[`/node_modules/flag-icons/flags/4x3/${key}.svg`]
      if (flag)
        return (
          <img
            src={flag}
            loading="lazy"
            alt=""
            className="h-3 w-4 shrink-0 rounded-[2px] ring-1 ring-black/10"
          />
        )
      break
    }
    case 'first_source':
    case 'utm_source':
    case 'source':
    case 'referrer_host': {
      const name = sourceFor(key)
        .toLowerCase()
        .replace(/^www\./, '')
        .replaceAll(' ', '')
      logo = sources.get(name) ?? sources.get(name.replace(/\.com$/, ''))
      if (name === '直接或未知') Icon = Link2
      if (name === 'newsletter' || name === 'email') Icon = Mail
      break
    }
    case 'browser':
      logo = browsers.get(key)
      break
    case 'os':
      logo = systems.get(key)
      Icon = AppWindow
      break
    case 'device':
      Icon = devices.get(label) ?? MonitorSmartphone
      break
    case 'utm_medium':
      Icon = media.get(key) ?? Link2
      break
    default:
      return null
  }
  return logo ? (
    <img
      alt=""
      className="size-4 shrink-0 object-contain"
      src={iconSrc(logo)}
    />
  ) : (
    <Icon aria-hidden="true" className="size-4 shrink-0 text-zinc-600" />
  )
}

const crawlerLogos = new Map(
  Object.entries({
    anthropic: claude,
    bytedance,
    meta,
    mistral,
    cohere,
    apple,
  }),
)

export function CrawlerIcon({ platform }: { platform: string }) {
  const key = platform.toLowerCase()
  const logo = crawlerLogos.get(key) ?? sources.get(key)
  return logo ? (
    <img
      alt=""
      src={iconSrc(logo)}
      className="size-5 shrink-0 object-contain"
    />
  ) : (
    <Bot aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
  )
}
