import { createI18n, resolveLocale, localeCookie } from '../i18n/index'
import { randomBytes } from 'node:crypto'
import { PostgresError } from 'postgres'
import {
  getCookie,
  setCookie,
  deleteCookie,
} from '@tanstack/react-start/server'
import { requireAdmin } from './auth.server'
import {
  googleAuthorization,
  googleReady,
  MissingLinkedResources,
} from './google.server'
import { saveAccount } from './integration-accounts.server'
import { authorize } from './search-access.server'
import { safeEqualString } from './security.server'
import { logError } from './logger.server'

const cookie = 'kognal_google'
export function startGoogle(siteId: string, accountName?: string) {
  if (!googleReady()) throw Error('Google OAuth 未配置')
  const state = siteId + '.' + randomBytes(32).toString('hex')
  setCookie(cookie, accountName ? state + '|' + accountName : state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.GOOGLE_REDIRECT_URI!.startsWith('https:'),
    maxAge: 600,
    path: '/api/v1/google/callback',
  })
  return (
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID!,
      redirect_uri: process.env.GOOGLE_REDIRECT_URI!,
      scope: siteId.startsWith('adsense.')
        ? 'https://www.googleapis.com/auth/adsense.readonly'
        : 'https://www.googleapis.com/auth/webmasters.readonly',
      response_type: 'code',
      access_type: 'offline',
      prompt: accountName ? 'select_account consent' : 'consent',
      state,
    })
  )
}
export async function finishGoogle(request: Request) {
  const params = new URL(request.url).searchParams
  const state = params.get('state')
  const [pending, ...name] = (getCookie(cookie) ?? '').split('|')
  if (!state || !safeEqualString(pending, state))
    return new Response(
      createI18n(resolveLocale(getCookie(localeCookie))).t(
        'errors.AUTH_EXPIRED',
      ),
      { status: 400 },
    )
  deleteCookie(cookie, { path: '/api/v1/google/callback' })
  const siteId = state.split('.')[0]
  const provider = siteId === 'adsense' ? 'adsense' : 'google'
  const global = siteId === 'account' || siteId === 'adsense'
  const user = await requireAdmin(global ? undefined : siteId).catch(() => null)
  if (!user)
    return new Response(null, {
      status: 303,
      headers: { Location: '/login', 'Cache-Control': 'no-store' },
    })
  const code = params.get('code')
  const error = params.get('error')
  let status = error === 'access_denied' ? 'canceled' : 'failed'
  if (code && !error) {
    try {
      if (global) {
        const { token, resources } = await googleAuthorization(code, provider)
        const id = state.split('.')[1]
        if (resources.length) {
          status = 'save_failed'
          await saveAccount(
            provider,
            name.join('|'),
            token,
            resources,
            id === 'new' ? undefined : id,
          )
          status = 'connected'
        } else status = 'empty'
      } else {
        const site = user.sites.find((s) => s.id === siteId)!
        status = (await authorize(siteId, site.host, code))
          ? 'connected'
          : 'empty'
      }
    } catch (cause) {
      // The name may have been claimed while the user was at Google.
      if (
        cause instanceof PostgresError &&
        cause.code === '23505' &&
        cause.constraint_name === 'integration_accounts_provider_name_key'
      ) {
        status = 'duplicate'
      } else if (cause instanceof MissingLinkedResources) {
        status = 'missing'
      } else {
        logError('oauth.google_callback_failed', cause, { siteId })
      }
    }
  }
  return new Response(null, {
    status: 303,
    headers: {
      Location:
        (global ? '' : '/sites/' + siteId) +
        '/settings?' +
        provider +
        '=' +
        status +
        '#integrations',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    },
  })
}
