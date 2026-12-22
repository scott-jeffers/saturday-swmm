/**
 * The AI model request: what the person wants modelled, written down so that
 * their own AI can build it (Claude Code, Codex, a chat…). Saturday-SWMM never
 * runs an AI: this makes text and files, and reads back a project.
 *
 * The instructions the AI follows are in the repo's ai-kit/ folder.
 */
import { calculateHyetograph, minutesToSwmmInterval, toSwmmDatFile, type NoaaReturnPeriodData, type StormCategory } from '../storm'

export const KIT_URL = 'https://github.com/scott-jeffers/saturday-swmm/tree/main/ai-kit'

export type Box = { west: number; south: number; east: number; north: number }
export type ModelKind = '1d' | '2d' | 'both'
export type Choice = 'find' | 'file' | 'skip'
export type LayerId = 'terrain' | 'boundary' | 'pipes' | 'culverts' | 'channels' | 'roads' | 'buildings' | 'landcover' | 'soils' | 'basins' | 'levels'

export type LayerDef = {
  id: LayerId
  label: string
  /** What "find online" means for it. */
  hint: string
  /** Asked for by default, by kind of model. */
  on: ModelKind[]
}

export const LAYERS: LayerDef[] = [
  { id: 'terrain', label: 'Terrain', hint: 'USGS lidar, 1 m where it exists', on: ['1d', '2d', 'both'] },
  { id: 'boundary', label: 'Drainage areas', hint: 'Traced from the terrain', on: ['1d', 'both'] },
  { id: 'pipes', label: 'Pipes and inlets', hint: 'City or county GIS', on: ['1d', 'both'] },
  { id: 'culverts', label: 'Culverts and bridges', hint: 'State or county GIS, OpenStreetMap', on: ['1d', '2d', 'both'] },
  { id: 'channels', label: 'Creeks and channels', hint: 'Traced from the terrain', on: ['1d', '2d', 'both'] },
  { id: 'roads', label: 'Roads and curbs', hint: 'OpenStreetMap or county GIS', on: ['2d', 'both'] },
  { id: 'buildings', label: 'Buildings', hint: 'OpenStreetMap or county footprints', on: ['2d', 'both'] },
  { id: 'landcover', label: 'Land cover', hint: 'NLCD 2021 paved area and cover', on: ['1d', '2d', 'both'] },
  { id: 'soils', label: 'Soils', hint: 'USDA SSURGO', on: ['1d', '2d', 'both'] },
  { id: 'basins', label: 'Detention basins', hint: 'County or city stormwater GIS', on: [] },
  { id: 'levels', label: 'Tides, gauges or known water levels', hint: 'USGS and NOAA gauges', on: [] },
]

export const RETURN_PERIODS = [1, 2, 5, 10, 25, 50, 100, 500]
export const DURATIONS = [6, 12, 24] as const
/** Time patterns that exist for every duration above. */
export const PATTERNS = ['Type I', 'Type Ia', 'Type II', 'Type III'] as const
export const patternsFor = (hours: number): string[] => PATTERNS.filter((p) => hours === 24 || p === 'Type II' || p === 'Type III')

export type StormSpec = {
  /** Return periods in years. */
  years: number[]
  hours: number
  pattern: string
  /** Depth in inches by return period: from NOAA, or typed. */
  depths: Record<string, number>
  /** Where the depths are from: the pin they were read at, or typed. */
  source: { kind: 'noaa'; lat: number; lon: number } | { kind: 'typed' } | null
}

export type AiRequest = {
  format: 1
  name: string
  place: string
  area: Box | null
  /** Where rainfall is read; the middle of the area until it's moved. */
  pin: { lat: number; lon: number } | null
  kind: ModelKind
  units: 'us' | 'si'
  crs: string
  layers: Record<LayerId, { choice: Choice; files: string[] }>
  missing: 'estimate' | 'ask'
  storm: StormSpec
  comments: string
}

export function defaultLayers(kind: ModelKind): AiRequest['layers'] {
  return Object.fromEntries(LAYERS.map((l) => [l.id, { choice: l.on.includes(kind) ? 'find' : 'skip', files: [] }])) as unknown as AiRequest['layers']
}

export function newRequest(): AiRequest {
  return {
    format: 1,
    name: '',
    place: '',
    area: null,
    pin: null,
    kind: 'both',
    units: 'us',
    crs: '',
    layers: defaultLayers('both'),
    missing: 'estimate',
    storm: { years: [10, 100], hours: 24, pattern: 'Type II', depths: {}, source: null },
    comments: '',
  }
}

