/**
 * The Gwinnett example's ready-made tour: scenarios, saved graphs and profiles,
 * the opening view, and the county's own PRV and facility points as layers.
 * They open with the example the first time, as a share link's extras would
 * (frontend/src/epanet/examples/Gwinnett.showcase.json).
 *
 * Run from frontend/ after build_gwinnett_epanet_example.py, pointing at the
 * layers file it wrote (its fourth argument):
 *   GW_LAYERS=/tmp/gwout/layers.json npx vite-node ../scripts/build_gwinnett_showcase.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEpanet } from '../frontend/src/epanet/inp'
import { setOption } from '../frontend/src/epanet/edit'
import { patchOf } from '../frontend/src/epanet/scenarioTree'
import type { ShareExtras } from '../frontend/src/epanet/share'

const dir = join(process.cwd(), 'src/epanet/examples')
const base = readFileSync(join(dir, 'Gwinnett.inp'), 'utf8')
const gis = JSON.parse(readFileSync(process.env.GW_LAYERS ?? '/tmp/gwout/layers.json', 'utf8')) as Record<'prvs' | 'facilities', GeoJSON.FeatureCollection>
const m = parseEpanet(base)
const eol = base.includes('\r\n') ? '\r\n' : '\n'
const lines = (t: string) => t.split(/\r?\n/)
const join_ = (l: string[]) => l.join(eol)
const ok = (r: { text: string } | { error: string }) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}

function sections(l: string[]): string[] {
  let s = ''
  return l.map((x) => {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(x)
    if (h) s = h[1].toUpperCase()
    return s
  })
}
function filterSection(t: string, sec: string, keep: (line: string) => boolean): string {
  const l = lines(t)
  const s = sections(l)
  return join_(l.filter((x, i) => s[i] !== sec || /^\s*\[/.test(x) || keep(x)))
}
function addTo(t: string, sec: string, line: string): string {
  const l = lines(t)
  const s = sections(l)
  let at = s.lastIndexOf(sec) + 1
  while (at > 0 && !l[at - 1].trim()) at--
  l.splice(at, 0, line)
  return join_(l)
}
function mapSection(t: string, sec: string, f: (line: string) => string): string {
  const l = lines(t)
  const s = sections(l)
  return join_(l.map((x, i) => (s[i] === sec && x.trim() && !/^\s*[[;]/.test(x) ? f(x) : x)))
}
const shut = (t: string, ids: string[]) => mapSection(t, 'PIPES', (x) => (ids.includes(x.trim().split(/\s+/)[0]) ? x.replace(/\bOpen\b/, 'Closed') : x))
const firstLine = new Map<string, string>()
for (const x of lines(base)) {
  const k = x.trim().split(/\s+/)[0]
  if (k && !firstLine.has(k)) firstLine.set(k, x)
}
const lineOf = (id: string) => firstLine.get(id) ?? ''
const comment = (id: string) => lineOf(id).split(';').slice(1).join(';')
const sources = ['LANIER_CW', 'SHOAL_CREEK_CW']

/** Does every junction still reach a plant with pipe `cut` shut? */
function looped(cut: string): boolean {
  const adj = new Map<string, string[]>()
  for (const l of m.links.values()) {
    if (l.id === cut || String(l.attrs['Initial status'] ?? '').toUpperCase() === 'CLOSED') continue
    for (const [x, y] of [[l.from, l.to], [l.to, l.from]]) adj.set(x, [...(adj.get(x) ?? []), y])
  }
  const seen = new Set(sources)
  const todo = [...sources]
  while (todo.length) for (const n of adj.get(todo.pop()!) ?? []) if (!seen.has(n)) (seen.add(n), todo.push(n))
  return [...m.nodes.values()].every((n) => n.kind !== 'junction' || seen.has(n.id))
}
const nearest = (lon: number, lat: number, keep: (id: string) => boolean = () => true) => {
  let best = ''
  let bd = Infinity
  const k = Math.cos((lat * Math.PI) / 180)
  for (const [id, c] of m.coords) {
    const n = m.nodes.get(id)
    if (n?.kind !== 'junction' || !keep(id)) continue
    const d = ((c[0] - lon) * k) ** 2 + (c[1] - lat) ** 2
    if (d < bd) (bd = d), (best = id)
  }
  return best
}

// Landmarks: Collins Hill High School (county school point), the 78 inch Lanier main nearest the plant that the 60 inch can feed round.
const school = nearest(-84.02061, 34.01652, (id) => /^main zone/.test(comment(id)))
const big = [...m.links.values()].filter((l) => l.kind === 'pipe' && Number(l.attrs.Diameter) === 78)
const plantXY = m.coords.get('LANIER_CW')!
const dist = (id: string) => {
  const c = m.coords.get(m.links.get(id)!.from)!
  return (c[0] - plantXY[0]) ** 2 + (c[1] - plantXY[1]) ** 2
}
const trunk = big
  .map((l) => l.id)
  .sort((a, b) => dist(a) - dist(b))
  .find((id) => Number(m.links.get(id)!.attrs.Length) > 1000 && looped(id))!
