/**
 * A transect drawn across a channel on the map: the ground under the line,
 * sampled from the project's DEM, ready to save as a [TRANSECTS] entry and
 * give to the conduit it crosses. Stations run from the left bank looking
 * downstream along that conduit.
 */
import { useQuery } from '@tanstack/react-query'
import { ExternalLink, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api/client'
import { haversine } from '../map/MeasureTool'
import { wgs84ToProject } from '../../lib/projection'
import { freeName } from '../../lib/seriesData'
import { extent, guessBanks, newTransect, parseTransects, serializeTransects, trim, type Pt } from '../../lib/transects'
import { Button } from '../ui'
import { fmt } from '../series/shared'
import { TransectChart } from './TransectChart'

type XY = [number, number]
export type ConduitLine = { id: string; coords: XY[] }

const cross = (a: XY, b: XY) => a[0] * b[1] - a[1] * b[0]
const sub = (a: XY, b: XY): XY => [a[0] - b[0], a[1] - b[1]]

/** Where segment p1–p2 crosses q1–q2, as a fraction along p, or null. */
function crossing(p1: XY, p2: XY, q1: XY, q2: XY): number | null {
  const r = sub(p2, p1)
  const s = sub(q2, q1)
  const d = cross(r, s)
  if (Math.abs(d) < 1e-12) return null
  const t = cross(sub(q1, p1), s) / d
  const u = cross(sub(q1, p1), r) / d
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null
}

/** The conduit the drawn line crosses (the preferred one if it does), and its direction there. */
export function crossedConduit(line: XY[], conduits: ConduitLine[], prefer?: string | null): { id: string; dir: XY } | null {
  const a = line[0]!
  const b = line[line.length - 1]!
  const hits: { id: string; dir: XY; t: number }[] = []
  for (const c of conduits)
    for (let i = 1; i < c.coords.length; i++) {
      const t = crossing(a, b, c.coords[i - 1]!, c.coords[i]!)
      if (t != null) hits.push({ id: c.id, dir: sub(c.coords[i]!, c.coords[i - 1]!), t })
    }
  const want = prefer ? hits.find((h) => h.id === prefer) : null
  if (want) return want
  if (prefer) {
    // The preferred conduit doesn't cross the line: use its overall direction.
    const c = conduits.find((x) => x.id === prefer)
    if (c && c.coords.length >= 2) return { id: c.id, dir: sub(c.coords[c.coords.length - 1]!, c.coords[0]!) }
  }
  // Nearest the middle of the line.
  return hits.sort((x, y) => Math.abs(x.t - 0.5) - Math.abs(y.t - 0.5))[0] ?? null
}

/** Points every `step` metres along a lng/lat polyline, with their distance from the start. */
function along(coords: [number, number][], step: number): { p: [number, number]; d: number }[] {
  const out: { p: [number, number]; d: number }[] = []
  let done = 0
  let next = 0
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!
    const b = coords[i]!
    const len = haversine(a, b)
    while (next <= done + len + 1e-9) {
      const f = len ? (next - done) / len : 0
      out.push({ p: [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])], d: next })
      next += step
    }
    done += len
  }
  if (out.length && done - out[out.length - 1]!.d > step * 0.25) out.push({ p: coords[coords.length - 1]!, d: done })
  return out
}

const STEPS = [0, 0.5, 1, 2, 5, 10]

