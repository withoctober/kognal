import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { defaultsSchema } from '../lib/settings'
import {
  changeCredentials,
  endOtherSessions,
  requireAdmin,
} from '../server/auth.server'
import { ipHash, publicIP } from '../server/collection.server'

export const saveName = createServerFn({ method: 'POST' })
  .validator(z.string().trim().max(60))
  .handler(async ({ data }) => {
    await requireAdmin()
    await sql`UPDATE admin SET display_name=${data}`
  })

export const updateCredentials = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      currentPassword: z.string().min(1).max(512),
      change: z.union([
        z.strictObject({
          email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
        }),
        z.strictObject({ password: z.string().min(12).max(512) }),
      ]),
    }),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    return changeCredentials(data.currentPassword, data.change)
  })

export const logoutOthers = createServerFn({ method: 'POST' }).handler(
  async () => {
    await requireAdmin()
    await endOtherSessions()
  },
)

export const saveHome = createServerFn({ method: 'POST' })
  .validator(z.union([z.enum(['last', 'all']), z.uuid()]))
  .handler(async ({ data }) => {
    await requireAdmin(data === 'last' || data === 'all' ? undefined : data)
    await sql`UPDATE admin SET home=${data}`
  })

export const saveDefaults = createServerFn({ method: 'POST' })
  .validator(defaultsSchema)
  .handler(async ({ data }) => {
    await requireAdmin()
    if (data.timezone !== 'browser')
      new Intl.DateTimeFormat('en', { timeZone: data.timezone })
    await sql`UPDATE admin SET dashboard_defaults=${sql.json(data)}`
  })

export const getGlobalIPs = createServerFn().handler(async () => {
  await requireAdmin()
  const [row] = await sql<
    { global_ip_hashes: string[] }[]
  >`SELECT global_ip_hashes FROM admin`
  return row.global_ip_hashes
})

export const changeGlobalIP = createServerFn({ method: 'POST' })
  .validator(
    z.union([
      z.strictObject({ add: z.string().trim().min(1).max(45) }),
      z.strictObject({ remove: z.string().regex(/^[a-f0-9]{64}$/) }),
    ]),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    if ('remove' in data) {
      await sql`UPDATE admin SET global_ip_hashes=array_remove(global_ip_hashes,${data.remove})`
      return null
    }
    if (!publicIP(data.add)) return 'errors.INVALID_PUBLIC_IP'
    const [admin] = await sql`SELECT visitor_secret FROM admin`
    const hash = ipHash(admin.visitor_secret, 'global', data.add)
    const result =
      await sql`UPDATE admin SET global_ip_hashes=array_append(global_ip_hashes,${hash})
      WHERE cardinality(global_ip_hashes)<100 AND NOT (${hash}=ANY(global_ip_hashes))`
    if (!result.count) {
      const [row] =
        await sql`SELECT ${hash}=ANY(global_ip_hashes) AS present FROM admin`
      return row.present ? 'settings.duplicateIP' : 'errors.IP_LIMIT'
    }
    return null
  })
