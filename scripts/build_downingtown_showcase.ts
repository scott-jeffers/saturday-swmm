/**
 * The Downingtown example's ready-made tour: scenarios, saved graphs and
 * profiles, the opening view, and the real hydrant and service-area layers.
 * They open with the example the first time, as a share link's extras would
 * (frontend/src/epanet/examples/Downingtown.showcase.json).
 *
 * Run from frontend/ after build_downingtown_epanet_example.py, pointing at the
 * layers file it wrote (its fourth argument):
 *   DT_LAYERS=/tmp/dt/layers.json npx vite-node ../scripts/build_downingtown_showcase.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEpanet } from '../frontend/src/epanet/inp'
import { setOption } from '../frontend/src/epanet/edit'
import { patchOf } from '../frontend/src/epanet/scenarioTree'
import { GOOD_PSI, HOURS, SCENES, START_HOUR, thirst } from '../frontend/src/epanet/mission/alien'
import type { ShareExtras } from '../frontend/src/epanet/share'

const dir = join(process.cwd(), 'src/epanet/examples')
const base = readFileSync(join(dir, 'Downingtown.inp'), 'utf8')
const gis = JSON.parse(readFileSync(process.env.DT_LAYERS ?? '/tmp/dt/layers.json', 'utf8')) as Record<'hydrants' | 'service_area', GeoJSON.FeatureCollection>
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
function removeRules(t: string, names: string[]): string {
  const l = lines(t)
  const s = sections(l)
  let drop = false
  return join_(
    l.filter((x, i) => {
      if (s[i] !== 'RULES' || /^\s*\[/.test(x)) return true
      const r = /^\s*RULE\s+(\S+)/i.exec(x)
      if (r) drop = names.includes(r[1])
      return !drop
    }),
  )
}
const setStatus = (t: string, id: string, st: string) => addTo(filterSection(t, 'STATUS', (x) => x.trim().split(/\s+/)[0] !== id), 'STATUS', `${id.padEnd(16)} ${st}`)
const lineOf = (id: string) => lines(base).find((x) => x.trim().split(/\s+/)[0] === id) ?? ''
const comment = (id: string) => lineOf(id).split(';').slice(1).join(';')

/** Does every junction still reach the plant with pipe `cut` shut? */
function looped(cut: string): boolean {
  const adj = new Map<string, string[]>()
  for (const l of m.links.values()) {
    if (l.id === cut || l.id.startsWith('AQUA') || String(l.attrs['Initial status'] ?? '').toUpperCase() === 'CLOSED') continue
    for (const [x, y] of [[l.from, l.to], [l.to, l.from]]) adj.set(x, [...(adj.get(x) ?? []), y])
  }
  const seen = new Set(['CLEARWELL'])
  const todo = ['CLEARWELL']
  while (todo.length) for (const n of adj.get(todo.pop()!) ?? []) if (!seen.has(n)) (seen.add(n), todo.push(n))
  return [...m.nodes.values()].every((n) => n.kind !== 'junction' || n.id.startsWith('AQUA') || seen.has(n.id))
}

// Landmarks: the hydrant (or street junction) that serves the high school, the trunk main nearest the plant that can be fed round.
const school = [...m.nodes.keys()].find((id) => /Downingtown High School West/.test(comment(id)))!
const trunkPipes = [...m.links.keys()].filter((id) => /Norwood transmission main/.test(comment(id)))
const trunk = trunkPipes.find(looped)!
const oldCi = lines(base)
  .filter((x) => /^LINK\s+\S+\s+CI-1[89]/.test(x) && Number(/CI-(\d+)/.exec(x)![1]) < 1950)
  .map((x) => x.trim().split(/\s+/)[1])
const oldSet = new Set(oldCi)
if (!school || !trunk || !oldCi.length) throw new Error(`landmarks not found: ${school} ${trunk} ${oldCi.length}`)

// 1. Hot summer day: lawns and pools, 1.5 times the average day.
const summer = ok(setOption(base, 'OPTIONS', 'Demand Multiplier', '1.5'))

// 2. Fire at Downingtown High School West: 1,500 gpm (3.34 cfs) for three hours from 2 pm on day 2.
const fire = Array.from({ length: 72 }, (_, h) => (h >= 38 && h < 41 ? '1' : '0'))
let fireT = base
for (let i = 0; i < 72; i += 12) fireT = addTo(fireT, 'PATTERNS', `${'FIRE'.padEnd(16)} ${fire.slice(i, i + 12).join('  ')}`)
fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} 3.34        FIRE        ;Fire flow, 1,500 gpm`)
const schoolLine = lineOf(school)
if (!/mixed use/.test(schoolLine)) {
  const t = schoolLine.trim().split(/\s+/)
  if (Number(t[2]) > 0) fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} ${t[2].padEnd(11)} ${t[3]}`)
}

