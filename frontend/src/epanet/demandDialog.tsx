/**
 * Load demands from customer data (meters, parcels, billing points). See demands.ts.
 */
import { useMemo, useRef, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '../components/ui'
import { fieldNames, readVectorFile } from '../lib/gisSources'
import type { EpModel, XY } from './inp'
import { fmt } from './colors'
import { allocate, applyDemands, loadPoints, RESIDENTIAL, USAGE_UNITS, type Allocation, type UsageUnit } from './demands'

const RES_ID = 'Residential'

export function DemandDialog(props: {
  model: EpModel
  text: string
  us: boolean
  crs: string | null
  toLngLat: (xy: XY) => [number, number]
  patterns: string[]
  onDone: (text: string, note: string) => void
  onClose: () => void
}) {
  const { model } = props
  const [fc, setFc] = useState<GeoJSON.FeatureCollection | null>(null)
  const [fileName, setFileName] = useState('')
  const [fields, setFields] = useState<string[]>([])
  const [field, setField] = useState('')
  const [unit, setUnit] = useState<UsageUnit>('gal/mo')
  const [perPoint, setPerPoint] = useState(1000)
  const [method, setMethod] = useState<'pipe' | 'node'>('pipe')
  const [maxDist, setMaxDist] = useState(props.us ? 500 : 150)
  const [replace, setReplace] = useState(true)
  const [growth, setGrowth] = useState(0)
  const [pattern, setPattern] = useState<string>(RES_ID)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)

  const readFile = async (f: File) => {
    setBusy(true)
    setError(null)
    try {
      const parts = await readVectorFile(f, props.crs)
      const all: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: parts.flatMap((p) => p.fc.features) }
      if (!all.features.length) throw new Error('No features in this file.')
      const fs = [...new Set(parts.flatMap((p) => fieldNames(p.fc)))]
      setFc(all)
      setFileName(f.name)
      setFields(fs)
      const guess = fs.find((x) => /^(usage|use|consum|demand|gal|volume|annual|avg|monthly)/i.test(x)) ?? ''
      setField(guess)
    } catch (e) {
      setError(`Couldn’t read ${f.name}: ${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const result = useMemo<{ pts: number; a: Allocation } | null>(() => {
    if (!fc) return null
    const pts = loadPoints(fc, field, unit, perPoint)
    return { pts: pts.length, a: allocate(model, pts, props.toLngLat, method, props.us ? maxDist / 3.28084 : maxDist) }
  }, [fc, field, unit, perPoint, method, maxDist, model, props.toLngLat, props.us])

  const apply = () => {
    if (!result) return
    const units = (model.options.UNITS ?? 'GPM').toUpperCase()
    const g = 1 + growth / 100
    const text = applyDemands(props.text, model, result.a, {
      replace,
      growth: g,
      pattern: pattern === '(keep)' ? '' : pattern,
      units,
      addPattern: pattern === RES_ID && !props.patterns.includes(RES_ID) ? { id: RES_ID, values: RESIDENTIAL } : undefined,
    })
    props.onDone(text, `Demands from ${fileName}: ${fmt(result.a.total * g)} cfs on ${result.a.byNode.size} junctions${result.a.missed ? `; ${result.a.missed} points were too far from the network` : ''}.`)
  }

  const sel = 'h-8 rounded-md border border-border-strong bg-elevated px-2'
  const unitLen = props.us ? 'ft' : 'm'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={props.onClose}>
      <div className="w-full max-w-lg rounded-xl border border-border bg-elevated p-5 text-[12.5px] shadow-xl" role="dialog" aria-label="Load demands" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center">
          <h2 className="m-0 text-[15px] font-semibold">Demands from customer data</h2>
          <button type="button" className="ml-auto text-muted hover:text-fg" onClick={props.onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="m-0 mb-3 text-fg-soft">Meters, parcels or billing points (parcels use their centre). Each point’s use goes to the nearest pipe’s two ends, or to the nearest junction.</p>
        <div className="mb-3 flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={busy}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Choose a file…
          </Button>
          <span className="truncate text-muted">{fc ? `${fileName}: ${fc.features.length.toLocaleString()} features` : 'GeoJSON, zipped shapefile, GeoPackage or KML'}</span>
          <input
            ref={file}
            type="file"
            accept=".geojson,.json,.zip,.gpkg,.kml"
            className="hidden"
            aria-label="Customer file"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void readFile(f)
              e.target.value = ''
            }}
          />
        </div>
        {fc && (
          <div className="mb-3 grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Use field</span>
              <select className={sel} value={field} onChange={(e) => setField(e.target.value)} aria-label="Use field">
                <option value="">None: a rate per point</option>
                {fields.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">{field ? 'Which is in' : 'Rate per point, in'}</span>
              <select className={sel} value={unit} onChange={(e) => setUnit(e.target.value as UsageUnit)} aria-label="Use unit">
                {USAGE_UNITS.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </label>
            {!field && (
              <label className="flex flex-col gap-1">
                <span className="text-fg-soft">Rate per point</span>
                <input type="number" min={0} className={sel} value={perPoint} onChange={(e) => setPerPoint(Math.max(0, Number(e.target.value)))} aria-label="Rate per point" />
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Assign to</span>
              <select className={sel} value={method} onChange={(e) => setMethod(e.target.value as typeof method)} aria-label="Assign to">
                <option value="pipe">Nearest pipe (split to its ends)</option>
                <option value="node">Nearest junction</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">No farther than ({unitLen})</span>
              <input type="number" min={1} className={sel} value={maxDist} onChange={(e) => setMaxDist(Math.max(1, Number(e.target.value) || maxDist))} aria-label="Farthest" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Existing demands</span>
              <select className={sel} value={replace ? 'replace' : 'add'} onChange={(e) => setReplace(e.target.value === 'replace')} aria-label="Existing demands">
                <option value="replace">Replace them</option>
                <option value="add">Add to them</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Growth (%)</span>
              <input type="number" className={sel} value={growth} onChange={(e) => setGrowth(Number(e.target.value) || 0)} aria-label="Growth" />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Daily pattern</span>
              <select className={sel} value={pattern} onChange={(e) => setPattern(e.target.value)} aria-label="Pattern">
                <option value={RES_ID}>Residential (typical day){props.patterns.includes(RES_ID) ? '' : ', added'}</option>
                <option value="(keep)">Keep each junction’s</option>
                {props.patterns.filter((x) => x !== RES_ID).map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        {result && (
          <p className="m-0 mb-3 rounded-lg bg-fg/[0.04] p-2.5">
            {result.pts.toLocaleString()} points with use → <span className="font-semibold">{fmt(result.a.total * (1 + growth / 100))} cfs</span> on {result.a.byNode.size} junctions
            {result.a.missed ? <span className="text-[#b45309]">; {result.a.missed} more than {maxDist} {unitLen} from the network are left out</span> : ''}.
          </p>
        )}
        {error && <p className="m-0 mb-2 text-danger">{error}</p>}
        <div className="flex">
          <Button className="ml-auto" onClick={apply} disabled={!result || !result.a.assigned}>
            Set demands
          </Button>
        </div>
      </div>
    </div>
  )
}
