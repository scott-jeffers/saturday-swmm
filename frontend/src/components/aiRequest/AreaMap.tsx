/**
 * The study area for an AI model request: find a place, draw a box, drag its
 * corners, and drag the rainfall pin (it starts in the middle of the box).
 */
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { useEffect, useRef, useState } from 'react'
import { BoxSelect, Loader2, Maximize, Search } from 'lucide-react'
import { Button } from '../ui'
import { cn } from '../../lib/cn'
import { areaKm2, type Box } from '../../lib/aiRequest/request'
import { searchPlaces, type PlaceHit } from '../map/PlaceSearch'

type Pin = { lat: number; lon: number }
const CORNERS = ['sw', 'se', 'ne', 'nw'] as const
type Corner = (typeof CORNERS)[number]
const cornerAt = (b: Box, c: Corner): [number, number] => [c.endsWith('w') ? b.west : b.east, c.startsWith('s') ? b.south : b.north]
const ring = (b: Box) => [[b.west, b.south], [b.east, b.south], [b.east, b.north], [b.west, b.north], [b.west, b.south]]
const shape = (b: Box | null): GeoJSON.FeatureCollection => ({
  type: 'FeatureCollection',
  features: b ? [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(b)] } }] : [],
})
const boxOf = (a: [number, number], z: [number, number]): Box => ({ west: Math.min(a[0], z[0]), east: Math.max(a[0], z[0]), south: Math.min(a[1], z[1]), north: Math.max(a[1], z[1]) })

function handle(cls: string, label: string) {
  const el = document.createElement('div')
  el.className = cls
  el.title = label
  return el
}

