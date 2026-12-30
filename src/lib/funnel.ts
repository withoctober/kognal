export const funnelWindows = {
  '30m': 30 * 60,
  '24h': 24 * 3600,
  '7d': 7 * 86400,
  '30d': 30 * 86400,
} as const
export type FunnelWindow = keyof typeof funnelWindows
export const funnelDimensions = ['source', 'channel', 'country', 'device'] as const
export type FunnelDimension = (typeof funnelDimensions)[number]

export type FunnelScope = 'visitor' | 'visit'
export type FunnelMode = 'closed' | 'open'
export type FunnelOptions = {
  scope?: FunnelScope
  mode?: FunnelMode
  strict?: boolean
}

export type FunnelStats = {
  window: FunnelWindow
  totals: number[]
  entries?: number[]
  losses: number[]
  stepSeconds: (number | null)[]
  totalSeconds: number | null
  breakdown: {
    dim: FunnelDimension
    rows: { label: string; counts: number[]; entries?: number[] }[]
  }[]
}

export function funnelEntrants(counts: number[], entries?: number[]) {
  return entries ? entries.reduce((sum, count) => sum + count, 0) : counts[0]
}
