import { createFileRoute } from '@tanstack/react-router'
import { sitesApi } from '../server/sites-api.server'

export const Route = createFileRoute('/api/v1/sites/$siteId/$kind/')({
  server: {
    handlers: {
      GET: ({ request, params }) => sitesApi(request, params),
      POST: ({ request, params }) => sitesApi(request, params),
    },
  },
})
