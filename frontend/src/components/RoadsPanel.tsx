/**
 * Settings → 2D meshing → Roads: roads drawn on the map (a centerline and a width, or both
 * curb lines) or read from map layers, each meshed with rows of quads along the pavement,
 * with a crown, curbs and the pavement's Manning's n.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Route, Trash2 } from 'lucide-react'
import type { FeatureCollection } from 'geojson'
import { api, type GisLayer } from '../api/client'
import { Button, useToast } from './ui'
import { getMeshSettings, patchMeshSettings, patchRoad, removeRoad, subscribeMeshSettings } from '../lib/meshSettingsStore'
import { wgs84ToProject } from '../lib/projection'
import type { XY } from '../lib/riverChannels'
import { kindFields, linesOf, nameField, pavementKind, pavementsOf, roadsFromLayers, roadUnits, roadWidth, type RoadSettings } from '../lib/roads'

/** A layer's features near the 2D area, in the project's CRS and as precise as they were added. */
async function layerNear(layer: GisLayer, crs: string, area: number[][]): Promise<FeatureCollection> {
  if (!layer.data) {
    const xs = area.map((p) => p[0]!), ys = area.map((p) => p[1]!)
    return api.gisLayerFeatures(layer.id, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])
  }
  const move = (c: unknown): unknown => {
    const a = c as unknown[]
    return typeof a[0] === 'number' ? wgs84ToProject(a[0], a[1] as number, crs) : a.map(move)
  }
  return {
    type: 'FeatureCollection',
    features: layer.data.features.flatMap((f) =>
      f.geometry && 'coordinates' in f.geometry ? [{ ...f, geometry: { ...f.geometry, coordinates: move(f.geometry.coordinates) } as typeof f.geometry }] : [],
    ),
  }
}

const has = (l: GisLayer, re: RegExp) => l.type === 'vector' && (l.geometry_types ?? []).some((g) => re.test(g))

