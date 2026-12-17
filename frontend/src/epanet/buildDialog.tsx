/**
 * Build pipes from a GIS file or from the streets on the map, into a new
 * model or the open one. See gisBuild.ts for how lines become a network.
 */
import { useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { fieldNames, readVectorFile } from '../lib/gisSources'
import { groundSampler } from '../components/map/layers/demSampler'
import { PlaceSearch } from '../components/map/PlaceSearch'
import type { EpModel, XY } from './inp'
import { applyBuilt, blankModel, buildNetwork, fetchStreets, guessFields, linesFrom, nodesLngLat, utmFor, type GisLine, type LngLat } from './gisBuild'
import { transformFor, type Transform } from './geo'

export type BuildMode = 'file' | 'streets'
type Box = { west: number; south: number; east: number; north: number }

/** Square kilometres in a longitude/latitude box. */
function areaKm2(b: Box): number {
  const h = (b.north - b.south) * 111.32
  const w = (b.east - b.west) * 111.32 * Math.cos((((b.north + b.south) / 2) * Math.PI) / 180)
  return Math.abs(h * w)
}
export const MAX_STREET_KM2 = 25

export function BuildDialog(props: {
  mode: BuildMode
  /** The open model, to add to; null builds a new one. */
  current: { text: string; model: EpModel; us: boolean; xf: Transform; crs: string | null } | null
  /** The map's view, for streets into the open model. */
  view: Box | null
  onDone: (r: { text: string; crs: string | null; name: string; note: string }) => void
  onClose: () => void
}) {
  const { mode, current } = props
  const [us, setUs] = useState(current?.us ?? true)
  const [lines, setLines] = useState<GisLine[] | null>(null)
  const [fileName, setFileName] = useState('')
  const [fields, setFields] = useState<string[]>([])
  const [diamField, setDiamField] = useState('')
  const [diamUnit, setDiamUnit] = useState<'in' | 'mm' | 'ft' | 'm'>('in')
  const [matField, setMatField] = useState('')
  const [diameter, setDiameter] = useState(current?.us === false ? 200 : 8)
  const [roughness, setRoughness] = useState(130)
  const [snap, setSnap] = useState(current?.us === false ? 1 : 3)
  const [box, setBox] = useState<Box | null>(mode === 'streets' && current ? props.view : null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const unitLen = us ? 'ft' : 'm'

  const readFile = async (f: File) => {
    setBusy('Reading…')
    setError(null)
    try {
      const parts = await readVectorFile(f, current?.crs ?? null)
      const ls = parts.flatMap((p) => linesFrom(p.fc))
      if (!ls.length) throw new Error('No lines in this file. Pipes need to be lines (LineString or MultiLineString).')
      const fs = [...new Set(parts.flatMap((p) => fieldNames(p.fc)))]
      const g = guessFields(fs)
      setLines(ls)
      setFileName(f.name)
      setFields(fs)
      setDiamField(g.diameter ?? '')
      setMatField(g.material ?? '')
    } catch (e) {
      setError(`Couldn’t read ${f.name}: ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  const build = async () => {
    setError(null)
    try {
      let src = lines
      if (mode === 'streets') {
        if (!box) return
        if (areaKm2(box) > MAX_STREET_KM2) throw new Error(`That’s ${Math.round(areaKm2(box))} km². Zoom in to ${MAX_STREET_KM2} km² or less.`)
        setBusy('Getting streets from OpenStreetMap…')
        src = await fetchStreets(box)
        if (!src.length) throw new Error('No streets there.')
      }
      if (!src?.length) return
      setBusy('Joining lines…')
      const first = src[0].coords[0]
      const crs = current ? current.crs : utmFor(first)
      const xf = current ? current.xf : await transformFor({ kind: 'epsg', code: crs! }, null)
      const existing = current ? nodesLngLat(current.model, xf.to) : []
      const taken = current ? new Set([...current.model.nodes.keys(), ...current.model.links.keys()]) : new Set<string>()
      const b = buildNetwork(src, { snapM: us ? snap / 3.28084 : snap, us, diameter, roughness, diameterField: diamField || undefined, diameterUnit: diamUnit, materialField: matField || undefined }, existing, taken)
      if (!b.pipes.length) throw new Error('No pipes came out of those lines.')
      setBusy(`Ground elevations for ${b.junctions.length.toLocaleString()} junctions…`)
      let ground: (lng: number, lat: number) => number = () => NaN
      try {
        ground = await groundSampler(b.junctions.map((j) => j.at))
      } catch {
        /* offline: elevations stay 0 */
      }
      let missing = 0
      const elev = (at: LngLat) => {
        const z = ground(at[0], at[1])
        if (!Number.isFinite(z)) missing++
        return us ? z * 3.28084 : z
      }
      const name = mode === 'streets' ? 'Streets.inp' : fileName.replace(/\.[^.]+$/, '') + '.inp'
      const text = applyBuilt(current?.text ?? blankModel(mode === 'streets' ? 'Pipes along OpenStreetMap streets' : `Pipes from ${fileName}`, us), b, (ll) => xf.from(ll) as XY, elev)
      const note = [
        `Added ${b.junctions.length.toLocaleString()} junctions and ${b.pipes.length.toLocaleString()} pipes.`,
        b.skipped ? `${b.skipped} lines were too short to keep.` : '',
        missing ? `${missing} junctions have no ground elevation (set to 0).` : '',
        current ? '' : 'Add a reservoir or tank with Edit and connect it before running.',
      ]
        .filter(Boolean)
        .join(' ')
      props.onDone({ text, crs, name, note })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const sel = 'h-8 rounded-md border border-border-strong bg-elevated px-2'
  const ready = mode === 'file' ? Boolean(lines?.length) : Boolean(box)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={props.onClose}>
      <div className="w-full max-w-lg rounded-xl border border-border bg-elevated p-5 text-[12.5px] shadow-xl" role="dialog" aria-label="Build pipes" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center">
          <h2 className="m-0 text-[15px] font-semibold">{mode === 'file' ? 'Pipes from a GIS file' : 'Pipes along streets'}</h2>
          <button type="button" className="ml-auto text-muted hover:text-fg" onClick={props.onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="m-0 mb-3 text-fg-soft">
          {mode === 'file'
            ? 'Each line becomes a pipe. Line ends, and points that lines share, become junctions with ground elevations from USGS 3DEP.'
            : 'Lays a pipe under every street from OpenStreetMap, with a junction at each intersection and ground elevations from USGS 3DEP.'}{' '}
          {current ? 'They’re added to this model and join its nodes within the snap distance. Undo takes them out.' : 'Starts a new model.'}
        </p>

        {mode === 'file' && (
          <section className="mb-3 flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={!!busy}>
                Choose a file…
              </Button>
              <span className="truncate text-muted">{lines ? `${fileName}: ${lines.length.toLocaleString()} lines` : 'GeoJSON, zipped shapefile, GeoPackage, KML or DXF'}</span>
            </div>
            <input
              ref={file}
              type="file"
              accept=".geojson,.json,.zip,.gpkg,.kml,.gpx,.dxf"
              className="hidden"
              aria-label="GIS file"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void readFile(f)
                e.target.value = ''
              }}
            />
            {lines && (
              <div className="grid grid-cols-[1fr_auto] gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-fg-soft">Diameter field</span>
                  <select className={sel} value={diamField} onChange={(e) => setDiamField(e.target.value)} aria-label="Diameter field">
                    <option value="">None (use the default)</option>
                    {fields.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-fg-soft">In</span>
                  <select className={sel} value={diamUnit} onChange={(e) => setDiamUnit(e.target.value as typeof diamUnit)} aria-label="Diameter field unit">
                    <option value="in">inches</option>
                    <option value="mm">mm</option>
                    <option value="ft">feet</option>
                    <option value="m">metres</option>
                  </select>
                </label>
                <label className="col-span-2 flex flex-col gap-1">
                  <span className="text-fg-soft">Material field (sets the Hazen-Williams C: PVC 150, ductile iron 130, cast iron 100…)</span>
                  <select className={sel} value={matField} onChange={(e) => setMatField(e.target.value)} aria-label="Material field">
                    <option value="">None (use the default)</option>
                    {fields.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </section>
        )}

        {mode === 'streets' && !current && (
          <section className="mb-3 flex flex-col gap-2 rounded-lg border border-border p-3">
            <span className="font-semibold">Where</span>
            {box ? (
              <span>
                {areaKm2(box).toFixed(1)} km² around the place you picked.{' '}
                <button type="button" className="text-accent hover:underline" onClick={() => setBox(null)}>
                  Change
                </button>
              </span>
            ) : (
              <PlaceSearch onPick={(b) => setBox(b)} onClose={() => undefined} />
            )}
          </section>
        )}
        {mode === 'streets' && current && box && (
          <p className={cn('m-0 mb-3', areaKm2(box) > MAX_STREET_KM2 ? 'text-danger' : 'text-fg-soft')}>
            The streets in the map view, {areaKm2(box).toFixed(1)} km²{areaKm2(box) > MAX_STREET_KM2 ? `: zoom in to ${MAX_STREET_KM2} km² or less` : ''}.
          </p>
        )}

        <div className="mb-3 grid grid-cols-3 gap-2">
          {!current && (
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Units</span>
              <select
                className={sel}
                value={us ? 'us' : 'si'}
                onChange={(e) => {
                  const u = e.target.value === 'us'
                  setUs(u)
                  setDiameter(u ? 8 : 200)
                  setSnap(u ? 3 : 1)
                }}
                aria-label="Units"
              >
                <option value="us">US (cfs, ft, psi)</option>
                <option value="si">Metric (L/s, m)</option>
              </select>
            </label>
          )}
          <label className="flex flex-col gap-1">
            <span className="text-fg-soft">Diameter ({us ? 'in' : 'mm'})</span>
            <input type="number" min={0.1} className={sel} value={diameter} onChange={(e) => setDiameter(Number(e.target.value) || diameter)} aria-label="Default diameter" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-fg-soft">Roughness (C)</span>
            <input type="number" min={1} className={sel} value={roughness} onChange={(e) => setRoughness(Number(e.target.value) || roughness)} aria-label="Default roughness" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-fg-soft">Snap ({unitLen})</span>
            <input type="number" min={0} step={0.5} className={sel} value={snap} onChange={(e) => setSnap(Math.max(0, Number(e.target.value)))} aria-label="Snap distance" />
          </label>
        </div>

        {error && <p className="m-0 mb-2 text-danger">{error}</p>}
        <div className="flex items-center gap-2">
          {busy && (
            <span className="flex items-center gap-1.5 text-fg-soft">
              <Loader2 className="h-4 w-4 animate-spin" /> {busy}
            </span>
          )}
          <Button className="ml-auto" onClick={() => void build()} disabled={!ready || !!busy}>
            {current ? 'Add pipes' : 'Build model'}
          </Button>
        </div>
      </div>
    </div>
  )
}
