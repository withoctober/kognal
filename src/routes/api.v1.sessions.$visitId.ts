import { createFileRoute } from '@tanstack/react-router'
import { queryApi } from '../server/query-api.server'

export const Route = createFileRoute('/api/v1/sessions/$visitId')({
  server: {
    handlers: {
      GET: ({ request, params }) =>
        queryApi(request, { kind: 'sessions', visitId: params.visitId }),
    },
  },
})
