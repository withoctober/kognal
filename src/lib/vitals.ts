export const vitals = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const
export type Vital = (typeof vitals)[number]
export const thresholds: Record<Vital, [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
}
export const breakdowns = ['path', 'device', 'browser', 'country'] as const
export type Breakdown = (typeof breakdowns)[number]
