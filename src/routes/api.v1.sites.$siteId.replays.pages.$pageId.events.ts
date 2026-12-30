import { createFileRoute } from '@tanstack/react-router'
import { requireAdmin } from '../server/auth.server'
import { streamPage } from '../server/replays/read.server'
import { z } from 'zod'

export const Route = createFileRoute(
  '/api/v1/sites/$siteId/replays/pages/$pageId/events',
)({
  server: {
    handlers: {
      GET: async ({ request, params: { siteId, pageId } }) => {
        if (!z.uuid().safeParse(pageId).success)
          return new Response(null, { status: 400 })
        try {
          await requireAdmin(siteId)
        } catch {
          return new Response(null, { status: 403 })
        }
        return streamPage(
          siteId,
          pageId,
          request.headers.get('accept-encoding')?.includes('gzip') ?? false,
          new URL(request.url).searchParams.get('firstChunk') === '1',
        )
      },
    },
  },
})
