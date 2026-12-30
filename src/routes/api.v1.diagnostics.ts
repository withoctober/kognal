import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/diagnostics')({
  server: {
    handlers: {
      GET: ({ request }) => queryApi(request, { kind: 'diagnostics' }),
    },
  },
})
