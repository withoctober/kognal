import { z } from 'zod'

export function landingPage(user: {
  home: string
  last_site: string | null
  sites: { id: string }[]
}) {
  if (user.home === 'all') return '/sites'
  const site =
    user.sites.find((s) => s.id === user.home) ??
    user.sites.find((s) => s.id === user.last_site) ??
    user.sites[0]
  return site ? '/sites/' + site.id + '/analytics' : '/sites/new'
}

export const defaultsSchema = z.object({
  timezone: z.string().max(80).default('browser'),
  period: z.enum(['today', 'yesterday', '7d', '30d', '90d']).default('30d'),
  compare: z.enum(['off', 'previous', 'yoy']).default('off'),
  refresh: z.literal([0, 30, 60, 300]).default(60),
  remember: z.boolean().default(true),
})
export type Defaults = z.infer<typeof defaultsSchema>

export function dashboardSearch(search: object, { period, compare }: Defaults) {
  return Object.keys(search).length ? search : { period, compare }
}
