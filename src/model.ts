import type { JourneyColumn, CohortCount } from './lib/behavior'
import type { Funnel, Props } from './lib/collection'
import { vitals } from './lib/vitals.ts'
import { z } from 'zod'
export const metrics = {
  uv: 'metrics.visitors',
  visits: 'metrics.visits',
  pv: 'metrics.pageviews',
  depth: 'metrics.viewsPerVisit',
  bounce: 'metrics.bounceRate',
  duration: 'metrics.visitDuration',
}
export const dimensions = {
  source: 'metrics.source',
  channel: 'metrics.channel',
  first_source: 'metrics.firstSource',
  first_channel: 'metrics.firstChannel',
  first_medium: 'metrics.firstMedium',
  first_campaign: 'metrics.firstCampaign',
  referrer_url: 'metrics.referringPage',
  host: 'metrics.domain',
  title: 'metrics.pageTitle',
  not_found: 'metrics.404Pages',
  region: 'metrics.region',
  city: 'metrics.city',
  browser_version: 'metrics.browserVersion',
  os_version: 'metrics.osVersion',
  resolution: 'metrics.resolution',
  screen_size: 'metrics.screenSize',
  language: 'common.language',
  event_name: 'metrics.events',
  property: 'metrics.eventProperties',
  goal: 'metrics.goalCompleted',
  identity_type: 'metrics.visitorIdentity',
  visitor_type: 'metrics.visitorType',
  login_status: 'metrics.loginStatus',
  user_id: 'metrics.userId',
  common_property: 'metrics.commonProperties',
  app_version: 'metrics.appVersion',
  environment: 'metrics.environment',
  sdk_version: 'metrics.sdkVersion',
  timezone: 'metrics.visitorTimeZone',
  previous_path: 'metrics.previousPage',
  viewport: 'metrics.viewport',
  utm_source: 'metrics.utmSource',
  utm_term: 'metrics.keyword',
  utm_content: 'metrics.content',
  referrer_host: 'metrics.referringDomain',
  campaign: 'metrics.utmCampaign',
  utm_medium: 'metrics.medium',
  path: 'metrics.topPages',
  entry_path: 'metrics.entryPages',
  exit_path: 'metrics.exitPages',
  country: 'metrics.country',
  browser: 'metrics.browser',
  os: 'metrics.operatingSystem',
  device: 'metrics.device',
}
export const periods = {
  today: 'common.today',
  yesterday: 'common.yesterday',
  '24h': 'metrics.last24Hours',
  realtime: 'metrics.realTime',
  '7d': 'metrics.last7Days',
  '28d': 'metrics.last28Days',
  '30d': 'metrics.last30Days',
  '90d': 'metrics.last90Days',
  '91d': 'metrics.last91Days',
  week: 'metrics.thisWeek',
  lastWeek: 'metrics.lastWeek',
  month: 'metrics.monthToDate',
  lastMonth: 'metrics.lastMonth',
  year: 'metrics.yearToDate',
  '6mo': 'metrics.last6Months',
  '12mo': 'metrics.last12FullMonths',
  all: 'metrics.allTime',
  custom: 'metrics.customDates',
}
export const comparisons = {
  off: 'metrics.noComparison',
  previous: 'metrics.previousPeriod',
  weekday: 'metrics.sameWeekdays',
  yoy: 'metrics.previousYear',
  custom: 'metrics.customComparison',
}
export const intervals = {
  minute: 'metrics.minute',
  hour: 'metrics.hour',
  day: 'metrics.day',
  week: 'metrics.week',
  month: 'metrics.month',
}
export const operators = {
  is: 'metrics.equals',
  is_not: 'metrics.doesNotEqual',
  contains: 'metrics.contains',
  not_contains: 'metrics.doesNotContain',
}
export type Period = keyof typeof periods
export type Interval = keyof typeof intervals
export type Comparison = keyof typeof comparisons
export type Operator = keyof typeof operators
const value = z.string().min(1).max(1024)
const condition = z.union([
  value,
  z.object({
    op: z.enum(Object.keys(operators) as Operator[]),
    values: z.array(value).min(1).max(20),
  }),
])
export type Condition = z.infer<typeof condition>
export function unpack(filter: Condition) {
  return typeof filter === 'string'
    ? { op: 'is' as const, values: [filter] }
    : filter
}
export function exactFilterValue(filter?: Condition) {
  if (!filter) return undefined
  const { op, values } = unpack(filter)
  return op === 'is' && values.length === 1 ? values[0] : undefined
}
export type Metric = keyof typeof metrics
export type Dimension = keyof typeof dimensions
export const dimensionKeys = Object.keys(dimensions) as Dimension[]
export const previewDimensions: Dimension[] = [
  'source', 'channel', 'path', 'exit_path', 'country', 'browser', 'os', 'device',
]
const date = z.iso
  .date()
  .refine((d) => d >= '0001-01-01')
  .optional()
  .catch(undefined)
