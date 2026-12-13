/**
 * A cross-section across the 2D surface: the ground along a drawn line, the
 * water on it at the time on the slider, and the highest water of the run.
 * After the OpenSWMM GUI's (SWMMVis) "2D mesh profile".
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Loader2, Pencil, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, type TwoDSection } from '../../api/client'

type Props = {
  coords: [number, number][]
  /** 2D results frame on the slider now, or null with no results. */
  frame: number | null
  frameLabel: string
  onRedraw: () => void
  onClose: () => void
}

const W = 600
const H = 210
const PAD = { l: 48, r: 12, t: 12, b: 28 }

/** Readable round steps for an axis. */
function ticks(lo: number, hi: number, n = 5): number[] {
  const span = hi - lo || 1
  const raw = span / n
  const p = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Number(v.toPrecision(10)))
  return out
}

/** Water surface at each sample: the cell's bed plus its depth, where wet and above the ground. */
export function waterLine(s: TwoDSection, depthOf: (face: number) => number | null, dry = 0.01): (number | null)[] {
  return s.face.map((f, i) => {
    if (f < 0) return null
    const d = depthOf(f)
    const bed = s.face_bed[String(f)]
    const g = s.ground[i]
    if (d == null || bed == null || g == null || !(d > dry)) return null
    const wse = bed + d
    return wse > g ? wse : null
  })
}

