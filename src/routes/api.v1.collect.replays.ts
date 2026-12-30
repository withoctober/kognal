import { createFileRoute } from '@tanstack/react-router'
import { upload } from '../server/replays/upload.server'
import { collect } from '../server/http.server'

export const Route = createFileRoute('/api/v1/collect/replays')({
  server: {
    handlers: {
      POST: ({ request }) => collect(upload, request),
      OPTIONS: ({ request }) => collect(upload, request),
    },
  },
})