export const views = {
  all: 'common.all',
  human: 'metrics.human',
  ai: 'metrics.aiReferrals',
  bots: 'metrics.aiCrawlers',
  quality: 'metrics.trafficQuality',
}
export type View = keyof typeof views
export const machineFields = {
  platform: 'metrics.platform',
  purpose: 'metrics.requestPurpose',
  path: 'metrics.crawledPages',
  agent: 'User-Agent',
  status: 'metrics.httpStatus',
  verification: 'metrics.verification',
}
export type MachineField = keyof typeof machineFields
export const verificationLabels = {
  verified: 'metrics.verified',
  declared: 'metrics.unverified',
  mismatch: 'metrics.ipMismatch',
}
export const trafficMetrics = (machine: boolean): Record<string, string> =>
  machine
    ? { total: 'metrics.allRequests', ...verificationLabels }
    : {
        total: 'metrics.scriptPageviews',
        推定真人: 'metrics.likelyHuman',
        可疑: 'metrics.suspicious',
        机器人: 'metrics.bots',
        爬虫: 'metrics.crawlers',
        未知: 'common.unknown',
      }
export const searchSchema = z.object({
  analysis: z.enum(['journeys', 'retention']).optional().catch(undefined),
  funnel: z.uuid().optional().catch(undefined),
  view: z
    .enum(Object.keys(views) as View[])
    .optional()
    .catch(undefined),
  machine: z
    .object({
      platform: value.optional(),
      purpose: value.optional(),
      path: value.optional(),
      agent: value.optional(),
      status: value.optional(),
      verification: value.optional(),
    })
    .optional()
    .catch(undefined),
  period: z.enum(Object.keys(periods) as Period[]).catch('30d'),
  metric: z.enum(Object.keys(metrics) as Metric[]).catch('uv'),
  from: date,
  to: date,
  offset: z.number().int().min(-36500).max(0).optional().catch(undefined),
  compare: z
    .enum(Object.keys(comparisons) as Comparison[])
    .optional()
    .catch(undefined),
  compareFrom: date,
  compareTo: date,
  matchDay: z.boolean().optional().catch(undefined),
  interval: z
    .enum(Object.keys(intervals) as Interval[])
    .optional()
    .catch(undefined),
  ...(Object.fromEntries(
    dimensionKeys.map((d) => [d, condition.optional()]),
  ) as Record<Dimension, z.ZodOptional<typeof condition>>),
})
export type Filters = z.infer<typeof searchSchema>
export const requestSchema = searchSchema.extend({ siteId: z.uuid() })
export const maxDepth = 12
export const behaviorSchema = requestSchema.extend({
  options: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('retention'),
      granularity: z.enum(['day', 'week', 'month']).default('day'),
    }),
    z.object({
      kind: z.literal('journeys'),
      reverse: z.boolean(),
      fold: z.boolean(),
      anchor: z.string().max(1025),
      trail: z.array(z.string().min(1).max(1025)).max(maxDepth).optional(),
    }),
  ]),
})
export type BehaviorQuery = z.infer<typeof behaviorSchema>
export type BehaviorResult =
  | { kind: 'journeys'; columns: JourneyColumn[] }
  | {
      kind: 'retention'
      enabled: boolean
      granularity?: 'day' | 'week' | 'month'
      counts: CohortCount[]
    }
export type StatsQuery = z.infer<typeof requestSchema>
export type Row = {
  label: string
  previous?: { visitors: number; count: number }
  visitors: number
  count: number
  visits?: number
  bounce?: number
  engagement?: number
  duration?: number
  conversions?: number
}
export type Segment = {
  id: string
  label: string
  conditions: Partial<Filters>
}
export type GoalRule = {
  id: string
  label: string
  kind: 'event' | 'pageview'
  value: string
  props: Props
}
export type Conversion = {
  hits: number
  converted: number
  convertedVisitors?: number
  totalValue?: number
  series: number[]
}
export type Goal = GoalRule &
  Conversion & {
    previous?: Conversion
    channels: { source: string; visits: number; converted: number }[]
    sources: { source: string; visits: number; converted: number }[]
  }