// 3. Plant down for 12 hours (power failure from 6 am on day 2): the tanks carry the town, then Aqua's valve opens.
let outage = filterSection(base, 'CONTROLS', (x) => !/\bHSP\d\b/.test(x))
outage = removeRules(outage, ['STANDBY_PUMP'])
outage = setStatus(outage, 'HSP1', 'Closed')
for (const c of [
  ';Plant power fails at 6 am on day 2 and comes back at 6 pm',
  'LINK HSP1 OPEN AT TIME 0',
  'LINK HSP1 CLOSED AT TIME 30',
  'LINK HSP1 OPEN AT TIME 42',
  'LINK HSP2 OPEN AT TIME 42',
  'LINK HSP2 CLOSED AT TIME 60',
])
  outage = addTo(outage, 'CONTROLS', c)
outage = ok(setOption(outage, 'OPTIONS', 'Demand Model', 'PDA'))

// 4. Norwood Road tank drained for painting: Boot Road carries the zone alone.
let paint = mapSection(base, 'PIPES', (x) => (x.trim().split(/\s+/)[0] === 'NORWOOD_TANK_RISER' ? x.replace(/\bOpen\b/, 'Closed') : x))
paint = filterSection(paint, 'CONTROLS', (x) => !/\bHSP\d\b/.test(x))
paint = removeRules(paint, ['STANDBY_PUMP', 'AQUA_INTERCONNECT'])
const bootG = Number(m.nodes.get('BOOT_RD_TANK')!.attrs.Elevation)
const lv = (grade: number) => (grade - bootG).toFixed(1)
for (const c of [
  ';Plant pumps follow the Boot Road tank while Norwood is out',
  `LINK HSP1 OPEN IF NODE BOOT_RD_TANK BELOW ${lv(470)}`,
  `LINK HSP1 CLOSED IF NODE BOOT_RD_TANK ABOVE ${lv(477)}`,
  `LINK HSP2 OPEN IF NODE BOOT_RD_TANK BELOW ${lv(466)}`,
  `LINK HSP2 CLOSED IF NODE BOOT_RD_TANK ABOVE ${lv(474)}`,
])
  paint = addTo(paint, 'CONTROLS', c)

// 5. Break on the 16 inch main from the plant: shut for the repair, the town is fed round through the streets.
const breakT = mapSection(base, 'PIPES', (x) => (x.trim().split(/\s+/)[0] === trunk ? x.replace(/\bOpen\b/, 'Closed') : x))

// 6. Finish the cast iron replacement program: every pre-1950 main relined or replaced.
let renew = mapSection(base, 'PIPES', (x) => {
  const t = x.trim().split(/\s+/)
  if (!oldSet.has(t[0])) return x
  return x.replace(/^(\s*\S+\s+\S+\s+\S+\s+\S+\s+)(\d+)(\s+)(\d+)\b/, (_s, a, d, b) => `${a}${Math.max(8, Number(d))}${b}130`)
})
renew = filterSection(renew, 'REACTIONS', (x) => !/^\s*Wall\s/i.test(x) || !oldSet.has(x.trim().split(/\s+/)[1]))
renew = mapSection(renew, 'TAGS', (x) => (oldSet.has(x.trim().split(/\s+/)[1]) ? x.replace(/\bCI-\d+\b/, 'DI-2030') : x))

// 7. The alien from the "Kylie Saves Downingtown" game (epanet/mission/alien.ts), over the whole model day: it lands at Kerr Park at 8 am on day 2 and leaves at 10 pm.
const ufo = { ...SCENES[0], hydrant: SCENES[0].ufos[0][0] }
let alien = ok(setOption(base, 'OPTIONS', 'Demand Model', 'PDA'))
alien = ok(setOption(alien, 'OPTIONS', 'Required Pressure', String(GOOD_PSI)))
const pull = Array.from({ length: 72 }, (_, h) => (h >= START_HOUR && h < START_HOUR + HOURS ? thirst(ufo, h - START_HOUR).toFixed(3) : '0'))
for (let i = 0; i < 72; i += 12) alien = addTo(alien, 'PATTERNS', `${'UFO'.padEnd(16)} ${pull.slice(i, i + 12).join('  ')}`)
alien = addTo(alien, 'DEMANDS', `${ufo.hydrant.padEnd(16)} ${ufo.peak}          UFO         ;The alien`)

