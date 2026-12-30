import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/releases/compare')({
  server: {
    handlers: {
      GET: ({ request }) =>
        queryApi(request, { kind: 'releases', action: 'compare' }),
      POST: ({ request }) =>
        queryApi(request, { kind: 'releases', action: 'compare' }),
    },
  },
})
