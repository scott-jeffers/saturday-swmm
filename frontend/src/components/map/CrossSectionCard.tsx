/**
 * A cross-section along a drawn line, on any model: the ground from the
 * elevation tiles (the DEM) always; and on a 2D model the ground the mesh
 * holds, the water at the time on the slider and the highest water of the run.
 * After the OpenSWMM GUI's (SWMMVis) "2D mesh profile".
 */

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Loader2, Maximize2, Minimize2, Pencil, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { cn } from '../../lib/cn'
import { api, type TwoDSection } from '../../api/client'
import { lineMetres, pointAlong } from '../../lib/lineSamples'
import { groundMetresAt } from './cursorReadout'

type Props = {
  coords: [number, number][]
  /** The model has a 2D mesh (and a backend to sample it). */
  hasMesh: boolean
  /** US customary model: lengths in ft. */
  us: boolean
  /** 2D results frame on the slider now, or null with no results. */
  frame: number | null
  frameLabel: string
  onRedraw: () => void
  onClose: () => void
}

/** Drawing size, small (on the map) and expanded. */
const SIZE = { small: { W: 600, H: 210 }, big: { W: 1100, H: 400 } }

type Layer = 'water' | 'peak' | 'dem' | 'mesh'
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

/**
 * Water surface at each sample: the cell's bed plus its depth, where wet and above the ground.
 * Without the mesh's heights (``base`` given), the depth stands on that ground instead (the DEM).
 */
export function waterLine(s: TwoDSection, depthOf: (face: number) => number | null, dry = 0.01, base?: (number | null)[] | null): (number | null)[] {
  return s.face.map((f, i) => {
    if (f < 0) return null
    const d = depthOf(f)
    const bed = s.face_bed[String(f)] ?? base?.[i] ?? undefined
    const g = s.ground[i] ?? base?.[i] ?? null
    if (d == null || bed == null || g == null || !(d > dry)) return null
    const wse = bed + d
    return wse > g ? wse : null
  })
}

/** The line sampled without a mesh: distances only, nothing from 2D. */
function bareSection(coords: [number, number][], us: boolean): TwoDSection {
  const mpu = us ? 0.3048 : 1
  const total = lineMetres(coords)
  const n = Math.round(Math.min(800, Math.max(150, total / 3)))
  const distance = Array.from({ length: n + 1 }, (_, i) => Number(((total * i) / n / mpu).toFixed(3)))
  return { length: total / mpu, unit: us ? 'ft' : 'm', metres_per_unit: mpu, distance, face: distance.map(() => -1), ground: distance.map(() => null), face_bed: {}, max_depth: {}, points: [] }
}

