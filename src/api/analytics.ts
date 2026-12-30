import { goalSchema, funnelSchema, segmentSchema } from '../lib/management'
import {
  ensureEventGoal,
  removeEventGoal,
  writeGoal,
  writeSegment,
  writeFunnel,
  removeRule,
} from '../server/management.server'
import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import {
  behaviorSchema,
  dimensionKeys,
  requestSchema,
  searchSchema,
  type GoalRule,
} from '../model'
import { sql } from '../../scripts/database.mjs'
import { requireAdmin } from '../server/auth.server'
import { searchReport } from '../server/search-report.server'
import { clickhouseFunnel } from '../server/analytics/clickhouse.server'
import { formatFunnel } from '../server/analytics/funnel.server'
import { aiViews, eventDetails, goalSummary, pageRows } from '../server/analytics/report.server'
import { scope } from '../server/analytics/scope.server'
import { describeWindow } from '../server/ranges.server'
import { dashboardSetup, store, windows } from '../server/storage.server'
import { diagnostics, managedEvents } from '../server/diagnostics.server'

export const getDiagnostics = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data: siteId }) => {
    await requireAdmin(siteId)
    return diagnostics(siteId)
  })

export const getManagedEvents = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data: siteId }) => {
    await requireAdmin(siteId)
    return managedEvents(siteId)
  })

async function reportContext(siteId: string) {
  const user = await requireAdmin(siteId)
  const site = user.sites.find((s) => s.id === siteId)!
  const goals = await sql<
    GoalRule[]
  >`SELECT id,label,kind,value,props FROM goals WHERE site_id=${site.id} ORDER BY label`
  return { timezone: site.timezone, goals: Array.from(goals) }
}
const reportTime = z
  .int()
  .nonnegative()
  .refine((at) => at <= Date.now())
const cardQuery = z.object({ query: requestSchema, at: reportTime })

export const getDashboardSetup = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data: siteId }) => {
    const { goals } = await reportContext(siteId)
    return { ...(await dashboardSetup(siteId)), goals }
  })

export const getDashboard = createServerFn({ method: 'POST' })
  .validator(cardQuery)
  .handler(async ({ data: { query, at } }) => {
    const { timezone, goals } = await reportContext(query.siteId)
    return (await store.dashboard(query, timezone, goals, 'overview', at))
      .overview
  })

export const getConversions = createServerFn({ method: 'POST' })
  .validator(cardQuery)
  .handler(async ({ data: { query, at } }) => {
    const { timezone, goals } = await reportContext(query.siteId)
    const { current, comparison, interval } = await windows(query, timezone, at)
    const s = scope(query, timezone, goals, current)
    const series = describeWindow(current, interval, false).labels.map(
      (label) => ({ label }),
    )
    const [now, eventStats, sourceViews] = await Promise.all([
      goalSummary(s, goals, interval, series.length, true),
      eventDetails(s, interval, series.length),
      aiViews(s, query),
    ])
    const prior =
      comparison &&
      (await goalSummary(
        scope(query, timezone, goals, comparison),
        goals,
        interval,
        describeWindow(comparison, interval, false).labels.length,
        false,
      ))
    return {
      goals: now.goals.map((goal, i) => ({
        ...goal,
        previous: prior?.goals[i],
      })),
      baseVisits: now.baseVisits,
      priorVisits: prior?.baseVisits,
      series,
      eventStats,
      sourceViews,
    }
  })

