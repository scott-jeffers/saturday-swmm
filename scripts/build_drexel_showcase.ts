/**
 * The Drexel showcase's ready-made tour: scenarios, saved graphs and
 * profiles, and the opening view. They open with the example the first time,
 * as a share link's extras would (frontend/src/epanet/examples/Drexel.showcase.json).
 * A sister to build_philly_showcase.ts.
 *
 * Run from frontend/ after build_drexel_epanet_example.py:
 *   npx vite-node ../scripts/build_drexel_showcase.ts
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEpanet } from '../frontend/src/epanet/inp'
import { setOption } from '../frontend/src/epanet/edit'
import { patchOf } from '../frontend/src/epanet/scenarioTree'
import type { ShareExtras } from '../frontend/src/epanet/share'

const dir = join(process.cwd(), 'src/epanet/examples')
const base = readFileSync(join(dir, 'Drexel.inp'), 'utf8')
const m = parseEpanet(base)
const eol = base.includes('\r\n') ? '\r\n' : '\n'
const lines = (t: string) => t.split(/\r?\n/)
const join_ = (l: string[]) => l.join(eol)
const ok = (r: { text: string } | { error: string }) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}

/** Section of each line. */
function sections(l: string[]): string[] {
  let s = ''
  return l.map((x) => {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(x)
    if (h) s = h[1].toUpperCase()
    return s
  })
}
/** Lines of `sec` for which `keep` is false are dropped. */
function filterSection(t: string, sec: string, keep: (line: string) => boolean): string {
  const l = lines(t)
  const s = sections(l)
  return join_(l.filter((x, i) => s[i] !== sec || /^\s*\[/.test(x) || keep(x)))
}
/** Put `line` at the end of `sec`. */
function addTo(t: string, sec: string, line: string): string {
  const l = lines(t)
  const s = sections(l)
  let at = s.lastIndexOf(sec) + 1
  while (at > 0 && !l[at - 1].trim()) at--
  l.splice(at, 0, line)
  return join_(l)
}
/** Map each data line of `sec` through `f`. */
function mapSection(t: string, sec: string, f: (line: string) => string): string {
  const l = lines(t)
  const s = sections(l)
  return join_(l.map((x, i) => (s[i] === sec && x.trim() && !/^\s*[[;]/.test(x) ? f(x) : x)))
}
const setStatus = (t: string, id: string, st: string) => addTo(filterSection(t, 'STATUS', (x) => x.trim().split(/\s+/)[0] !== id), 'STATUS', `${id.padEnd(16)} ${st}`)
const comment = (id: string) => lines(base).find((x) => x.trim().split(/\s+/)[0] === id)?.split(';').slice(1).join(';') ?? ''

const school = [...m.nodes.keys()].find((id) => /Main Building/.test(comment(id)))!
/** Does every junction still reach the river plant with pipe `cut` shut? */
function looped(cut: string): boolean {
  const adj = new Map<string, string[]>()
  for (const l of m.links.values()) {
    if (l.id === cut || l.id.startsWith('IC_') || String(l.attrs['Initial status'] ?? '').toUpperCase() === 'CLOSED') continue
    for (const [x, y] of [[l.from, l.to], [l.to, l.from]]) adj.set(x, [...(adj.get(x) ?? []), y])
  }
  const seen = new Set(['RIVER_PLANT'])
  const todo = ['RIVER_PLANT']
  while (todo.length) for (const n of adj.get(todo.pop()!) ?? []) if (!seen.has(n)) (seen.add(n), todo.push(n))
  return [...m.nodes.values()].every((n) => n.kind !== 'junction' || n.id.startsWith('IC_') || seen.has(n.id))
}
// the first trunk pipe above the booster that the streets can feed round
const trunk = [...m.links.keys()].filter((id) => /Mantua trunk main \d+ of/.test(comment(id))).find(looped)!
const oldCi = lines(base)
  .filter((x) => /^LINK\s+\S+\s+CI-1895/.test(x))
  .map((x) => x.trim().split(/\s+/)[1])
const oldSet = new Set(oldCi)
if (!school || !trunk || !oldCi.length) throw new Error('landmarks not found')

// 1. Booster station loses power: both boosters off and nothing turns them back on.
/** Drop whole rules by name from [RULES]. */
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
let boosterOut = filterSection(base, 'CONTROLS', (x) => !/\bBP1\b/.test(x))
boosterOut = removeRules(boosterOut, ['LAG_BOOSTER', 'LAG_BOOSTER_OFF'])
boosterOut = mapSection(boosterOut, 'PUMPS', (x) => x.replace(/\s+PATTERN\s+VFD\b/i, '')) // a speed pattern would restart it
boosterOut = setStatus(setStatus(boosterOut, 'BP1', 'Closed'), 'BP2', 'Closed')
boosterOut = ok(setOption(boosterOut, 'OPTIONS', 'Demand Model', 'PDA'))

// 2. Plant pump 1 out for repair: the standby pump's rule takes over.
let hspOut = filterSection(base, 'CONTROLS', (x) => !/\bHSP1\b/.test(x))
hspOut = setStatus(hspOut, 'HSP1', 'Closed')
hspOut = filterSection(hspOut, 'RULES', (x) => !/^AND PUMP HSP1 STATUS IS OPEN/.test(x.trim()))

// 3. Fire at Drexel's Main Building: 3.3 cfs for three hours from 2 pm on day 2.
const fire = Array.from({ length: 72 }, (_, h) => (h >= 38 && h < 41 ? '1' : '0'))
let fireT = base
for (let i = 0; i < 72; i += 12) fireT = addTo(fireT, 'PATTERNS', `${'FIRE'.padEnd(16)} ${fire.slice(i, i + 12).join('  ')}`)
fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} 3.3         FIRE        ;Fire flow`)
// a junction with demands in [DEMANDS] takes all of them from there
const schoolLine = lines(base).find((x) => x.trim().split(/\s+/)[0] === school && /zone/.test(x))
if (schoolLine && !/mixed use/.test(schoolLine)) {
  const t = schoolLine.trim().split(/\s+/)
  fireT = addTo(fireT, 'DEMANDS', `${school.padEnd(16)} ${t[2].padEnd(11)} ${t[3]}`)
}

// 4. Main break on the Mantua trunk: a looped trunk pipe above the booster is shut.
const breakT = mapSection(base, 'PIPES', (x) => (x.trim().split(/\s+/)[0] === trunk ? x.replace(/\bOpen\b/, 'Closed') : x))

// 5. 2050 growth: a quarter more water everywhere.
const growth = ok(setOption(base, 'OPTIONS', 'Demand Multiplier', '1.25'))

// 6. Replace Powelton Village's 1890s cast iron: new ductile iron, no leaks, a clean wall.
let renew = mapSection(base, 'PIPES', (x) => {
  const t = x.trim().split(/\s+/)
  if (!oldSet.has(t[0])) return x
  return x.replace(/^(\s*\S+\s+\S+\s+\S+\s+\S+\s+)(\d+)(\s+)80\b/, (_s, a, d, b) => `${a}${Math.max(8, Number(d))}${b}130`)
})
renew = filterSection(renew, 'LEAKAGE', () => false)
renew = filterSection(renew, 'REACTIONS', (x) => !/^\s*Wall\s/i.test(x) || !oldSet.has(x.trim().split(/\s+/)[1]))
renew = mapSection(renew, 'TAGS', (x) => x.replace(/\bCI-1895\b/, 'DI-2030'))

const scen: [string, string, string][] = [
  ['As built', base, 'The network as it runs on an ordinary 3-day stretch.'],
  ['Booster station loses power', boosterOut, 'Both Mantua boosters off. Watch the bowl tank drain, the interconnect rule open the city valve, and pressure-driven demand show who runs short.'],
  ['Plant pump 1 out for repair', hspOut, 'HSP1 locked out. The standby pump (a constant-power pump) starts on its rule when the standpipe runs low.'],
  ['Fire at Drexel Main Building', fireT, `3.3 cfs of fire flow at ${school} from 2 pm to 5 pm on day 2.`],
  ['Main break on the Mantua trunk', breakT, `Trunk pipe ${trunk} shut for the repair: Mantua is fed round through its 8 inch streets.`],
  ['2050 demand (+25%)', growth, 'Demand multiplier 1.25: can the plant, the booster and the tanks keep up?'],
  ['Replace the 1890s cast iron', renew, `${oldCi.length} Powelton Village pipes relined or replaced: C 80 to 130, 6 inch to 8 inch, no background leakage, slower chlorine loss at the wall.`],
]

const zoneOf = (id: string) => /;\s*(low|main|high) zone/.exec(lines(base).find((x) => x.trim().split(/\s+/)[0] === id) ?? '')?.[1]
const lowJ = [...m.nodes.values()].filter((n) => n.kind === 'junction' && zoneOf(n.id) === 'low').sort((a, b) => Number(a.attrs.Elevation) - Number(b.attrs.Elevation))[0].id
const mainJ = [...m.nodes.values()].filter((n) => n.kind === 'junction' && zoneOf(n.id) === 'main').sort((a, b) => Number(b.attrs.Elevation) - Number(a.attrs.Elevation))[3].id
const highJ = [...m.nodes.values()].filter((n) => n.kind === 'junction' && zoneOf(n.id) === 'high').sort((a, b) => Number(b.attrs.Elevation) - Number(a.attrs.Elevation))[0].id

const xy = [...m.coords.values()]
const mid = (k: 0 | 1) => Number(((Math.min(...xy.map((c) => c[k])) + Math.max(...xy.map((c) => c[k]))) / 2).toFixed(5))
const x: ShareExtras = {
  // 7 am on day 2, the morning peak; the whole network in view
  view: { t: 'map', p: 31, n: 'pressure', l: 'flow', pf: 'RIVER_PLANT', pt: 'MANTUA_TANK', b: 'light', c: [mid(0), mid(1)], z: 14.4 },
  scenarios: {
    active: 0,
    items: scen.map(([name, text, notes], i) => ({ name, notes, ...(i ? { parent: 0 } : {}), patch: patchOf(base, text) })),
  },
  kv: {
    graphs: [
      { id: 'g-tanks', name: 'Tank levels', series: [{ kind: 'node', id: 'STANDPIPE', v: 'level' }, { kind: 'node', id: 'MANTUA_TANK', v: 'level' }] },
      { id: 'g-pumps', name: 'Pumps on and off', series: ['HSP1', 'HSP2', 'HSP3', 'BP1', 'BP2'].map((id) => ({ kind: 'link', id, v: 'flow' })) },
      { id: 'g-zones', name: 'One street in each zone', series: [lowJ, mainJ, highJ].map((id) => ({ kind: 'node', id, v: 'pressure' })) },
      { id: 'g-cl', name: 'Chlorine, plant to Mantua', series: ['PLANT_METER', 'BS_DISCH', school, highJ].map((id) => ({ kind: 'node', id, v: 'quality' })) },
    ],
    profiles: [
      { name: 'River plant up to the Mantua tank', from: 'RIVER_PLANT', to: 'MANTUA_TANK', via: [] },
      { name: 'Down to the campus through PRV1', from: 'STANDPIPE', to: lowJ, via: ['PRV1_IN'] },
    ],
  },
}
const json = JSON.stringify(x)
writeFileSync(join(dir, 'Drexel.showcase.json'), json + '\n')
console.log(`${scen.length} scenarios, ${json.length} bytes; school ${school}, trunk ${trunk}, ${oldCi.length} old pipes; zones ${lowJ} ${mainJ} ${highJ}`)
