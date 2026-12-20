/**
 * River channels from USGS: the National Hydrography Dataset's flowlines inside the 2D area
 * (hydro.nationalmap.gov, which answers browsers directly), joined into whole streams, kept
 * apart where tributaries meet, each given a width read off the project's lidar DEM (or the
 * width asked for when the DEM doesn't show it). Used by Settings → 2D meshing in both apps.
 */
import { chainFlowlines, DEFAULT_CHANNEL_N, estimateWidth, length, NHD_FLOWLINES, separateStreams, type Flowline, type RiverChannelSpec, type XY } from './riverChannels'
import { projectToWgs84, wgs84ToProject } from './projection'

export type FoundStreams = { channels: RiverChannelSpec[]; notes: string[] }

type NhdFeature = { properties?: { gnis_name?: string | null }; geometry?: { type: string; coordinates: unknown } | null }

/**
 * @param aoi the 2D area (project CRS)
 * @param width the width to use where the DEM doesn't show one (project units)
 * @param minSize the mesh's smallest cell (project units)
 * @param mPerUnit metres per project unit (sampling steps and the flatness test)
 * @param vMPerUnit metres per DEM height unit
 */
export async function findStreams(opts: {
  aoi: number[][]
  crs: string
  width: number
  minSize: number
  mPerUnit: number
  vMPerUnit: number
  demLayerId?: string | null
  depth?: number
}): Promise<FoundStreams> {
  const { aoi, crs, width, minSize, mPerUnit } = opts
  const notes: string[] = []
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const [x, y] of aoi) {
    const [lo, la] = projectToWgs84(x!, y!, crs)
    w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la)
  }
  const q = new URLSearchParams({
    geometry: `${w},${s},${e},${n}`,
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'gnis_name,ftype',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  })
  let data: { features?: NhdFeature[]; error?: { message?: string } }
  try {
    const r = await fetch(`${NHD_FLOWLINES}?${q}`)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    data = await r.json()
  } catch (err) {
    throw new Error(`Couldn't reach the USGS National Hydrography Dataset (${(err as Error).message}). Try again, or draw the channel on the map.`)
  }
  if (data.error) throw new Error(`USGS NHD: ${data.error.message ?? 'the query failed'}`)
  const pieces: Flowline[] = []
  for (const f of data.features ?? []) {
    const g = f.geometry
    if (!g) continue
    const lines = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? (g.coordinates as unknown[]) : []) as number[][][]
    for (const l of lines) pieces.push({ name: f.properties?.gnis_name ?? '', line: l.map(([lo, la]) => wgs84ToProject(lo!, la!, crs) as XY) })
  }
  if (!pieces.length) return { channels: [], notes: ['USGS NHD shows no streams in the 2D area.'] }
  const streams = chainFlowlines(pieces, 0.5 / mPerUnit)

  // Widths from the DEM: hydro-flattened lidar is level across the water.
  const cell = Math.max(minSize / 4, 0.5 / mPerUnit)
  const sample = async (pts: XY[]) => {
    const r = await fetch('/api/gis/dem/sample', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layer_id: opts.demLayerId ?? null, points: pts }) })
    if (!r.ok) throw new Error((await r.json().catch(() => ({})))?.detail ?? `HTTP ${r.status}`)
    return ((await r.json()) as { z: (number | null)[] }).z
  }
  const sized: (Flowline & { width: number })[] = []
  let fromDem = 0
  for (const st of streams) {
    if (length(st.line) < 3 * width) continue
    let est: number | null = null
    if (opts.demLayerId) {
      try {
        est = await estimateWidth(st.line, sample, { step: Math.max(4 * width, 20 / mPerUnit), cell, maxWidth: Math.max(8 * width, 150 / mPerUnit), flatTol: 0.03 / opts.vMPerUnit })
      } catch (err) {
        notes.push(`Couldn't read widths from the DEM: ${(err as Error).message}`)
        opts.demLayerId = null
      }
    }
    if (est && est >= 2 * cell) fromDem++
    sized.push({ ...st, width: est && est >= 2 * cell ? est : width })
  }
  const kept = separateStreams(sized, 3 * width, minSize)
  if (!kept.length) return { channels: [], notes: [...notes, 'The streams in the 2D area are too short to mesh as channels.'] }
  if (opts.demLayerId) notes.push(`${fromDem} of ${sized.length} streams got their width from the DEM; the rest use ${+width.toPrecision(3)}.`)
  const named = new Map<string, number>()
  const channels: RiverChannelSpec[] = kept.map((k) => {
    const base = k.name || 'Stream'
    const i = (named.get(base) ?? 0) + 1
    named.set(base, i)
    return {
      name: i > 1 ? `${base} ${i}` : base,
      centerline: k.line.map(([x, y]) => [x, y]),
      width: +k.width.toPrecision(3),
      mannings_n: DEFAULT_CHANNEL_N,
      depth: opts.depth ?? 0,
      shape: 'parabolic',
      across: 0,
      start_full: true,
    }
  })
  return { channels, notes }
}
