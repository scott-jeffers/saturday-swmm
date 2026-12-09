/**
 * A storage-node LID through the run: its layers drawn to scale (thin ones
 * enlarged), filling and draining step by step from the record the run wrote
 * (<stem>.lidnodes.json). Ponding shows as a water level, media darken as their
 * pores fill, and a stone or crate layer fills like a tank. Under it, the water
 * the stack holds over the whole run, with a play button and a slider.
 */
import { useQuery } from '@tanstack/react-query'
import { Pause, Play } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { cellFill, cellWater, heldSeries, stepTime, type LidLayerInfo } from '../../lib/lidLayers'
import { Patterns } from './LidSection'

const W = 340
const H = 190
const X0 = 16
const X1 = 196
const LX = 210
const TOP = 14
const BOTTOM = 176
const MIN_H = 14
const FILL: Record<LidLayerInfo['kind'], string> = { SURFACE: 'water', MEDIA: 'soil', AGGREGATE: 'gravel' }
const LABEL: Record<LidLayerInfo['kind'], string> = { SURFACE: 'Ponding', MEDIA: 'Media', AGGREGATE: 'Stone / crates' }

function fmtTime(d: Date | null) {
  if (!d) return ''
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
}

export function LidNodeOverRun({ node, run = 'current' }: { node: string; run?: string }) {
  const id = useId().replace(/:/g, '')
  const q = useQuery({ queryKey: ['lid-node-layers', run, node], queryFn: () => api.lidNodeLayers(node, run), retry: false, staleTime: 30_000 })
  const r = q.data
  const n = r?.moisture?.length ?? 0
  const held = useMemo(() => (r?.available ? heldSeries(r) : []), [r])
  const peakAt = useMemo(() => held.reduce((b, v, i) => (v > (held[b] ?? -1) ? i : b), 0), [held])
  const [step, setStep] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const i = Math.min(step ?? peakAt, Math.max(0, n - 1))

  useEffect(() => {
    if (!playing || n < 2) return
    const t = window.setInterval(() => {
      setStep((s) => {
        const next = (s ?? 0) + 1
        if (next >= n) {
          setPlaying(false)
          return n - 1
        }
        return next
      })
    }, 60)
    return () => window.clearInterval(t)
  }, [playing, n])

  if (q.isLoading) return null
  if (!r?.available || !r.cells?.length || !r.moisture?.length) {
    return (
      <p className="m-0 text-[11.5px] text-muted">
        {r?.stale
          ? 'The layer record is older than these results: run again with OpenSWMM 6 to see the layers fill and drain.'
          : 'No layer record with these results. A run with OpenSWMM 6 in the desktop app records each layer as it fills and drains.'}
      </p>
    )
  }

  const per = r.units === 'm' ? 1000 : 12
  const du = r.units === 'm' ? 'mm' : 'in'
  const layers = new Map((r.layers ?? []).map((l) => [l.layer, l]))
  const cells = r.cells
  const row = r.moisture[i] ?? []

  // Bands: each layer to scale, thin ones enlarged; its cells split it evenly.
  const order = [...new Set(cells.map((c) => c.layer))]
  const thick = order.map((ln) => cells.filter((c) => c.layer === ln).reduce((a, c) => a + (c.top - c.bottom), 0))
  const total = thick.reduce((a, b) => a + b, 0) || 1
  const raw = thick.map((t) => Math.max(MIN_H, (t / total) * (BOTTOM - TOP)))
  const k = Math.min(1, (BOTTOM - TOP) / raw.reduce((a, b) => a + b, 0))
  let y = BOTTOM - raw.reduce((a, b) => a + b * k, 0)
  const bands = order.map((ln, j) => {
    const h = raw[j]! * k
    const b = { ln, y0: y, y1: y + h, info: layers.get(ln) }
    y += h
    return b
  })
  const capacity = cells.reduce((a, c) => a + (c.top - c.bottom) * (layers.get(c.layer)?.porosity ?? 1), 0)
  const nowHeld = held[i] ?? 0
  const peak = held[peakAt] ?? 0
  const t = stepTime(r, i)
  const fmt = (v: number) => (v * per).toLocaleString('en-US', { maximumFractionDigits: per === 12 ? 2 : 0 })

  // Sparkline of water held.
  const SW = 320
  const SH = 46
  const ymax = Math.max(capacity, peak) || 1
  const sx = (j: number) => (n > 1 ? (j / (n - 1)) * SW : 0)
  const sy = (v: number) => SH - 2 - (v / ymax) * (SH - 6)
  const path = held.map((v, j) => `${j ? 'L' : 'M'}${sx(j).toFixed(1)} ${sy(v).toFixed(1)}`).join('')

  return (
    <section className="rounded-md border border-border p-2" aria-label="Layers through the run">
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <h4 className="m-0 text-[11px] font-semibold uppercase tracking-wide text-muted">Through the run</h4>
        <span className="text-[11px] tabular-nums text-muted">{fmtTime(t)}</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label={`Water in each layer of ${node}`}>
        <Patterns id={id} />
        {bands.map((b) => {
          const mine = cells.map((c, ci) => ({ c, ci })).filter((x) => x.c.layer === b.ln)
          const lo = Math.min(...mine.map((x) => x.c.bottom))
          const hi = Math.max(...mine.map((x) => x.c.top))
          const yOf = (z: number) => b.y1 - ((z - lo) / (hi - lo || 1)) * (b.y1 - b.y0)
          const kind = b.info?.kind ?? 'MEDIA'
          return (
            <g key={b.ln}>
              {kind === 'SURFACE' ? (
                <rect x={X0} y={b.y0} width={X1 - X0} height={b.y1 - b.y0} fill="none" stroke="currentColor" strokeOpacity="0.25" strokeDasharray="3 3" />
              ) : (
                <rect x={X0} y={b.y0} width={X1 - X0} height={b.y1 - b.y0} fill={`url(#${id}-${FILL[kind]})`} stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.5" />
              )}
              {mine.map(({ c, ci }) => {
                const f = cellFill(b.info, row[ci] ?? 0)
                const cy0 = yOf(c.top)
                const cy1 = yOf(c.bottom)
                if (kind === 'MEDIA') {
                  // pores filling: the soil darkens to water blue
                  return <rect key={ci} x={X0} y={cy0} width={X1 - X0} height={cy1 - cy0} fill="#2f8fd8" fillOpacity={0.12 + 0.6 * f} />
                }
                // ponding and crates fill like a tank
                const wy = cy1 - f * (cy1 - cy0)
                return f > 0.002 ? <rect key={ci} x={X0} y={wy} width={X1 - X0} height={cy1 - wy} fill="#3aa0ea" fillOpacity={kind === 'SURFACE' ? 0.75 : 0.62} /> : null
              })}
              <text x={LX} y={(b.y0 + b.y1) / 2 - 2} fontSize="10" letterSpacing="0.05em" fill="var(--color-muted)">
                {b.ln}. {LABEL[kind].toUpperCase()}
              </text>
              <text x={LX} y={(b.y0 + b.y1) / 2 + 11} fontSize="11.5" fill="currentColor" className="tabular-nums">
                {fmt(mine.reduce((a, x) => a + cellWater(x.c, row[x.ci] ?? 0), 0))} of {fmt(mine.reduce((a, x) => a + (x.c.top - x.c.bottom) * (b.info?.porosity ?? 1), 0))} {du}
              </text>
            </g>
          )
        })}
        <line x1={X0 - 8} y1={BOTTOM} x2={X1 + 8} y2={BOTTOM} stroke="currentColor" strokeWidth="1.4" />
        <text x={X0} y={H - 2} fontSize="9.5" letterSpacing="0.05em" fill="var(--color-muted)">
          DECK / NATIVE SOIL
        </text>
      </svg>
      <p className="m-0 mt-1 text-[12px]">
        Holding <span className="font-semibold tabular-nums">{fmt(nowHeld)} {du}</span> of water <span className="text-muted">(most: {fmt(peak)} {du}; room for {fmt(capacity)} {du})</span>
      </p>
      <svg viewBox={`0 0 ${SW} ${SH}`} className="mt-1 block h-auto w-full" aria-hidden>
        <line x1={0} y1={sy(capacity)} x2={SW} y2={sy(capacity)} stroke="currentColor" strokeOpacity="0.3" strokeDasharray="3 3" />
        <path d={`${path}L${SW} ${SH - 2}L0 ${SH - 2}Z`} fill="#3aa0ea" fillOpacity="0.18" />
        <path d={path} fill="none" stroke="#3aa0ea" strokeWidth="1.5" />
        <line x1={sx(i)} y1={0} x2={sx(i)} y2={SH} stroke="var(--color-accent)" strokeWidth="1.2" />
      </svg>
      <div className="mt-1 flex items-center gap-2">
        <button
          type="button"
          className="inline-flex h-6 w-6 items-center justify-center rounded border border-border hover:bg-fg/5"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (!playing && i >= n - 1) setStep(0)
            setPlaying(!playing)
          }}
        >
          {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
        </button>
        <input
          type="range"
          min={0}
          max={n - 1}
          value={i}
          aria-label="Time step"
          className="min-w-0 flex-1"
          onChange={(e) => {
            setPlaying(false)
            setStep(Number(e.target.value))
          }}
        />
      </div>
    </section>
  )
}
