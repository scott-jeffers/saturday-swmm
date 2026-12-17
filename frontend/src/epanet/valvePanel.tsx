/**
 * Isolation valves: add them where a utility usually has them, or from a GIS
 * layer of valve points, and see the segments they make.
 */
import { useMemo, useRef, useState } from 'react'
import { Loader2, ShieldAlert, Upload } from 'lucide-react'
import { Button } from '../components/ui'
import { readVectorFile } from '../lib/gisSources'
import type { EpModel, XY } from './inp'
import { autoPlace, countValves, valveSegments, valvesFromPoints, writeValves, type Valves } from './valves'

export function ValvePanel(props: {
  model: EpModel
  text: string
  valves: Valves
  us: boolean
  crs: string | null
  toLngLat: ((xy: XY) => [number, number]) | null
  onChange: (text: string, note: string) => void
  onCriticality: () => void
  onClose: () => void
}) {
  const { model, valves } = props
  const n = countValves(valves)
  const segs = useMemo(() => (n ? valveSegments(model, valves) : []), [model, valves, n])
  const biggest = useMemo(() => [...segs].sort((a, b) => b.links.length - a.links.length).slice(0, 5), [segs])
  const [rule, setRule] = useState<'n-1' | 'all'>('n-1')
  const [tol, setTol] = useState(props.us ? 30 : 10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const pipes = [...model.links.values()].filter((l) => l.kind === 'pipe').length

  const auto = () => {
    const v = autoPlace(model, rule, valves)
    const added = countValves(v) - n
    props.onChange(writeValves(props.text, v), `Added ${added} isolation valves at tees (${rule === 'all' ? 'every leg' : 'every leg but the largest'}).`)
  }
  const fromFile = async (f: File) => {
    if (!props.toLngLat) return setError('Give the model a coordinate system first (Model setup).')
    setBusy(true)
    setError(null)
    try {
      const parts = await readVectorFile(f, props.crs)
      const pts: [number, number][] = []
      for (const part of parts)
        for (const ft of part.fc.features) {
          const g = ft.geometry
          if (g?.type === 'Point') pts.push([g.coordinates[0], g.coordinates[1]])
          else if (g?.type === 'MultiPoint') for (const c of g.coordinates) pts.push([c[0], c[1]])
        }
      if (!pts.length) throw new Error('No points in this file. Valves need to be points.')
      const r = valvesFromPoints(model, pts, props.toLngLat, props.us ? tol / 3.28084 : tol, valves)
      props.onChange(writeValves(props.text, r.valves), `Placed ${r.placed} valves from ${f.name}${r.missed ? `; ${r.missed} points were more than ${tol} ${props.us ? 'ft' : 'm'} from any pipe` : ''}.`)
    } catch (e) {
      setError(`Couldn’t read ${f.name}: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const h3 = 'm-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted'
  const sel = 'h-7 rounded-md border border-border-strong bg-elevated px-1'
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="valve-panel">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-white bg-[#111827] shadow" />
        <div className="flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Isolation valves</h2>
          <p className="m-0 mt-1 text-[12.5px] text-muted">
            {n ? `${n} valves make ${segs.length} segments that crews can shut.` : 'None yet. EPANET files don’t hold them, so main breaks are shut at the nearest tees.'} They’re saved in the .inp’s [TAGS], which EPANET keeps.
          </p>
        </div>
        <button type="button" className="text-[12px] text-muted hover:text-fg" onClick={props.onClose}>
          Close
        </button>
      </div>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>Place at tees</h3>
        <label className="flex items-center gap-2">
          On
          <select className={sel} value={rule} onChange={(e) => setRule(e.target.value as typeof rule)} aria-label="Valve rule">
            <option value="n-1">every leg but the largest</option>
            <option value="all">every leg</option>
          </select>
        </label>
        <div>
          <Button size="sm" variant="outline" onClick={auto}>
            Place valves
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-2 rounded-lg border border-border p-3 text-[12.5px]">
        <h3 className={h3}>From your valve layer</h3>
        <span className="text-fg-soft">Points in a GeoJSON, zipped shapefile, GeoPackage or KML. Each goes on the nearest pipe, at its nearer end.</span>
        <label className="flex items-center gap-2">
          Within
          <input type="number" min={1} className={`${sel} w-16`} value={tol} onChange={(e) => setTol(Math.max(1, Number(e.target.value) || tol))} aria-label="Snap distance" />
          {props.us ? 'ft' : 'm'} of a pipe
        </label>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => file.current?.click()} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} Choose a file…
          </Button>
        </div>
        <input
          ref={file}
          type="file"
          accept=".geojson,.json,.zip,.gpkg,.kml"
          className="hidden"
          aria-label="Valve file"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void fromFile(f)
            e.target.value = ''
          }}
        />
      </section>
      {error && <p className="m-0 text-[12.5px] text-danger">{error}</p>}

      {n > 0 && (
        <>
          <section>
            <h3 className={h3}>Largest segments</h3>
            <table className="w-full text-[12.5px]">
              <tbody>
                {biggest.map((s) => (
                  <tr key={s.id} className="border-t border-border">
                    <td className="py-1">From pipe {s.id}</td>
                    <td className="py-1 text-right tabular-nums">{s.links.length} pipes</td>
                    <td className="py-1 text-right tabular-nums">{s.inner.length} junctions</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {biggest[0] && biggest[0].links.length > pipes * 0.2 && (
              <p className="m-0 mt-1 text-[12.5px] text-[#b45309]">One segment holds {Math.round((biggest[0].links.length / pipes) * 100)}% of the pipes: a break there shuts a big part of the system. More valves would help.</p>
            )}
          </section>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={props.onCriticality}>
              <ShieldAlert className="h-3.5 w-3.5" /> Criticality with these valves
            </Button>
            <Button size="sm" variant="outline" onClick={() => props.onChange(writeValves(props.text, new Map()), 'Removed all isolation valves.')}>
              Remove all
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