if (!school || !trunk) throw new Error(`landmarks not found: ${school} ${trunk}`)

// 1. Hot summer day: 1.25 times the average day, about 100 MGD.
const summer = ok(setOption(base, 'OPTIONS', 'Demand Multiplier', '1.25'))

// 2. Fire at Collins Hill High School: 3,500 gpm (7.80 cfs) for four hours from 2 pm on day 2.
const fire = Array.from({ length: 72 }, (_, h) => (h >= 38 && h < 42 ? '1' : '0'))
let fireT = base
for (let i = 0; i < 72; i += 12) fireT = addTo(fireT, 'PATTERNS', `${'FIRE'.padEnd(16)} ${fire.slice(i, i + 12).join('  ')}`)
fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} 7.80        FIRE        ;Fire flow, 3,500 gpm`)
{
  const t = lineOf(school).trim().split(/\s+/)
  if (Number(t[2]) > 0 && !/mixed use/.test(lineOf(school))) fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} ${t[2].padEnd(11)} ${t[3]}`)
}

// 3. Shoal Creek plant down for 12 hours (6 am to 6 pm on day 2): Lanier and the tanks carry the county.
let outage = filterSection(base, 'CONTROLS', (x) => !/\bSHOAL_CREEK_HSP\d\b/.test(x))
for (const c of [
  ';Shoal Creek plant off from 6 am to 6 pm on day 2',
  'LINK SHOAL_CREEK_HSP1 CLOSED AT TIME 30',
  'LINK SHOAL_CREEK_HSP1 OPEN AT TIME 42',
  'LINK SHOAL_CREEK_HSP2 OPEN AT TIME 42',
  'LINK SHOAL_CREEK_HSP2 CLOSED AT TIME 54',
])
  outage = addTo(outage, 'CONTROLS', c)

// 4. Lanier Mountain tanks out of service: the plants follow the Rock Quarry tank instead.
let tanksOut = shut(base, ['LANIER_MTN_TANK1_PIPE', 'LANIER_MTN_TANK2_PIPE', 'LANIER_MTN_TANK3_PIPE'])
const rq = m.nodes.get('ROCK_QUARRY_TANK')!
const rqTop = Number(rq.attrs['Maximum level'])
const lmTop = Number(m.nodes.get('LANIER_MTN_TANK1')!.attrs['Maximum level'])
tanksOut = mapSection(tanksOut, 'CONTROLS', (x) => {
  const r = /^(LINK\s+\S+\s+\S+\s+IF NODE )LANIER_MTN_TANK1( (?:BELOW|ABOVE) )([\d.]+)/.exec(x)
  if (!r) return x
  const drop = lmTop - Number(r[3])
  return `${r[1]}ROCK_QUARRY_TANK${r[2]}${Math.max(4, rqTop - drop * 0.6).toFixed(1)}`
})

// 5. Break on the 78 inch Lanier main: that length shut for the repair.
const breakT = shut(base, [trunk])

// 6. Grayson pump station off for a day: the east side runs on the main zone alone.
const grayson = filterSection(base, 'CONTROLS', (x) => !/\bGRAYSON_P1\b/.test(x) || /CLOSED/.test(x))

const scen: [string, string, string][] = [
  ['Average day', base, 'The county system as best public data can make it, on an average 80 MGD day.'],
  ['Hot summer day (1.25x)', summer, 'Demand multiplier 1.25, about 100 MGD. The mains to the middle of the county work hard: pressure around Lawrenceville sags by the evening peak and the highest streets drop toward 10 psi, which is where a master plan would look for a bigger main.'],
  ['Fire at Collins Hill High School', fireT, `3,500 gpm (7.8 cfs) at ${school} from 2 pm to 6 pm on day 2.`],
  ['Shoal Creek plant down for 12 hours', outage, 'Shoal Creek is off from 6 am to 6 pm on day 2. Lanier and the floating tanks carry the county, then Shoal Creek runs two pumps to catch up.'],
  ['Lanier Mountain tanks out of service', tanksOut, 'All three 5 MG tanks on Lanier Mountain valved off. The plants follow the Rock Quarry tank, and the south end loses its nearest storage.'],
  ['Break on the 78 inch Lanier main', breakT, `Pipe ${trunk} on the 78 inch main from the Lanier plant shut for the repair: water goes round through the 60 and 54 inch mains.`],
  ['Grayson pump station off', grayson, 'The Grayson tanks fill at night as usual but never pump back, so the east side relies on the main zone through the day.'],
]

