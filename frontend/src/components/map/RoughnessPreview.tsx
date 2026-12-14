/**
 * A small map of the 2D mesh coloured by Manning's n: each cell's n now, or the n it
 * would get from its land cover with the table as typed (cells whose class is left
 * blank, or outside the land cover, keep theirs). Hovering a cell reads it out.
 * Saturday-SWMM Online only: the page holds the mesh and the land cover itself.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '../../lib/cn'

export type RoughnessCells = { vertices: Float64Array; triangles: Uint32Array; cls: Int32Array; n: Float64Array }

/** One hue, light → dark (more n = rougher = darker green). */
const RAMP = ['#e3f1de', '#bfe0b4', '#8fc883', '#5aa956', '#2f8538', '#176326', '#0b4318']
function hexRgb(h: string) {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}
const RGB = RAMP.map(hexRgb)
function colour(t: number) {
  const x = Math.max(0, Math.min(1, t)) * (RGB.length - 1)
  const i = Math.min(RGB.length - 2, Math.floor(x))
  const f = x - i
  const a = RGB[i]!, b = RGB[i + 1]!
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * f)},${Math.round(a[1] + (b[1] - a[1]) * f)},${Math.round(a[2] + (b[2] - a[2]) * f)})`
}

const W = 320
const H = 220

export function RoughnessPreview({ cells, table, names }: { cells: RoughnessCells; table: Record<string, number>; names: Record<number, string> }) {
  const [view, setView] = useState<'after' | 'now'>('after')
  const canvas = useRef<HTMLCanvasElement>(null)
  const [hover, setHover] = useState<{ x: number; y: number; i: number } | null>(null)

  const values = useMemo(() => {
    const out = Float64Array.from(cells.n)
    if (view === 'after') {
      for (let i = 0; i < out.length; i++) {
        const v = table[String(cells.cls[i])]
        if (v !== undefined) out[i] = v
      }
    }
    return out
  }, [cells, table, view])

  // The colour scale spans both views, so switching between them compares like with like.
  const [lo, hi] = useMemo(() => {
    let a = Infinity, b = -Infinity
    for (const v of cells.n) if (v > 0) (a = Math.min(a, v)), (b = Math.max(b, v))
    for (const v of Object.values(table)) (a = Math.min(a, v)), (b = Math.max(b, v))
    if (!Number.isFinite(a)) return [0, 0.1]
    return a === b ? [a * 0.9, b * 1.1] : [a, b]
  }, [cells, table])

  // Fit the mesh into the box, north up.
  const fit = useMemo(() => {
    const v = cells.vertices
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < v.length; i += 2) {
      x0 = Math.min(x0, v[i]!); x1 = Math.max(x1, v[i]!)
      y0 = Math.min(y0, v[i + 1]!); y1 = Math.max(y1, v[i + 1]!)
    }
    const s = Math.min((W - 8) / (x1 - x0 || 1), (H - 8) / (y1 - y0 || 1))
    const ox = (W - (x1 - x0) * s) / 2, oy = (H - (y1 - y0) * s) / 2
    return { px: (x: number) => ox + (x - x0) * s, py: (y: number) => H - oy - (y - y0) * s, x0, y0, s, ox, oy }
  }, [cells])

  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    c.width = W * dpr
    c.height = H * dpr
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    const { vertices: v, triangles: t } = cells
    const span = hi - lo || 1
    // Group cells by colour step so the canvas changes fill a few dozen times, not once per cell.
    const STEPS = 48
    const paths = Array.from({ length: STEPS }, () => new Path2D())
    for (let i = 0; i < t.length / 3; i++) {
      const k = Math.max(0, Math.min(STEPS - 1, Math.round(((values[i]! - lo) / span) * (STEPS - 1))))
      const p = paths[k]!
      const a = t[3 * i]!, b = t[3 * i + 1]!, d = t[3 * i + 2]!
      p.moveTo(fit.px(v[2 * a]!), fit.py(v[2 * a + 1]!))
      p.lineTo(fit.px(v[2 * b]!), fit.py(v[2 * b + 1]!))
      p.lineTo(fit.px(v[2 * d]!), fit.py(v[2 * d + 1]!))
      p.closePath()
    }
    paths.forEach((p, k) => {
      g.fillStyle = colour(k / (STEPS - 1))
      g.strokeStyle = g.fillStyle
      g.lineWidth = 0.5
      g.fill(p)
      g.stroke(p) // closes the hairline gaps between neighbouring cells
    })
  }, [cells, values, lo, hi, fit])

  // Which cell is under the pointer: a coarse grid of cell boxes, built once per mesh.
  const grid = useMemo(() => {
    const G = 64
    const buckets: number[][] = Array.from({ length: G * G }, () => [])
    const { vertices: v, triangles: t } = cells
    for (let i = 0; i < t.length / 3; i++) {
      let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity
      for (let k = 0; k < 3; k++) {
        const j = t[3 * i + k]!
        const x = fit.px(v[2 * j]!), y = fit.py(v[2 * j + 1]!)
        a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, y); d = Math.max(d, y)
      }
      const gx0 = Math.max(0, Math.floor((a / W) * G)), gx1 = Math.min(G - 1, Math.floor((b / W) * G))
      const gy0 = Math.max(0, Math.floor((c / H) * G)), gy1 = Math.min(G - 1, Math.floor((d / H) * G))
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) buckets[gy * G + gx]!.push(i)
    }
    return { G, buckets }
  }, [cells, fit])

  const pick = (x: number, y: number): number | null => {
    const { G, buckets } = grid
    const list = buckets[Math.min(G - 1, Math.floor((y / H) * G)) * G + Math.min(G - 1, Math.floor((x / W) * G))] ?? []
    const { vertices: v, triangles: t } = cells
    for (const i of list) {
      const p = [0, 1, 2].map((k) => {
        const j = t[3 * i + k]!
        return [fit.px(v[2 * j]!), fit.py(v[2 * j + 1]!)] as const
      })
      const s = (a: readonly [number, number], b: readonly [number, number]) => (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])
      const d1 = s(p[0]!, p[1]!), d2 = s(p[1]!, p[2]!), d3 = s(p[2]!, p[0]!)
      if ((d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0)) return i
    }
    return null
  }

  const h = hover ? { ...hover, name: names[cells.cls[hover.i]!] ?? `Class ${cells.cls[hover.i]}`, now: cells.n[hover.i]!, after: values[hover.i]! } : null

  return (
    <figure className="m-0 space-y-1.5" aria-label="Map of the 2D mesh coloured by Manning’s n">
      <div className="flex items-center justify-between gap-2">
        <figcaption className="text-[11.5px] font-medium text-fg-soft">Manning’s n on the mesh</figcaption>
        <div className="inline-flex overflow-hidden rounded-md border border-border text-[11px]" role="group" aria-label="Which n to show">
          {(['now', 'after'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={view === k}
              className={cn('px-2 py-0.5', view === k ? 'bg-accent/15 text-fg' : 'text-muted hover:text-fg')}
              onClick={() => setView(k)}
            >
              {k === 'now' ? 'Now' : 'After apply'}
            </button>
          ))}
        </div>
      </div>
      <div className="relative" style={{ width: W, maxWidth: '100%' }}>
        <canvas
          ref={canvas}
          className="block rounded-md border border-border bg-fg/[0.03]"
          style={{ width: W, height: H, maxWidth: '100%' }}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const x = ((e.clientX - r.left) / r.width) * W, y = ((e.clientY - r.top) / r.height) * H
            const i = pick(x, y)
            setHover(i === null ? null : { x: e.clientX - r.left, y: e.clientY - r.top, i })
          }}
          onMouseLeave={() => setHover(null)}
        />
        {h && (
          <div
            className="pointer-events-none absolute z-10 whitespace-nowrap rounded-md border border-border bg-elevated px-2 py-1 text-[11px] shadow-md"
            style={{ left: Math.min(h.x + 10, W - 150), top: Math.max(0, h.y - 46) }}
          >
            <div className="text-fg-soft">{h.name}</div>
            <div className="tabular-nums text-fg">
              n {h.now.toFixed(3)}
              {Math.abs(h.after - h.now) > 1e-9 ? ` → ${h.after.toFixed(3)}` : ''}
            </div>
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 text-[10.5px] text-muted" aria-hidden>
        <span className="tabular-nums">{lo.toFixed(3)}</span>
        <span className="h-2 flex-1 rounded-sm" style={{ background: `linear-gradient(to right, ${RAMP.join(',')})` }} />
        <span className="tabular-nums">{hi.toFixed(3)}</span>
      </div>
    </figure>
  )
}
