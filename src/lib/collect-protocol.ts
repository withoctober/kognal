import { inpTargetPattern } from './signals.ts'
import { z } from 'zod'
import { propsSchema } from './collection.ts'
import { propertyDropReasons } from './properties.ts'

// Unified ingestion primitives and common schemas for all /api/v1/collect/* endpoints.
export const uuidSchema = z.uuid()
export const hostSchema = z.string().min(1).max(255)
export const pathSchema = z.string().startsWith('/').max(1024)
export const eventMsSchema = z.number().int().positive()
export const nonNegativeIntSchema = z.number().int().nonnegative()
export const uint16Schema = z.number().int().min(0).max(65535)
export const uint32Schema = z.number().int().min(0).max(4294967295)
export const coordinateSchema = z.number().int().min(0).max(99)
export const percentSchema = z.number().int().min(0).max(100)

export const siteEnvelopeSchema = z.object({
  site: uuidSchema,
  host: hostSchema,
})

// Common fields shared across event, signal, and bot log records.
export const logRecordBaseSchema = z.object({
  event_id: uuidSchema,
  event_ms: eventMsSchema,
  path: pathSchema,
})

const part = uint32Schema.default(0)
const measurement = z.number().nonnegative()

export const signalPayloadSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('vitals'),
      seq: uint32Schema.positive(),
      LCP: measurement.optional(),
      INP: measurement.optional(),
      CLS: measurement.optional(),
      FCP: measurement.optional(),
      TTFB: measurement.optional(),
      lcpParts: z.array(measurement).length(4).optional(),
      inpParts: z.array(measurement).length(3).optional().catch(undefined),
      inpTarget: z.string().regex(inpTargetPattern).optional().catch(undefined),
    })
    .refine((v) =>
      [v.LCP, v.INP, v.CLS, v.FCP, v.TTFB].some((n) => n !== undefined),
    )
    .transform((v) => {
      if (v.INP === undefined) v.inpTarget = undefined
      // Event Timing rounds to 8 ms. Keep in sync with page_vitals_latest.
      if (v.inpParts) {
        const total = v.inpParts.reduce((sum, ms) => sum + ms, 0)
        if (v.INP === undefined || total > 60000 || Math.abs(total - v.INP) > 8)
          v.inpParts = undefined
      }
      return v
    }),
  z.object({
    kind: z.enum(['error', 'rejection']),
    message: z.string().max(300),
    script: z.string().max(300).default(''),
    line: part,
    col: part,
    frames: z
      .array(
        z.object({
          name: z.string().max(80),
          script: z.string().max(200),
          line: part,
          col: part,
        }),
      )
      .max(8)
      .catch([]),
  }),
  z.object({
    kind: z.literal('click'),
    x: coordinateSchema,
    y: coordinateSchema,
    target: z
      .string()
      .max(220)
      .regex(/^(a|button|summary):\d{1,6}(?:\.\d{1,6}){0,31}$/)
      .optional()
      .catch(undefined),
  }),
  z.object({
    kind: z.literal('scroll'),
    y: percentSchema,
  }),
])

export type SignalPayload = z.infer<typeof signalPayloadSchema>

export const clickSourceSchema = z.enum([
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'ttclid',
])
export type ClickSource = z.infer<typeof clickSourceSchema>

const touchSchema = z.object({
  referrer_host: z.string().max(255).default(''),
  click_source: clickSourceSchema.optional(),
  utm: z.object({
    source: z.string().max(200).optional(),
    medium: z.string().max(200).optional(),
    campaign: z.string().max(200).optional(),
  }),
})

