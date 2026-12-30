import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { feature } from 'topojson-client'
import { geoNaturalEarth1, geoPath } from 'd3-geo'
import codes from 'i18n-iso-countries/codes.json'
import world from 'world-atlas/countries-110m.json'
import type { GeometryCollection, Topology } from 'topojson-specification'
import type { Row } from '../model'
import { countryName } from '../lib/country'
export { countryName }

const shapes = feature(
  world as unknown as Topology,
  world.objects.countries as unknown as GeometryCollection<{ name: string }>,
).features.filter((f) => f.id !== '010')
const projection = geoNaturalEarth1().fitExtent(
  [
    [2, 2],
    [478, 240],
  ],
  { type: 'FeatureCollection', features: shapes },
)
const path = geoPath(projection)
const byNumber = new Map(codes.map(([alpha2, , number]) => [number, alpha2]))
const countries = shapes.map((f) => ({
  id: byNumber.get(String(f.id).padStart(3, '0')),
  name: f.properties.name,
  d: path(f) ?? '',
}))
export function World({
  rows,
  select,
}: {
  rows: Row[]
  select: (code: string) => void
}) {
  const { t: tr, i18n } = useTranslation()
  const [hovered, setHovered] = useState<(typeof countries)[number]>()
  const tooltip = useRef<HTMLDivElement>(null)
  const counts = new Map(rows.map((row) => [row.label, row.visitors]))
  const max = rows[0]?.visitors || 1
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col justify-center py-4"
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect()
        const x = e.clientX - box.left
        const y = e.clientY - box.top
        const dx = x > box.width / 2 ? 'calc(-100% - 12px)' : '12px'
        const dy = y > box.height / 2 ? 'calc(-100% - 12px)' : '12px'
        tooltip.current!.style.transform = `translate(${x}px, ${y}px) translate(${dx}, ${dy})`
      }}
    >
      <svg
        className="min-h-0 w-full"
        viewBox="0 0 480 246"
        aria-label={tr('common.visitorsByCountry')}
      >
        {countries.map((country, i) => {
          const { d, id, name } = country
          const value = counts.get(id || '') ?? 0
          return (
            <path
              key={i}
              d={d}
              stroke="white"
              strokeWidth=".45"
              fill={
                value
                  ? `rgba(79,70,229,${0.22 + 0.78 * Math.sqrt(value / max)})`
                  : '#e6e8ed'
              }
              aria-label={`${id ? countryName(i18n, id) : name} · ${value}`}
              className={
                value
                  ? 'cursor-pointer hover:fill-indigo-800'
                  : 'hover:fill-zinc-300'
              }
              onMouseEnter={() => setHovered(country)}
              onMouseLeave={() => setHovered(undefined)}
              onClick={() => value && id && select(id)}
            />
          )
        })}
      </svg>
      <div
        ref={tooltip}
        role="tooltip"
        hidden={!hovered}
        className="pointer-events-none absolute top-0 left-0 z-10 w-max max-w-[45%] rounded-md bg-popover p-2 text-sm text-popover-foreground shadow-md"
      >
        <div className="font-semibold">
          {hovered?.id ? countryName(i18n, hovered.id) : hovered?.name}
        </div>
        <span className="font-semibold">
          {(counts.get(hovered?.id ?? '') ?? 0).toLocaleString(i18n.language)}
        </span>{' '}
        {tr('metrics.visitors')}
      </div>
      <a
        className="mt-2 text-right text-[10px] text-muted-foreground hover:underline"
        href="https://db-ip.com"
        rel="noreferrer"
        target="_blank"
      >
        IP Geolocation by DB-IP
      </a>
    </div>
  )
}
