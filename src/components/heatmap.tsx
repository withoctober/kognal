import type { TFunction } from 'i18next'
import { labelFor } from '../lib/country'
import { useTranslation } from 'react-i18next'
import { LoadingStatus, PanelContent } from './loading'
import {
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  Flame,
  ImagePlus,
  MousePointerClick,
  ChevronsDown,
  X,
} from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { getHeatmapDetails } from '../api/signals'
import type { z } from 'zod'
import type { sharedSearch } from '../lib/replays'
import type { Cell, PageRow, ReplayPoint } from '../server/signals.server'
import { HelpTip } from './common'
import { Button } from './ui/button'
import { Tip } from './ui/tooltip'
import {
  HeatmapSnapshot,
  locateTarget,
  type Background,
} from './heatmap-snapshot'
import { Density } from './heatmap-density'

const modes = [
  ['heatmaps.clickHeatmap', Flame],
  ['heatmaps.scrollDepth', ChevronsDown],
  ['heatmaps.elementClicks', MousePointerClick],
] as const

function elementName(tr: TFunction, c: Cell) {
  return c.target.startsWith('a:')
    ? tr('heatmaps.link')
    : c.target.startsWith('summary:')
      ? tr('heatmaps.expandableSection')
      : tr('heatmaps.button')
}

type Play = (p?: ReplayPoint) => ReactNode

export function Heatmap({
  siteId,
  active,
  filters,
  at,
  play,
}: {
  siteId: string
  active: PageRow
  filters: z.infer<typeof sharedSearch>
  at: number
  play: Play
}) {
  const request = { ...filters, siteId, at }
  const details = useQuery({
    queryKey: ['signals', siteId, 'heatmap', active.key, request],
    queryFn: ({ signal }) =>
      getHeatmapDetails({ data: { ...request, selected: active.key }, signal }),
    staleTime: Infinity,
    placeholderData: (previous, query) =>
      query?.queryKey[3] === active.key ? previous : undefined,
  })
  return (
    <PanelContent
      pending={details.isPending}
      retry={details.isError ? () => void details.refetch() : undefined}
    >
      {details.data && (
        <HeatmapView
          key={active.key}
          siteId={siteId}
          data={{ ...details.data, active }}
          play={play}
        />
      )}
    </PanelContent>
  )
}