export function RoadsPanel({ crs, lengthUnit: u, mPerUnit, layers }: { crs: string; lengthUnit: string; mPerUnit: number; layers: GisLayer[] }) {
  const mesh = useSyncExternalStore(subscribeMeshSettings, getMeshSettings, getMeshSettings)
  const { toast } = useToast()
  const navigate = useNavigate()
  const { ft, width: usualWidth } = roadUnits(mPerUnit)
  const across = mPerUnit < 0.9 ? 'ft' : 'm' // widths are in the map's units, heights in the model's
  const width = mesh.roadWidth ?? usualWidth
  const s = mesh.roadSettings
  const set = (p: Partial<RoadSettings>) => patchMeshSettings({ roadSettings: { ...s, ...p }, preview: null })
  const num = (v: string, d: number) => (v === '' || !Number.isFinite(Number(v)) ? d : Number(v))

  const lineLayers = layers.filter((l) => has(l, /LineString/))
  const areaLayers = layers.filter((l) => has(l, /Polygon/))
  const [lineId, setLineId] = useState('')
  const [paveId, setPaveId] = useState('')
  const [only, setOnly] = useState('') // JSON of {field, value}; '' = every feature
  const [busy, setBusy] = useState(false)
  const lineLayer = lineLayers.find((l) => l.id === lineId) ?? lineLayers[0]
  const paveLayer = areaLayers.find((l) => l.id === paveId)
  const area = mesh.aoiPolygon

  // The pavement layer's kinds, so an impervious-surface layer can give its roads only.
  const pave = useQuery({
    queryKey: ['road-pavement', paveLayer?.id, area, crs],
    enabled: !!paveLayer && !!area,
    staleTime: Infinity,
    queryFn: () => layerNear(paveLayer!, crs, area!),
  })
  const kinds = useMemo(() => (pave.data ? kindFields(pave.data) : []), [pave.data])
  useEffect(() => {
    const k = pavementKind(kinds)
    setOnly(k ? JSON.stringify(k) : '')
  }, [kinds])

  const draw = () => {
    navigate('/map')
    window.setTimeout(() => window.dispatchEvent(new CustomEvent('saturday-swmm-map-tool', { detail: 'draw:draw-road' })), 50)
  }

  const add = async () => {
    if (!area || !lineLayer) return
    setBusy(true)
    try {
      const fc = await layerNear(lineLayer, crs, area)
      const pavements = paveLayer ? pavementsOf(pave.data ?? (await layerNear(paveLayer, crs, area)), only ? JSON.parse(only) : null) : null
      const r = roadsFromLayers({ area: area as XY[], lines: linesOf(fc, nameField(fc)), pavements, width, ft })
      if (r.roads.length) patchMeshSettings({ roads: [...mesh.roads, ...r.roads], preview: null })
      toast({
        title: r.roads.length ? `Added ${r.roads.length} stretch${r.roads.length === 1 ? '' : 'es'} of road` : 'No roads added',
        description: r.notes.join(' '),
        tone: r.roads.length ? 'success' : 'default',
      })
    } catch (e) {
      toast({ title: 'Reading the roads failed', description: (e as Error).message, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2 text-[11px] text-muted" data-testid="mesh-roads">
      <legend className="px-1 text-[12px] font-medium text-fg">
        <Route className="mr-1 inline h-3 w-3" />
        Roads
      </legend>
      <p className="text-[10px]">
        Rows of cells that follow the pavement and split at the crown, with a raised strip behind each curb, so gutters carry water at the right depth.
        Where streets meet, the bigger one runs straight through and the side street's cells run into it. Tight bends stay ordinary mesh.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block">
          Draw as
          <select
            className="field mt-1 h-7 text-[12px]"
            value={mesh.roadDrawKind}
            onChange={(e) => patchMeshSettings({ roadDrawKind: e.target.value as 'centerline' | 'edges', pendingBank: null })}
          >
            <option value="centerline">Centerline and width</option>
            <option value="edges">Both curb lines</option>
          </select>
        </label>
        <label className="block">
          Width, curb to curb ({across})
          <input type="number" min={1} step={1} className="field mt-1 h-7 text-[12px]" value={width} onChange={(e) => patchMeshSettings({ roadWidth: Math.max(1, num(e.target.value, usualWidth)) })} />
        </label>
      </div>
      <Button size="sm" variant="outline" className="w-full" onClick={draw}>
        Draw on the map
      </Button>
      {lineLayers.length > 0 ? (
        <div className="space-y-2 rounded border border-border/70 p-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              Centerlines from
              <select className="field mt-1 h-7 text-[12px]" value={lineLayer?.id ?? ''} onChange={(e) => setLineId(e.target.value)}>
                {lineLayers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              Pavement edges from
              <select className="field mt-1 h-7 text-[12px]" value={paveLayer?.id ?? ''} onChange={(e) => setPaveId(e.target.value)}>
                <option value="">The width above</option>
                {areaLayers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {paveLayer && kinds.length > 0 && (
            <label className="block">
              Pavement is
              <select className="field mt-1 h-7 text-[12px]" value={only} onChange={(e) => setOnly(e.target.value)}>
                <option value="">Everything in {paveLayer.name}</option>
                {kinds.map((k) => (
                  <optgroup key={k.field} label={k.field}>
                    {k.values.map((v) => (
                      <option key={v} value={JSON.stringify({ field: k.field, value: v })}>
                        {v}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )}
          <Button size="sm" variant="outline" className="w-full" disabled={!area || busy || (!!paveLayer && pave.isFetching)} onClick={() => void add()}>
            {busy ? 'Reading…' : 'Add roads from layers'}
          </Button>
          {!area && <p className="text-[10px]">Draw the 2D area first to add the roads in it.</p>}
        </div>
      ) : (
        <p className="text-[10px]">Add a road centerline layer to the map (and a pavement layer, if you have one) to add all its roads at once.</p>
      )}
      {mesh.roads.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              Cells across
              <select className="field mt-1 h-7 text-[12px]" value={s.across} onChange={(e) => set({ across: Number(e.target.value) })}>
                <option value={2}>2 (fewest cells)</option>
                <option value={4}>4</option>
                <option value={6}>6</option>
                <option value={8}>8</option>
              </select>
            </label>
            <label className="block">
              Curb height ({u})
              <input
                type="number"
                min={0}
                step={0.05}
                className="field mt-1 h-7 text-[12px]"
                placeholder={u === 'ft' ? '0.5' : '0.15'}
                value={s.curbHeight ?? ''}
                onChange={(e) => set({ curbHeight: e.target.value === '' ? null : Math.max(0, num(e.target.value, 0)) })}
              />
            </label>
            <label className="block">
              Cross slope (%)
              <input type="number" min={0} max={20} step={0.5} className="field mt-1 h-7 text-[12px]" value={+(s.crossSlope * 100).toFixed(3)} onChange={(e) => set({ crossSlope: Math.min(0.2, Math.max(0, num(e.target.value, 0) / 100)) })} />
            </label>
            <label className="block">
              Pavement Manning&apos;s n
              <input type="number" min={0.001} step={0.001} className="field mt-1 h-7 text-[12px]" value={s.mannings} onChange={(e) => set({ mannings: Math.max(0.001, num(e.target.value, 0.016)) })} />
            </label>
          </div>
          <p className="text-[10px]">
            Lidar rarely shows curbs and often misses the crown, so both are set here. Curb height 0 means no curbs; cross slope 0 keeps the DEM&apos;s own
            cross-section.
          </p>
          <div className="flex items-center justify-between">
            <span>
              {mesh.roads.length} road{mesh.roads.length === 1 ? '' : 's'}
            </span>
            <button type="button" className="rounded px-1 hover:bg-fg/[0.06] hover:text-fg" onClick={() => patchMeshSettings({ roads: [], preview: null })}>
              Remove all
            </button>
          </div>
          <ul className="max-h-48 space-y-1 overflow-y-auto" aria-label="Roads">
            {mesh.roads.map((r, i) => (
              <li key={i} className="flex items-center gap-1.5" data-testid="mesh-road">
                <input className="field h-7 min-w-0 flex-1 text-[12px] text-fg" value={r.name ?? ''} aria-label="Road name" onChange={(e) => patchRoad(i, { name: e.target.value })} />
                {r.left?.length ? (
                  <span className="w-20 shrink-0 text-right text-[10px]">
                    {roadWidth(r).toFixed(0)} {across}, edges
                  </span>
                ) : (
                  <input type="number" min={1} step={1} className="field h-7 w-20 shrink-0 text-[12px]" aria-label={`Width of ${r.name || 'road'} (${across})`} value={r.width ?? ''} onChange={(e) => patchRoad(i, { width: Math.max(1, num(e.target.value, width)) })} />
                )}
                <button type="button" className="rounded p-1 hover:bg-fg/[0.06]" aria-label={`Remove ${r.name || 'road'}`} onClick={() => removeRoad(i)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </fieldset>
  )
}