export type Stats = Record<Metric, number> & {
  engagement?: number
  engagedVisits?: number
  activeUsers?: number
  newUsers?: number
}
export type DateRange = { from: string; to: string }
export type Trend = DateRange & {
  totals: Stats
  series: (Stats & { label: string })[]
  caption: string
}
export type WebsiteErrors = Record<'404' | '5xx', {
  total: number
  paths: { label: string; count: number }[]
}>
export type Traffic = {
  cloudflare?: 'ready' | 'unavailable'
  websiteErrors?: WebsiteErrors
  machine: boolean
  counts: Record<string, number[]>
  rankings: { key: string; label: string; count: number }[]
}
export type PageStats = {
  host: string
  path: string
  pv: number
  exits: number
  time: number | null
  scroll: number | null
  title: string
  errors: number
}
export type EventStats = {
  name: string
  hits: number
  visits: number
  visitors: number
  totalValue?: number
  avgValue?: number
  series: number[]
  pages: Record<string, number>
  properties: Record<string, number>
}
export type AnnotationCategory =
  | 'release'
  | 'experiment'
  | 'marketing'
  | 'seo'
  | 'incident'
  | 'other'
export type ChartAnnotation = {
  id: string
  at: string
  bucket: string
  category: AnnotationCategory
  title: string
  description: string
  appVersion: string
  commitSha: string
  environment: string
}
export type Report = Trend & {
  at: number
  baseVisits: number
  priorVisits?: number
  pages: PageStats[]
  pageOptions?: Pick<PageStats, 'path' | 'title'>[]
  eventStats: EventStats[]
  segments: Segment[]
  funnels: Funnel[]
  funnelResult?: {
    id: string
    windows: import('./lib/funnel').FunnelStats[]
  }
  alerts: { kind: string; message: string; time: string }[]
  annotations?: ChartAnnotation[]

  sourceViews?: Record<string, number>
  traffic?: Traffic
  priorTraffic?: Traffic
  hasCloudflare: boolean
  hasSearch: boolean
  hasAdSense: boolean
  botConfigured: boolean
  botConnected: boolean
  requests: number

  comparison?: Trend
  baseline?: Pick<Trend, 'totals' | 'caption'>
  earliest?: string
  futureLabels: string[]
  interval: Interval
  available: Interval[]
  today: string
  previous?: Partial<Filters>
  next?: Partial<Filters>
  asOf: string
  active?: number
  rows: Partial<Record<Dimension, Row[]>>
  goals: Goal[]
  events: string[]
  bots: number
  installed: boolean
}
export type ReportDetails = Pick<
  Report, 'rows' | 'pages' | 'pageOptions' | 'eventStats' | 'sourceViews' | 'goals' | 'funnelResult'
>
export type ReportOverview = Omit<Report, keyof ReportDetails> & {
  goals: GoalRule[]
}
export type HitSample = {
  id: string
  type: 'pageview' | 'event'
  name: string | null
  host: string
  path: string
  received_at: string
  page_title: string
  anonymous_id: string | null
  linked_user_id: string | null
  is_new_visitor: boolean | null
  is_returning: boolean | null
  visit_count: number | null
  first_seen_at: string | null
  context: Props
  common: Props
  props: Props
}
export type SiteSummary = {
  id: string
  uv: number
  previousUv: number
  hourly: number[]
}
export type BotRequestRecord = {
  site_id: string
  event_id: string
  event_ms: number
  host: string
  path: string
  status: number
  agent: string
  platform: string
  purpose: string
  verification: string
}
export interface AnalyticsStore {
  snapshot(e: {
    page?: Record<string, unknown>
    eventId?: string
    site: string
    id: string
    at: Date
    host: string
    path: string
    visible?: number
    depth?: number
    status?: number
  }): Promise<void>
  acceptBot(e: BotRequestRecord): Promise<void>
  acceptBots(rows: BotRequestRecord[]): Promise<void>
  quality(
    siteId: string,
  ): Promise<{ n: number; suspicious: number; bots: number }>
  samples(
    query: StatsQuery,
    timezone: string,
    goals: GoalRule[],
  ): Promise<HitSample[]>
  acceptEvent(event: NormalizedEvent): Promise<{id:string;started:number}|undefined>
  ranking(
    query: StatsQuery,
    timezone: string,
    goals: GoalRule[],
    dimension: Dimension,
    at?: number,
    preview?: boolean,
  ): Promise<Row[]>
  dashboard(
    query: StatsQuery,
    timezone: string,
    goals: GoalRule[],
    mode?: 'dashboard' | 'settings' | 'full' | 'overview',
    at?: number,
  ): Promise<{ overview: ReportOverview; details: Promise<ReportDetails> }>
  report(
    query: StatsQuery,
    timezone: string,
    goals: GoalRule[],
  ): Promise<Report>
  behavior(
    query: BehaviorQuery,
    timezone: string,
    goals: GoalRule[],
  ): Promise<BehaviorResult>
  online(siteId: string): Promise<number>
  summary(siteIds: string[]): Promise<SiteSummary[]>
}