/** A draft kept in this browser, with anything damaged or missing put back to its default. */
export function readDraft(text: string): AiRequest {
  const base = newRequest()
  try {
    const j = JSON.parse(text) as Partial<AiRequest>
    if (!j || typeof j !== 'object') return base
    const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
    const a = j.area
    const kind = j.kind === '1d' || j.kind === '2d' ? j.kind : 'both'
    const layers = defaultLayers(kind)
    for (const l of LAYERS) {
      const c = j.layers?.[l.id]?.choice
      // The files themselves aren't kept in a draft, so their names aren't either.
      if (c === 'find' || c === 'file' || c === 'skip') layers[l.id] = { choice: c, files: [] }
    }
    const s = j.storm
    const hours = DURATIONS.find((h) => h === s?.hours) ?? 24
    return {
      ...base,
      name: String(j.name ?? ''),
      place: String(j.place ?? ''),
      area: a && [a.west, a.south, a.east, a.north].every(num) ? { west: a.west, south: a.south, east: a.east, north: a.north } : null,
      pin: j.pin && num(j.pin.lat) && num(j.pin.lon) ? { lat: j.pin.lat, lon: j.pin.lon } : null,
      kind,
      units: j.units === 'si' ? 'si' : 'us',
      crs: String(j.crs ?? ''),
      layers,
      missing: j.missing === 'ask' ? 'ask' : 'estimate',
      storm: s
        ? {
            years: Array.isArray(s.years) ? RETURN_PERIODS.filter((y) => s.years.includes(y)) : base.storm.years,
            hours,
            pattern: patternsFor(hours).includes(s.pattern) ? s.pattern : 'Type II',
            depths: Object.fromEntries(Object.entries(s.depths ?? {}).filter(([, v]) => num(v) && v > 0)),
            source: s.source?.kind === 'typed' ? { kind: 'typed' } : s.source?.kind === 'noaa' && num(s.source.lat) && num(s.source.lon) ? { kind: 'noaa', lat: s.source.lat, lon: s.source.lon } : null,
          }
        : base.storm,
      comments: String(j.comments ?? ''),
    }
  } catch {
    return base
  }
}

/** Square kilometres in a longitude/latitude box. */
export function areaKm2(b: Box): number {
  const h = (b.north - b.south) * 111.32
  const w = (b.east - b.west) * 111.32 * Math.cos((((b.north + b.south) / 2) * Math.PI) / 180)
  return Math.abs(h * w)
}

export function areaLabel(b: Box, units: 'us' | 'si'): string {
  const km2 = areaKm2(b)
  if (units === 'si') return km2 < 1 ? `${Math.round(km2 * 100)} hectares` : `${km2.toFixed(1)} km²`
  const acres = km2 * 247.105
  return acres < 640 ? `${Math.round(acres)} acres` : `${(acres / 640).toFixed(1)} square miles`
}

/** Depths for one duration from NOAA's table, in inches, by return period. */
export function depthsFor(data: NoaaReturnPeriodData[], hours: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const rp of data) {
    const p = rp.dataPoints.find((d) => (d.durationUnits === 'hours' ? d.durationValue : d.durationValue / 60) === hours)
    if (p && p.depth > 0) out[String(rp.returnPeriod)] = p.depth
  }
  return out
}

/** What still has to be filled in before the request can be sent. */
export function requestProblems(r: AiRequest): string[] {
  const out: string[] = []
  if (!r.name.trim()) out.push('Give the model a name.')
  if (!r.area) out.push('Choose the study area on the map.')
  if (!r.storm.years.length) out.push('Pick at least one design storm.')
  if (LAYERS.every((l) => r.layers[l.id].choice === 'skip')) out.push('Ask for at least one layer.')
  for (const l of LAYERS) if (r.layers[l.id].choice === 'file' && !r.layers[l.id].files.length) out.push(`${l.label}: choose your file.`)
  return out
}

export const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model'
const STEP_MIN = 5

/** A rain file for each storm whose depth is known: depth per 5 minutes, for a VOLUME gage named RG1. */
export function stormFiles(r: AiRequest): { name: string; text: string; years: number; depth: number }[] {
  const out: { name: string; text: string; years: number; depth: number }[] = []
  for (const y of r.storm.years) {
    const depth = r.storm.depths[String(y)]
    if (!depth) continue
    const metric = r.units === 'si'
    const res = calculateHyetograph({
      totalDepthInput: metric ? depth * 25.4 : depth,
      durationInput: r.storm.hours,
      stormCategory: 'SCS' as StormCategory,
      stormSubType: r.storm.pattern,
      timeStepMinutes: STEP_MIN,
      depthUnit: metric ? 'metric' : 'us',
      durationUnit: 'hours',
    })
    if (!res.detailedData.length) continue
    out.push({
      name: `storm-${y}yr-${r.storm.hours}hr.dat`,
      years: y,
      depth,
      text: toSwmmDatFile(res.detailedData, {
        start: new Date(2024, 0, 1),
        stationId: 'RG1',
        comment: `${y}-year, ${r.storm.hours}-hour storm, ${depthLabel(depth, r.units)}, SCS ${r.storm.pattern}\n${metric ? 'Millimetres' : 'Inches'} per ${minutesToSwmmInterval(STEP_MIN)} interval`,
      }),
    })
  }
  return out
}

