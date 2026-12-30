import {
  getCookie,
  setCookie,
  deleteCookie,
  getRequestIP,
  getRequestProtocol,
} from '@tanstack/react-start/server'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { sql } from '../../scripts/database.mjs'
import { hashPassword } from '../../scripts/password.mjs'
import { defaultsSchema } from '../lib/settings'
import { loginLimiter, withScryptLimit } from './security.server'
const cookie = 'kognal_session'
function digest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

async function verifyPassword(password: string, email?: string) {
  const ip = (
    getRequestIP({ xForwardedFor: process.env.TRUST_PROXY === '1' }) ?? 'local'
  ).replace(/^::ffff:/i, '')
  if (!loginLimiter.check(ip).allowed) return 'LOGIN_LIMIT' as const
  const [admin] = await sql<
    { email: string; password_hash: string }[]
  >`SELECT email,password_hash FROM admin`
  if (!admin) return false
  const hash = await withScryptLimit(() =>
    hashPassword(password, admin.password_hash.split(':')[0]),
  )
  if (
    !timingSafeEqual(Buffer.from(hash), Buffer.from(admin.password_hash)) ||
    (email !== undefined && email.toLowerCase() !== admin.email)
  )
    return false
  loginLimiter.reset(ip)
  return admin
}

export async function signIn(email: string, password: string) {
  const admin = await verifyPassword(password, email)
  if (!admin || admin === 'LOGIN_LIMIT') return admin
  const token = randomBytes(32).toString('hex')
  await sql`DELETE FROM sessions WHERE expires_at<=now()`
  // Prevent a concurrent password change from leaving an old login active.
  const result = await sql`INSERT INTO sessions
    SELECT ${digest(token)},now()+interval '30 days' FROM admin
    WHERE password_hash=${admin.password_hash} AND email=${admin.email} FOR SHARE`
  if (!result.count) return false
  setCookie(cookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure:
      getRequestProtocol({
        xForwardedProto: process.env.TRUST_PROXY === '1',
      }) === 'https',
    path: '/',
    maxAge: 2592000,
  })
  return true
}
export async function signOut() {
  await sql`DELETE FROM sessions WHERE digest=${digest(getCookie(cookie) ?? '')}`
  deleteCookie(cookie, { path: '/' })
}
export async function account() {
  const token = getCookie(cookie)
  if (!token) return null
  const [user] = await sql<
    {
      email: string
      display_name: string
      home: string
      last_site: string | null
      dashboard_defaults: unknown
    }[]
  >`SELECT email,display_name,home,last_site,dashboard_defaults FROM admin
 WHERE EXISTS (SELECT 1 FROM sessions WHERE digest=${digest(token)} AND expires_at>now())`
  if (!user) return null
  const sites = await sql<
    { id: string; host: string; timezone: string; public_key: string }[]
  >`SELECT id,host,timezone,public_key FROM sites ORDER BY host`
  const { dashboard_defaults, ...profile } = user
  return {
    ...profile,
    defaults: defaultsSchema.parse(dashboard_defaults),
    sites: Array.from(sites),
  }
}
export async function requireAdmin(siteId?: string) {
  const user = await account()
  if (!user) throw new Error('登录已过期')
  if (siteId && !user.sites.some((s) => s.id === siteId))
    throw new Error('站点不存在')
  return user
}

export async function endOtherSessions() {
  const current = digest(getCookie(cookie) ?? '')
  await sql`DELETE FROM sessions WHERE digest<>${current}
    AND EXISTS (SELECT 1 FROM sessions WHERE digest=${current} AND expires_at>now())`
}

export async function changeCredentials(
  currentPassword: string,
  change: { email: string } | { password: string },
) {
  const admin = await verifyPassword(currentPassword)
  if (admin === 'LOGIN_LIMIT') return 'errors.LOGIN_LIMIT'
  if (!admin) return 'settings.wrongPassword'
  if ('password' in change && change.password === currentPassword)
    return 'settings.samePassword'
  const hash =
    'password' in change
      ? await withScryptLimit(() => hashPassword(change.password))
      : null
  const current = digest(getCookie(cookie) ?? '')
  return sql.begin(async (tx) => {
    const updated = await tx`UPDATE admin SET
      email=${'email' in change ? change.email : admin.email},
      password_hash=${hash ?? admin.password_hash}
      WHERE password_hash=${admin.password_hash} AND email=${admin.email}
      AND EXISTS (SELECT 1 FROM sessions WHERE digest=${current} AND expires_at>now())`
    if (!updated.count) return 'common.couldntSavePleaseTryAgain'
    if (hash) await tx`DELETE FROM sessions WHERE digest<>${current}`
    return null
  })
}
