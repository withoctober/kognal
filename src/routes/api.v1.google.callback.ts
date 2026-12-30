import { createFileRoute } from '@tanstack/react-router'
import { finishGoogle } from '../server/oauth.server'

export const Route = createFileRoute('/api/v1/google/callback')({
  server: { handlers: { GET: ({ request }) => finishGoogle(request) } },
})