export const getFunnelResult = createServerFn({ method: 'POST' })
  .validator(
    requestSchema.extend({
      funnel: z.uuid(),
      funnelScope: z.enum(['visitor', 'visit']).optional(),
      funnelMode: z.enum(['closed', 'open']).optional(),
      funnelStrict: z.boolean().optional(),
      at: reportTime,
    }),
  )
  .handler(async ({ data }) => {
    const { timezone, goals } = await reportContext(data.siteId)
    const [funnel] = await sql`SELECT steps FROM funnels
      WHERE site_id=${data.siteId} AND id=${data.funnel}`
    if (!funnel) throw Error('漏斗不存在')
    const { current } = await windows(data, timezone, data.at)
    const s = scope(data, timezone, goals, current)
    return formatFunnel(
      await clickhouseFunnel(s, funnel.steps, false, {
        scope: data.funnelScope,
        mode: data.funnelMode,
        strict: data.funnelStrict,
      }),
      funnel.steps.length,
    )
  })

export const getPageDetails = createServerFn({ method: 'POST' })
  .validator(cardQuery)
  .handler(async ({ data: { query, at } }) => {
    const { timezone, goals } = await reportContext(query.siteId)
    const { current } = await windows(query, timezone, at)
    return pageRows(scope(query, timezone, goals, current))
  })

export const getRanking = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      query: requestSchema,
      dimension: z.enum(dimensionKeys),
      at: reportTime.optional(),
      preview: z.boolean().optional(),
    }),
  )
  .handler(async ({ data: { query, dimension, at, preview } }) => {
    const { timezone, goals } = await reportContext(query.siteId)
    return store.ranking(query, timezone, goals, dimension, at, preview)
  })
export const getSettingsReport = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data: siteId }) => {
    const { timezone, goals } = await reportContext(siteId)
    const { overview, details } = await store.dashboard(
      { ...searchSchema.parse({}), siteId },
      timezone,
      goals,
      'settings',
    )
    return { ...overview, ...(await details) }
  })
export const getSamples = createServerFn({ method: 'POST' })
  .validator(requestSchema)
  .handler(async ({ data }) => {
    const { timezone, goals } = await reportContext(data.siteId)
    return { timezone, hits: await store.samples(data, timezone, goals) }
  })
export const getBehavior = createServerFn({ method: 'POST' })
  .validator(behaviorSchema)
  .handler(async ({ data }) => {
    const { timezone, goals } = await reportContext(data.siteId)
    return store.behavior(data, timezone, goals)
  })
export const getOnline = createServerFn()
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAdmin(data)
    return store.online(data)
  })
const eventGoal = z.object({ siteId: z.uuid(), name: z.string().trim().min(1).max(128) })
export const markKeyEvent = createServerFn({ method: 'POST' })
  .validator(eventGoal)
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await ensureEventGoal(data.siteId, data.name)
  })
export const unmarkKeyEvent = createServerFn({ method: 'POST' })
  .validator(eventGoal.extend({ id: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await removeEventGoal(data.siteId, data.name, data.id)
  })
export const saveGoal = createServerFn({ method: 'POST' })
  .validator(goalSchema.safeExtend({ siteId: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await writeGoal(data.siteId, data)
  })
export const deleteGoal = createServerFn({ method: 'POST' })
  .validator(z.object({ siteId: z.uuid(), id: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await removeRule(data.siteId, 'goals', data.id)
  })

const named = { siteId: z.uuid(), id: z.uuid().optional() }
export const saveSegment = createServerFn({ method: 'POST' })
  .validator(segmentSchema.extend(named))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await writeSegment(data.siteId, data, data.id)
  })
export const saveFunnel = createServerFn({ method: 'POST' })
  .validator(funnelSchema.extend(named))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    const id = await writeFunnel(data.siteId, data, data.id)
    if (!id) throw Error('漏斗不存在')
    return id
  })
export const deleteAnalysis = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      siteId: z.uuid(),
      id: z.uuid(),
      kind: z.enum(['segments', 'funnels']),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await removeRule(data.siteId, data.kind, data.id)
  })

export const getSearchReport = createServerFn({ method: 'POST' })
  .validator(requestSchema)
  .handler(async ({ data }) => {
    const { timezone, goals } = await reportContext(data.siteId)
    const { current } = await windows(data, timezone)
    return searchReport(data, timezone, goals, current)
  })
