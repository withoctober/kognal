import { createFileRoute } from '@tanstack/react-router'
import { receiveBot } from '../server/bots.server'
import { collect } from '../server/http.server'

export const Route = createFileRoute('/api/v1/collect/bots')({
  server: {
    handlers: {
      POST: ({ request }) => collect(receiveBot, request),
      OPTIONS: ({ request }) => collect(receiveBot, request),
    },
  },
})