export type NormalizedEvent = {
  sessionId?: string
  sessionStart?: number
  sessionSeq?: number
  firstSeen?: number
  visitCount?: number
  screenWidth?: number
  screenHeight?: number
  entryPath?: string
  siteId: string
  eventId: string
  at: Date
  localDate: string
  host: string
  title: string
  props: Props
  automatic: boolean
  pageId: string | null
  status: number | null
  attribution: Record<string, string>
  visitor: string
  retained: boolean
  anonymousId: string | null
  userId: string | null
  context: Props
  common: Props
  automated: boolean
  identified: boolean
  bot: string | null
  type: 'pageview' | 'event'
  path: string
  name: string | null
  source: string
  referrer_host: string
  utm_source: string
  utm_term: string
  utm_content: string
  utm_medium: string
  campaign: string
  country: string
  device: string
  browser: string
  os: string
}

// The API rejects invalid inputs instead of silently resetting URL filters.
export const statsReports = {
  overview: '概览',
  trend: '趋势',
  ranking: '排行',
  events: '事件汇总',
  conversions: '目标转化',
  funnel: '漏斗',
  funnels: '漏斗列表',
  segments: '细分列表',
  ai: 'metrics.aiReferrals',
  bots: 'metrics.aiCrawlers',
  quality: 'metrics.trafficQuality',
  search: 'Search Console',
  adsense: 'Google AdSense',
  cloudflare: 'Cloudflare',
  journeys: '用户路径探索',
  retention: '留存分析',
  performance: 'Web Vitals 性能分析',
  errors: '前端错误',
  heatmaps: '热力图',
  replays: '访问回放',
} as const
const fields = searchSchema.shape
const statsDimension = z.enum(dimensionKeys.filter((k) => k !== 'user_id'))
export const statsInput = z.strictObject({
  siteId: z.uuid(),
  tab: z.string().optional(),
  agent: z.string().min(1).max(128).optional(),
  period: fields.period.removeCatch().optional(),
  from: date.removeCatch(),
  to: date.removeCatch(),
  offset: fields.offset.removeCatch(),
  compare: fields.compare.removeCatch(),
  compareFrom: date.removeCatch(),
  compareTo: date.removeCatch(),
  matchDay: fields.matchDay.removeCatch(),
  interval: fields.interval.removeCatch(),
  view: z.enum(['all', 'human', 'ai']).optional(),
  machine: fields.machine.removeCatch().unwrap().strict().optional(),
  funnel: z.uuid().optional(),
  funnelScope: z.enum(['visitor', 'visit']).optional(),
  funnelMode: z.enum(['closed', 'open']).optional(),
  funnelStrict: z.boolean().optional(),
  granularity: z.enum(['day', 'week', 'month']).optional(),
  dimension: statsDimension.optional(),
  vital: z.enum(vitals).optional(),
  filters: z.partialRecord(statsDimension, condition).optional(),
  selected: z.string().max(128).optional(),
  keyword: z.string().max(200).optional(),
  issueState: z.enum(['active', 'resolved', 'ignored', 'all']).optional(),
  issueOrder: z
    .enum(['occurrences', 'latest', 'first', 'visits', 'visitors'])
    .optional(),
  minDuration: z.number().int().min(0).max(86400).optional(),
  anchor: z.string().max(1024).optional(),
  reverse: z.boolean().optional(),
  fold: z.boolean().optional(),
  trail: z.array(z.string().max(1024)).max(12).optional(),
  page: z.number().int().min(1).max(1000000).optional(),
  limit: z.number().int().min(1).max(500).optional(),
})
