import { getCookie } from '@tanstack/react-start/server'
import { resolveLocale, localeCookie } from '../i18n'
import { createFileRoute } from '@tanstack/react-router'
import { requireAdmin } from '../server/auth.server'
import { exportReports } from '../server/export.server'
import { readBody } from '../server/http.server'
import { sameOriginRequest } from '../server/security.server'
import { searchSchema } from '../model'

export const Route = createFileRoute('/api/v1/sites/$siteId/export')({
  server: {
    handlers: {
      POST: async ({ params: { siteId }, request }) => {
        if (!sameOriginRequest(request))
          return new Response(null, { status: 403 })
        const user = await requireAdmin(siteId).catch(() => null)
        if (!user) return new Response(null, { status: 403 })
        const body = await readBody(request, 16384)
        if (!body) return new Response(null, { status: 413 })
        let raw: unknown = null
        try {
          raw = JSON.parse(body.toString())
        } catch {
          return new Response(null, { status: 400 })
        }
        const parsed = searchSchema.safeParse(raw)
        if (!parsed.success) return new Response(null, { status: 400 })
        const site = user.sites.find((s) => s.id === siteId)!
        const archive = await exportReports(
          { ...parsed.data, siteId },
          site.timezone,
          resolveLocale(
            request.headers.get('X-Kognal-Locale') ?? getCookie(localeCookie),
          ),
        )
        return new Response(new Uint8Array(archive), {
          headers: {
            'Content-Type': 'application/zip',
            'Cache-Control': 'private, no-store',
            'Content-Disposition': 'attachment; filename="kognal.zip"',
          },
        })
      },
    },
  },
})
