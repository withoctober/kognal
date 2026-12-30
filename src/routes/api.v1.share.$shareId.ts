import { createFileRoute } from '@tanstack/react-router'
import { readShare } from '../server/shares.server'
export const Route = createFileRoute('/api/v1/share/$shareId')({
  server: {
    handlers: {
      POST: ({ params, request }) => readShare(params.shareId, request),
    },
  },
})
