import { createFileRoute } from '@tanstack/react-router'
import { config } from '../server/collection.server'
import { collect } from '../server/http.server'

export const Route = createFileRoute('/api/v1/collect/config')({
  server: {
    handlers: {
      GET: ({ request }) => collect(config, request),
      OPTIONS: ({ request }) => collect(config, request),
    },
  },
})
