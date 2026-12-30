import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { requireAdmin } from '../server/auth.server'
import { createShareSchema, type Section } from '../lib/shares'
import { createLink } from '../server/shares.server'

export const createShare = createServerFn({ method: 'POST' })
  .validator(createShareSchema)
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    return createLink(data)
  })
export const listShares = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAdmin(data)
    return Array.from(
      await sql<
        {
          id: string
          label: string
          reports: Section[]
          protected: boolean
          expires: Date | null
        }[]
      >`
    SELECT id,label,reports,password_hash IS NOT NULL AS protected,expires_at AS expires
    FROM report_shares WHERE site_id=${data} ORDER BY created_at DESC`,
    )
  })
export const revokeShare = createServerFn({ method: 'POST' })
  .validator(z.object({ siteId: z.uuid(), id: z.uuid() }))
  .handler(async ({ data }) => {
    await requireAdmin(data.siteId)
    await sql`DELETE FROM report_shares WHERE site_id=${data.siteId} AND id=${data.id}`
  })
