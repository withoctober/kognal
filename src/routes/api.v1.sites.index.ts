import { createFileRoute } from '@tanstack/react-router'
import { sitesApi } from '../server/sites-api.server'

export const Route = createFileRoute('/api/v1/sites/')({
  server: {
    handlers: {
      GET: ({ request }) => sitesApi(request),
      POST: ({ request }) => sitesApi(request),
    },
  },
})
