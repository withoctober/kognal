import { createFileRoute } from '@tanstack/react-router'
import { ingest } from '../server/collect.server'
import { collect } from '../server/http.server'

export const Route = createFileRoute('/api/v1/collect/events')({
  server: {
    handlers: {
      POST: ({ request }) => collect(ingest, request),
      OPTIONS: ({ request }) => collect(ingest, request),
    },
  },
})