export function CrossSectionCard({ coords, hasMesh, us, frame, frameLabel, onRedraw, onClose }: Props) {
  const key = coords.map((c) => c.join(',')).join(';')
  const meshSection = useQuery({
    queryKey: ['2d-section', key],
    queryFn: () => api.twodSection(coords),
    enabled: hasMesh,
    retry: false,
    staleTime: Infinity,
  })
  const bare = useMemo(() => bareSection(coords, us), [coords, us])
  const section = hasMesh ? meshSection : { data: bare, isLoading: false, error: null }
  // The ground from the elevation tiles at every sample, in the model's unit.
  const dem = useQuery({
    queryKey: ['section-dem', key, section.data?.distance.length ?? 0],
    queryFn: async () => {
      const sd = section.data!
      const total = lineMetres(coords)
      return Promise.all(
        sd.distance.map(async (d) => {
          const [lng, lat] = pointAlong(coords, sd.length > 0 ? d / sd.length : 0, total)
          const m = await groundMetresAt(lng, lat)
          return m == null ? null : Number((m / sd.metres_per_unit).toFixed(3))
        }),
      )
    },
    enabled: Boolean(section.data),
    retry: false,
    staleTime: Infinity,
  })
  const depth = useQuery({
    queryKey: ['2d-section-depth', frame],
    queryFn: ({ signal }) => api.fetchTwoDSnapshotBinary(frame!, 'depth', signal),
    enabled: hasMesh && frame != null && Boolean(section.data),
    placeholderData: keepPreviousData,
    retry: false,
  })
  const [hover, setHover] = useState<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const { W, H } = expanded ? SIZE.big : SIZE.small
  // Distance range zoomed to (null = the whole line) and the layers drawn.
  const [xDom, setXDom] = useState<[number, number] | null>(null)
  const [show, setShow] = useState<Record<Layer, boolean>>({ water: true, peak: true, dem: true, mesh: true })
  const s = section.data
  const total = s?.length ?? 0
  const dLo = xDom?.[0] ?? 0
  const dHi = xDom?.[1] ?? total
  const mpu = s?.metres_per_unit ?? 1

  const demGround = dem.data ?? null
  const hasMeshGround = s ? s.ground.some((g) => g != null) : false
  const view = useMemo(() => {
    if (!s) return null
    const vals = depth.data?.values
    const now = waterLine(s, (f) => (vals && f < vals.length ? vals[f]! / mpu : null), 0.01, demGround)
    const peak = waterLine(s, (f) => s.max_depth[String(f)] ?? null, 0.01, demGround)
    // The vertical range fits what is drawn in the distance range shown.
    const inRange = (arr: (number | null)[] | null | undefined, on: boolean) =>
      on && arr ? arr.filter((_, i) => s.distance[i]! >= dLo && s.distance[i]! <= dHi) : []
    let ys = [...inRange(s.ground, show.mesh), ...inRange(demGround, show.dem), ...inRange(now, show.water), ...inRange(peak, show.peak)].filter(
      (v): v is number => v != null && Number.isFinite(v),
    )
    // Everything turned off: keep the scale of the ground.
    if (!ys.length) ys = [...s.ground, ...(demGround ?? [])].filter((v): v is number => v != null && Number.isFinite(v))
    if (!ys.length) return { now, peak, empty: true as const }
    let lo = Math.min(...ys)
    let hi = Math.max(...ys)
    const pad = Math.max((hi - lo) * 0.08, 0.5)
    lo -= pad
    hi += pad
    const x = (d: number) => PAD.l + ((d - dLo) / (dHi - dLo || 1)) * (W - PAD.l - PAD.r)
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
    const bottom = s.ground.map((g, i) => g ?? demGround?.[i] ?? null)
    let run: number[] = []
    const flush = () => {
      if (run.length) {
        const top = run.map((i) => `${x(s.distance[i]!).toFixed(1)},${y(now[i]!).toFixed(1)}`)
        const bot = [...run].reverse().map((i) => `${x(s.distance[i]!).toFixed(1)},${y(bottom[i]!).toFixed(1)}`)
        fills.push(`M${top.join('L')}L${bot.join('L')}Z`)
      }
      run = []
    }
    now.forEach((v, i) => (v != null && bottom[i] != null ? run.push(i) : flush()))
    flush()
    const groundPath = path(s.ground)
    const demPath = demGround ? path(demGround) : ''
    // Soil under the ground line drawn: the DEM's when shown, else the mesh's; none with both hidden.
    const hasDem = Boolean(demGround && demGround.some((v) => v != null))
    const base = show.dem && hasDem ? demGround! : show.mesh ? s.ground : []
    const soilTop = base.map((v, i) => (v == null ? null : `${x(s.distance[i]!).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean)
    const soil = soilTop.length > 1 ? `M${soilTop.join('L')}L${x(s.length).toFixed(1)},${H - PAD.b}L${x(0).toFixed(1)},${H - PAD.b}Z` : ''
    return { now, peak, bottom, empty: false as const, lo, hi, x, y, groundPath, demPath, soil, fills, nowPath: path(now), peakPath: path(peak) }
  }, [s, depth.data, mpu, demGround, dLo, dHi, show, W, H])

  const u = s?.unit ?? ''
  const fmt = (v: number | null | undefined, k = 2) => (v == null ? '–' : v.toFixed(k))
  const hi = hover != null && s ? hover : null
  const bottomAt = (i: number) => (view && !view.empty ? view.bottom[i] ?? null : null)
  const deepest = view && s ? Math.max(0, ...view.now.map((w, i) => (w != null && bottomAt(i) != null ? w - bottomAt(i)! : 0))) : 0
  const clipId = `xs-clip-${useId().replace(/:/g, '')}`

  // Distance under the pointer, or null off the drawing.
  const svgRef = useRef<SVGSVGElement | null>(null)
  const distAt = (clientX: number) => {
    const el = svgRef.current
    if (!el || !total) return null
    const r = el.getBoundingClientRect()
    const t = (((clientX - r.left) / r.width) * W - PAD.l) / (W - PAD.l - PAD.r)
    if (t < -0.01 || t > 1.01) return null
    return dLo + Math.min(1, Math.max(0, t)) * (dHi - dLo)
  }
  const distRef = useRef(distAt)
  distRef.current = distAt

  // Scroll to zoom around the pointer, as on the Profile.
  useEffect(() => {
    const el = svgRef.current
    if (!el || !total) return
    const onWheel = (e: WheelEvent) => {
      const c = distRef.current(e.clientX)
      if (c == null) return
      e.preventDefault()
      setXDom((dom) => {
        const [lo0, hi0] = dom ?? [0, total]
        const span = hi0 - lo0
        const next = Math.min(total, Math.max(total * 0.01, span * (e.deltaY > 0 ? 1.25 : 0.8)))
        if (next >= total) return null
        const f = (c - lo0) / span
        let lo = c - next * f
        let hi2 = lo + next
        if (lo < 0) [lo, hi2] = [0, next]
        if (hi2 > total) [lo, hi2] = [total - next, total]
        return [lo, hi2]
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [total, view?.empty, expanded])

  // Drag to pan along the line when zoomed in.
  const drag = useRef<{ x: number; lo: number; hi: number; perPx: number } | null>(null)

  const toggle = (key: Layer, label: string, swatch: React.ReactNode) => (
    <button
      key={key}
      type="button"
      aria-pressed={show[key]}
      title={show[key] ? `Hide ${label}` : `Show ${label}`}
      onClick={() => setShow((v) => ({ ...v, [key]: !v[key] }))}
      className={cn('-mx-1 inline-flex items-center gap-1 rounded px-1 hover:bg-fg/[0.06] hover:text-fg', !show[key] && 'line-through opacity-45')}
    >
      {swatch}
      {label}
    </button>
  )

  return (
    <div
      className={cn(
        'map-overlay pointer-events-auto absolute bottom-3 left-3 z-30 p-3 text-[12px]',
        expanded ? 'w-[calc(100%-1.5rem)]' : 'w-[min(40rem,calc(100%-1.5rem))]',
      )}
      role="region"
      aria-label="Cross-section"
    >
      <div className="mb-1 flex items-center gap-2">
        <span className="flex-1 text-[13px] font-semibold text-fg">
          Cross-section{s ? ` · ${s.length.toFixed(0)} ${u}` : ''}
          <span className="ml-2 text-[11.5px] font-normal text-muted">{hasMesh && frame != null ? `water at ${frameLabel}` : hasMesh ? 'ground only (no 2D results yet)' : 'ground'}</span>
        </span>
        {xDom && (
          <button type="button" onClick={() => setXDom(null)} className="rounded px-1.5 py-0.5 text-muted hover:bg-fg/[0.06] hover:text-fg" title="Show the whole line">
            Show all
          </button>
        )}
        <button type="button" onClick={onRedraw} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
          <Pencil className="h-3.5 w-3.5" /> Redraw
        </button>
        <button
          type="button"
          aria-label={expanded ? 'Make the cross-section smaller' : 'Make the cross-section bigger'}
          title={expanded ? 'Smaller' : 'Bigger'}
          onClick={() => setExpanded((v) => !v)}
          className="rounded p-0.5 text-muted hover:text-fg"
        >
          {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        <button type="button" aria-label="Close cross-section" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {section.isLoading && (
        <div className="flex h-24 items-center justify-center gap-2 text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Sampling the ground…
        </div>
      )}
      {section.error && <div className="text-danger">{section.error instanceof Error ? section.error.message : String(section.error)}</div>}
      {s && view && view.empty && <div className="py-6 text-center text-muted">{dem.isLoading ? 'Reading the elevation tiles…' : 'No ground found along the line.'}</div>}
      {s && view && !view.empty && (
        <>
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            className={cn('w-full touch-none select-none', xDom ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair')}
            onMouseLeave={() => setHover(null)}
            onDoubleClick={() => setXDom(null)}
            onPointerDown={(e) => {
              if (!xDom || e.button !== 0) return
              const r = e.currentTarget.getBoundingClientRect()
              drag.current = { x: e.clientX, lo: xDom[0], hi: xDom[1], perPx: (xDom[1] - xDom[0]) / ((r.width * (W - PAD.l - PAD.r)) / W) }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
            onPointerMove={(e) => {
              const g = drag.current
              if (g) {
                const span = g.hi - g.lo
                let lo = g.lo - (e.clientX - g.x) * g.perPx
                lo = Math.min(Math.max(lo, 0), total - span)
                setXDom([lo, lo + span])
                return
              }
              const d = distAt(e.clientX)
              if (d == null) return setHover(null)
              let best = 0
              for (let i = 1; i < s.distance.length; i++) if (Math.abs(s.distance[i]! - d) < Math.abs(s.distance[best]! - d)) best = i
              setHover(best)
            }}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={PAD.l} y={PAD.t} width={W - PAD.l - PAD.r} height={H - PAD.t - PAD.b} />
              </clipPath>
            </defs>
            {ticks(view.lo, view.hi).map((t) => (
              <g key={`y${t}`}>
                <line x1={PAD.l} x2={W - PAD.r} y1={view.y(t)} y2={view.y(t)} className="stroke-fg/10" />
                <text x={PAD.l - 4} y={view.y(t) + 3} textAnchor="end" className="fill-muted text-[10px]">
                  {t}
                </text>
              </g>
            ))}
            {ticks(dLo, dHi, expanded ? 9 : 5).map((t) => (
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
            <g clipPath={`url(#${clipId})`}>
              <path d={view.soil} className="fill-[#a1887f]/25" />
              {show.water && view.fills.map((d, i) => <path key={i} d={d} fill="#3b82f6" fillOpacity={0.55} />)}
              {show.peak && <path d={view.peakPath} fill="none" stroke="#1d4ed8" strokeWidth={1.2} strokeDasharray="5 3" />}
              {show.dem && view.demPath && <path d={view.demPath} fill="none" stroke="#6b5e4b" strokeWidth={1.6} />}
              {show.mesh && hasMeshGround && <path d={view.groundPath} fill="none" stroke="#16a34a" strokeWidth={1.3} strokeDasharray={view.demPath && show.dem ? '4 2' : undefined} />}
              {show.water && <path d={view.nowPath} fill="none" stroke="#60a5fa" strokeWidth={1.4} />}
              {hi != null && <line x1={view.x(s.distance[hi]!)} x2={view.x(s.distance[hi]!)} y1={PAD.t} y2={H - PAD.b} className="stroke-fg/40" strokeDasharray="2 2" />}
            </g>
          </svg>
          <div className="min-h-[1.25rem] text-[11px] tabular-nums text-fg-soft">
            {hi != null ? (
              <>
                {fmt(s.distance[hi], 0)} {u}: DEM ground {fmt(demGround?.[hi])}
                {hasMeshGround ? ` · mesh ground ${fmt(s.ground[hi])}` : ''}
                {hasMesh && frame != null ? ` · water ${fmt(view.now[hi])} · highest ${fmt(view.peak[hi])}` : ''}
                {view.now[hi] != null && bottomAt(hi) != null ? ` · ${(view.now[hi]! - bottomAt(hi)!).toFixed(2)} ${u} deep` : ''}
              </>
            ) : (
              <span className="text-muted">Scroll to zoom, drag to move along, double-click to show all. Click a legend entry to hide or show it.</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            {hasMesh && frame != null && (
              <>
                {toggle('water', `water now${deepest > 0 ? `, up to ${deepest.toFixed(2)} ${u} deep` : ', dry'}`, <span className="inline-block h-2 w-3 rounded-sm bg-[#3b82f6]/60" />)}
                {toggle('peak', 'highest water of the run', <span className="inline-block w-3 border-t border-dashed border-[#1d4ed8]" />)}
              </>
            )}
            {toggle('dem', `ground (DEM${dem.isLoading ? ', loading…' : ''})`, <span className="inline-block w-3 border-t-2 border-[#6b5e4b]" />)}
            {hasMeshGround && toggle('mesh', 'ground (2D mesh)', <span className="inline-block w-3 border-t-2 border-dashed border-[#16a34a]" />)}
          </div>
        </>
      )}
    </div>
  )
}