const scen: [string, string, string][] = [
  ['Average day', base, 'The system as best public data can make it, on an average 1.6 MGD day.'],
  ['Hot summer day (1.5x)', summer, 'Demand multiplier 1.5, about 2.4 MGD: right at the plant’s 2.5 MGD. Watch both plant pumps run and the tanks draw down.'],
  ['Fire at Downingtown High School West', fireT, `1,500 gpm (3.34 cfs) at ${school} from 2 pm to 5 pm on day 2.`],
  ['Plant down for 12 hours', outage, 'Power fails at the plant from 6 am to 6 pm on day 2. The Norwood Road and Boot Road standpipes carry the town through it (they drop about 14 ft); the Aqua interconnect would open only if Norwood fell to grade 446 ft. Pressure-driven demand shows who runs short.'],
  ['Norwood Road tank out for painting', paint, 'The Norwood Road standpipe is drained and valved off. The plant pumps follow the Boot Road tank instead, and the streets up by Norwood Road lose pressure at the evening peak.'],
  ['Break on the 16 inch main from the plant', breakT, `Pipe ${trunk} on the main from the plant to Norwood Road shut for the repair: the town is fed round through the street mains.`],
  ['Finish replacing the old cast iron', renew, `${oldCi.length} borough mains laid before 1950 relined or replaced: C 80-90 to 130, 6 inch to 8 inch, slower chlorine loss at the wall.`],
  ['Thirsty alien at a hydrant', alien, `Just for fun: a UFO parks over the ${ufo.place} hydrant (${ufo.hydrant}) from 8 am to 10 pm on day 2 and pulls up to ${ufo.peak} cfs, more than three times a real fire flow. Both towers run dry. Try shutting the pipes on each side of the hydrant to trap it.`],
]

const byElev = (zone: RegExp, dir: 1 | -1) =>
  [...m.nodes.values()].filter((n) => n.kind === 'junction' && zone.test(comment(n.id))).sort((a, b) => dir * (Number(a.attrs.Elevation) - Number(b.attrs.Elevation)))
const lowJ = byElev(/^main zone/, 1)[0].id
const highMain = byElev(/^main zone/, -1)[2].id
const boosterTop = byElev(/booster zone/, -1)[0].id
const boosters = [...m.links.values()].filter((l) => l.kind === 'pump' && /_PUMP$/.test(l.id)).map((l) => l.id)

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
  // 7 am on day 2, the morning peak; the whole service area in view
  view: { t: 'map', p: 31, n: 'pressure', l: 'flow', pf: 'CLEARWELL', pt: 'NORWOOD_TANK', b: 'light', c: [mid(0), mid(1)], z: 13.6 },
  scenarios: {
    active: 0,
    items: scen.map(([name, text, notes], i) => ({ name, notes, ...(i ? { parent: 0 } : {}), patch: patchOf(base, text) })),
  },
  kv: {
    graphs: [
      { id: 'g-tanks', name: 'Tank levels', series: [{ kind: 'node', id: 'NORWOOD_TANK', v: 'level' }, { kind: 'node', id: 'BOOT_RD_TANK', v: 'level' }] },
      { id: 'g-plant', name: 'Plant pumps', series: ['HSP1', 'HSP2', 'HSP3'].map((id) => ({ kind: 'link', id, v: 'flow' })) },
      { id: 'g-press', name: 'Low, high and hilltop streets', series: [lowJ, highMain, boosterTop].map((id) => ({ kind: 'node', id, v: 'pressure' })) },
      { id: 'g-boost', name: 'Hilltop boosters', series: boosters.map((id) => ({ kind: 'link', id, v: 'flow' })) },
      { id: 'g-cl', name: 'Chlorine, plant to the far end', series: ['PLANT_DISCH', school, lowJ, boosterTop].map((id) => ({ kind: 'node', id, v: 'quality' })) },
    ],
    profiles: [
      { name: 'Plant up to the Norwood Road tank', from: 'CLEARWELL', to: 'NORWOOD_TANK', via: [] },
      { name: 'Plant across town to the Boot Road tank', from: 'CLEARWELL', to: 'BOOT_RD_TANK', via: [] },
    ],
  },
  layers: {
    layers: [
      layer('dt-service-area', 'DMWA service area (PA DEP)', gis.service_area, 1, { color: '#0e7490', fill_opacity: 0.04, line_width: 2 }, true),
      layer('dt-hydrants', 'DMWA fire hydrants (Chester County)', gis.hydrants, 2, { color: '#dc2626', point_radius: 3, label_field: 'hydrant' }, false),
    ],
  },
}
const json = JSON.stringify(x)
writeFileSync(join(dir, 'Downingtown.showcase.json'), json + '\n')
console.log(`${scen.length} scenarios, ${json.length} bytes; school ${school}, trunk ${trunk}, ${oldCi.length} old pipes; ${lowJ} ${highMain} ${boosterTop}; boosters ${boosters}`)
