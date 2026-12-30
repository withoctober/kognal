import { createFileRoute, redirect } from '@tanstack/react-router'
import { signalSearch } from '../api/signals'
import { sharedSearch } from '../lib/replays'

export const Route = createFileRoute('/sites/$siteId/heatmaps')({
  validateSearch: signalSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: '/sites/$siteId/replays',
      params,
      search: {
        ...sharedSearch.parse(search),
        tab: 'heatmaps',
        selected: search.selected,
      },
      replace: true,
    })
  },
})
