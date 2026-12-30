import { useState, type ReactNode } from 'react'
import { I18nextProvider, useTranslation } from 'react-i18next'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { createI18n, resolveLocale, localeCookie } from '../i18n'
import {
  createRootRoute,
  useRouterState,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  redirect,
  type ErrorComponentProps,
} from '@tanstack/react-router'
import { landingPage } from '../lib/settings'
import { getAccount } from '../api/auth'
import enPublic from '../i18n/locales/en/public.json'
import zhPublic from '../i18n/locales/zh-CN/public.json'
import url from '../styles.css?url'
import { Header } from '../components/common'
import { Button } from '../components/ui/button'
import { Toaster } from '../components/ui/toast'
import { ConfirmHost } from '../components/ui/confirm'
import { TooltipProvider } from '../components/ui/tooltip'

const themeInitScript = `try{const t=localStorage.getItem('kognal.theme');if(t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme:dark)').matches))document.documentElement.classList.add('dark')}catch{}`

const defaultPublicUrl = 'https://kognal.com'
const defaultSupportEmail = 'support@kognal.com'

function normalizePublicUrl(value?: string | null) {
  const raw = value?.trim()
  if (!raw) return defaultPublicUrl
  try {
    return new URL(raw).origin
  } catch {
    return defaultPublicUrl
  }
}

const readRootData = createIsomorphicFn()
  .server(() => ({
    locale: resolveLocale(getCookie(localeCookie)),
    publicUrl: normalizePublicUrl(process.env.PUBLIC_URL),
    supportEmail: process.env.SUPPORT_EMAIL?.trim() || defaultSupportEmail,
  }))
  .client(() => ({
    locale: resolveLocale(document.documentElement.lang),
    publicUrl: normalizePublicUrl(
      document.documentElement.dataset.publicUrl,
    ),
    supportEmail:
      document.documentElement.dataset.supportEmail?.trim() ||
      defaultSupportEmail,
  }))

export const Route = createRootRoute({
  loader: () => readRootData(),
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
    ],
    links: [
      { rel: 'stylesheet', href: url },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
    ],
  }),
  beforeLoad: async ({ location }) => {
    const path = location.pathname
    if (path.startsWith('/share/') || path === '/privacy' || path === '/terms')
      return { user: null }
    const user = await getAccount()
    if (!user && path !== '/login' && path !== '/') {
      throw redirect({
        href: '/login?next=' + encodeURIComponent(location.href),
      })
    }
    if (user) {
      const id = path.split('/')[2]
      if (
        path === '/' ||
        path === '/login' ||
        (id && id !== 'new' && !user.sites.some((s) => s.id === id))
      ) {
        throw redirect({ href: landingPage(user) })
      }
    }
    return { user }
  },
  shellComponent: Shell,
  component: Root,
  errorComponent: RootError,
  notFoundComponent: NotFound,
})
const publicMeta: Record<
  string,
  {
    title: { en: string; 'zh-CN': string }
    description?: { en: string; 'zh-CN': string }
  }
> = {
  '/': {
    title: { en: enPublic.title, 'zh-CN': zhPublic.title },
    description: { en: enPublic.summary, 'zh-CN': zhPublic.summary },
  },
  '/privacy': {
    title: { en: enPublic.privacy, 'zh-CN': zhPublic.privacy },
    description: { en: enPublic.privacyIntro, 'zh-CN': zhPublic.privacyIntro },
  },
  '/terms': {
    title: { en: enPublic.terms, 'zh-CN': zhPublic.terms },
    description: { en: enPublic.termsIntro, 'zh-CN': zhPublic.termsIntro },
  },
}
function Shell({ children }: { children: ReactNode }) {
  const meta = useRouterState({
    select: (s) => publicMeta[s.location.pathname],
  })
  const { locale, publicUrl, supportEmail } = Route.useLoaderData()
  const [instance] = useState(() => createI18n(resolveLocale(locale)))
  const { i18n } = useTranslation(undefined, { i18n: instance })
  const lang = resolveLocale(i18n.language)
  return (
    <html
      lang={i18n.language}
      data-public-url={publicUrl}
      data-support-email={supportEmail}
      suppressHydrationWarning
    >
      <head>
        <title>{meta ? meta.title[lang] + ' · Kognal' : 'Kognal'}</title>
        {meta?.description && (
          <meta name="description" content={meta.description[lang]} />
        )}
        <HeadContent />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        <I18nextProvider i18n={instance}>
          <TooltipProvider>
            {children}
            <ConfirmHost />
            <Toaster />
          </TooltipProvider>
        </I18nextProvider>
        <Scripts />
      </body>
    </html>
  )
}
function NotFound() {
  const { t: tr } = useTranslation()
  return (
    <div className="mx-auto flex min-h-[60svh] max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-xl font-semibold">{tr('common.pageNotFound')}</h1>
      <p className="text-sm text-muted-foreground">
        {tr('common.pageNotFoundHint')}
      </p>
      <Button asChild size="sm">
        <Link to="/sites">{tr('common.backToSites')}</Link>
      </Button>
    </div>
  )
}
function RootError({ reset }: ErrorComponentProps) {
  const { t: tr } = useTranslation()
  return (
    <div className="mx-auto flex min-h-[60svh] max-w-md flex-col items-center justify-center gap-3 p-8 text-center">
      <h1 className="text-xl font-semibold">
        {tr('common.couldntDisplayThisPage')}
      </h1>
      <p className="text-sm text-muted-foreground">
        {tr('common.loadFailedHint')}
      </p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => reset()}>
          {tr('common.retry')}
        </Button>
        <Button asChild size="sm" variant="outline">
          <Link to="/sites">{tr('common.backToSites')}</Link>
        </Button>
      </div>
    </div>
  )
}
function Root() {
  const { user } = Route.useRouteContext()
  const inSite = useRouterState({
    select: (s) => s.matches.some((m) => m.routeId === '/sites/$siteId'),
  })
  if (!user) return <Outlet />
  return (
    <div className="mx-auto max-w-[1136px] px-3 pb-14 sm:px-5 lg:px-6">
      {!inSite && <Header email={user.email} name={user.display_name} />}
      <Outlet />
    </div>
  )
}
