import { z } from 'zod'
import { propertyName } from './properties.ts'

const list = z.array(z.string().trim().min(1).max(255)).max(100).default([])
const propertyKeys = z.array(z.string().regex(propertyName)).max(32)
export const analyticsSchema = z.object({
  queryKeys: list,
  propertyMode: z.enum(['auto', 'allowlist', 'blocklist']).optional(),
  keys: propertyKeys.default([]),
  blockedKeys: propertyKeys.default([]),
  retention: z.boolean().default(false),
  performance: z.boolean().default(false),
  heatmaps: z.boolean().default(false),
  first: z.boolean().default(false),
  outbound: z.boolean().default(false),
  download: z.boolean().default(false),
  form: z.boolean().default(false),
})
export const optionsSchema = z.object({
  site: z
    .object({
      hosts: list, // 允许的额外子域名
      paths: list, // 流量排除路径（仅服务端，不下发浏览器）
      sources: list, // 排除来源
      excludedReferrers: list, // 引荐排除域名（保留访问但忽略该引荐来源，如支付回调）
      ipHashes: list, // 排除 IP 哈希
    })
    .prefault({}),
  analytics: analyticsSchema
    .transform((a) => ({
      ...a,
      // Sites configured before modes existed only stored the allowlist.
      propertyMode: a.propertyMode ?? (a.keys.length ? 'allowlist' : 'auto'),
    }))
    .prefault({}),
  alerts: z
    .object({
      suspicious: z.boolean().default(false),
      bots: z.boolean().default(false),
      anomalies: z.boolean().default(false),
      suspiciousPct: z.number().min(1).max(100).default(20),
      botCount: z.number().int().min(1).default(100),
      minimum: z.number().int().min(1).default(50),
      cooldown: z.number().int().min(0).max(10080).default(60),
    })
    .prefault({}),
  replay: z
    .object({
      enabled: z.boolean().default(false),
      sampleRate: z.number().min(0.01).max(1).default(0.1),
      retentionDays: z.number().int().min(1).max(90).default(14),
      maskAllInputs: z.boolean().default(true),
      maskAllText: z.boolean().default(true),
      blockSelector: z.string().max(255).default('.kognal-block'),
      excludePaths: list, // 仅用于回放的排除路径，会下发至前端
      maxDurationMin: z.number().int().min(5).max(120).default(30),
    })
    .prefault({}),
})
export type Options = z.infer<typeof optionsSchema>
export const propsSchema = z.record(
  z.string().max(64),
  z.union([z.string().max(512), z.boolean(), z.number()]),
)
export type Props = z.infer<typeof propsSchema>
export const stepSchema = z
  .object({
    kind: z.enum(['pageview', 'event']),
    value: z.string().trim().min(1).max(1024),
    props: propsSchema.default({}),
  })
  .refine((s) =>
    s.kind === 'pageview'
      ? s.value.startsWith('/') && !Object.keys(s.props).length
      : s.value.length <= 128,
  )
export type Step = z.infer<typeof stepSchema>
export type Funnel = { id: string; label: string; steps: Step[] }
export { excludedPath } from './excluded-path.ts'
export { cleanPath } from './page-path.ts'
export function cleanReferrer(input: string, keys: string[]) {
  if (!URL.canParse(input)) return ''
  const url = new URL(input)
  if (!['https:', 'http:'].includes(url.protocol)) return ''
  const query = new URLSearchParams()
  for (const k of keys)
    if (url.searchParams.has(k))
      query.set(k, url.searchParams.get(k)!.slice(0, 200))
  return (
    url.origin +
    (url.pathname === '/' ? '' : url.pathname) +
    (query.size ? '?' + query : '')
  ).slice(0, 1024)
}
export function parseProps(raw: string): Props {
  if (!raw.trim()) return {}
  const [key, ...parts] = raw.split('=')
  if (!key.trim() || !parts.length) throw Error('请按 属性名=值 填写')
  const input = parts.join('=').trim()
  let value: unknown = input
  try {
    value = JSON.parse(input)
  } catch {}
  return propsSchema.parse({ [key.trim()]: value })
}
export function propText(props: Props) {
  return Object.entries(props)
    .map(([k, v]) => k + '=' + JSON.stringify(v))
    .join(', ')
}
