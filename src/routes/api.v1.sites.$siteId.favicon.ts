import { createFileRoute } from '@tanstack/react-router'
import { requireAdmin } from '../server/auth.server'
import { favicon } from '../server/favicon.server'

export const Route = createFileRoute('/api/v1/sites/$siteId/favicon')({
  server: {
    handlers: {
      GET: async ({ params: { siteId } }) => {
        const user = await requireAdmin(siteId).catch(() => null)
        if (!user) return new Response(null, { status: 403 })
        return favicon(user.sites.find((s) => s.id === siteId)!.host)
      },
    },
  },
})
