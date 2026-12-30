import { useTranslation } from 'react-i18next'
import { useEffect, useRef } from 'react'
import type { Cell } from '../server/signals.server'

// Paint density at a bounded resolution, independent of the full document size.
export function Density({
  points,
  aspect,
}: {
  points: Cell[]
  aspect: number
}) {
  const { t: tr } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current!
    const w = (el.width = Math.min(
      640,
      Math.max(150, Math.round(2400 * aspect)),
    ))
    const h = (el.height = Math.min(
      2400,
      Math.max(100, Math.round(w / aspect)),
    ))
    const ctx = el.getContext('2d')!
    const pixels = ctx.createImageData(w, h)
    const field = new Float32Array(w * h)
    const radius = Math.round(w * 0.068)
    let peak = 0
    for (const point of points) {
      const cx = Math.floor(((point.x + 0.5) * w) / 100)
      const cy = Math.floor(((point.y + 0.5) * h) / 100)
      for (
        let y = Math.max(0, cy - radius);
        y <= Math.min(h - 1, cy + radius);
        y++
      ) {
        for (
          let x = Math.max(0, cx - radius);
          x <= Math.min(w - 1, cx + radius);
          x++
        ) {
          const d = ((x - cx) ** 2 + (y - cy) ** 2) / (radius * radius)
          if (d >= 1) continue
          const i = y * w + x
          field[i] += point.n * (1 - d) ** 3
          peak = Math.max(peak, field[i])
        }
      }
    }
    const colors = [
      [53, 77, 255],
      [0, 203, 255],
      [38, 235, 150],
      [255, 238, 36],
      [255, 115, 0],
      [245, 20, 46],
    ]
    for (let i = 0; i < field.length; i++) {
      if (!field[i]) continue
      const t = Math.sqrt(field[i] / peak)
      const pos = t * (colors.length - 1)
      const a = Math.min(Math.floor(pos), colors.length - 2)
      for (let c = 0; c < 3; c++)
        pixels.data[i * 4 + c] =
          colors[a][c] + (colors[a + 1][c] - colors[a][c]) * (pos - a)
      pixels.data[i * 4 + 3] = Math.min(1, t * 3) * 255
    }
    ctx.putImageData(pixels, 0, 0)
  }, [points, aspect])
  return (
    <canvas
      className="absolute inset-0 size-full"
      ref={canvas}
      aria-label={tr('heatmaps.clickDensity')}
    />
  )
}
