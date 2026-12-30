import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/schema/$table')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        queryApi(request, { kind: 'schema', table: params.table }),
    },
  },
})
