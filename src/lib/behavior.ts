export type JourneyColumn = {
  total: number
  active: string | null
  rows: { node: string; count: number }[]
}

export type RetentionGranularity = 'day' | 'week' | 'month'
export const retentionOffsets: Record<RetentionGranularity, number[]> = {
  day: [1, 2, 3, 4, 5, 6, 7, 14, 21, 28],
  week: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12],
  month: [1, 2, 3, 4, 5, 6],
}
export const retentionDays = retentionOffsets.day
export type CohortCount = {
  day: string
  age: number
  elapsed: number
  count: number
  channel: string
}

export function retentionMatrix(
  counts: CohortCount[],
  channel: string,
  granularity: RetentionGranularity = 'day',
) {
  const offsets = retentionOffsets[granularity]
  const cohorts = new Map<
    string,
    { day: string; size: number; returns: (number | null)[] }
  >()
  for (const { day, age, elapsed, count, channel: source } of counts) {
    if (channel && channel !== source) continue
    let row = cohorts.get(day)
    if (!row) {
      row = {
        day,
        size: 0,
        returns: offsets.map((d) => (d < elapsed ? 0 : null)),
      }
      cohorts.set(day, row)
    }
    if (age === 0) row.size += count
    const index = offsets.indexOf(age)
    if (index >= 0 && row.returns[index] !== null) row.returns[index]! += count
  }
  const rows = [...cohorts.values()].sort((a, b) => a.day.localeCompare(b.day))
  const summary = offsets.map((day, i) => {
    let size = 0,
      count = 0
    for (const row of rows) {
      const n = row.returns[i]
      if (n === null) continue
      size += row.size
      count += n
    }
    return { day, size, count }
  })
  return { rows, summary }
}