export function CrossSectionCard({ coords, frame, frameLabel, onRedraw, onClose }: Props) {
  const section = useQuery({
    queryKey: ['2d-section', coords.map((c) => c.join(',')).join(';')],
    queryFn: () => api.twodSection(coords),
    retry: false,
    staleTime: Infinity,
  })
  const depth = useQuery({
    queryKey: ['2d-section-depth', frame],
    queryFn: ({ signal }) => api.fetchTwoDSnapshotBinary(frame!, 'depth', signal),
    enabled: frame != null && Boolean(section.data),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const [hover, setHover] = useState<number | null>(null)
  const s = section.data
  const mpu = s?.metres_per_unit ?? 1

  const view = useMemo(() => {
    if (!s) return null
    const vals = depth.data?.values
    const now = waterLine(s, (f) => (vals && f < vals.length ? vals[f]! / mpu : null))
    const peak = waterLine(s, (f) => s.max_depth[String(f)] ?? null)
    const ys = [...s.ground, ...now, ...peak].filter((v): v is number => v != null && Number.isFinite(v))
    if (!ys.length) return { now, peak, empty: true as const }
    let lo = Math.min(...ys)
    let hi = Math.max(...ys)
    const pad = Math.max((hi - lo) * 0.08, 0.5)
    lo -= pad
    hi += pad
    const x = (d: number) => PAD.l + (d / (s.length || 1)) * (W - PAD.l - PAD.r)
    const y = (v: number) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b)
    const path = (arr: (number | null)[]) => {
      let d = ''
      let pen = false
      arr.forEach((v, i) => {
        if (v == null) {
          pen = false
          return
        }
        d += `${pen ? 'L' : 'M'}${x(s.distance[i]!).toFixed(1)},${y(v).toFixed(1)}`
        pen = true
      })
      return d
    }
    // Water: one polygon per wet run, between the surface and the ground.
    const fills: string[] = []
    let run: number[] = []
    const flush = () => {
      if (run.length) {
        const top = run.map((i) => `${x(s.distance[i]!).toFixed(1)},${y(now[i]!).toFixed(1)}`)
        const bot = [...run].reverse().map((i) => `${x(s.distance[i]!).toFixed(1)},${y(s.ground[i]!).toFixed(1)}`)
        fills.push(`M${top.join('L')}L${bot.join('L')}Z`)
      }
      run = []
    }
    now.forEach((v, i) => (v != null && s.ground[i] != null ? run.push(i) : flush()))
    flush()
    const groundPath = path(s.ground)
    const soil = `${groundPath}L${x(s.length).toFixed(1)},${H - PAD.b}L${PAD.l},${H - PAD.b}Z`
    return { now, peak, empty: false as const, lo, hi, x, y, groundPath, soil, fills, nowPath: path(now), peakPath: path(peak) }
  }, [s, depth.data, mpu])

  const u = s?.unit ?? ''
  const fmt = (v: number | null | undefined, k = 2) => (v == null ? '–' : v.toFixed(k))
  const hi = hover != null && s ? hover : null
  const deepest = view && s ? Math.max(0, ...view.now.map((w, i) => (w != null && s.ground[i] != null ? w - s.ground[i]! : 0))) : 0

  return (
    <div className="map-overlay pointer-events-auto absolute bottom-3 left-3 z-30 w-[min(40rem,calc(100%-1.5rem))] p-3 text-[12px]" role="region" aria-label="2D cross-section">
      <div className="mb-1 flex items-center gap-2">
        <span className="flex-1 text-[13px] font-semibold text-fg">
          Cross-section{s ? ` · ${s.length.toFixed(0)} ${u}` : ''}
          <span className="ml-2 text-[11.5px] font-normal text-muted">{frame != null ? `water at ${frameLabel}` : 'ground only (no 2D results)'}</span>
        </span>
        <button type="button" onClick={onRedraw} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
          <Pencil className="h-3.5 w-3.5" /> Redraw
        </button>
        <button type="button" aria-label="Close cross-section" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {section.isLoading && (
        <div className="flex h-24 items-center justify-center gap-2 text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Sampling the mesh…
        </div>
      )}
      {section.error && <div className="text-danger">{section.error instanceof Error ? section.error.message : String(section.error)}</div>}
      {s && view && view.empty && <div className="py-6 text-center text-muted">The line doesn’t cross the 2D mesh.</div>}
      {s && view && !view.empty && (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full select-none"
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              const px = ((e.clientX - r.left) / r.width) * W
              const d = ((px - PAD.l) / (W - PAD.l - PAD.r)) * s.length
              if (d < 0 || d > s.length) return setHover(null)
              let best = 0
              for (let i = 1; i < s.distance.length; i++) if (Math.abs(s.distance[i]! - d) < Math.abs(s.distance[best]! - d)) best = i
              setHover(best)
            }}
          >
            {ticks(view.lo, view.hi).map((t) => (
              <g key={`y${t}`}>
                <line x1={PAD.l} x2={W - PAD.r} y1={view.y(t)} y2={view.y(t)} className="stroke-fg/10" />
                <text x={PAD.l - 4} y={view.y(t) + 3} textAnchor="end" className="fill-muted text-[10px]">
                  {t}
                </text>
              </g>
            ))}
            {ticks(0, s.length).map((t) => (
              <text key={`x${t}`} x={view.x(t)} y={H - PAD.b + 14} textAnchor="middle" className="fill-muted text-[10px]">
                {t}
              </text>
            ))}
            <text x={W - PAD.r} y={H - 2} textAnchor="end" className="fill-muted text-[10px]">
              distance ({u})
            </text>
            <text x={10} y={PAD.t + 4} className="fill-muted text-[10px]" transform={`rotate(-90 10 ${PAD.t + 4})`} textAnchor="end">
              elevation ({u})
            </text>
            <path d={view.soil} className="fill-[#a1887f]/25" />
            {view.fills.map((d, i) => (
              <path key={i} d={d} fill="#3b82f6" fillOpacity={0.55} />
            ))}
            <path d={view.peakPath} fill="none" stroke="#1d4ed8" strokeWidth={1.2} strokeDasharray="5 3" />
            <path d={view.groundPath} fill="none" stroke="#6b5e4b" strokeWidth={1.6} />
            <path d={view.nowPath} fill="none" stroke="#60a5fa" strokeWidth={1.4} />
            {hi != null && <line x1={view.x(s.distance[hi]!)} x2={view.x(s.distance[hi]!)} y1={PAD.t} y2={H - PAD.b} className="stroke-fg/40" strokeDasharray="2 2" />}
          </svg>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            {hi != null ? (
              <span className="tabular-nums text-fg-soft">
                {fmt(s.distance[hi], 0)} {u}: ground {fmt(s.ground[hi])} · water {fmt(view.now[hi])} · highest {fmt(view.peak[hi])}
                {view.now[hi] != null && s.ground[hi] != null ? ` · ${(view.now[hi]! - s.ground[hi]!).toFixed(2)} ${u} deep` : ''}
              </span>
            ) : (
              <>
                <span>
                  <span className="mr-1 inline-block h-2 w-3 rounded-sm bg-[#3b82f6]/60 align-middle" />
                  water now{deepest > 0 ? `, up to ${deepest.toFixed(2)} ${u} deep` : ', dry'}
                </span>
                <span>
                  <span className="mr-1 inline-block w-3 border-t border-dashed border-[#1d4ed8] align-middle" />
                  highest water of the run
                </span>
                <span>
                  <span className="mr-1 inline-block w-3 border-t-2 border-[#6b5e4b] align-middle" />
                  ground (mesh)
                </span>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
