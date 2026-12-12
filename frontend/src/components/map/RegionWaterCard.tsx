/**
 * Water in a drawn area over the run: how much is stored there, how much ground is
 * flooded and how deep the deepest water gets, at every 2D frame, with the time on
 * the slider marked. After the OpenSWMM GUI's (SWMMVis) 2D region aggregates.
 */

import { useQuery } from '@tanstack/react-query'
import { Loader2, Pencil, X } from 'lucide-react'
import { useState } from 'react'
import { api, type TwoDRegion } from '../../api/client'

type Props = {
  coords: [number, number][]
  frame: number | null
  onPickFrame?: (frame: number) => void
  onRedraw: () => void
  onClose: () => void
}

const W = 600
const H = 92
const PAD = { l: 52, r: 10, t: 8, b: 16 }

/** 1234567 → "1.23 M", 12345 → "12,345". */
export function fmtBig(v: number): string {
  const a = Math.abs(v)
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)} B`
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)} M`
  if (a >= 1000) return Math.round(v).toLocaleString('en-US')
  if (a >= 10) return v.toFixed(1)
  return v.toFixed(2)
}

/** Seconds since the start of the 2D results as "+2:45", like the time bar. */
export function fmtElapsed(sec: number | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '–'
  const m = Math.round(sec / 60)
  const d = Math.floor(m / 1440)
  const h = Math.floor((m % 1440) / 60)
  return `+${d ? `${d}d ` : ''}${h}:${String(m % 60).padStart(2, '0')}`
}

function Spark({ label, unit, values, frame, colour, onPick }: { label: string; unit: string; values: number[]; frame: number | null; colour: string; onPick?: (i: number) => void }) {
  const max = Math.max(...values, 1e-9)
  const n = values.length
  const x = (i: number) => PAD.l + (n > 1 ? i / (n - 1) : 0) * (W - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b)
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')
  const area = `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full cursor-pointer select-none"
      role="img"
      aria-label={label}
      onClick={(e) => {
        if (!onPick || n < 2) return
        const r = e.currentTarget.getBoundingClientRect()
        const px = ((e.clientX - r.left) / r.width) * W
        onPick(Math.max(0, Math.min(n - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (n - 1)))))
      }}
    >
      <text x={PAD.l + 6} y={PAD.t + 8} className="fill-muted text-[10px]">
        {label}
      </text>
      <text x={PAD.l - 4} y={PAD.t + 8} textAnchor="end" className="fill-muted text-[10px]">
        {fmtBig(max)}
      </text>
      <text x={PAD.l - 4} y={H - PAD.b} textAnchor="end" className="fill-muted text-[10px]">
        0 {unit}
      </text>
      <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} className="stroke-fg/15" />
      <path d={area} fill={colour} fillOpacity={0.18} />
      <path d={line} fill="none" stroke={colour} strokeWidth={1.5} />
      {frame != null && frame < n && (
        <>
          <line x1={x(frame)} x2={x(frame)} y1={PAD.t} y2={H - PAD.b} className="stroke-fg/50" strokeDasharray="2 2" />
          <circle cx={x(frame)} cy={y(values[frame]!)} r={3} fill={colour} />
        </>
      )}
    </svg>
  )
}

export function RegionWaterCard({ coords, frame, onPickFrame, onRedraw, onClose }: Props) {
  const q = useQuery<TwoDRegion>({
    queryKey: ['2d-region', coords.map((c) => c.join(',')).join(';')],
    queryFn: () => api.twodRegion(coords),
    retry: false,
    staleTime: Infinity,
  })
  const [show, setShow] = useState<'volume' | 'deepest'>('volume')
  const r = q.data
  const f = r && frame != null ? Math.min(frame, r.volume.length - 1) : null
  const u = r?.units
  return (
    <div className="map-overlay pointer-events-auto absolute bottom-3 left-3 z-30 w-[min(40rem,calc(100%-1.5rem))] p-3 text-[12px]" role="region" aria-label="Water in an area">
      <div className="mb-1 flex items-center gap-2">
        <span className="flex-1 text-[13px] font-semibold text-fg">
          Water in this area
          {r ? (
            <span className="ml-2 text-[11.5px] font-normal text-muted">
              {fmtBig(r.area)} {u?.area}, {r.cells.toLocaleString()} cells
            </span>
          ) : null}
        </span>
        <button type="button" onClick={onRedraw} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
          <Pencil className="h-3.5 w-3.5" /> Redraw
        </button>
        <button type="button" aria-label="Close water in an area" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {q.isLoading && (
        <div className="flex h-24 items-center justify-center gap-2 text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Adding up the cells over the run…
        </div>
      )}
      {q.error && <div className="text-danger">{q.error instanceof Error ? q.error.message : String(q.error)}</div>}
      {r && r.cells === 0 && <div className="py-4 text-center text-muted">No 2D cell centres fall inside this area. Draw a bigger one.</div>}
      {r && r.cells > 0 && u && (
        <>
          <div className="mb-1.5 grid grid-cols-3 gap-2 text-[11.5px]">
            {[
              ['Water stored', r.volume, u.volume, 'volume'],
              ['Area flooded', r.wet_area, u.area, null],
              ['Deepest water', r.deepest, u.depth, 'deepest'],
            ].map(([label, arr, unit, key]) => {
              const a = arr as number[]
              const pk = Math.max(...a)
              return (
                <button
                  key={label as string}
                  type="button"
                  disabled={!key}
                  onClick={() => key && setShow(key as 'volume' | 'deepest')}
                  className={`rounded-md border px-2 py-1 text-left ${key && show === key ? 'border-accent/60 bg-accent/10' : 'border-border'} disabled:cursor-default`}
                >
                  <div className="text-muted">{label as string}</div>
                  <div className="tabular-nums text-fg">
                    {f != null ? fmtBig(a[f]!) : '–'} <span className="text-muted">{unit as string}</span>
                  </div>
                  <div className="tabular-nums text-[10.5px] text-muted">
                    peak {fmtBig(pk)} at {fmtElapsed(r.times_sec[a.indexOf(pk)])}
                  </div>
                </button>
              )
            })}
          </div>
          <Spark
            label={show === 'volume' ? `Water stored (${u.volume})` : `Deepest water (${u.depth})`}
            unit={show === 'volume' ? u.volume : u.depth}
            values={show === 'volume' ? r.volume : r.deepest}
            frame={f}
            colour="#3b82f6"
            onPick={onPickFrame}
          />
          <Spark label={`Area flooded (${u.area})`} unit={u.area} values={r.wet_area} frame={f} colour="#0ea5e9" onPick={onPickFrame} />
          <p className="m-0 mt-1 text-[10.5px] text-muted">Cells count when their centre is inside the area; flooded means deeper than 0.01 {u.depth}. Click a chart to jump to that time.</p>
        </>
      )}
    </div>
  )
}
