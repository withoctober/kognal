import {
  funnelWindows,
  funnelDimensions,
  type FunnelDimension,
  type FunnelStats,
  type FunnelWindow,
} from '../../lib/funnel'

// Only aggregated rows cross the storage boundary, never event or visitor lists.
export type FunnelAggregate = {
  metrics: {
    win: FunnelWindow
    totals: number[]
    entries?: number[]
    losses: number[]
    gaps: (number | null)[]
    duration: number | null
  }[]
  groups: {
    win: FunnelWindow
    dim: FunnelDimension
    label: string
    counts: number[]
    entries?: number[]
  }[]
}

export function formatFunnel(
  { metrics, groups }: FunnelAggregate,
  stepCount: number,
): FunnelStats[] {
  return (Object.keys(funnelWindows) as FunnelWindow[]).map((window) => {
    const m = metrics.find((row) => row.win === window) ?? {
      totals: Array(stepCount).fill(0),
      entries: undefined,
      losses: Array(stepCount).fill(0),
      gaps: Array(stepCount).fill(null),
      duration: null,
    }
    return {
      window,
      totals: m.totals,
      ...(m.entries && { entries: m.entries }),
      losses: m.losses,
      stepSeconds: m.gaps,
      totalSeconds: m.duration,
      breakdown: funnelDimensions.map((dim) => ({
        dim,
        rows: groups
          .filter((row) => row.win === window && row.dim === dim)
          .map(({ label, counts, entries }) => ({
            label, counts, ...(entries && { entries }),
          })),
      })),
    }
  })
}
