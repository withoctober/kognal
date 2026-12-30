import { createFileRoute, redirect } from '@tanstack/react-router'
export const Route = createFileRoute('/sites/$siteId/')({
  beforeLoad: ({ params, location }) => {
    throw redirect({
      to: '/sites/$siteId/analytics',
      params,
      search: location.search,
    })
  },
})