export function AreaMap({ area, pin, onArea, onPin, onPlace }: { area: Box | null; pin: Pin | null; onArea: (b: Box) => void; onPin: (p: Pin) => void; onPlace: (name: string) => void }) {
  const host = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const corners = useRef<Partial<Record<Corner, maplibregl.Marker>>>({})
  const pinMarker = useRef<maplibregl.Marker | null>(null)
  const [drawing, setDrawing] = useState(false)
  const [ready, setReady] = useState(false)
  const first = useRef<[number, number] | null>(null)
  const live = useRef({ area, drawing, onArea, onPin })
  live.current = { area, drawing, onArea, onPin }

  const [q, setQ] = useState('')
  const [hits, setHits] = useState<PlaceHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const paint = (b: Box | null) => (mapRef.current?.getSource('area') as maplibregl.GeoJSONSource | undefined)?.setData(shape(b))

  useEffect(() => {
    if (!host.current) return
    const start = live.current.area
    const map = new maplibregl.Map({
      container: host.current,
      style: {
        version: 8,
        sources: {
          osm: { type: 'raster', tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.openstreetmap.org/{z}/{x}/{y}.png`), tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
          area: { type: 'geojson', data: shape(start) },
        },
        layers: [
          { id: 'bg', type: 'background', paint: { 'background-color': '#dbe4ee' } },
          { id: 'osm', type: 'raster', source: 'osm' },
          { id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.12 } },
          { id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#2563eb', 'line-width': 2, 'line-dasharray': [3, 2] } },
        ],
      },
      ...(start ? { bounds: [start.west, start.south, start.east, start.north] as [number, number, number, number], fitBoundsOptions: { padding: 40 } } : { center: [-96, 39] as [number, number], zoom: 3.2 }),
      attributionControl: { compact: true },
      dragRotate: false,
    })
    mapRef.current = map
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    // Not 'load': that waits for every street tile, and the box has to work before then.
    map.on('style.load', () => setReady(true))
    map.on('click', (e) => {
      if (!live.current.drawing) return
      const at: [number, number] = [e.lngLat.lng, e.lngLat.lat]
      if (!first.current) {
        first.current = at
        return
      }
      const b = boxOf(first.current, at)
      if (b.east - b.west < 1e-6 || b.north - b.south < 1e-6) return
      first.current = null
      setDrawing(false)
      live.current.onArea(b)
    })
    map.on('mousemove', (e) => {
      if (live.current.drawing && first.current) paint(boxOf(first.current, [e.lngLat.lng, e.lngLat.lat]))
    })
    const ro = new ResizeObserver(() => map.resize())
    ro.observe(host.current)
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      corners.current = {}
      pinMarker.current = null
    }
  }, [])

  // The box and its corner handles follow the request.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    paint(area)
    for (const c of CORNERS) {
      const had = corners.current[c]
      if (!area) {
        had?.remove()
        delete corners.current[c]
        continue
      }
      if (had) {
        had.setLngLat(cornerAt(area, c))
        continue
      }
      const m = new maplibregl.Marker({ element: handle('h-3.5 w-3.5 cursor-move rounded-sm border-2 border-[#2563eb] bg-white shadow', 'Drag to resize'), draggable: true }).setLngLat(cornerAt(area, c)).addTo(map)
      const moved = (): Box => {
        const p = m.getLngLat()
        const b = { ...live.current.area! }
        if (c.endsWith('w')) b.west = Math.min(p.lng, b.east - 1e-4)
        else b.east = Math.max(p.lng, b.west + 1e-4)
        if (c.startsWith('s')) b.south = Math.min(p.lat, b.north - 1e-4)
        else b.north = Math.max(p.lat, b.south + 1e-4)
        return b
      }
      m.on('drag', () => paint(moved()))
      m.on('dragend', () => live.current.onArea(moved()))
      corners.current[c] = m
    }
  }, [area, ready])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (!pin) {
      pinMarker.current?.remove()
      pinMarker.current = null
    } else if (pinMarker.current) pinMarker.current.setLngLat([pin.lon, pin.lat])
    else {
      const m = new maplibregl.Marker({ color: '#dc2626', draggable: true, scale: 0.8 }).setLngLat([pin.lon, pin.lat]).addTo(map)
      m.getElement().title = 'Rainfall is read here. Drag to move it.'
      m.on('dragend', () => {
        const p = m.getLngLat()
        live.current.onPin({ lat: p.lat, lon: p.lng })
      })
      pinMarker.current = m
    }
  }, [pin, ready])

  useEffect(() => {
    const map = mapRef.current
    if (map) map.getCanvas().style.cursor = drawing ? 'crosshair' : ''
  }, [drawing])

  const go = async () => {
    if (!q.trim()) return
    setBusy(true)
    setError('')
    try {
      setHits(await searchPlaces(q.trim()))
    } catch (e) {
      setHits(null)
      setError(e instanceof TypeError ? 'Place search needs an internet connection.' : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const useView = () => {
    const v = mapRef.current?.getBounds()
    if (!v) return
    const dx = (v.getEast() - v.getWest()) * 0.12, dy = (v.getNorth() - v.getSouth()) * 0.12
    first.current = null
    setDrawing(false)
    onArea({ west: v.getWest() + dx, east: v.getEast() - dx, south: v.getSouth() + dy, north: v.getNorth() - dy })
  }

  return (
    <div>
      <form
        className="relative mb-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          void go()
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" aria-hidden />
          <input className="field h-8 w-full pl-8 text-[13px]" placeholder="A town, street or address" aria-label="Find a place" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={busy || !q.trim()}>
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Find
        </Button>
        {hits && (
          <ul className="absolute left-0 right-0 top-9 z-20 m-0 list-none rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
            {!hits.length && <li className="px-2 py-1.5 text-[12px] text-muted">Nothing found. Try a town name.</li>}
            {hits.map((h, i) => (
              <li key={i}>
                <button
                  type="button"
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]"
                  onClick={() => {
                    setHits(null)
                    setQ(h.name)
                    onPlace([h.name, h.detail].filter(Boolean).join(', '))
                    // A whole town is far too big to model: go there, and let the person draw the area.
                    mapRef.current?.fitBounds([h.west, h.south, h.east, h.north], { padding: 20, maxZoom: areaKm2(h) < 1 ? 16 : 14, duration: 0 })
                  }}
                >
                  <span className="block truncate text-[13px] text-fg">{h.name}</span>
                  {h.detail && <span className="block truncate text-[11.5px] text-muted">{h.detail}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>
      {error && <p className="m-0 mb-2 text-[12px] text-danger">{error}</p>}
      <div ref={host} className="h-72 w-full overflow-hidden rounded-lg border border-border md:h-80" aria-label="Study area map" />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={drawing ? 'primary' : 'outline'}
          aria-pressed={drawing}
          onClick={() => {
            first.current = null
            paint(area)
            setDrawing((d) => !d)
          }}
        >
          <BoxSelect className="h-3.5 w-3.5" aria-hidden /> {area ? 'Draw it again' : 'Draw the area'}
        </Button>
        <Button size="sm" variant="outline" onClick={useView}>
          <Maximize className="h-3.5 w-3.5" aria-hidden /> Use this view
        </Button>
        <span className={cn('text-[12px]', drawing ? 'font-medium text-accent' : 'text-muted')}>{drawing ? 'Click two opposite corners.' : area ? 'Drag a corner to adjust.' : ''}</span>
      </div>
    </div>
  )
}
