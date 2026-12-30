import { useState, type ReactNode } from 'react'
import { Link, useLoaderData } from '@tanstack/react-router'
import {
  Activity,
  ArrowRight,
  ArrowUp,
  BarChart3,
  Bot,
  Check,
  Copy,
  Database,
  Globe2,
  Lock,
  Moon,
  MousePointerClick,
  Route,
  ShieldCheck,
  Sun,
  Terminal,
} from 'lucide-react'
import cloudflare from '~icons/logos/cloudflare-icon'
import adsense from '~icons/logos/google-adsense'
import google from '~icons/logos/google-icon'
import { Logo } from './common'
import { useLanguage } from './language'
import { Button } from './ui/button'
import en from '../i18n/locales/en/public.json'
import zh from '../i18n/locales/zh-CN/public.json'

const container = 'mx-auto max-w-6xl px-5 sm:px-8'
const inlineLink =
  'text-primary underline underline-offset-4 hover:text-primary/80 dark:text-violet-300'

function useCopy() {
  return useLanguage().language === 'zh-CN' ? zh : en
}

function usePublicConfig() {
  const data = useLoaderData({ from: '__root__' })
  const publicUrl = data?.publicUrl || 'https://kognal.com'
  const supportEmail = data?.supportEmail || 'support@kognal.com'
  let publicHost = 'kognal.com'
  try {
    publicHost = new URL(publicUrl).host
  } catch {
    // Fallback to default host
  }
  return { publicUrl, publicHost, supportEmail }
}

function toggleTheme() {
  const root = document.documentElement
  const next = root.classList.contains('dark') ? 'light' : 'dark'
  root.classList.toggle('dark', next === 'dark')
  try {
    localStorage.setItem('kognal.theme', next)
  } catch {
    // Ignore storage restriction
  }
}

function BrandSvg({
  logo,
  invertDark = false,
  className = 'size-4',
}: {
  logo: string
  invertDark?: boolean
  className?: string
}) {
  return (
    <img
      alt=""
      src={`data:image/svg+xml,${encodeURIComponent(logo)}`}
      className={`${className} shrink-0 object-contain ${invertDark ? 'dark:invert' : ''}`}
    />
  )
}

