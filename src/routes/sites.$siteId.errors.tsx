import { createFileRoute, redirect } from '@tanstack/react-router'
import { signalSearch } from '../api/signals'

export const Route = createFileRoute('/sites/$siteId/errors')({
  validateSearch: signalSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/sites/$siteId/performance',
      params,
      search: { ...search, tab: 'errors' },
      replace: true,
    })
  },
})
