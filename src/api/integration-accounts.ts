import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { newSite } from '../lib/management'
import { requireAdmin } from '../server/auth.server'
import { keyReady } from '../server/credentials.server'
import { googleReady } from '../server/google.server'
import { startGoogle } from '../server/oauth.server'
import {
  accountNameTaken,
  integrationLibrary,
  listZones,
  refreshAccount,
  saveAccount,
} from '../server/integration-accounts.server'
import { applyBindings } from '../server/site-bindings.server'

export const getAccounts = createServerFn({ method: 'POST' }).handler(
  async () => {
    await requireAdmin()
    return {
      ...(await integrationLibrary()),
      ready: keyReady(),
      google: googleReady(),
    }
  },
)

const name = z.string().trim().min(1).max(64)
export const changeAccount = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('cloudflare'),
        id: z.uuid().optional(),
        name,
        token: z.string().trim().min(1).max(1024),
      }),
      z.object({
        kind: z.enum(['google', 'adsense']),
        id: z.uuid().optional(),
        name,
      }),
      z.object({ kind: z.literal('rename'), id: z.uuid(), name }),
      z.object({ kind: z.literal('refresh'), id: z.uuid() }),
      z.object({ kind: z.literal('remove'), id: z.uuid() }),
    ]),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    switch (data.kind) {
      case 'cloudflare':
        await saveAccount(
          'cloudflare',
          data.name,
          data.token,
          await listZones(data.token),
          data.id,
        )
        break
      case 'google':
      case 'adsense':
        if (await accountNameTaken(data.kind, data.name, data.id))
          return { duplicate: true }
        return {
          url: startGoogle(
            (data.kind === 'google' ? 'account.' : 'adsense.') +
              (data.id ?? 'new'),
            data.name,
          ),
        }
      case 'rename':
        await sql`UPDATE integration_accounts SET name=${data.name} WHERE id=${data.id}`
        break
      case 'refresh':
        return { failed: !(await refreshAccount(data.id)) }
      case 'remove':
        await sql`DELETE FROM integration_accounts WHERE id=${data.id}`
        break
    }
    return {}
  })

export const choice = z.object({
  accountId: z.uuid(),
  resource: z.string().min(1),
})
export const bindingsSchema = z.object({
  cloudflare: choice.optional(),
  google: choice.optional(),
})
const rows = z
  .array(z.object({ host: newSite.shape.host, bindings: bindingsSchema }))
  .min(1)
export const batchSites = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('mode', [
      z.object({
        mode: z.literal('create'),
        timezone: newSite.shape.timezone,
        rows,
      }),
      z.object({ mode: z.literal('match'), rows }),
    ]),
  )
  .handler(async ({ data }) => {
    await requireAdmin()
    return applyBindings(
      data.rows,
      data.mode,
      data.mode === 'create' ? data.timezone : undefined,
    )
  })