export function DemTransectCard({
  coords,
  crs,
  us,
  conduits,
  link,
  replace,
  onClose,
  onRedraw,
  onSaved,
  onOpen,
}: {
  /** The drawn line, lng/lat. */
  coords: [number, number][]
  crs: string
  us: boolean
  conduits: ConduitLine[]
  /** The conduit it was drawn for, if any. */
  link?: string | null
  /** The transect it replaces, if any. */
  replace?: string | null
  onClose: () => void
  onRedraw: () => void
  onSaved: (msg: string) => void
  onOpen: (name: string) => void
}) {
  const L = us ? 'ft' : 'm'
  const toM = us ? 0.3048 : 1
  const [step, setStep] = useState(0)
  const [demUnit, setDemUnit] = useState<'m' | 'ft'>(us ? 'ft' : 'm')
  const lengthM = useMemo(() => coords.slice(1).reduce((s, p, i) => s + haversine(coords[i]!, p), 0), [coords])
  // Auto: about 100 stations, at least 1 ft or 0.5 m apart.
  const autoStep = useMemo(() => {
    const raw = Math.max(lengthM / toM / 100, us ? 1 : 0.5)
    const mag = 10 ** Math.floor(Math.log10(raw))
    return ([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw) * toM
  }, [lengthM, toM, us])
  const stepM = step ? step * toM : autoStep
  const proj = useMemo(() => coords.map((c) => wgs84ToProject(c[0], c[1], crs) as XY), [coords, crs])
  const hit = useMemo(() => crossedConduit(proj, conduits, link), [proj, conduits, link])
  // Looking downstream along the conduit, the left bank comes first.
  const flip = hit ? cross(hit.dir, sub(proj[proj.length - 1]!, proj[0]!)) > 0 : false
  const samples = useMemo(() => along(flip ? [...coords].reverse() : coords, stepM), [coords, stepM, flip])

  const dem = useQuery({
    queryKey: ['transect-dem', samples.map((s) => s.p.join(',')).join(';'), demUnit, crs],
    queryFn: () => api.networkTool<{ z: (number | null)[] }>('sample-dem', { points: samples.map((s) => wgs84ToProject(s.p[0], s.p[1], crs)), dem_unit: demUnit }),
    retry: false,
    staleTime: Infinity,
  })
  const pts: Pt[] = useMemo(() => {
    const z = dem.data?.z ?? []
    return samples.map((s, i) => ({ x: s.d / toM, y: z[i] })).filter((p): p is Pt => p.y != null && Number.isFinite(p.y))
  }, [dem.data, samples, toM])
  const off = (dem.data?.z ?? []).filter((v) => v == null).length
  const banks = useMemo(() => guessBanks(pts), [pts])
  const ex = extent(pts)

  const existing = useQuery({ queryKey: ['section', 'TRANSECTS'], queryFn: () => api.getSection('TRANSECTS') })
  const taken = useMemo(() => parseTransects(existing.data?.text ?? '').list.map((t) => t.name), [existing.data])
  // The transect the crossed conduit already uses, if any: drawing again updates it.
  const xsec = useQuery({ queryKey: ['section', 'XSECTIONS'], queryFn: () => api.getSection('XSECTIONS'), enabled: Boolean(hit) && !replace })
  const current = hit && !replace ? (xsec.data?.rows ?? []).find((r) => r.values[0] === hit.id && r.values[1]?.toUpperCase() === 'IRREGULAR')?.values[2] : undefined
  const [name, setName] = useState('')
  useEffect(() => {
    if (name || !existing.data || (hit && !replace && xsec.isLoading)) return
    setName(replace ?? current ?? freeName(hit ? `XS_${hit.id}` : 'XS', taken))
  }, [existing.data, hit?.id, xsec.isLoading]) // eslint-disable-line react-hooks/exhaustive-deps
  const [assign, setAssign] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const nameBad = !/^[^\s;"[\]]+$/.test(name)
  const overwriting = !nameBad && taken.some((t) => t.toUpperCase() === name.toUpperCase())

  const save = async () => {
    if (!ex || nameBad) return
    setBusy(true)
    setErr(null)
    try {
      const sec = await api.getSection('TRANSECTS')
      const { header, list } = parseTransects(sec.text ?? '')
      const at = list.findIndex((t) => t.name.toUpperCase() === name.toUpperCase())
      const last = list[list.length - 1]
      const base = at >= 0 ? list[at]! : newTransect(name, last ? { nLeft: last.nLeft, nRight: last.nRight, nChannel: last.nChannel } : undefined)
      const station = (x: number) => trim(x, 2)
      const t = {
        ...base,
        name: at >= 0 ? base.name : name,
        // DEM values are true distances and elevations: no modifiers.
        wFactor: '0',
        eOffset: '0',
        xLeft: banks ? station(banks.left) : '0',
        xRight: banks ? station(banks.right) : '0',
        points: pts.map((p) => [station(p.x), trim(p.y, 3)] as [string, string]),
      }
      const next = at >= 0 ? list.map((x, i) => (i === at ? t : x)) : [...list, t]
      await api.putSection('TRANSECTS', { text: serializeTransects(next, header) })
      // One line of [XSECTIONS] changes; the rest of the file stays as it was.
      if (assign && hit) await api.patchObject('link', hit.id, { transect: t.name })
      setSaved(t.name)
      onSaved(`${at >= 0 ? 'Updated' : 'Added'} transect ${t.name}${assign && hit ? ` on ${hit.id}` : ''}`)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="map-overlay pointer-events-auto absolute bottom-16 left-3 z-30 w-[27rem] max-w-[calc(100%-1.5rem)] p-3 text-[12.5px]" role="dialog" aria-label="Transect from the DEM">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold text-fg">Cross-section from the DEM</h2>
        <button type="button" onClick={onClose} className="grid h-6 w-6 place-items-center rounded text-muted hover:bg-fg/[0.06] hover:text-fg" aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {dem.isLoading ? (
        <p className="m-0 py-8 text-center text-[13px] text-muted">Loading…</p>
      ) : dem.isError ? (
        <p className="m-0 py-4 text-danger">{(dem.error as Error).message}</p>
      ) : pts.length < 3 ? (
        <p className="m-0 py-4 text-danger">The line is off the DEM. Draw it where the DEM covers the channel.</p>
      ) : (
        <>
          <div className="rounded-md border border-border bg-elevated">
            <TransectChart pts={pts} banks={banks ?? undefined} unit={L} height={150} compact />
          </div>
          <p className="m-0 mt-1.5 text-[11.5px] text-muted">
            {pts.length} stations over {fmt(ex!.width)} {L}, {fmt(ex!.depth)} {L} deep
            {off > 0 && `; ${off} off the DEM left out`}. {hit ? `Left bank first, looking downstream along ${hit.id}.` : 'No conduit crosses the line, so stations start where you clicked first.'}
          </p>
        </>
      )}
      <div className="mt-2.5 grid grid-cols-[minmax(0,1fr)_7.5rem_5.5rem] gap-2">
        <label className="block text-[12px] font-medium text-fg-soft">
          Transect name
          <input className={`field mt-1 block h-8 w-full font-mono text-[12.5px] ${nameBad ? 'border-danger' : ''}`} value={name} onChange={(e) => setName(e.target.value.replace(/\s/g, '_'))} />
        </label>
        <label className="block text-[12px] font-medium text-fg-soft">
          Spacing
          <select className="field mt-1 block h-8 w-full text-[12.5px]" value={step} onChange={(e) => setStep(Number(e.target.value))}>
            {STEPS.map((s) => (
              <option key={s} value={s}>
                {s ? `${s} ${L}` : `Auto (${fmt(autoStep / toM)})`}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-[12px] font-medium text-fg-soft" title="The unit of the DEM’s heights">
          DEM in
          <select className="field mt-1 block h-8 w-full text-[12.5px]" value={demUnit} onChange={(e) => setDemUnit(e.target.value as 'm' | 'ft')}>
            <option value="ft">feet</option>
            <option value="m">metres</option>
          </select>
        </label>
      </div>
      {overwriting && !saved && <p className="m-0 mt-1 text-[11.5px] text-warning">Replaces the stations and banks of {name}; its roughness stays.</p>}
      {hit && (
        <label className="mt-2 flex items-center gap-2 text-fg-soft">
          <input type="checkbox" checked={assign} onChange={(e) => setAssign(e.target.checked)} className="accent-[var(--color-accent)]" />
          Use it for conduit <span className="font-mono text-fg">{hit.id}</span>
        </label>
      )}
      {err && <p className="m-0 mt-2 text-danger">{err}</p>}
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onRedraw}>
          <RotateCcw className="h-3.5 w-3.5" /> Redraw
        </Button>
        {saved ? (
          <Button variant="primary" size="sm" onClick={() => onOpen(saved)}>
            <ExternalLink className="h-3.5 w-3.5" /> Open in Transects
          </Button>
        ) : (
          <Button variant="primary" size="sm" disabled={busy || !ex || pts.length < 3 || nameBad} onClick={() => void save()}>
            {busy ? 'Saving…' : overwriting ? `Update ${name}` : 'Save to the model'}
          </Button>
        )}
      </div>
    </div>
  )
}
