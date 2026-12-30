import { useTranslation } from 'react-i18next'
import { LoadingStatus } from './loading'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Replayer } from '@rrweb/replay'
import {
  Play,
  Pause,
  Maximize,
  Minimize,
  FileText,
} from 'lucide-react'
import type { ReplayPage, TimelineEvent } from '../server/replays/read.server'
import { ReplayActivity, ReplayProgress } from './replay-track'
import {
  buildTimeline,
  idleRanges,
  idleThreshold,
  type IdleRange,
} from '../lib/replay-timeline'
import {
  BLOCKED_NODE_STYLE_RULES,
  REPLAY_UNUSED_BLOCK_CLASS,
  hardenReplayDocument,
  prepareReplayEvents,
} from '../lib/replay-sandbox'
import { clock } from '../lib/replays'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import '@rrweb/replay/dist/style.css'

type Props = {
  site: string
  pages: ReplayPage[]
  events: TimelineEvent[]
  initial?: string
  time: number
}
export function ReplayPlayer({ site, pages, events, initial, time }: Props) {
  const { t: tr } = useTranslation()
  const { timeline, items, total } = useMemo(
    () => buildTimeline(pages, events),
    [pages, events],
  )
  const [idle, setIdle] = useState<Record<number, IdleRange[]>>({})
  const idleSegments = useMemo(() => Object.values(idle).flat(), [idle])
  const [fullscreen, setFullscreen] = useState(false)
  const [index, select] = useState(() =>
    Math.max(
      0,
      timeline.findIndex((p) => p.page_id === initial),
    ),
  )
  const page = timeline[index]
  const [elapsed, update] = useState(Math.min(time, page.duration))
  const [playing, play] = useState(true)
  const [speed, rate] = useState(1)
  const [skip, setSkip] = useState(true)
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading')
  const stage = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const player = useRef<Replayer | null>(null)
  const target = useRef({ time: elapsed, play: true })
  useEffect(() => {
    if (!fullscreen) return
    function exit() {
      if (!document.fullscreenElement) setFullscreen(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') exit()
    }
    document.addEventListener('fullscreenchange', exit)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('fullscreenchange', exit)
      document.removeEventListener('keydown', escape)
    }
  }, [fullscreen])
  function toggleFullscreen() {
    setFullscreen(!fullscreen)
    if (fullscreen) {
      if (document.fullscreenElement) void document.exitFullscreen()
    } else {
      // Keep the in-page view when the browser disallows native fullscreen.
      void panel.current?.requestFullscreen?.().catch(() => {})
    }
  }
  useEffect(() => {
    const root = stage.current!
    const abort = new AbortController()
    let observer: ResizeObserver | undefined
    let timer: number | undefined
    setStatus('loading')
    async function load() {
      const [{ Replayer }, events] = await Promise.all([
        import('@rrweb/replay'),
        fetch(
          '/api/v1/sites/' +
            site +
            '/replays/pages/' +
            page.page_id +
            '/events',
          { signal: abort.signal },
        ).then((r) => {
          if (!r.ok) throw Error()
          return r.json()
        }),
      ])
      if (abort.signal.aborted) return
      const ranges = idleRanges(events, page.offset)
      if (ranges.length) setIdle((prev) => ({ ...prev, [index]: ranges }))
      prepareReplayEvents(events, tr('replays.blockedForPrivacy'))
      const r = new Replayer(events, {
        inactivePeriodThreshold: idleThreshold,
        root,
        UNSAFE_replayCanvas: false,
        showWarning: false,
        triggerFocus: false,
        loadTimeout: 0,
        blockClass: REPLAY_UNUSED_BLOCK_CLASS,
        insertStyleRules: BLOCKED_NODE_STYLE_RULES,
      })
      player.current = r
      const frame = r.wrapper.querySelector('iframe')
      if (frame?.getAttribute('sandbox') !== 'allow-same-origin') {
        r.destroy()
        player.current = null
        throw Error()
      }
      frame.title = tr('replays.isolatedReplay')
      frame.referrerPolicy = 'no-referrer'
      frame.style.pointerEvents = 'none'
      const harden = () => {
        try {
          hardenReplayDocument(frame.contentDocument)
        } catch {}
      }
      harden()
      r.on('fullsnapshot-rebuilded', harden)
      const resize = () => {
        const width = Number(frame.width) || page.width || 1,
          height = Number(frame.height) || page.height || 1
        const scale = Math.min(
          root.clientWidth / width,
          root.clientHeight / height,
        )
        Object.assign(r.wrapper.style, {
          position: 'absolute',
          width: width + 'px',
          height: height + 'px',
          transformOrigin: 'top left',
          transform: 'scale(' + scale + ')',
          left: (root.clientWidth - width * scale) / 2 + 'px',
          top: (root.clientHeight - height * scale) / 2 + 'px',
        })
      }
      observer = new ResizeObserver(resize)
      observer.observe(root)
      observer.observe(frame)
      r.on('resize', resize)
      r.on('finish', () => {
        if (abort.signal.aborted) return
        if (index + 1 < timeline.length) {
          target.current = { time: 0, play: true }
          update(0)
          select(index + 1)
        } else {
          play(false)
          update(page.duration)
        }
      })
      resize()
      setStatus('ready')
      const { time, play: active } = target.current
      if (active) r.play(time)
      else r.pause(time)
      timer = window.setInterval(() => {
        if (r.isPlaying())
          update(Math.max(0, Math.min(page.duration, r.getCurrentTime())))
      }, 120)
    }
    void load().catch(() => {
      if (!abort.signal.aborted) setStatus('error')
    })
    return () => {
      abort.abort()
      observer?.disconnect()
      clearInterval(timer)
      player.current?.destroy()
      player.current = null
      root.replaceChildren()
    }
  }, [site, page, index, timeline])
  useEffect(() => {
    if (status === 'ready')
      player.current?.setConfig({ speed, skipInactive: skip })
  }, [speed, skip, status, index])
  function jump(i: number, t: number, active = playing) {
    t = Math.max(0, Math.min(t, timeline[i].duration - 1))
    target.current = { time: t, play: active }
    update(t)
    play(active)
    if (index !== i) select(i)
    else if (active) player.current?.play(t)
    else player.current?.pause(t)
  }
  function toggle() {
    if (playing) {
      player.current?.pause()
      play(false)
    } else if (page.offset + elapsed >= total) jump(0, 0, true)
    else jump(index, elapsed, true)
  }
  const current = page.offset + elapsed
  const speeds = [1, 2, 4, 8] as const
  function seek(at: number) {
    const t = Math.max(0, Math.min(total, at))
    const i = timeline.findLastIndex((p) => p.offset <= t)
    if (t === total) {
      jump(i, timeline[i].duration - 1, false)
      update(timeline[i].duration)
    } else jump(i, t - timeline[i].offset)
  }
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.defaultPrevented ||
      (e.target instanceof HTMLElement &&
        (e.target.isContentEditable ||
          e.target.closest('input,textarea,select,button,a'))) ||
      document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
    )
      return
    if (e.code === 'Space' && status === 'ready') {
      e.preventDefault()
      toggle()
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      seek(current - 10000)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      seek(current + 10000)
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault()
      toggleFullscreen()
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="grid gap-3 min-[700px]:grid-cols-[minmax(0,2.55fr)_minmax(212px,1fr)] lg:gap-5 has-[section.fixed]:[&>aside]:hidden">
      <section
        className={
          'panel flex min-w-0 flex-col overflow-hidden ' +
          (fullscreen ? 'fixed inset-0 z-50 rounded-none' : '')
        }
        ref={panel}
      >
        <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3 text-xs lg:h-11 lg:px-4 lg:text-[13px]">
          <FileText size={15} className="shrink-0 text-muted-foreground" />
          <span className="truncate" title={page.host + page.url_path}>
            <span className="text-muted-foreground max-md:hidden">
              {page.host}
            </span>
            <span className="font-medium">{page.url_path}</span>
          </span>
          <Tip label={tr('replays.recordedViewportSize')}>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              {page.width} × {page.height}
            </span>
          </Tip>
        </div>
        <div className="relative min-h-0 flex-1 bg-muted/60">
          <div
            ref={stage}
            style={{
              aspectRatio:
                page.width && page.height
                  ? String(Math.max(0.65, Math.min(2.0, page.width / page.height)))
                  : '1.72',
            }}
            className="relative mx-auto h-full max-h-[72svh] w-full overflow-hidden"
          />
          {status !== 'ready' && (
            <div className="absolute inset-0 grid place-items-center text-muted-foreground">
              {status === 'error'
                ? tr('replays.replayFileUnavailable')
                : <LoadingStatus>{tr('replays.loadingPage')}</LoadingStatus>}
            </div>
          )}
        </div>
        <div className="shrink-0 border-t px-2 pt-1 pb-2 sm:px-3 lg:px-4 lg:pt-2 lg:pb-3">
          <ReplayProgress
            items={items}
            current={current}
            total={total}
            idle={idleSegments}
            seek={seek}
          />
          <div className="mt-1 flex items-center gap-1 text-[11px] sm:gap-2 sm:text-xs lg:text-[13px]">
            <Tip label={playing ? tr('replays.pause') : tr('replays.play')}>
              <Button
                size="icon-sm"
                aria-label={playing ? tr('replays.pause') : tr('replays.play')}
                className="max-sm:size-7"
                disabled={status !== 'ready'}
                onClick={toggle}
              >
                {playing ? (
                  <Pause fill="currentColor" />
                ) : (
                  <Play fill="currentColor" />
                )}
              </Button>
            </Tip>
            {[-10, 10].map((sec) => (
              <Tip
                key={sec}
                label={
                  sec > 0
                    ? tr('replays.forward10SecondsLabel')
                    : tr('replays.back10SecondsLabel')
                }
              >
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-7 px-1.5 text-xs font-normal text-muted-foreground hover:text-foreground max-sm:hidden"
                  aria-label={
                    sec > 0
                      ? tr('replays.forward10Seconds')
                      : tr('replays.back10Seconds')
                  }
                  onClick={() => seek(current + sec * 1000)}
                >
                  {sec > 0 ? '+10s' : '−10s'}
                </Button>
              </Tip>
            ))}
            <span className="ml-1 whitespace-nowrap text-muted-foreground">
              <span className="font-medium text-foreground">
                {clock(current)}
              </span>{' '}
              / {clock(total)}
            </span>
            <Tip
              label={
                idleSegments.length
                  ? tr('replays.skipInactivityLongerThan10Seconds')
                  : tr('replays.noIdlePeriodsLongerThan10')
              }
            >
              <button
                role="switch"
                aria-label={tr('replays.skipIdleTime')}
                aria-checked={skip}
                onClick={() => setSkip(!skip)}
                className="group ml-auto flex items-center gap-1 py-1 sm:gap-1.5"
              >
                <span className="flex h-3.5 w-6 items-center rounded-full bg-zinc-300 p-0.5 group-aria-checked:bg-primary dark:bg-zinc-600">
                  <span className="size-2.5 rounded-full bg-white transition-transform group-aria-checked:translate-x-2.5" />
                </span>
                <span className="max-[365px]:hidden">
                  {tr('replays.skipIdleTime')}
                </span>
              </button>
            </Tip>
            <Tip label={tr('replays.clickToChangeSpeed')}>
              <Button
                size="xs"
                variant="ghost"
                aria-label={tr('replays.playbackSpeed') + speed + '×'}
                className="h-7 min-w-9 px-2 text-xs font-medium"
                onClick={() =>
                  rate(speeds[(speeds.indexOf(speed as (typeof speeds)[number]) + 1) % speeds.length])
                }
              >
                {speed}×
              </Button>
            </Tip>
            <Tip
              label={
                fullscreen
                  ? tr('replays.exitFullscreen')
                  : tr('replays.fullscreen')
              }
            >
              <Button
                size="icon-sm"
                variant="ghost"
                className="max-sm:size-6"
                aria-label={
                  fullscreen
                    ? tr('replays.exitFullscreen')
                    : tr('replays.fullscreen')
                }
                onClick={toggleFullscreen}
              >
                {fullscreen ? <Minimize /> : <Maximize />}
              </Button>
            </Tip>
          </div>
        </div>
      </section>
      <ReplayActivity
        items={items}
        current={current}
        pageCount={timeline.length}
        seek={seek}
      />
    </div>
  )
}
