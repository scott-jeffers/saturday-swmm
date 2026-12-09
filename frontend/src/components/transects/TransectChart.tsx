/**
 * A cross-section drawn to scale-ish: the ground, the overbanks either side of
 * the bank stations, and the water at a chosen depth. Hover reads off the
 * station and elevation under the pointer.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { extent, waterPolygons, type Pt } from '../../lib/transects'
import { fmt } from '../series/shared'

const tickText = (v: number) => Number(v.toFixed(2)).toLocaleString()

function ticks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo
  if (!(span > 0)) return [lo]
  const raw = span / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= n + 0.5) ?? mag * 10
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)))
  return out
}

export function TransectChart({
  pts,
  banks,
  depth,
  unit,
  height = 260,
  compact = false,
}: {
  pts: Pt[]
  /** Bank stations (as drawn, after the station modifier); null for none. */
  banks?: { left: number | null; right: number | null }
  /** Water depth above the lowest point; null for none. */
  depth?: number | null
  unit: string
  height?: number
  /** Smaller labels and no overbank names, for a card on the map. */
  compact?: boolean
}) {
  const box = useRef<SVGSVGElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<number | null>(null)
  // Drawn at the box's real width so text isn't stretched.
  const [W, setW] = useState(800)
  useEffect(() => {
    const el = wrap.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setW(Math.max(200, el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const H = height
  const pad = compact ? { l: 40, r: 10, t: 10, b: 22 } : { l: 52, r: 14, t: 22, b: 30 }
  const ex = extent(pts)
  const geo = useMemo(() => {
    if (!ex) return null
    const yPad = Math.max(ex.depth * 0.08, 0.1)
    const y0 = ex.min - yPad
    const y1 = ex.max + yPad * 1.5
    const sx = (x: number) => pad.l + ((x - ex.left) / (ex.width || 1)) * (W - pad.l - pad.r)
    const sy = (y: number) => pad.t + (1 - (y - y0) / (y1 - y0)) * (H - pad.t - pad.b)
    return { y0, y1, sx, sy }
  }, [ex?.min, ex?.max, ex?.left, ex?.width, H, W, compact]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={wrap} className="min-w-0">
      {!ex || !geo ? (
        <div className="grid place-items-center text-[12px] text-muted" style={{ height }}>
          Add two or more stations to see the section.
        </div>
      ) : (
        draw(ex, geo)
      )}
    </div>
  )

  function draw(ex: NonNullable<ReturnType<typeof extent>>, geo: { y0: number; y1: number; sx: (x: number) => number; sy: (y: number) => number }) {
  const { sx, sy, y0, y1 } = geo
  const path = (p: Pt[]) => p.map((q, i) => `${i ? 'L' : 'M'}${sx(q.x).toFixed(1)},${sy(q.y).toFixed(1)}`).join('')
  const ground = `${path(pts)}L${sx(ex.right).toFixed(1)},${sy(y0).toFixed(1)}L${sx(ex.left).toFixed(1)},${sy(y0).toFixed(1)}Z`
  const wl = depth != null && depth > 0 ? ex.min + depth : null
  const water = wl != null ? waterPolygons(pts, wl) : []
  const left = banks?.left != null && banks.left > ex.left && banks.left < ex.right ? banks.left : null
  const right = banks?.right != null && banks.right > ex.left && banks.right < ex.right ? banks.right : null
  // The elevation at the hovered station, read off the ground line.
  const at = (x: number) => {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!
      const b = pts[i]!
      if (x >= a.x && x <= b.x) return b.x === a.x ? b.y : a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y)
    }
    return null
  }
  const hz = hover != null ? at(hover) : null
  const fs = compact ? 10 : 10.5
  return (
    <svg
      ref={box}
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      className="block w-full select-none"
      style={{ height }}
      role="img"
      aria-label={`Cross-section, ${fmt(ex.width)} ${unit} wide and ${fmt(ex.depth)} ${unit} deep`}
      onPointerMove={(e) => {
        const r = box.current!.getBoundingClientRect()
        const px = ((e.clientX - r.left) / r.width) * W
        if (px < pad.l || px > W - pad.r) return setHover(null)
        setHover(ex.left + ((px - pad.l) / (W - pad.l - pad.r)) * ex.width)
      }}
      onPointerLeave={() => setHover(null)}
    >
      {/* overbanks */}
      {left != null && <rect x={sx(ex.left)} y={pad.t} width={sx(left) - sx(ex.left)} height={H - pad.t - pad.b} fill="var(--color-ic-land)" opacity={0.07} />}
      {right != null && <rect x={sx(right)} y={pad.t} width={sx(ex.right) - sx(right)} height={H - pad.t - pad.b} fill="var(--color-ic-land)" opacity={0.07} />}
      {/* grid */}
      {ticks(y0, y1, compact ? 3 : 5).map((v) => (
        <g key={`y${v}`}>
          <line x1={pad.l} x2={W - pad.r} y1={sy(v)} y2={sy(v)} stroke="var(--color-border)" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
          <text x={pad.l - 6} y={sy(v) + 3.5} textAnchor="end" fontSize={fs} fill="var(--color-muted)">
            {tickText(v)}
          </text>
        </g>
      ))}
      {ticks(ex.left, ex.right, compact ? 4 : 7).map((v) => (
        <text key={`x${v}`} x={sx(v)} y={H - pad.b + 14} textAnchor="middle" fontSize={fs} fill="var(--color-muted)">
          {tickText(v)}
        </text>
      ))}
      {!compact && (
        <text x={W - pad.r} y={H - 3} textAnchor="end" fontSize={fs} fill="var(--color-muted)">
          Station ({unit}), looking downstream
        </text>
      )}
      {/* water, then ground over it */}
      {water.map((p, i) => (
        <path key={i} d={`${path(p)}Z`} fill="var(--color-ic-water)" opacity={0.38} />
      ))}
      {wl != null && <line x1={sx(water[0]?.[0]?.x ?? ex.left)} x2={sx(water[water.length - 1]?.[water[water.length - 1]!.length - 3]?.x ?? ex.right)} y1={sy(wl)} y2={sy(wl)} stroke="var(--color-ic-water)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
      <path d={ground} fill="var(--color-fg)" opacity={0.07} />
      <path d={path(pts)} fill="none" stroke="var(--color-fg-soft)" strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {!compact && pts.length <= 200 && pts.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={2} fill="var(--color-fg-soft)" />)}
      {/* banks */}
      {[left, right].map((b, i) =>
        b == null ? null : (
          <g key={i}>
            <line x1={sx(b)} x2={sx(b)} y1={pad.t} y2={H - pad.b} stroke="var(--color-ic-land)" strokeWidth={1.25} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
            {!compact && (
              <text x={sx(b) + (i ? 5 : -5)} y={pad.t - 7} textAnchor={i ? 'start' : 'end'} fontSize={fs} fill="var(--color-ic-land)">
                {i ? 'Right bank' : 'Left bank'}
              </text>
            )}
          </g>
        ),
      )}
      <line x1={pad.l} x2={pad.l} y1={pad.t} y2={H - pad.b} stroke="var(--color-border)" vectorEffect="non-scaling-stroke" />
      {/* hover */}
      {hover != null && hz != null && (
        <g pointerEvents="none">
          <line x1={sx(hover)} x2={sx(hover)} y1={pad.t} y2={H - pad.b} stroke="var(--color-muted)" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
          <circle cx={sx(hover)} cy={sy(hz)} r={3.5} fill="var(--color-accent)" />
          <text x={Math.min(sx(hover) + 8, W - pad.r - 4)} y={pad.t + 12} textAnchor={sx(hover) > W * 0.7 ? 'end' : 'start'} fontSize={fs + 0.5} fill="var(--color-fg)" dx={sx(hover) > W * 0.7 ? -16 : 0}>
            Station {fmt(hover)} · Elevation {fmt(hz)} {unit}
          </text>
        </g>
      )}
    </svg>
  )
  }
}
