import { createFileRoute } from '@tanstack/react-router'
import { stats } from '../server/stats.server'

export const Route = createFileRoute('/api/v1/stats')({
  server: {
    handlers: {
      GET: ({ request }) => stats(request),
      POST: ({ request }) => stats(request),
    },
  },
})
