import { z } from 'zod'

export const issueStatus = z.enum(['active', 'resolved', 'ignored'])
export type IssueStatus = z.infer<typeof issueStatus>
export const issueLabels = {
  active: 'errors.open',
  resolved: 'errors.resolved',
  ignored: 'errors.ignored',
}
export const issueFilters = z.object({
  state: issueStatus.or(z.literal('all')).optional().catch(undefined),
  keyword: z.string().trim().max(100).optional().catch(undefined),
  order: z
    .enum(['occurrences', 'visits', 'visitors', 'latest', 'first'])
    .optional()
    .catch(undefined),
  pageIndex: z.number().int().min(0).max(100000).optional().catch(undefined),
})
export type IssueSearch = z.infer<typeof issueFilters>
export const issuePageSize = 20
