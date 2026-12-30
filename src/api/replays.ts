import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { replaySearch } from '../lib/replays'
import { requestSchema } from '../model'
import { requireAdmin } from '../server/auth.server'
import { list, detail, remove } from '../server/replays/read.server'
import { sql } from '../../scripts/database.mjs'

const visit = z.object({ siteId: z.uuid(), visitId: z.uuid() })
export const listReplays = createServerFn({ method: 'POST' })
  .validator(
    replaySearch.extend({
      siteId: z.uuid(),
      countOnly: z.boolean().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const account = await requireAdmin(data.siteId)
    const site = account.sites.find((s) => s.id === data.siteId)!
    const [row] =
      await sql`SELECT options->'replay'->>'enabled'='true' AS enabled FROM sites WHERE id=${site.id}`
    return {
      enabled: !!row.enabled,
      ...(await list(
        requestSchema.parse(data),
        site.timezone,
        data.cursor,
        data.minDuration,
        data.countOnly,
      )),
    }
  })
export const getReplayDetail = createServerFn({ method: 'POST' })
  .validator(visit)
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    return detail(data.siteId, data.visitId)
  })
export const deleteReplay = createServerFn({ method: 'POST' })
  .validator(visit)
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await remove(data.siteId, data.visitId)
  })
