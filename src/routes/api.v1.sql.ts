import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/sql')({
  server: {
    handlers: {
      POST: ({ request }) => queryApi(request, { kind: 'sql' }),
    },
  },
})
