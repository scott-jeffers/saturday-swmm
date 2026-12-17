/**
 * The rest of the SWMM map's tools, for the EPANET map: the map buttons (north,
 * 2D/3D, whole network, bookmarks), Add a layer (web services and GIS files),
 * the added-layers list, place search and recording a video. Built on the SWMM
 * map's engine-neutral modules (see isolation.test.ts); the dialogs are the
 * EPANET viewer's own, since the SWMM ones read SWMM project state.
 */
import { useEffect, useRef, useState } from 'react'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { Bookmark as BookmarkIcon, ChevronDown, ChevronUp, Compass, Expand, Eye, EyeOff, Loader2, Maximize2, Minus, Paintbrush, Plus, Trash2, X } from 'lucide-react'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import {
  checkArcgisService,
  defaultLayerColor,
  fetchArcgisFeatures,
  fetchWmsLayers,
  fieldNames,
  geometryTypes,
  guessWebKind,
  isArcgisFeatureLayer,
  layerNameFromUrl,
  lonLatBounds,
  readVectorFile,
} from '../lib/gisSources'
import { layerColor } from '../components/map/layers/GisBackgroundLayer'
import { PlaceSearch } from '../components/map/PlaceSearch'
import { recordMap, type MapRecording } from '../lib/mapRecorder'
import type { ExtraLayer } from './EpanetMap'
import type { Bookmark } from './store'

const btn = 'pointer-events-auto inline-flex h-[29px] w-[29px] items-center justify-center text-fg-soft hover:bg-fg/[0.06] hover:text-fg'