export function depthLabel(inches: number, units: 'us' | 'si'): string {
  return units === 'si' ? `${(inches * 25.4).toFixed(0)} mm` : `${inches.toFixed(2)} in`
}

const KIND_TEXT: Record<ModelKind, string> = {
  '1d': '1D only: pipes, culverts and channels, no surface mesh',
  '2d': '2D only: a surface mesh, no pipe network',
  both: '1D and 2D: pipes connected to a 2D surface',
}

/** The request in plain words: what is pasted into the AI, and REQUEST.md in the starter folder. */
export function requestText(r: AiRequest, opts: { starter: boolean }): string {
  const n = (v: number) => v.toFixed(5)
  const L: string[] = []
  L.push(`# Build a stormwater model: ${r.name.trim() || 'untitled'}`, '')
  if (opts.starter) {
    L.push(
      'You are in the starter folder Saturday-SWMM made for this request. Read `kit/INSTRUCTIONS.md` first and follow it.',
      'Data already downloaded is in `data/` (see `data/README.md`), rain files are in `storms/`, and my own files are in `my-files/`.',
    )
  } else {
    L.push(`Read INSTRUCTIONS.md in ${KIT_URL} first and follow it. PROJECT-FORMAT.md there says what to hand back.`, 'If you can’t open web pages, tell me and I’ll add those files.')
  }
  L.push(
    '',
    'Work in two steps. **First** collect the layers below and give me a project .zip of them to check on the map in Saturday-SWMM. Then **stop and wait** for my review. **After** that, build the model.',
    '',
    '## Where',
  )
  if (r.place.trim()) L.push(`- Place: ${r.place.trim()}`)
  if (r.area) L.push(`- Study area (longitude, latitude): west ${n(r.area.west)}, south ${n(r.area.south)}, east ${n(r.area.east)}, north ${n(r.area.north)}. About ${areaLabel(r.area, r.units)}.`)
  L.push(
    '',
    '## What kind of model',
    `- ${KIND_TEXT[r.kind]}`,
    `- Units: ${r.units === 'us' ? 'US (feet, inches, flow in cfs)' : 'SI (metres, millimetres, flow in m³/s)'}`,
    `- Coordinate system: ${r.crs.trim() || (r.units === 'us' ? 'you choose the local State Plane zone in US survey feet' : 'you choose the local UTM zone')}`,
    '',
    '## Layers',
  )
  for (const l of LAYERS) {
    const { choice, files } = r.layers[l.id]
    if (choice === 'find') L.push(`- ${l.label} (\`${l.id}\`): find online. ${l.hint}.`)
    else if (choice === 'file') L.push(`- ${l.label} (\`${l.id}\`): use my file${files.length > 1 ? 's' : ''}: ${files.map((f) => `\`${opts.starter ? `my-files/${l.id}/` : ''}${f}\``).join(', ') || '(I’ll attach it)'}.`)
  }
  const skip = LAYERS.filter((l) => r.layers[l.id].choice === 'skip')
  if (skip.length) L.push(`- Leave out: ${skip.map((l) => `${l.label.toLowerCase()} (\`${l.id}\`)`).join(', ')}.`)
  L.push(
    '',
    r.missing === 'estimate'
      ? 'If something can’t be found, estimate it, say how, and flag it as estimated.'
      : 'If something can’t be found, stop and ask me. Don’t estimate it.',
    '',
    '## Design storms',
    `- ${r.storm.hours}-hour, SCS ${r.storm.pattern} pattern`,
  )
  for (const y of r.storm.years) {
    const d = r.storm.depths[String(y)]
    L.push(`- ${y}-year: ${d ? depthLabel(d, r.units) : 'look up the depth in NOAA Atlas 14'}`)
  }
  if (r.storm.source?.kind === 'noaa') L.push(`- Depths are NOAA Atlas 14 at ${r.storm.source.lat.toFixed(4)}, ${r.storm.source.lon.toFixed(4)}.`)
  else if (r.storm.source?.kind === 'typed') L.push('- I typed at least one of these depths in myself.')
  if (r.comments.trim()) L.push('', '## Anything else', r.comments.trim())
  return L.join('\n') + '\n'
}
