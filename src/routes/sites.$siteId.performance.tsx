import { createFileRoute } from '@tanstack/react-router'
import { signalSearch } from '../api/signals'
import { Signals } from '../components/signals'

export const Route = createFileRoute('/sites/$siteId/performance')({
  validateSearch: signalSearch,
  component: Page,
})

function Page() {
  const { siteId } = Route.useParams()
  const { user } = Route.useRouteContext()
  const navigate = Route.useNavigate()
  const search = Route.useSearch()
  return (
    <Signals
      siteId={siteId}
      mode="performance"
      zone={user!.sites.find((s) => s.id === siteId)!.timezone}
      search={search}
      apply={(values) =>
        void navigate({ search: { ...search, ...values }, resetScroll: false })
      }
    />
  )
}
