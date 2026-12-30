import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/connections/$provider/$action')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        queryApi(request, {
          kind: 'connections',
          provider: params.provider,
          action: params.action,
        }),
      POST: ({ request, params }) =>
        queryApi(request, {
          kind: 'connections',
          provider: params.provider,
          action: params.action,
        }),
    },
  },
})
