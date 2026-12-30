import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { analyticsSchema, optionsSchema } from '../lib/collection'
import {
  newSite,
  replayPatch,
  goalSchema,
  funnelSchema,
  segmentSchema,
  annotationSchema,
  annotationPatch,
} from '../lib/management'
import { statsInput } from '../model'
import {
  authenticate,
  authorizedSites,
  createSiteToken,
  json,
  listSiteTokens,
  revokeSiteToken,
} from './tokens.server'
import { autoBindSite } from './site-bindings.server'
import { providers as integrationProviders } from '../lib/integration-accounts'
import { readBody } from './http.server'
import { managedEvents } from './diagnostics.server'
import { changeIssue } from './errors.server'
import {
  listAnnotations,
  removeAnnotation,
  createAnnotation,
  updateAnnotation,
} from './annotations.server'
import { issueStatus } from '../lib/issues'
import { logError } from './logger.server'
import {
  addSite,
  ensureEventGoal,
  removeEventGoal,
  updateOptions,
  writeGoal,
  writeFunnel,
  writeSegment,
  removeRule,
  listRules,
} from './management.server'

const analytics = analyticsSchema.shape
const patch = z
  .strictObject({
    replay: replayPatch.refine((data) => Object.keys(data).length > 0).optional(),
    hosts: optionsSchema.shape.site.unwrap().shape.hosts.unwrap().optional(),
    excludedReferrers: optionsSchema.shape.site
      .unwrap()
      .shape.excludedReferrers.unwrap()
      .optional(),
    queryKeys: analytics.queryKeys.unwrap().optional(),
    propertyMode: analytics.propertyMode,
    keys: analytics.keys.unwrap().optional(),
    blockedKeys: analytics.blockedKeys.unwrap().optional(),
    retention: z.boolean().optional(),
    first: z.boolean().optional(),
    performance: z.boolean().optional(),
    heatmaps: z.boolean().optional(),
    outbound: z.boolean().optional(),
    form: z.boolean().optional(),
    download: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0)
const tokenCreateSchema = z.strictObject({
  name: z.string().trim().min(1).max(64),
  scope: z.enum(['site', 'annotations']).default('site'),
  expires: z.iso.datetime({ offset: true }).optional(),
})
const autoBindSchema = z
  .strictObject({
    providers: z.array(z.enum(integrationProviders)).min(1).max(3).optional(),
    replace: z.boolean().optional(),
  })
  .default({})
const segment = segmentSchema
  .extend({
    conditions: statsInput.shape.filters
      .unwrap()
      .refine((data) => Object.keys(data).length > 0),
  })
  .strict()
const kinds = z.enum(['goals', 'funnels', 'segments'])
const issueKeySchema = z.string().regex(/^\d{1,20}$/)
const issuePatchSchema = z.strictObject({ status: issueStatus })

async function siteDetails(siteId: string) {
  const [row] =
    await sql`SELECT id,host,timezone,public_key,options FROM sites WHERE id=${siteId}`
  if (!row) return json({ error: '站点不存在' }, 404)
  const { site, analytics, replay } = optionsSchema.parse(row.options)
  return json({
    id: row.id,
    host: row.host,
    timezone: row.timezone,
    publicKey: row.public_key,
    hosts: site.hosts,
    excludedReferrers: site.excludedReferrers,
    analytics,
    replay,
  })
}

export async function sitesApi(
  request: Request,
  params: { siteId?: string; kind?: string; id?: string } = {},
) {
  try {
    const access = await authenticate(request)
    if (access instanceof Response) return access
    const { method } = request
    const { siteId, id } = params
    if (method === 'GET' && !siteId)
      return json({ sites: await authorizedSites(access.siteId) })
    const siteAnnotationsOnly =
      access.scope === 'annotations' &&
      params.kind === 'annotations' &&
      !id &&
      (method === 'GET' || method === 'POST') &&
      !!siteId &&
      access.siteId === siteId
    if (
      !siteAnnotationsOnly &&
      (access.scope === 'site' ||
        access.scope === 'annotations' ||
        (method !== 'GET' && access.scope !== 'manage'))
    )
      return json({ error: '令牌无此权限' }, 403)
    if (siteId) z.uuid().parse(siteId)
    if (id && params.kind !== 'errors') z.uuid().parse(id)
    let data: unknown
    if (method !== 'GET' && method !== 'DELETE') {
      const body = await readBody(request, 65536)
      if (!body) return json({ error: '请求过大' }, 413)
      const text = body.toString().trim()
      data = text ? JSON.parse(text) : {}
    }
    if (!siteId) {
      const result = await addSite(newSite.parse(data))
      if (!result.id) return json({ error: result.error }, 400)
      return await siteDetails(result.id)
    }
    if (!params.kind && method === 'GET') return await siteDetails(siteId)
    const [site] = await authorizedSites(siteId)
    if (!site) return json({ error: '站点不存在' }, 404)
    if (!params.kind) {
      const { hosts, excludedReferrers, replay, ...analytics } =
        patch.parse(data)
      const result = await updateOptions(siteId, site.host, {
        section: 'general',
        site: { hosts, excludedReferrers },
        analytics,
        replay,
      })
      if (typeof result === 'string') return json({ error: result }, 400)
      return await siteDetails(siteId)
    }
    if (params.kind === 'tokens') {
      if (access.scope !== 'manage') return json({ error: '令牌无此权限' }, 403)
      if (method === 'GET' && !id)
        return json({ tokens: await listSiteTokens(siteId) })
      if (method === 'POST' && !id) {
        const parsed = tokenCreateSchema.parse(data)
        if (parsed.expires && Date.parse(parsed.expires) <= Date.now())
          return json({ error: '到期时间须晚于当前时间' }, 400)
        return json(
          await createSiteToken(
            siteId,
            parsed.name,
            parsed.scope,
            parsed.expires,
          ),
        )
      }
      if (method === 'DELETE' && id) {
        const deleted = await revokeSiteToken(siteId, id)
        return deleted
          ? json({ id, deleted })
          : json({ error: '令牌不存在' }, 404)
      }
      return json({ error: '不支持的请求方法' }, 405)
    }
    if (params.kind === 'bindings' && !id) {
      if (access.scope !== 'manage') return json({ error: '令牌无此权限' }, 403)
      if (method !== 'POST') return json({ error: '不支持的请求方法' }, 405)
      return json(await autoBindSite(siteId, site.host, autoBindSchema.parse(data)))
    }
    if (params.kind === 'events' && !id) {
      if (method === 'GET') return json({ events: await managedEvents(siteId) })
      const { name, keyEvent } = z.strictObject({
        name: z.string().trim().min(1).max(128),
        keyEvent: z.boolean(),
      }).parse(data)
      if (keyEvent) await ensureEventGoal(siteId, name)
      else await removeEventGoal(siteId, name)
      return json({ name, keyEvent })
    }
    if (params.kind === 'errors' && id) {
      if (method !== 'PUT' && method !== 'PATCH')
        return json({ error: '不支持的请求方法' }, 405)
      const key = issueKeySchema.parse(id)
      const { status } = issuePatchSchema.parse(data)
      try {
        await changeIssue(siteId, key, status)
      } catch (error) {
        if (error instanceof Error && error.message === '未找到错误记录')
          return json({ error: error.message }, 404)
        throw error
      }
      return json({ issueKey: key, status })
    }
    if (params.kind === 'annotations') {
      if (method === 'GET' && !id) {
        const search = Object.fromEntries(new URL(request.url).searchParams)
        return json({ annotations: await listAnnotations(siteId, search) })
      }
      if (method === 'DELETE' && id) {
        const deleted = await removeAnnotation(siteId, id)
        return deleted
          ? json({ id, deleted })
          : json({ error: '锚点不存在' }, 404)
      }
      if (method === 'POST' && !id) {
        const created = await createAnnotation(
          siteId,
          annotationSchema.parse(data),
        )
        return json(created)
      }
      if ((method === 'PUT' || method === 'PATCH') && id) {
        const updated = await updateAnnotation(
          siteId,
          annotationPatch.parse(data),
          id,
        )
        return updated ? json(updated) : json({ error: '锚点不存在' }, 404)
      }
      return json({ error: '不支持的请求方法' }, 405)
    }
    const kind = kinds.parse(params.kind)
    if (method === 'GET') return json({ [kind]: await listRules(siteId, kind) })
    if (method === 'DELETE' && id) {
      const deleted = await removeRule(siteId, kind, id, true)
      return deleted
        ? json({ id, deleted })
        : json({ error: '规则不存在' }, 404)
    }
    const saved =
      kind === 'goals'
        ? await writeGoal(siteId, goalSchema.strict().parse(data), id)
        : kind === 'funnels'
          ? await writeFunnel(siteId, funnelSchema.strict().parse(data), id)
          : await writeSegment(siteId, segment.parse(data), id, true)
    return saved ? json({ id: saved }) : json({ error: '规则不存在' }, 404)
  } catch (error) {
    if (error instanceof z.ZodError)
      return json(
        {
          error: '参数无效',
          fields: error.issues.map((i) => i.path.join('.')),
        },
        400,
      )
    if (error instanceof SyntaxError)
      return json({ error: '请求格式无效' }, 400)
    if ((error as { code?: string }).code === '23505')
      return json({ error: '规则已存在' }, 409)
    logError('sites.api_failed', error)
    return json({ error: '站点管理暂不可用' }, 503)
  }
}