/** North, 2D/3D, the whole network and bookmarks: a column under the zoom buttons. */
export function MapButtons({ map, onFit, bookmarks, setBookmarks }: { map: MapLibreMap | null; onFit: () => void; bookmarks: Bookmark[]; setBookmarks: (b: Bookmark[]) => void }) {
  const [, redraw] = useState(0)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    if (!map) return
    const r = () => redraw((n) => n + 1)
    map.on('rotateend', r)
    map.on('pitchend', r)
    return () => {
      map.off('rotateend', r)
      map.off('pitchend', r)
    }
  }, [map])
  if (!map) return null
  const tilted = map.getPitch() > 5
  const bearing = map.getBearing()
  const save = () => {
    const c = map.getCenter()
    const b: Bookmark = { name: name.trim() || `View ${bookmarks.length + 1}`, center: [c.lng, c.lat], zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
    setBookmarks([...bookmarks, b])
    setName('')
  }
  return (
    <div className="pointer-events-none relative z-10 flex flex-col items-start gap-2" data-testid="epanet-map-buttons">
      <div className="pointer-events-auto flex flex-col overflow-hidden rounded border border-border bg-elevated shadow-sm">
        <button type="button" className={btn} title="Zoom in" aria-label="Zoom in" onClick={() => map.zoomIn({ duration: 250 })}>
          <Plus className="h-4 w-4" />
        </button>
        <button type="button" className={cn(btn, 'border-t border-border')} title="Zoom out" aria-label="Zoom out" onClick={() => map.zoomOut({ duration: 250 })}>
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={cn(btn, 'border-t border-border')}
          title="Point north"
          aria-label="Point north"
          onClick={() => map.easeTo({ bearing: 0, duration: 400 })}
        >
          <Compass className="h-4 w-4" style={{ transform: `rotate(${-bearing - 45}deg)` }} />
        </button>
        <button
          type="button"
          className={cn(btn, 'border-t border-border text-[11px] font-semibold')}
          title={tilted ? 'Flat (2D)' : 'Tilt (3D)'}
          aria-label={tilted ? 'Flat (2D)' : 'Tilt (3D)'}
          onClick={() => {
            if (tilted) map.easeTo({ pitch: 0, bearing: 0, duration: 500 })
            else {
              map.dragRotate.enable()
              map.easeTo({ pitch: 55, duration: 500 })
            }
          }}
        >
          {tilted ? '2D' : '3D'}
        </button>
        <button type="button" className={cn(btn, 'border-t border-border')} title="Whole network" aria-label="Zoom to the whole network" onClick={onFit}>
          <Expand className="h-4 w-4" />
        </button>
        <button type="button" className={cn(btn, 'border-t border-border', open && 'text-accent')} title="Bookmarks" aria-label="Bookmarks" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <BookmarkIcon className="h-4 w-4" />
        </button>
      </div>
      {open && (
        <div className="pointer-events-auto w-60 rounded-lg border border-border bg-elevated p-2 text-[12.5px] shadow-lg" role="dialog" aria-label="Bookmarks">
          <div className="mb-1 flex items-center justify-between px-1 font-semibold">
            Bookmarks
            <button type="button" onClick={() => setOpen(false)} className="text-muted hover:text-fg" aria-label="Close bookmarks">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {bookmarks.length === 0 && <p className="m-0 px-1 pb-1 text-muted">Save views you come back to. They are kept with this model in this browser.</p>}
          {bookmarks.map((b, i) => (
            <div key={i} className="group flex items-center gap-1 rounded hover:bg-fg/[0.05]">
              <button type="button" className="min-w-0 flex-1 truncate px-1 py-1 text-left" onClick={() => map.flyTo({ center: b.center, zoom: b.zoom, bearing: b.bearing, pitch: b.pitch, duration: 900 })}>
                {b.name}
              </button>
              <button type="button" className="p-1 text-muted opacity-0 hover:text-fg group-hover:opacity-100" aria-label={`Delete ${b.name}`} onClick={() => setBookmarks(bookmarks.filter((_, j) => j !== i))}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <form
            className="mt-1 flex gap-1 border-t border-border pt-2"
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this view" className="h-7 min-w-0 flex-1 rounded-md border border-border-strong bg-elevated px-2 text-[12px]" aria-label="Bookmark name" />
            <Button size="sm" type="submit">
              Save
            </Button>
          </form>
        </div>
      )}
    </div>
  )
}

/** Added layers in the Layers panel: show or hide, opacity, order, remove. Right-click a layer for its style. */
export function ExtraLayersList({ layers, setLayers, onAdd, onZoom }: { layers: ExtraLayer[]; setLayers: (l: ExtraLayer[]) => void; onAdd: () => void; onZoom?: (l: ExtraLayer) => void }) {
  const list = [...layers].sort((a, b) => b.z_order - a.z_order)
  const patch = (id: string, p: Partial<ExtraLayer>) => setLayers(layers.map((l) => (l.id === id ? { ...l, ...p } : l)))
  const swap = (a: ExtraLayer, b: ExtraLayer | undefined) => b && setLayers(layers.map((l) => (l.id === a.id ? { ...l, z_order: b.z_order } : l.id === b.id ? { ...l, z_order: a.z_order } : l)))
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [styling, setStyling] = useState<string | null>(null)
  const ic = 'h-3.5 w-3.5'
  const openMenu = (e: React.MouseEvent, l: ExtraLayer, i: number) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { kind: 'header', label: l.name },
        { label: l.visible ? 'Hide' : 'Show', icon: l.visible ? <EyeOff className={ic} /> : <Eye className={ic} />, onSelect: () => patch(l.id, { visible: !l.visible }) },
        { label: 'Style…', icon: <Paintbrush className={ic} />, onSelect: () => setStyling(l.id) },
        ...(onZoom && l.bounds ? [{ label: 'Zoom to layer', icon: <Maximize2 className={ic} />, onSelect: () => onZoom(l) }] : []),
        { kind: 'separator' },
        { label: 'Move up', icon: <ChevronUp className={ic} />, disabled: i === 0, onSelect: () => swap(l, list[i - 1]) },
        { label: 'Move down', icon: <ChevronDown className={ic} />, disabled: i === list.length - 1, onSelect: () => swap(l, list[i + 1]) },
        { kind: 'separator' },
        { label: 'Remove', icon: <Trash2 className={ic} />, danger: true, onSelect: () => setLayers(layers.filter((x) => x.id !== l.id)) },
      ],
    })
  }
  return (
    <div className="flex flex-col gap-1">
      {list.map((l, i) => (
        <div key={l.id} className="group flex flex-col gap-1" onContextMenu={(e) => openMenu(e, l, i)}>
          <label className="flex cursor-pointer items-center gap-2 text-[12.5px]">
            <input type="checkbox" checked={l.visible} onChange={(e) => patch(l.id, { visible: e.target.checked })} className="h-3.5 w-3.5 accent-[var(--color-accent)]" aria-label={`Show ${l.name}`} />
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: l.type === 'tiles' ? 'linear-gradient(135deg,#94a3b8,#cbd5e1)' : layerColor(l) }} />
            <span className="min-w-0 flex-1 truncate" title={`${l.name} (right-click for options)`}>
              {l.name}
            </span>
            <span className="flex opacity-0 group-hover:opacity-100 focus-within:opacity-100">
              <button type="button" className="p-0.5 text-muted hover:text-fg" onClick={() => setStyling(styling === l.id ? null : l.id)} aria-label={`Style ${l.name}`} title="Style">
                <Paintbrush className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="p-0.5 text-muted hover:text-fg disabled:opacity-30" disabled={i === 0} onClick={() => swap(l, list[i - 1])} aria-label={`Move ${l.name} up`}>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="p-0.5 text-muted hover:text-fg disabled:opacity-30" disabled={i === list.length - 1} onClick={() => swap(l, list[i + 1])} aria-label={`Move ${l.name} down`}>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="p-0.5 text-muted hover:text-fg" onClick={() => setLayers(layers.filter((x) => x.id !== l.id))} aria-label={`Remove ${l.name}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </span>
          </label>
          {l.visible && styling !== l.id && (
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={l.opacity}
              onChange={(e) => patch(l.id, { opacity: Number(e.target.value) })}
              className="ml-6 h-3 accent-[var(--color-accent)]"
              aria-label={`${l.name} opacity`}
            />
          )}
          {styling === l.id && <LayerStyleEditor layer={l} onChange={(p) => patch(l.id, p)} onClose={() => setStyling(null)} />}
        </div>
      ))}
      <button type="button" onClick={onAdd} className="self-start py-0.5 text-[12.5px] text-accent hover:underline">
        + Add a layer…
      </button>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** An added layer's look: colour, line width, point size, fill and labels (vector), or just opacity (web tiles). */
function LayerStyleEditor({ layer: l, onChange, onClose }: { layer: ExtraLayer; onChange: (p: Partial<ExtraLayer>) => void; onClose: () => void }) {
  const st = l.style ?? {}
  const set = (p: Partial<NonNullable<ExtraLayer['style']>>) => onChange({ style: { ...st, ...p } })
  const geo = l.geometry_types ?? []
  const has = (t: string) => !geo.length || geo.some((g) => g.includes(t))
  const row = 'flex items-center gap-2'
  const lab = 'w-14 shrink-0 text-fg-soft'
  return (
    <div className="ml-6 flex flex-col gap-1.5 rounded-md border border-border p-2 text-[11.5px]" aria-label={`${l.name} style`}>
      {l.type !== 'tiles' && (
        <label className={row}>
          <span className={lab}>Colour</span>
          <input type="color" value={layerColor(l)} onChange={(e) => set({ color: e.target.value })} className="h-6 w-10 cursor-pointer rounded border border-border-strong bg-transparent p-0" aria-label={`${l.name} colour`} />
        </label>
      )}
      {l.type !== 'tiles' && (has('Line') || has('Polygon')) && (
        <label className={row}>
          <span className={lab}>Line width</span>
          <input type="range" min={0.5} max={8} step={0.5} value={st.line_width ?? 1.5} onChange={(e) => set({ line_width: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${l.name} line width`} />
          <span className="w-6 text-right tabular-nums">{st.line_width ?? 1.5}</span>
        </label>
      )}
      {l.type !== 'tiles' && has('Point') && (
        <label className={row}>
          <span className={lab}>Point size</span>
          <input type="range" min={1} max={14} step={1} value={st.point_radius ?? 4} onChange={(e) => set({ point_radius: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${l.name} point size`} />
          <span className="w-6 text-right tabular-nums">{st.point_radius ?? 4}</span>
        </label>
      )}
      {l.type !== 'tiles' && has('Polygon') && (
        <label className={row}>
          <span className={lab}>Fill</span>
          <input type="range" min={0} max={1} step={0.05} value={st.fill_opacity ?? 0.25} onChange={(e) => set({ fill_opacity: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${l.name} fill`} />
          <span className="w-6 text-right tabular-nums">{Math.round((st.fill_opacity ?? 0.25) * 100)}%</span>
        </label>
      )}
      <label className={row}>
        <span className={lab}>Opacity</span>
        <input type="range" min={0.1} max={1} step={0.05} value={l.opacity} onChange={(e) => onChange({ opacity: Number(e.target.value) })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={`${l.name} opacity`} />
        <span className="w-6 text-right tabular-nums">{Math.round(l.opacity * 100)}%</span>
      </label>
      {l.type !== 'tiles' && Boolean(l.fields?.length) && (
        <label className={row}>
          <span className={lab}>Labels</span>
          <select value={st.label_field ?? ''} onChange={(e) => set({ label_field: e.target.value || undefined })} className="h-6 min-w-0 flex-1 rounded border border-border-strong bg-elevated px-1 text-[11.5px]" aria-label={`${l.name} labels`}>
            <option value="">None</option>
            {l.fields!.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex justify-between pt-0.5">
        <button type="button" className="text-muted hover:text-fg" onClick={() => onChange({ style: { ...st, color: undefined, line_width: undefined, point_radius: undefined, fill_opacity: undefined, label_field: undefined }, opacity: 1 })}>
          Reset
        </button>
        <button type="button" className="font-medium text-accent hover:underline" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  )
}

const EXAMPLES: { label: string; url: string }[] = [
  { label: 'USGS topo (US)', url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}' },
  { label: 'FEMA flood zones', url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28' },
  { label: 'OpenTopoMap', url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png' },
]

let seq = 0
const newId = () => `ep${Date.now().toString(36)}${(seq++).toString(36)}`

/** Add a layer: a web service (tiles, WMS, ArcGIS REST) or GIS files (GeoJSON, zipped shapefile, KML, GPX, GeoPackage, DXF). */
export function AddLayerDialog({
  open,
  onClose,
  onAdd,
  extent,
  crs,
  count,
}: {
  open: boolean
  onClose: () => void
  onAdd: (l: ExtraLayer, note?: string) => void
  /** The network's extent (lon/lat), to load only features around it. */
  extent: [number, number, number, number] | null
  /** The model's coordinate system, for files that don't say theirs. */
  crs: string | null
  count: number
}) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'xyz' | 'wms' | 'arcgis'>('xyz')
  const [wmsLayers, setWmsLayers] = useState('')
  const [offered, setOffered] = useState<{ name: string; title: string }[] | null | undefined>(undefined)
  const [near, setNear] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const features = kind === 'arcgis' && isArcgisFeatureLayer(url)
  const wmsUrl = kind === 'wms' && /^https?:\/\/\S+/i.test(url.trim()) ? url.trim() : ''
  useEffect(() => {
    if (!wmsUrl) return setOffered(undefined)
    let live = true
    const t = setTimeout(() => void fetchWmsLayers(wmsUrl).then((l) => live && setOffered(l)), 400)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [wmsUrl])
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  const base = (n: string) => ({ id: newId(), name: n, crs: 'EPSG:4326', visible: true, opacity: 1, z_order: count + 1 })
  const vector = (n: string, fc: GeoJSON.FeatureCollection): ExtraLayer => ({
    ...base(n),
    type: 'vector',
    data: fc,
    feature_count: fc.features.length,
    geometry_types: geometryTypes(fc),
    fields: fieldNames(fc),
    bounds: lonLatBounds(fc),
    style: { color: defaultLayerColor(count) },
  })
  const onUrl = (v: string) => {
    setUrl(v)
    setKind(guessWebKind(v))
    setError(null)
  }
  const addWeb = async () => {
    setBusy('Adding…')
    setError(null)
    const label = name.trim() || layerNameFromUrl(url)
    try {
      if (features) {
        const { fc, truncated, simplified } = await fetchArcgisFeatures(url, near && extent ? extent : undefined)
        if (!fc.features.length) throw new Error(near && extent ? 'The service returned no features around the network. Untick “Only around the network” to load them all.' : 'The service returned no features.')
        const note = [truncated ? `Loaded the first ${fc.features.length.toLocaleString()} features.` : '', simplified ? 'Shapes are simplified to about 1 m.' : ''].filter(Boolean).join(' ')
        onAdd(vector(label, fc), note || undefined)
      } else {
        if (kind === 'arcgis') {
          const problem = await checkArcgisService(url)
          if (problem) throw new Error(problem)
        }
        const chosen = wmsLayers.split(',').map((x) => x.trim()).filter(Boolean)
        if (kind === 'wms' && !chosen.length && !/[?&]layers=[^&]+/i.test(url)) throw new Error('Pick at least one WMS layer: a WMS server draws nothing without one.')
        onAdd({ ...base(label), type: 'tiles', web: { kind, url: url.trim(), wms_layers: kind === 'wms' ? chosen.join(',') || undefined : undefined } })
      }
      setUrl('')
      setName('')
      setWmsLayers('')
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  const addFiles = async (files: File[]) => {
    setBusy('Reading…')
    setError(null)
    let added = 0
    try {
      for (const f of files) {
        try {
          for (const part of await readVectorFile(f, crs)) {
            onAdd(vector(part.name, part.fc), part.note)
            added++
          }
        } catch (e) {
          setError(`Couldn’t read ${f.name}: ${(e as Error).message}`)
        }
      }
      if (added) onClose()
    } finally {
      setBusy(null)
    }
  }
  const chosen = wmsLayers.split(',').map((x) => x.trim()).filter(Boolean)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6" onClick={onClose}>
      <div className="w-full max-w-lg rounded-xl border border-border bg-elevated p-5 text-[12.5px] shadow-xl" role="dialog" aria-label="Add a layer" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center">
          <h2 className="m-0 text-[15px] font-semibold">Add a layer</h2>
          <button type="button" className="ml-auto text-muted hover:text-fg" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <section className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <span className="font-semibold">From a file</span>
          <span className="text-fg-soft">GeoJSON, a zipped shapefile, GeoPackage, KML, GPX or DXF. Files without a coordinate system are read in the model’s.</span>
          <div>
            <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={!!busy}>
              Choose files…
            </Button>
          </div>
          <input
            ref={file}
            type="file"
            multiple
            accept=".geojson,.json,.zip,.gpkg,.kml,.gpx,.dxf"
            className="hidden"
            onChange={(e) => {
              void addFiles([...(e.target.files ?? [])])
              e.target.value = ''
            }}
          />
        </section>
        <section className="mt-3 flex flex-col gap-2 rounded-lg border border-border p-3">
          <span className="font-semibold">From the web</span>
          <input className="h-8 rounded-md border border-border-strong bg-elevated px-2" value={url} onChange={(e) => onUrl(e.target.value)} placeholder="https://…/{z}/{x}/{y}.png, a WMS server, or …/MapServer" aria-label="Layer address" />
          <div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((x) => (
              <button key={x.label} type="button" className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted hover:text-fg" onClick={() => (onUrl(x.url), setName(x.label))}>
                {x.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Type</span>
              <select className="h-8 rounded-md border border-border-strong bg-elevated px-2" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="xyz">Tiles (XYZ)</option>
                <option value="wms">WMS</option>
                <option value="arcgis">ArcGIS REST</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-fg-soft">Name</span>
              <input className="h-8 rounded-md border border-border-strong bg-elevated px-2" value={name} onChange={(e) => setName(e.target.value)} placeholder={url ? layerNameFromUrl(url) : 'Layer name'} />
            </label>
          </div>
          {kind === 'wms' && (
            <div className="flex flex-col gap-1">
              <input className="h-8 rounded-md border border-border-strong bg-elevated px-2" value={wmsLayers} onChange={(e) => setWmsLayers(e.target.value)} placeholder="WMS layer names, comma-separated" aria-label="WMS layers" />
              {offered?.length ? (
                <div className="flex max-h-28 flex-wrap gap-1 overflow-y-auto">
                  {offered.slice(0, 80).map((l) => (
                    <button
                      key={l.name}
                      type="button"
                      aria-pressed={chosen.includes(l.name)}
                      onClick={() => setWmsLayers((chosen.includes(l.name) ? chosen.filter((x) => x !== l.name) : [...chosen, l.name]).join(','))}
                      className={cn('rounded-full border px-2 py-0.5 text-[11px]', chosen.includes(l.name) ? 'border-accent bg-accent/10 text-fg' : 'border-border text-muted hover:text-fg')}
                    >
                      {l.title === l.name ? l.name : `${l.title} (${l.name})`}
                    </button>
                  ))}
                </div>
              ) : offered === null ? (
                <span className="text-muted">Couldn’t read this server’s layer list. Type the layer names it uses.</span>
              ) : null}
            </div>
          )}
          {features && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={near} onChange={(e) => setNear(e.target.checked)} className="accent-[var(--color-accent)]" />
              Only around the network (faster)
            </label>
          )}
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => void addWeb()} disabled={!url.trim() || !!busy}>
              Add
            </Button>
            {features && <span className="text-muted">A feature layer: its shapes are loaded and drawn here.</span>}
          </div>
        </section>
        {busy && (
          <p className="m-0 mt-3 inline-flex items-center gap-2 text-fg-soft">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
          </p>
        )}
        {error && (
          <p className="m-0 mt-3 text-danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

/** Go to a place by name (the SWMM map's place search). */
export function PlaceBox({ map, onClose }: { map: MapLibreMap | null; onClose: () => void }) {
  return (
    <div className="pointer-events-auto w-80 rounded-lg border border-border bg-elevated p-2 shadow-lg">
      <PlaceSearch
        onPick={(b) => {
          map?.fitBounds(
            [
              [b.west, b.south],
              [b.east, b.north],
            ],
            { padding: 40, maxZoom: 17, duration: 800 },
          )
          onClose()
        }}
        onClose={onClose}
      />
    </div>
  )
}

/** Record the map to a WebM video. Returns a stopper, or null if this browser can't record. */
export function startRecording(container: HTMLElement | null): MapRecording | null {
  return container ? recordMap(container) : null
}