const byElev = (zone: RegExp, dir: 1 | -1) =>
  [...m.nodes.values()].filter((n) => n.kind === 'junction' && zone.test(comment(n.id))).sort((a, b) => dir * (Number(a.attrs.Elevation) - Number(b.attrs.Elevation)))
const lowJ = byElev(/^low zone/, 1)[0].id
const highMain = byElev(/^main zone/, -1)[5].id
const hillHigh = byElev(/high zone/, -1)[0].id

const bounds = (fc: GeoJSON.FeatureCollection) => {
  const xs: number[] = []
  const ys: number[] = []
  const walk = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') (xs.push(c[0] as number), ys.push(c[1] as number))
    else if (Array.isArray(c)) c.forEach(walk)
  }
  for (const f of fc.features) walk((f.geometry as { coordinates: unknown }).coordinates)
  return { west: Math.min(...xs), south: Math.min(...ys), east: Math.max(...xs), north: Math.max(...ys) }
}
const layer = (id: string, name: string, fc: GeoJSON.FeatureCollection, z: number, style: Record<string, unknown>, visible: boolean) => ({
  id, name, type: 'vector', crs: 'EPSG:4326', visible, opacity: 1, z_order: z, data: fc,
  feature_count: fc.features.length,
  geometry_types: [...new Set(fc.features.map((f) => f.geometry.type))],
  fields: Object.keys(fc.features[0]?.properties ?? {}),
  bounds: bounds(fc), style,
})

const xy = [...m.coords.values()]
const mid = (k: 0 | 1) => Number(((Math.min(...xy.map((c) => c[k])) + Math.max(...xy.map((c) => c[k]))) / 2).toFixed(5))
const x: ShareExtras = {
  // 7 am on day 2, the morning peak; the whole county in view
  view: { t: 'map', p: 31, n: 'pressure', l: 'flow', pf: 'LANIER_CW', pt: 'LANIER_MTN_TANK1', b: 'light', c: [mid(0), mid(1)], z: 9.6 },
  scenarios: {
    active: 0,
    items: scen.map(([name, text, notes], i) => ({ name, notes, ...(i ? { parent: 0 } : {}), patch: patchOf(base, text) })),
  },
  kv: {
    graphs: [
      { id: 'g-tanks', name: 'Floating tank levels', series: ['BOGAN_RD_TANK', 'ROCK_QUARRY_TANK', 'LANIER_MTN_TANK1', 'KNOBHILL_TANK'].map((id) => ({ kind: 'node', id, v: 'level' })) },
      { id: 'g-plants', name: 'Plant high-service pumps', series: ['LANIER_HSP1', 'LANIER_HSP3', 'LANIER_HSP4', 'SHOAL_CREEK_HSP1', 'SHOAL_CREEK_HSP2'].map((id) => ({ kind: 'link', id, v: 'flow' })) },
      { id: 'g-ground', name: 'Ground storage: fill at night, pump back by day', series: ['GRAYSON_TANK', 'ROCKBRIDGE_TANK', 'NORCROSS_TANK'].map((id) => ({ kind: 'node', id, v: 'level' })) },
      { id: 'g-press', name: 'Low valley, main-zone hilltop, high zone', series: [lowJ, highMain, hillHigh].map((id) => ({ kind: 'node', id, v: 'pressure' })) },
      { id: 'g-cl', name: 'Chlorine, plant to the far end', series: ['LANIER_DISCH', school, 'NORCROSS_DISCH', lowJ].map((id) => ({ kind: 'node', id, v: 'quality' })) },
    ],
    profiles: [
      { name: 'Lanier plant to the Lanier Mountain tanks', from: 'LANIER_CW', to: 'LANIER_MTN_TANK1', via: [] },
      { name: 'Shoal Creek plant to the Norcross tank', from: 'SHOAL_CREEK_CW', to: 'NORCROSS_TANK', via: [] },
    ],
  },
  layers: {
    layers: [
      layer('gw-facilities', 'Plants, tanks and intakes (Gwinnett County)', gis.facilities, 1, { color: '#0e7490', point_radius: 5, label_field: 'name' }, true),
      layer('gw-prvs', 'Pressure reducing valves on the county map', gis.prvs, 2, { color: '#dc2626', point_radius: 3, label_field: 'valve' }, false),
    ],
  },
}
const json = JSON.stringify(x)
writeFileSync(join(dir, 'Gwinnett.showcase.json'), json + '\n')
console.log(`${scen.length} scenarios, ${json.length} bytes; school ${school}, trunk ${trunk}; ${lowJ} ${highMain} ${hillHigh}`)
