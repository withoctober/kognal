import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { account, signIn, signOut, requireAdmin } from '../server/auth.server'

export const getAccount = createServerFn().handler(() => account())
export const login = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      email: z.string().trim().max(254),
      password: z.string().max(512),
    }),
  )
  .handler(({ data }) => signIn(data.email, data.password))
export const logout = createServerFn({ method: 'POST' }).handler(async () => {
  await signOut()
})
export const rememberSite = createServerFn({ method: 'POST' })
  .validator(z.uuid())
  .handler(async ({ data }) => {
    await requireAdmin(data)
    await sql`UPDATE admin SET last_site=${data} WHERE last_site IS DISTINCT FROM ${data}`
  })