const pageEventSchema = logRecordBaseSchema.extend({
  page_id: uuidSchema,
  session_seq: uint32Schema.optional(),
  event_ms: eventMsSchema.optional(),
  automated: z.boolean().default(false),
  type: z.enum(['pageview', 'event', 'snapshot', 'identify', 'signal']),
  signal: signalPayloadSchema.optional(),
  user_id: z.string().trim().min(1).max(128).optional(),
  anonymous_id: uuidSchema.optional(),
  common: propsSchema.default({}),
  dropped_props: z.array(z.object({
    key: z.string().max(64),
    reason: z.enum(propertyDropReasons),
  })).max(50).optional(),
  timezone: z.string().max(80).optional(),
  previous_path: z.string().max(1024).optional(),
  viewport_width: nonNegativeIntSchema.optional(),
  viewport_height: nonNegativeIntSchema.optional(),
  app_version: z.string().max(64).optional(),
  environment: z.string().max(64).optional(),
  title: z.string().max(512).default(''),
  fingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional()
    .catch(undefined),
  status: z.literal(404).optional(),
  visible_ms: uint32Schema.optional(),
  scroll_pct: percentSchema.optional(),
  screen_width: nonNegativeIntSchema.optional(),
  screen_height: nonNegativeIntSchema.optional(),
  language: z.string().max(64).default(''),
  referrer: z.string().max(1024).default(''),
  click_source: clickSourceSchema.optional(),
  first: touchSchema.optional(),
  last_non_direct: touchSchema.optional(),
  props: propsSchema.default({}),
  automatic: z.boolean().default(false),
  name: z.string().trim().min(1).max(128).optional(),
  referrer_host: z.string().max(255).default(''),
  utm: z
    .object({
      source: z.string().max(200).optional(),
      medium: z.string().max(200).optional(),
      campaign: z.string().max(200).optional(),
      term: z.string().max(200).optional(),
      content: z.string().max(200).optional(),
    })
    .optional(),
})

const pageSchema = pageEventSchema.pick({
  anonymous_id: true, automated: true, timezone: true, language: true,
  referrer: true, referrer_host: true, utm: true, click_source: true,
  first: true, last_non_direct: true, screen_width: true, screen_height: true,
  viewport_width: true, viewport_height: true, app_version: true, environment: true,
}).extend({
  session_id: uuidSchema, visitor_id: uuidSchema.optional(),
  session_start: eventMsSchema, session_seq: uint32Schema, page_time: eventMsSchema,
  entry_path: pathSchema, first_seen_at: eventMsSchema.optional(), visit_count: uint32Schema.optional(),
})

export const eventsEnvelopeSchema = siteEnvelopeSchema.extend({
  page: pageSchema.optional(),
  sdk_version: z.string().max(64),
  sdk_variant: z.enum(['full', 'lite']).optional(),
  events: z
    .array(
      pageEventSchema.refine(
        (e) =>
          (e.type !== 'pageview' || e.event_id === e.page_id) &&
          (e.type !== 'event' || !!e.name) &&
          (e.type !== 'signal' || !!e.signal) &&
          (e.type !== 'identify' || !!(e.user_id)) &&
          (!e.automatic ||
            (e.type === 'event' &&
              ['form', 'download', 'outbound'].includes(e.name!))),
      ),
    )
    .min(1)
    .max(20),
})

export const botRequestSchema = logRecordBaseSchema.extend({
  host: hostSchema,
  status: z.number().int().min(100).max(599),
  agent: z.string(),
  platform: z.string(),
  purpose: z.string(),
  verification: z.enum(['declared', 'verified', 'mismatch']),
})

export const botsEnvelopeSchema = z.object({
  host: hostSchema.optional(),
  requests: z.array(botRequestSchema).max(200),
})

export const replayChunkSchema = siteEnvelopeSchema.extend({
  page: pageSchema.optional(),
  page_id: uuidSchema,
  user_id: pageEventSchema.shape.user_id,
  grant: z.string().max(150),
  path: pathSchema,
  seq: uint16Schema,
  event_ms: eventMsSchema.optional(),
  started_ms: nonNegativeIntSchema,
  ended_ms: nonNegativeIntSchema,
  viewport_width: uint16Schema,
  viewport_height: uint16Schema,
  events: z
    .array(
      z.object({
        type: z.number().int().min(0).max(6),
        timestamp: nonNegativeIntSchema,
        data: z.looseObject({}),
      }),
    )
    .min(1),
})