function HeatmapView({
  siteId,
  data,
  play,
}: {
  siteId: string
  data: Awaited<ReturnType<typeof getHeatmapDetails>> & { active: PageRow }
  play: Play
}) {
  const { t: tr, i18n } = useTranslation()
  const { active, cells, snapshot } = data
  const [mode, setMode] = useState(0)
  const [opacity, setOpacity] = useState(80)
  const [file, setFile] = useState<File>()
  const [background, setBackground] = useState<Background>()
  const [pinnedDepth, chooseDepth] = useState(50)
  const [hoverDepth, setHoverDepth] = useState<number>()
  const depth = hoverDepth ?? pinnedDepth
  const [target, chooseTarget] = useState<string>()
  const [location, chooseLocation] = useState<number>()
  const [hover, setHover] = useState<Cell>()
  const upload = useRef<HTMLInputElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const points = useMemo(() => cells.filter((c) => c.x >= 0), [cells])
  const elements = useMemo(
    () =>
      cells
        .filter((c) => c.target)
        .map((c) => ({ ...c, ...locateTarget(background, c.target) })),
    [cells, background],
  )
  const selected = elements.find((c) => c.target === target) ?? elements[0]
  const point =
    hover ?? points.find((c) => c.x * 100 + c.y === location) ?? points[0]
  const depths = useMemo(() => {
    const samples = cells.filter((c) => c.x === -1)
    return Array.from({ length: 101 }, (_, y) => {
      const reached = samples.filter((c) => c.y >= y)
      const n = reached.reduce((sum, c) => sum + c.n, 0)
      return {
        y,
        n,
        pct: active.samples ? Math.round((n * 100) / active.samples) : 0,
        sample: reached.find((c) => c.visit),
      }
    })
  }, [cells, active.samples])
  const aspect = background ? background.width / background.height : 1.5
  const scroll = mode === 1
  const element = mode === 2
  const empty = scroll
    ? !active.samples
    : element
      ? !elements.length
      : !points.length
  const stops = depths
    .filter((d) => d.y % 5 === 0)
    .map(
      (d) =>
        'hsl(' + (230 - (230 * d.pct) / 100) + ' 95% 55% / .57) ' + d.y + '%',
    )
  const nearest = (event: MouseEvent) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    let best: Cell | undefined
    let distance = Math.max(14, rect.width * 0.068)
    for (const p of points) {
      const d = Math.hypot(
        x - ((p.x + 0.5) * rect.width) / 100,
        y - ((p.y + 0.5) * rect.height) / 100,
      )
      if (d < distance) {
        best = p
        distance = d
      }
    }
    return best
  }
  function interact(event: MouseEvent, pin: boolean) {
    if (scroll) {
      const rect = event.currentTarget.getBoundingClientRect()
      const y = Math.max(
        0,
        Math.min(
          100,
          Math.round((100 * (event.clientY - rect.top)) / rect.height),
        ),
      )
      setHoverDepth(y)
      if (pin) chooseDepth(y)
    } else {
      const p = nearest(event)
      setHover(p)
      if (pin && p) chooseLocation(p.x * 100 + p.y)
    }
  }
  return (
    <section className="panel min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <h2 className="min-w-0 break-all font-semibold">
          {active.host}
          {active.path}
        </h2>
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-zinc-100 p-1">
            {modes.map(([name, Icon], i) => (
              <button
                key={name}
                aria-pressed={mode === i}
                className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm sm:px-3 sm:text-sm"
                onClick={() => {
                  setMode(i)
                  setHover(undefined)
                  setHoverDepth(undefined)
                }}
              >
                <Icon size={15} />
                {tr(name)}
              </button>
            ))}
          </div>
          <HelpTip label={tr(modes[mode][0])}>
            {element
              ? tr('heatmaps.elementHint')
              : scroll
                ? tr('heatmaps.scrollHint')
                : tr('heatmaps.clickHint')}{' '}
            {tr('heatmaps.filterByDeviceForBestResults')}
          </HelpTip>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs text-muted-foreground">
        <span className="mr-auto">
          {file
            ? background
              ? tr('heatmaps.localScreenshot')
              : background === null
                ? tr('heatmaps.invalidImageFormat')
                : <LoadingStatus>{tr('heatmaps.loadingScreenshot')}</LoadingStatus>
            : snapshot
              ? background
                ? tr('heatmaps.replaySnapshot') +
                  labelFor(i18n, 'device', snapshot.device)
                : background === null
                  ? tr('heatmaps.snapshotUnavailableChooseALocalFull')
                  : <LoadingStatus>{tr('heatmaps.loadingSnapshot')}</LoadingStatus>
              : tr('heatmaps.noReplaySnapshotChooseALocal')}
          {background && ' · ' + background.width + ' × ' + background.height}
        </span>
        <label className="flex items-center gap-2">
          {tr('heatmaps.opacity')}
          <input
            aria-label={tr('heatmaps.opacity')}
            type="range"
            min={0}
            max={100}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="w-20 accent-indigo-600"
          />
          <span className="w-8 text-right text-muted-foreground">
            {opacity}%
          </span>
        </label>
        <input
          ref={upload}
          hidden
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            if (e.target.files?.[0]) setFile(e.target.files[0])
            e.target.value = ''
          }}
        />
        {file ? (
          <Tip label={tr('heatmaps.removeScreenshot')}>
            <Button
              size="icon-xs"
              variant="outline"
              aria-label={tr('heatmaps.removeScreenshot')}
              onClick={() => setFile(undefined)}
            >
              <X />
            </Button>
          </Tip>
        ) : (
          <Tip label={tr('heatmaps.displayedLocallyInYourBrowserNever')}>
            <Button
              size="xs"
              variant="outline"
              aria-label={tr('heatmaps.localScreenshot')}
              onClick={() => upload.current?.click()}
            >
              <ImagePlus />
              {tr('heatmaps.localScreenshot')}
            </Button>
          </Tip>
        )}
      </div>
      <div className="border-y bg-zinc-100">
        <div className="max-h-[66vh] overflow-auto" ref={viewport}>
          <div
            className="relative mx-auto overflow-hidden bg-white"
            style={{
              aspectRatio: aspect,
              maxWidth:
                background && background.width < 600
                  ? background.width
                  : undefined,
              backgroundImage: background
                ? undefined
                : 'linear-gradient(#eee 1px,transparent 1px),linear-gradient(90deg,#eee 1px,transparent 1px)',
              backgroundSize: '5% 5%',
            }}
          >
            <HeatmapSnapshot
              siteId={siteId}
              snapshot={snapshot}
              file={file}
              onLoad={setBackground}
            />
            {!empty && (
              <div
                className="absolute inset-0"
                style={{ opacity: opacity / 100 }}
              >
                {element ? (
                  elements.map(
                    (c, i) =>
                      c.rect && (
                        <button
                          key={c.target}
                          style={c.rect}
                          className="absolute rounded-sm border-2 border-red-600 bg-red-500/25 aria-pressed:ring-2 aria-pressed:ring-indigo-600"
                          aria-pressed={selected === c}
                          aria-label={
                            elementName(tr, c) +
                            ' ' +
                            (i + 1) +
                            ' · ' +
                            c.n +
                            tr('heatmaps.clicksSuffix')
                          }
                          onClick={() => chooseTarget(c.target)}
                        >
                          <span className="absolute -top-2 -right-1 rounded bg-red-600 px-1.5 text-xs font-semibold text-white">
                            {c.n}
                          </span>
                        </button>
                      ),
                  )
                ) : (
                  <div
                    className="absolute inset-0 cursor-crosshair touch-none"
                    onPointerMove={(e) => interact(e, false)}
                    onPointerDown={(e) => {
                      if (e.pointerType !== 'mouse') interact(e, true)
                    }}
                    onPointerLeave={() => {
                      setHover(undefined)
                      setHoverDepth(undefined)
                    }}
                    onClick={(e) => interact(e, true)}
                  >
                    {scroll ? (
                      <div
                        className="absolute inset-0"
                        style={{
                          background:
                            'linear-gradient(to bottom,' +
                            stops.join(',') +
                            ')',
                        }}
                      >
                        <div
                          className="absolute w-full border-t-2 border-dashed border-white"
                          style={{ top: depth + '%' }}
                        >
                          <span
                            className="absolute left-2 rounded bg-zinc-950 px-2 py-1 text-xs font-medium text-white"
                            style={{
                              transform:
                                depth > 90
                                  ? 'translateY(-110%)'
                                  : 'translateY(10%)',
                            }}
                          >
                            {depth}
                            {tr('heatmaps.depth')} {depths[depth].pct}
                            {tr('heatmaps.reached')}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Density points={points} aspect={aspect} />
                        <span
                          className="absolute size-3 -translate-1/2 rounded-full border-2 border-white ring-1 ring-black/50"
                          style={{
                            top: point.y + 0.5 + '%',
                            left: point.x + 0.5 + '%',
                          }}
                        />
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {empty ? (
        <p className="p-4 text-sm text-muted-foreground">
          {element
            ? tr('heatmaps.noElementsRecordedUpdateTheSdk')
            : scroll
              ? tr('heatmaps.noScrollSamples')
              : tr('heatmaps.noClickData')}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-xs">
            <div className="mr-auto min-w-0 break-all text-sm">
              {scroll ? (
                <>
                  <b>{depths[depth].pct}%</b> {tr('behavior.reached')} {depth}
                  {tr('heatmaps.depth')} {depths[depth].n} / {active.samples}{' '}
                  {tr('heatmaps.samples')}
                </>
              ) : element ? (
                <>
                  {selected.label ||
                    elementName(tr, selected) +
                      ' #' +
                      (elements.indexOf(selected) + 1)}{' '}
                  · <b>{selected.n}</b> {tr('heatmaps.clicks')}
                  {!selected.rect && tr('heatmaps.noMatchingSnapshot')}
                </>
              ) : (
                <>
                  {tr('heatmaps.horizontal')} {point.x}
                  {tr('heatmaps.vertical')} {point.y}% · <b>{point.n}</b>{' '}
                  {tr('heatmaps.clicks')}
                </>
              )}
            </div>
            {!element && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                {scroll ? '0%' : tr('heatmaps.low')}
                <span
                  className="h-2 w-24 rounded-full"
                  style={{
                    background:
                      'linear-gradient(90deg,#354dff,#00cbff,#26eb96,#ffee24,#ff7300,#f5142e)',
                  }}
                />
                {scroll ? '100%' : tr('heatmaps.high')}
              </div>
            )}
            {play(scroll ? depths[depth].sample : element ? selected : point)}
          </div>
          {scroll && (
            <div className="grid grid-cols-5 gap-1 px-4 pb-4 sm:grid-cols-10">
              {depths
                .filter((d) => d.y && d.y % 10 === 0)
                .map((d) => (
                  <button
                    key={d.y}
                    aria-pressed={d.y === depth}
                    onClick={() => {
                      chooseDepth(d.y)
                      const box = viewport.current
                      if (box)
                        box.scrollTop =
                          (d.y / 100) * box.scrollHeight - box.clientHeight / 2
                    }}
                    className="rounded-md border py-1.5 text-xs aria-pressed:border-primary aria-pressed:bg-indigo-50"
                  >
                    <span className="block text-muted-foreground">
                      {d.y}
                      {tr('heatmaps.depthSuffix')}
                    </span>
                    <b>{d.pct}%</b>
                  </button>
                ))}
            </div>
          )}
          {element && (
            <div className="max-h-52 overflow-auto border-t">
              {elements.map((c, i) => (
                <button
                  key={c.target}
                  aria-pressed={selected === c}
                  onClick={() => {
                    chooseTarget(c.target)
                    if (c.rect && viewport.current) {
                      const box = viewport.current
                      box.scrollTop =
                        (parseFloat(c.rect.top) / 100) * box.scrollHeight -
                        box.clientHeight / 2
                    }
                  }}
                  className="flex w-full items-center gap-3 border-b px-4 py-2 text-left text-sm aria-pressed:bg-indigo-50"
                >
                  <span className="shrink-0">
                    {elementName(tr, c)} #{i + 1}
                  </span>
                  <span className="mr-auto truncate text-xs text-muted-foreground">
                    {c.label || c.target}
                    {!c.rect && tr('heatmaps.noMatchingSnapshot')}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {Math.round((c.n * 1000) / active.clicks) / 10}%
                  </span>
                  <b className="w-16 shrink-0 text-right">
                    {c.n} {tr('heatmaps.clicks')}
                  </b>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
