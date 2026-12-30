import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/tokens')({
  beforeLoad: () => {
    throw redirect({ to: '/settings', hash: 'tokens', replace: true })
  },
})
