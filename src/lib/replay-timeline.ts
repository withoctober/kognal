import type { eventWithTime } from '@rrweb/types'
import type { ReplayPage, TimelineEvent } from '../server/replays/read.server'

export function buildTimeline(pages: ReplayPage[], events: TimelineEvent[]) {
  let total = 0
  const timeline = pages.map((p) => {
    const duration = Math.max(1, p.end_ms - p.start_ms)
    const page = { ...p, duration, offset: total }
    total += duration
    return page
  })
  const byPage = new Map(timeline.map((page, index) => [page.page_id, index]))
  const items = timeline.map((p) => ({
    at: p.offset,
    name: '',
    title: p.title,
    path: p.url_path,
    incomplete: p.incomplete,
  }))
  for (const event of events) {
    const index = byPage.get(event.page_id)
    if (index === undefined) continue
    const page = timeline[index]
    const time = Math.max(
      0,
      Math.min(page.duration - 1, event.at - page.start_ms),
    )
    items.push({
      at: page.offset + time,
      name: event.name,
      title: '',
      path: page.url_path,
      incomplete: 0,
    })
  }
  items.sort((a, b) => a.at - b.at)
  return { timeline, total, items }
}
export type Activity = ReturnType<typeof buildTimeline>['items'][number]

export const idleThreshold = 10000
export type IdleRange = { start: number; end: number }

// rrweb looks for the next user interaction (mouse movement through input).
export function idleRanges(events: eventWithTime[], offset: number) {
  const ranges: IdleRange[] = []
  let last: number | undefined
  for (const event of events) {
    if (event.type !== 3) continue
    const at = offset + event.timestamp - events[0].timestamp
    if (event.data.source >= 1 && event.data.source <= 5) {
      if (last !== undefined && at - last > idleThreshold)
        ranges.push({ start: last, end: at })
      last = at
    } else {
      last ??= at
    }
  }
  return ranges
}
