import { createFileRoute } from '@tanstack/react-router'
import { sitesApi } from '../server/sites-api.server'

export const Route = createFileRoute('/api/v1/sites/$siteId/$kind/$id')({
  server: {
    handlers: {
      PUT: ({ request, params }) => sitesApi(request, params),
      PATCH: ({ request, params }) => sitesApi(request, params),
      DELETE: ({ request, params }) => sitesApi(request, params),
    },
  },
})