function PublicPage({ children }: { children: ReactNode }) {
  const { language, change } = useLanguage()
  const { supportEmail } = usePublicConfig()
  const t = language === 'zh-CN' ? zh : en

  const productLinks = [
    ['agent-first', t.navAgent],
    ['features', t.navFeatures],
    ['quickstart', t.navQuickstart],
  ] as const

  return (
    <div id="top" className="flex min-h-svh flex-col bg-card text-foreground">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-card/80 backdrop-blur-xl">
        <div
          className={container + ' flex h-16 items-center gap-4 sm:gap-7'}
        >
          <Logo />
          <nav
            aria-label="Primary"
            className="ml-6 hidden items-center gap-1 text-sm text-muted-foreground md:flex"
          >
            {productLinks.map(([hash, label]) => (
              <Link
                key={hash}
                to="/"
                hash={hash}
                className="rounded-md px-3 py-1.5 transition-colors hover:text-foreground"
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              aria-label={t.themeToggle}
              title={t.themeToggle}
              onClick={toggleTheme}
              className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
            >
              <Moon className="size-4 dark:hidden" />
              <Sun className="hidden size-4 dark:block" />
            </button>
            <button
              type="button"
              className="flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
              onClick={() => change(language === 'en' ? 'zh-CN' : 'en')}
            >
              <Globe2 className="hidden size-3.5 sm:block" />
              {language === 'en' ? '中文' : 'English'}
            </button>
            <Button
              asChild
              size="sm"
              variant="ghost"
              className="hidden sm:inline-flex"
            >
              <Link to="/login">{t.signin}</Link>
            </Button>
            <Button asChild size="sm" className="rounded-full px-4">
              <Link to="/login">
                {t.getStarted}
                <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-border/60 bg-background/60">
        <div className={container + ' py-12'}>
          <div className="grid gap-10 sm:grid-cols-[1.5fr_1fr_1fr]">
            <div className="space-y-2.5">
              <Logo />
              <p className="text-sm text-muted-foreground">{t.footerTagline}</p>
            </div>
            <div>
              <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                {t.footerProduct}
              </h2>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                {productLinks.map(([hash, label]) => (
                  <li key={hash}>
                    <Link
                      to="/"
                      hash={hash}
                      className="transition-colors hover:text-foreground"
                    >
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h2 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
                {t.footerLegal}
              </h2>
              <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                <li>
                  <Link
                    to="/privacy"
                    className="transition-colors hover:text-foreground"
                    activeProps={{ className: 'text-primary font-medium' }}
                  >
                    {t.privacy}
                  </Link>
                </li>
                <li>
                  <Link
                    to="/terms"
                    className="transition-colors hover:text-foreground"
                    activeProps={{ className: 'text-primary font-medium' }}
                  >
                    {t.terms}
                  </Link>
                </li>
                <li>
                  <a
                    className="transition-colors hover:text-foreground"
                    href={'mailto:' + supportEmail}
                  >
                    {supportEmail}
                  </a>
                </li>
              </ul>
            </div>
          </div>
          <div className="mt-10 flex items-center justify-between border-t border-border/60 pt-6 text-xs text-muted-foreground">
            <span>© {new Date().getFullYear()} Kognal</span>
            <Link to="/login" className="hover:text-foreground">
              {t.signin} →
            </Link>
          </div>
        </div>
      </footer>
    </div>
  )
}

const sampleSeries = {
  visitors: {
    values: [1420, 1680, 1590, 2040, 1920, 2180, 2490],
    display: '13,320',
    delta: '+18%',
    unit: '',
  },
  pageviews: {
    values: [3820, 4410, 4180, 5620, 5140, 5980, 6610],
    display: '35,760',
    delta: '+14%',
    unit: '',
  },
  signups: {
    values: [48, 62, 54, 79, 71, 88, 102],
    display: '504',
    delta: '+24%',
    unit: '',
  },
  bounceRate: {
    values: [41, 39, 40, 36, 37, 34, 33],
    display: '36%',
    delta: '-6%',
    unit: '%',
  },
} as const

type PreviewMetric = keyof typeof sampleSeries
type PreviewTab = 'agent' | 'traffic' | 'funnel' | 'speedAi'
type AgentScenarioId = 'release' | 'tracking' | 'growth'

const dayLabelsEn = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const dayLabelsZh = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

function Preview() {
  const { language } = useLanguage()
  const t = language === 'zh-CN' ? zh : en
  const dayLabels = language === 'zh-CN' ? dayLabelsZh : dayLabelsEn
  const [tab, setTab] = useState<PreviewTab>('agent')
  const [scenario, setScenario] = useState<AgentScenarioId>('release')
  const [metric, setMetric] = useState<PreviewMetric>('visitors')
  const [activeDay, setActiveDay] = useState<number>(6)

  const scenarios = {
    release: {
      prompt: t.agentUserPrompt,
      tools: ['releases compare 1.9 → 2.0', 'sessions timeline 7f3a9c'],
      reply: t.agentReply,
      findingsTitle: t.agentFindingsTitle,
      metrics: [
        {
          label: t.agentMetricError,
          value: '+1',
          tone: 'text-amber-600 dark:text-amber-400',
        },
        {
          label: t.agentMetricVitals,
          value: '+180ms',
          tone: 'text-foreground',
        },
        {
          label: t.agentMetricConv,
          value: '-2.4pp',
          tone: 'text-rose-600 dark:text-rose-400',
        },
      ],
      trace: [
        { time: '00:00', text: t.agentTraceStep1, dot: 'bg-primary' },
        { time: '00:14', text: t.agentTraceStep2, dot: 'bg-amber-500' },
        { time: '00:15', text: t.agentTraceStep3, dot: 'bg-rose-500' },
      ],
    },
    tracking: {
      prompt: t.agentPrompt2,
      tools: ['diagnostics signup_success', 'events list --key-only'],
      reply: t.agentReply2,
      findingsTitle: t.agentFindings2Title,
      metrics: [
        {
          label: t.agentMetric2Events,
          value: '142',
          tone: 'text-emerald-600 dark:text-emerald-400',
        },
        {
          label: t.agentMetric2Dropped,
          value: '0',
          tone: 'text-emerald-600 dark:text-emerald-400',
        },
        {
          label: t.agentMetric2Schema,
          value: t.agentMetric2SchemaVal,
          tone: 'text-primary dark:text-violet-300',
        },
      ],
      trace: [
        { time: '14:22', text: t.agentTrace2Step1, dot: 'bg-emerald-500' },
        { time: '14:21', text: t.agentTrace2Step2, dot: 'bg-emerald-500' },
        { time: '14:19', text: t.agentTrace2Step3, dot: 'bg-primary' },
      ],
    },
    growth: {
      prompt: t.agentPrompt3,
      tools: ['stats search --7d', 'sql --ai-referrals'],
      reply: t.agentReply3,
      findingsTitle: t.agentFindings3Title,
      metrics: [
        {
          label: t.agentMetric3Ai,
          value: '+64%',
          tone: 'text-emerald-600 dark:text-emerald-400',
        },
        {
          label: t.agentMetric3Bots,
          value: '2.8k',
          tone: 'text-primary dark:text-violet-300',
        },
        {
          label: t.agentMetric3Gsc,
          value: '#2.1',
          tone: 'text-foreground',
        },
      ],
      trace: [
        { time: 'AI', text: t.agentTrace3Step1, dot: 'bg-primary' },
        { time: 'GSC', text: t.agentTrace3Step2, dot: 'bg-emerald-500' },
        { time: 'BOT', text: t.agentTrace3Step3, dot: 'bg-sky-500' },
      ],
    },
  } as const

  const activeScenario = scenarios[scenario]

  const active = sampleSeries[metric]
  const values = active.values
  const maxVal = Math.max(...values)
  const minVal = Math.min(...values) * (metric === 'bounceRate' ? 0.72 : 0.45)
  const span = Math.max(maxVal - minVal, 1)
  const points = values.map((n, i) => [
    i * 110,
    120 - ((n - minVal) / span) * 94,
  ])
  const line = points
    .map(([x, y], i) =>
      i
        ? `C${x - 52} ${points[i - 1][1]} ${x - 52} ${y} ${x} ${y}`
        : `M${x} ${y}`,
    )
    .join(' ')

  return (
    <div className="relative mx-auto mt-14 max-w-5xl sm:mt-18">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-8 -inset-y-6 rounded-[2.5rem] bg-[radial-gradient(55%_60%_at_50%_10%,rgba(82,57,246,0.12),transparent_70%)] blur-2xl dark:bg-[radial-gradient(55%_60%_at_50%_10%,rgba(124,107,255,0.22),transparent_70%)]"
      />

      <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_32px_90px_-40px_rgba(32,33,38,0.22)] dark:shadow-[0_36px_100px_-34px_rgba(0,0,0,0.85)]">
        {/* Clean minimal window bar */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border/70 px-4 py-3 text-xs sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="grid size-6 place-items-center rounded-md bg-primary/10 text-[11px] font-bold text-primary dark:text-violet-300">
              E
            </span>
            <span className="text-sm font-medium text-foreground">
              example.com
            </span>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-1.5 rounded-full bg-emerald-500" />
              </span>
              {t.liveNow}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Dashboard preview"
            className="order-last flex w-full items-center gap-1 rounded-lg bg-muted/70 p-0.5 sm:order-none sm:ml-auto sm:w-auto"
          >
            {(
              [
                ['agent', t.tabAgent],
                ['traffic', t.tabTraffic],
                ['funnel', t.tabFunnel],
                ['speedAi', t.tabSpeedAi],
              ] as const
            ).map(([key, label]) => {
              const selected = tab === key
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setTab(key)}
                  className={`flex-1 rounded-md px-3 py-1 text-xs font-medium transition-all sm:flex-none ${
                    selected
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Tab 0: Agent */}
        {tab === 'agent' && (
          <div className="animate-panel-in grid gap-6 p-5 sm:p-7 lg:grid-cols-[1.2fr_0.95fr]">
            <div className="flex flex-col justify-between rounded-xl border border-border/70 bg-background/60">
              <div className="flex items-center justify-between border-b border-border/60 px-4 py-2.5 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Bot className="size-3.5 text-primary dark:text-violet-300" />
                  {t.agentTerminalTitle}
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      ['release', t.agentScenario1Label],
                      ['tracking', t.agentScenario2Label],
                      ['growth', t.agentScenario3Label],
                    ] as const
                  ).map(([id, label]) => {
                    const isSelected = scenario === id
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setScenario(id)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          isSelected
                            ? 'bg-primary/12 text-primary dark:bg-violet-400/15 dark:text-violet-200'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div
                key={scenario}
                className="animate-panel-in space-y-3.5 p-4 text-xs leading-5 sm:p-5"
              >
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2 font-medium text-primary-foreground">
                    {activeScenario.prompt}
                  </div>
                </div>
                <div className="space-y-2.5">
                  <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-muted-foreground">
                    {activeScenario.tools.map((cmd) => (
                      <span
                        key={cmd}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-0.5"
                      >
                        <Check className="size-3 text-emerald-500" />
                        {cmd}
                      </span>
                    ))}
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-border/70 bg-card px-3.5 py-2.5 text-foreground">
                    {activeScenario.reply}
                  </div>
                </div>
              </div>
            </div>

            <div
              key={scenario + '-right'}
              className="animate-panel-in flex flex-col justify-between gap-4"
            >
              <div>
                <div className="text-xs font-medium text-muted-foreground">
                  {activeScenario.findingsTitle}
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2.5">
                  {activeScenario.metrics.map((m) => (
                    <div
                      key={m.label}
                      className="rounded-xl border border-border/70 bg-background/60 p-3.5"
                    >
                      <div className="truncate text-[11px] text-muted-foreground">
                        {m.label}
                      </div>
                      <div
                        className={`mt-1 text-xl font-semibold tracking-tight ${m.tone}`}
                      >
                        {m.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-border/70 bg-background/60 p-4">
                <ol className="space-y-2.5">
                  {activeScenario.trace.map((item) => (
                    <li
                      key={item.time + item.text}
                      className="flex items-center gap-3 font-mono text-[11px]"
                    >
                      <span
                        className={`size-1.5 shrink-0 rounded-full ${item.dot}`}
                      />
                      <span className="w-10 shrink-0 text-muted-foreground">
                        {item.time}
                      </span>
                      <span className="truncate text-foreground">
                        {item.text}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          </div>
        )}

        {/* Tab 1: Traffic */}
        {tab === 'traffic' && (
          <div className="animate-panel-in p-5 sm:p-7">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {(
                ['visitors', 'pageviews', 'signups', 'bounceRate'] as const
              ).map((key) => {
                const item = sampleSeries[key]
                const activeCard = metric === key
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={activeCard}
                    onClick={() => setMetric(key)}
                    className={`rounded-xl border px-3.5 py-3 text-left transition-all ${
                      activeCard
                        ? 'border-primary/35 bg-primary/[0.05]'
                        : 'border-border/60 bg-background/40 hover:border-border'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>{t[key]}</span>
                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                        {item.delta}
                      </span>
                    </div>
                    <span className="mt-1 block text-2xl font-semibold tracking-tight text-foreground">
                      {item.display}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="mt-5">
              <div className="mb-1 text-xs text-muted-foreground">
                {dayLabels[activeDay]} ·{' '}
                <strong className="font-semibold text-foreground">
                  {values[activeDay].toLocaleString('en')}
                  {active.unit}
                </strong>
              </div>
              <svg
                viewBox="-10 0 680 144"
                aria-hidden="true"
                className="h-36 w-full text-primary sm:h-44"
              >
                <defs>
                  <linearGradient
                    id="kognal-preview-area"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop stopColor="currentColor" stopOpacity=".2" />
                    <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[18, 56, 94, 132].map((y) => (
                  <path
                    key={y}
                    d={`M0 ${y}h660`}
                    className="stroke-border"
                    strokeDasharray="4 4"
                  />
                ))}
                <line
                  x1={points[activeDay][0]}
                  y1="14"
                  x2={points[activeDay][0]}
                  y2="132"
                  stroke="currentColor"
                  strokeOpacity="0.25"
                  strokeDasharray="3 3"
                />
                <path
                  d={line + ' V132 H0 Z'}
                  fill="url(#kognal-preview-area)"
                />
                <path
                  d={line}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                />
                {points.map(([x, y], i) => {
                  const isPointActive = i === activeDay
                  return (
                    <g
                      key={x}
                      className="cursor-pointer"
                      onMouseEnter={() => setActiveDay(i)}
                      onClick={() => setActiveDay(i)}
                    >
                      <circle cx={x} cy={y} r="14" fill="transparent" />
                      {isPointActive && (
                        <circle
                          cx={x}
                          cy={y}
                          r="8"
                          fill="currentColor"
                          fillOpacity="0.14"
                        />
                      )}
                      <circle
                        cx={x}
                        cy={y}
                        r={isPointActive ? '4.5' : '3.2'}
                        fill="currentColor"
                        className="stroke-card"
                        strokeWidth="2"
                      />
                    </g>
                  )
                })}
              </svg>
              <div className="mt-1 flex justify-between px-1 text-[11px] text-muted-foreground">
                {dayLabels.map((day, i) => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => setActiveDay(i)}
                    onMouseEnter={() => setActiveDay(i)}
                    className={`rounded px-1.5 py-0.5 transition-colors ${
                      i === activeDay
                        ? 'font-semibold text-primary dark:text-violet-300'
                        : 'hover:text-foreground'
                    }`}
                  >
                    {day}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-6 grid gap-6 border-t border-border/70 pt-5 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t.traffic}
                </h3>
                <div className="mt-3 space-y-2.5 text-xs">
                  {(
                    [
                      [t.organic, 48, '6,394'],
                      [t.direct, 24, '3,197'],
                      [t.aiSearch, 16, '2,131'],
                      [t.referral, 12, '1,598'],
                    ] as const
                  ).map(([name, percent, count]) => (
                    <div key={name} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-foreground">
                          {name}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {count} · {percent}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted">
                        <div
                          className="h-1.5 rounded-full bg-primary/80"
                          style={{ width: percent + '%' }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t.topPages}
                </h3>
                <div className="mt-3 space-y-2.5 text-xs">
                  {(
                    [
                      ['/', 42, '5,594'],
                      ['/docs/quickstart', 26, '3,463'],
                      ['/blog/agent-analytics', 19, '2,531'],
                      ['/changelog', 13, '1,732'],
                    ] as const
                  ).map(([path, percent, count]) => (
                    <div key={path} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[12px] text-foreground">
                          {path}
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {count}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted">
                        <div
                          className="h-1.5 rounded-full bg-primary/45"
                          style={{ width: percent + '%' }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Funnel */}
        {tab === 'funnel' && (
          <div className="animate-panel-in p-5 sm:p-7">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-semibold text-foreground">
                {t.funnelTitle}{' '}
                <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                  {t.funnelWindow}
                </span>
              </div>
              <div className="text-xs font-medium text-primary dark:text-violet-300">
                {t.funnelOverall} <strong>10.5%</strong>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              {(
                [
                  [1, t.funnelStep1, '4,820', 100, '—'],
                  [2, t.funnelStep2, '1,638', 34, '0m 38s'],
                  [3, t.funnelStep3, '504', 10.5, '1m 14s'],
                ] as const
              ).map(([step, label, count, pct, median]) => (
                <div
                  key={step}
                  className="rounded-xl border border-border/70 bg-background/60 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-muted-foreground">
                        0{step}
                      </span>
                      <span className="font-medium text-foreground">
                        {label}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 text-muted-foreground">
                      <span>
                        {t.funnelMedian} {median}
                      </span>
                      <span className="font-semibold text-foreground">
                        {count} ({pct}%)
                      </span>
                    </div>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-primary/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary to-violet-400"
                      style={{ width: `${Math.max(pct, 6)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 3: Vitals & AI */}
        {tab === 'speedAi' && (
          <div className="animate-panel-in grid gap-6 p-5 sm:p-7 md:grid-cols-2">
            <div>
              <h3 className="text-xs font-medium text-muted-foreground">
                {t.vitalsTitle}
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {(
                  [
                    ['LCP', '1.4 s', 94, 4, 2],
                    ['INP', '82 ms', 97, 2, 1],
                    ['CLS', '0.03', 98, 1.5, 0.5],
                    ['TTFB', '190 ms', 93, 5, 2],
                  ] as const
                ).map(([name, val, good, warn, poor]) => (
                  <div
                    key={name}
                    className="rounded-xl border border-border/70 bg-background/60 p-3.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-muted-foreground">
                        {name}
                      </span>
                      <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                        {good}%
                      </span>
                    </div>
                    <div className="mt-1.5 text-xl font-semibold tracking-tight text-foreground">
                      {val}
                    </div>
                    <div className="mt-2.5 flex h-1 overflow-hidden rounded-full bg-muted">
                      <span
                        className="bg-emerald-500"
                        style={{ width: `${good}%` }}
                      />
                      <span
                        className="bg-amber-400"
                        style={{ width: `${warn}%` }}
                      />
                      <span
                        className="bg-rose-500"
                        style={{ width: `${poor}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-medium text-muted-foreground">
                {t.aiCrawlersTitle}
              </h3>
              <div className="mt-3 space-y-2.5 text-xs">
                {(
                  [
                    ['GPTBot · OpenAI', '1,840 req', 78],
                    ['ClaudeBot · Anthropic', '960 req', 44],
                    ['PerplexityBot', '620 req', 30],
                    ['GSC · "agent analytics"', '412 · #2.1', 56],
                  ] as const
                ).map(([label, stat, width]) => (
                  <div
                    key={label}
                    className="rounded-xl border border-border/70 bg-background/60 px-3.5 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-foreground">
                        {label}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        {stat}
                      </span>
                    </div>
                    <div className="mt-2 h-1 rounded-full bg-muted">
                      <div
                        className="h-1 rounded-full bg-primary/75"
                        style={{ width: width + '%' }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function buildSnippets(publicUrl: string) {
  return {
    script: `<script
  defer
  src="${publicUrl}/sdk/tracker.lite.js?v=4"
  data-site="your-site-key"
  data-app-version="2.0.0"
></script>`,
    agent: `python3 kognal.py project init --site example.com
python3 kognal.py diagnostics --event signup_success
python3 kognal.py releases compare --from-version 1.9.0 --to-version 2.0.0`,
    events: `window.kognal?.identify('user_123')
window.kognal?.track('signup_success', {
  plan: 'pro',
})`,
    api: `curl -sS -H "Authorization: Bearer $KOGNAL_TOKEN" \\
  ${publicUrl}/api/v1/sql \\
  -d '{"siteId":"<uuid>","period":"7d","sql":"SELECT path, count() AS pv FROM pageviews WHERE site_id={site_id:UUID} AND event_date BETWEEN {start_date:Date} AND {end_date:Date} GROUP BY path ORDER BY pv DESC LIMIT 10"}'`,
  } as const
}

type SnippetKey = keyof ReturnType<typeof buildSnippets>

function HighlightedCode({ code }: { code: string }) {
  const lines = code.split('\n')
  return (
    <>
      {lines.map((line, lineIdx) => {
        const tokens = line.split(
          /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|--[a-z-]+|\b(?:python3|curl|window|SELECT|FROM|WHERE|AND|BETWEEN|GROUP BY|ORDER BY|DESC|LIMIT|AS)\b|<\/?script|>)/g,
        )
        return (
          <div key={lineIdx}>
            {tokens.map((tok, i) => {
              if (!tok) return null
              if (
                (tok.startsWith('"') && tok.endsWith('"')) ||
                (tok.startsWith("'") && tok.endsWith("'"))
              ) {
                return (
                  <span key={i} className="text-emerald-300">
                    {tok}
                  </span>
                )
              }
              if (tok.startsWith('--')) {
                return (
                  <span key={i} className="text-sky-300">
                    {tok}
                  </span>
                )
              }
              if (tok === '<script' || tok === '></script>' || tok === '>') {
                return (
                  <span key={i} className="text-violet-300">
                    {tok}
                  </span>
                )
              }
              if (
                /^(python3|curl|window|SELECT|FROM|WHERE|AND|BETWEEN|GROUP BY|ORDER BY|DESC|LIMIT|AS)$/.test(
                  tok,
                )
              ) {
                return (
                  <span key={i} className="text-violet-300">
                    {tok}
                  </span>
                )
              }
              return (
                <span key={i} className="text-slate-200">
                  {tok}
                </span>
              )
            })}
          </div>
        )
      })}
    </>
  )
}

function QuickStartSection() {
  const t = useCopy()
  const { publicUrl } = usePublicConfig()
  const snippets = buildSnippets(publicUrl)
  const [tab, setTab] = useState<SnippetKey>('script')
  const [copied, setCopied] = useState(false)

  const steps: readonly {
    num: string
    title: string
    text: string
    targetTab: SnippetKey
    activeTabs: readonly SnippetKey[]
  }[] = [
    {
      num: '01',
      title: t.step1Title,
      text: t.step1Text,
      targetTab: 'script',
      activeTabs: ['script', 'events'],
    },
    {
      num: '02',
      title: t.step2Title,
      text: t.step2Text,
      targetTab: 'agent',
      activeTabs: ['agent'],
    },
    {
      num: '03',
      title: t.step3Title,
      text: t.step3Text,
      targetTab: 'api',
      activeTabs: ['api'],
    },
  ]

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippets[tab])
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  }

  return (
    <section
      id="quickstart"
      className="scroll-mt-18 border-t border-border/60 bg-background py-24 sm:py-32"
    >
      <div className={container}>
        <h2 className="text-3xl font-bold tracking-[-0.04em] text-foreground sm:text-4xl">
          {t.quickstartHeading}
        </h2>

        <div className="mt-12 grid gap-10 lg:grid-cols-[0.78fr_1.22fr] lg:items-center">
          <ol className="divide-y divide-border/60 border-y border-border/60">
            {steps.map((step) => {
              const isActive = step.activeTabs.includes(tab)
              return (
                <li key={step.num}>
                  <button
                    type="button"
                    onClick={() => {
                      setTab(step.targetTab)
                      setCopied(false)
                    }}
                    className={`relative flex w-full items-start gap-4 py-5 pl-4 text-left transition-colors ${
                      isActive
                        ? 'text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <span
                      className={`absolute inset-y-3 left-0 w-0.5 rounded-full transition-colors ${
                        isActive ? 'bg-primary' : 'bg-transparent'
                      }`}
                    />
                    <span
                      className={`mt-0.5 font-mono text-xs font-medium ${
                        isActive
                          ? 'text-primary dark:text-violet-300'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {step.num}
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold text-foreground">
                        {step.title}
                      </h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        {step.text}
                      </p>
                    </div>
                  </button>
                </li>
              )
            })}
          </ol>

          <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0d0f17] text-slate-100 shadow-[0_24px_60px_-30px_rgba(13,15,23,0.65)]">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2.5">
              <div className="flex items-center gap-1">
                {(
                  [
                    ['script', t.codeTabScript],
                    ['agent', t.codeTabAgent],
                    ['events', t.codeTabEvents],
                    ['api', t.codeTabApi],
                  ] as const
                ).map(([key, label]) => {
                  const activeTab = tab === key
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={activeTab}
                      onClick={() => {
                        setTab(key)
                        setCopied(false)
                      }}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        activeTab
                          ? 'bg-white/12 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
              <button
                type="button"
                onClick={() => void copy()}
                className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-400 transition-colors hover:bg-white/8 hover:text-white"
              >
                {copied ? (
                  <Check className="size-3.5 text-emerald-400" />
                ) : (
                  <Copy className="size-3.5" />
                )}
                {copied ? t.copiedSnippet : t.copySnippet}
              </button>
            </div>
            <pre className="min-h-[196px] overflow-x-auto p-5 font-mono text-[13px] leading-7">
              <code>
                <HighlightedCode code={snippets[tab]} />
              </code>
            </pre>
          </div>
        </div>
      </div>
    </section>
  )
}

function AgentBentoSection() {
  const t = useCopy()

  return (
    <section
      id="agent-first"
      className="scroll-mt-18 border-t border-border/60 bg-background py-24 sm:py-32"
    >
      <div className={container}>
        <h2 className="text-3xl font-bold tracking-[-0.04em] text-foreground sm:text-4xl">
          {t.agentHeading}
        </h2>

        <div className="mt-12 grid gap-5 sm:grid-cols-2">
          {/* 1: Repo binding & diagnostics */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-6 sm:p-8">
            <div className="mb-7 rounded-xl border border-border/60 bg-background/70 p-4 font-mono text-[11px]">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-medium text-foreground">
                  .kognal.json
                </span>
                <span className="text-emerald-600 dark:text-emerald-400">
                  production
                </span>
              </div>
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between rounded-lg bg-card px-3 py-2">
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <Check className="size-3 text-emerald-500" />
                    signup_success
                  </span>
                  <span className="text-muted-foreground">142 · 0 dropped</span>
                </div>
                <div className="flex items-center justify-between rounded-lg bg-card px-3 py-2">
                  <span className="inline-flex items-center gap-2 text-foreground">
                    <Check className="size-3 text-emerald-500" />
                    app_version
                  </span>
                  <span className="text-primary dark:text-violet-300">
                    2.0.1
                  </span>
                </div>
              </div>
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {t.agentP1Title}
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {t.agentP1Text}
              </p>
            </div>
          </div>

          {/* 2: Agent-readable replays */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-6 sm:p-8">
            <div className="mb-7 rounded-xl border border-border/60 bg-background/70 p-4 font-mono text-[11px]">
              <div className="flex items-center justify-between text-muted-foreground">
                <span className="font-medium text-foreground">
                  visit · 7f3a9c
                </span>
                <span className="inline-flex items-center gap-1 text-primary dark:text-violet-300">
                  <Lock className="size-3" />
                  {t.agentP2Masked}
                </span>
              </div>
              <ol className="mt-3 space-y-2">
                <li className="flex items-center gap-3 text-muted-foreground">
                  <span>00:00</span>
                  <span className="text-foreground">/pricing</span>
                </li>
                <li className="flex items-center gap-3 text-muted-foreground">
                  <span>00:14</span>
                  <span className="text-amber-600 dark:text-amber-400">
                    rage-click #checkout ×4
                  </span>
                </li>
                <li className="flex items-center gap-3 text-muted-foreground">
                  <span>00:15</span>
                  <span className="truncate text-rose-600 dark:text-rose-400">
                    TypeError: checkout.plan
                  </span>
                </li>
              </ol>
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {t.agentP2Title}
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {t.agentP2Text}
              </p>
            </div>
          </div>

          {/* 3: Release diffs */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-6 sm:p-8">
            <div className="mb-7 rounded-xl border border-border/60 bg-background/70 p-4">
              <div className="flex items-center justify-between font-mono text-[11px]">
                <span className="font-medium text-foreground">1.9 → 2.0</span>
                <span className="text-rose-600 dark:text-rose-400">
                  +1 error · -2.4pp
                </span>
              </div>
              <svg
                viewBox="0 0 320 68"
                aria-hidden="true"
                className="mt-3 h-16 w-full"
              >
                <defs>
                  <linearGradient
                    id="kognal-bento-rel"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="#5239f6" stopOpacity="0.2" />
                    <stop offset="100%" stopColor="#5239f6" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 32 C45 28, 80 24, 130 20 C160 18, 178 22, 194 44 C225 54, 265 52, 320 46 L320 68 L0 68 Z"
                  fill="url(#kognal-bento-rel)"
                />
                <path
                  d="M0 32 C45 28, 80 24, 130 20 C160 18, 178 22, 194 44 C225 54, 265 52, 320 46"
                  fill="none"
                  className="stroke-primary"
                  strokeWidth="2"
                />
                <line
                  x1="172"
                  y1="4"
                  x2="172"
                  y2="66"
                  className="stroke-primary"
                  strokeDasharray="3 3"
                  strokeOpacity="0.6"
                />
                <rect
                  x="150"
                  y="3"
                  width="44"
                  height="16"
                  rx="4"
                  className="fill-primary"
                />
                <text
                  x="172"
                  y="14"
                  textAnchor="middle"
                  className="fill-white font-mono text-[9px] font-semibold"
                >
                  v2.0.0
                </text>
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {t.agentP3Title}
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {t.agentP3Text}
              </p>
            </div>
          </div>

          {/* 4: Read-only SQL & sources */}
          <div className="flex flex-col justify-between rounded-2xl border border-border/70 bg-card p-6 sm:p-8">
            <div className="mb-7 rounded-xl border border-border/60 bg-background/70 p-4">
              <div className="rounded-lg bg-[#0d0f17] px-3.5 py-2.5 font-mono text-[11px] leading-5 text-slate-300">
                <span className="text-violet-300">SELECT</span> path,{' '}
                <span className="text-sky-300">count()</span>{' '}
                <span className="text-violet-300">FROM</span> pageviews
                <br />
                <span className="text-violet-300">WHERE</span>{' '}
                empty(bot_category){' '}
                <span className="text-violet-300">LIMIT</span> 10
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <Database className="size-3 text-primary dark:text-violet-300" />
                  ClickHouse
                </span>
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <BrandSvg logo={google} className="size-3.5" />
                  GSC
                </span>
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <BrandSvg logo={cloudflare} className="size-3.5" />
                  Cloudflare
                </span>
                <span className="inline-flex items-center gap-1.5 text-foreground">
                  <BrandSvg logo={adsense} className="size-3.5" />
                  AdSense
                </span>
              </div>
            </div>
            <div>
              <h3 className="text-base font-semibold tracking-tight text-foreground">
                {t.agentP4Title}
              </h3>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {t.agentP4Text}
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

export function Home() {
  const t = useCopy()
  const { supportEmail } = usePublicConfig()

  const features = [
    [BarChart3, t.find, t.findText],
    [Route, t.journey, t.journeyText],
    [MousePointerClick, t.replayFeature, t.replayFeatureText],
    [Activity, t.speed, t.speedText],
    [Bot, t.aiFeature, t.aiFeatureText],
    [ShieldCheck, t.privacyFeature, t.privacyFeatureText],
  ] as const

  const integrationLogos = [
    [google, t.intGscTitle],
    [adsense, t.intAdsenseTitle],
    [cloudflare, t.intCfTitle],
    [null, t.intSkillTitle],
  ] as const

  return (
    <PublicPage>
      {/* Hero */}
      <section className="relative overflow-hidden bg-card pb-24 pt-20 sm:pb-32 sm:pt-28">
        <div
          aria-hidden="true"
          className="landing-grid pointer-events-none absolute inset-0 opacity-40 [mask-image:radial-gradient(60%_50%_at_50%_14%,black,transparent)] dark:opacity-25"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[34rem] bg-[radial-gradient(50%_46%_at_50%_0%,rgba(82,57,246,0.1),transparent)] dark:bg-[radial-gradient(50%_46%_at_50%_0%,rgba(124,107,255,0.2),transparent)]"
        />

        <div className={container + ' relative'}>
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-background/80 px-3 py-1 text-xs text-muted-foreground">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              {t.badge}
            </p>
            <h1 className="mt-7 text-balance text-[clamp(2.75rem,6.5vw,4.75rem)] leading-[1.04] font-bold tracking-[-0.048em] text-foreground">
              {t.hero}{' '}
              <span className="mt-1 block bg-gradient-to-r from-[#4b32ee] via-[#674dff] to-[#8c6eff] bg-clip-text pb-1 text-transparent dark:from-violet-300 dark:via-indigo-300 dark:to-purple-300">
                {t.accent}
              </span>
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg">
              {t.summary}
            </p>
            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Button
                asChild
                size="lg"
                className="h-11 rounded-full px-6 text-[15px] shadow-[0_12px_30px_-10px_rgba(82,57,246,0.55)]"
              >
                <Link to="/login">
                  {t.enter}
                  <ArrowRight className="size-4" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="h-11 rounded-full bg-card/80 px-6 text-[15px]"
              >
                <a href="#quickstart">{t.learn}</a>
              </Button>
            </div>
          </div>

          <Preview />
        </div>
      </section>

      {/* Agent-first bento */}
      <AgentBentoSection />

      {/* Capabilities hairline grid + Quiet integration bar */}
      <section
        id="features"
        className="scroll-mt-18 border-t border-border/60 bg-card py-24 sm:py-32"
      >
        <div className={container}>
          <h2 className="text-3xl font-bold tracking-[-0.04em] text-foreground sm:text-4xl">
            {t.featuresHeading}
          </h2>

          <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-border/70 bg-border/70 sm:grid-cols-2 lg:grid-cols-3">
            {features.map(([Icon, title, text]) => (
              <div
                key={title}
                className="bg-card p-7 transition-colors hover:bg-background/70 sm:p-8"
              >
                <Icon className="size-4 text-primary dark:text-violet-300" />
                <h3 className="mt-4 text-sm font-semibold text-foreground">
                  {title}
                </h3>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
                  {text}
                </p>
              </div>
            ))}
          </div>

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-border/60 pt-7 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5">
              <span>{t.integrationsHeading}</span>
              {integrationLogos.map(([logo, label]) => (
                <span
                  key={label}
                  className="inline-flex items-center gap-1.5 font-medium text-foreground"
                >
                  {logo ? (
                    <BrandSvg logo={logo} className="size-4" />
                  ) : (
                    <Terminal className="size-3.5 text-primary dark:text-violet-300" />
                  )}
                  {label}
                </span>
              ))}
            </div>
            <Link className={inlineLink} to="/privacy" hash="access">
              {t.google}
            </Link>
          </div>
        </div>
      </section>

      {/* Quick Start */}
      <QuickStartSection />

      {/* Quiet luxury closing CTA */}
      <section className="border-t border-border/60 bg-card py-20 sm:py-28">
        <div className={container}>
          <div className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-[#0d0f17] px-6 py-16 text-center text-white sm:px-12 sm:py-24">
            <div
              aria-hidden="true"
              className="landing-grid-dark pointer-events-none absolute inset-0 [mask-image:radial-gradient(65%_70%_at_50%_50%,black,transparent)]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -top-28 mx-auto h-72 max-w-xl rounded-full bg-[radial-gradient(circle,rgba(104,78,255,0.4),transparent_70%)] blur-2xl"
            />

            <div className="relative mx-auto max-w-xl">
              <h2 className="text-balance text-3xl font-bold tracking-[-0.045em] text-white sm:text-5xl">
                {t.ctaHeading}
              </h2>
              <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                <Button
                  asChild
                  size="lg"
                  className="h-11 rounded-full bg-white px-6 text-[15px] font-semibold text-[#0d0f17] hover:bg-slate-100"
                >
                  <Link to="/login">
                    {t.getStarted}
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <Button
                  asChild
                  size="lg"
                  variant="outline"
                  className="h-11 rounded-full border-white/20 bg-transparent px-6 text-[15px] text-white hover:bg-white/10 hover:text-white"
                >
                  <a href={'mailto:' + supportEmail}>{t.ctaSecondary}</a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicPage>
  )
}

export function Policy({ page }: { page: 'privacy' | 'terms' }) {
  const t = useCopy()
  const { publicHost, supportEmail } = usePublicConfig()
  const hostText = (text: string) => text.replaceAll('kognal.com', publicHost)
  const privacy = page === 'privacy'
  const sections = privacy
    ? ([
        ['who', t.who, hostText(t.whoText)],
        ['account', t.account, t.accountText],
        ['collection', t.collection, t.collectionText, t.replayText],
        [
          'access',
          t.access,
          t.accessText,
          t.searchText,
          t.adsText,
          t.limitedText,
          <a
            className={inlineLink}
            href="https://developers.google.com/terms/api-services-user-data-policy"
          >
            {t.policyLink}
          </a>,
        ],
        ['sharing', t.sharing, t.sharingText],
        ['retention', t.retention, t.retentionText, t.googleRetention],
        [
          'choices',
          t.choices,
          t.choicesText,
          <a
            className={inlineLink}
            href="https://myaccount.google.com/connections"
          >
            {t.revoke}
          </a>,
        ],
      ] as const)
    : ([
        ['service', t.service, t.serviceText],
        ['security', t.security, t.securityText],
        ['responsibility', t.responsibility, t.responsibilityText],
        [
          'third-party',
          t.thirdParty,
          t.thirdPartyText,
          <Link className={inlineLink} to="/privacy">
            {t.privacy}
          </Link>,
        ],
        ['accuracy', t.accuracy, t.accuracyText],
        ['ending', t.ending, t.endingText],
      ] as const)
  const articles = [
    ...sections,
    [
      'contact',
      t.contact,
      privacy ? t.contactText : t.termsContact,
      <a className={inlineLink} href={'mailto:' + supportEmail}>
        {supportEmail}
      </a>,
    ] as const,
  ]
  const links = (
    <nav className="space-y-3 text-muted-foreground">
      {articles.map(([id, title]) => (
        <a key={id} href={'#' + id} className="block hover:text-primary">
          {title}
        </a>
      ))}
    </nav>
  )
  return (
    <PublicPage>
      <div className={container + ' py-12 sm:py-18'}>
        <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">
          {t[page]}
        </h1>
        <p className="mt-4 text-muted-foreground">{t.updated}</p>
        <div className="mt-8 grid items-start gap-8 border-t pt-8 lg:grid-cols-[1fr_16rem] lg:gap-20 lg:pt-12">
          <aside className="lg:sticky lg:top-24 lg:col-start-2 lg:row-start-1">
            <details className="rounded-lg bg-muted p-4 lg:hidden">
              <summary className="cursor-pointer font-medium">
                {t.contents}
              </summary>
              <div className="pt-4">{links}</div>
            </details>
            <div className="hidden border-l pl-6 lg:block">
              <h2 className="mb-4 font-semibold">{t.contents}</h2>
              {links}
            </div>
          </aside>
          <article className="max-w-[45rem] space-y-10 text-base leading-7 text-foreground/85">
            <p className="text-lg leading-8">
              {hostText(privacy ? t.privacyIntro : t.termsIntro)}
            </p>
            {articles.map(([id, title, ...paragraphs]) => (
              <section key={id} id={id} className="scroll-mt-24 space-y-4">
                <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                  {title}
                </h2>
                {paragraphs.map((paragraph, i) => (
                  <p key={i}>{paragraph}</p>
                ))}
              </section>
            ))}
            <a
              href="#top"
              className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"
            >
              <ArrowUp className="size-4" />
              {t.back}
            </a>
          </article>
        </div>
      </div>
    </PublicPage>
  )
}
