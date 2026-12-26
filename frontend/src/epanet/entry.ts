/**
 * The only EPANET module the rest of Saturday-SWMM may import (isolation.test.ts
 * enforces it). It is tiny and imports nothing, so the SWMM app never pulls the
 * EPANET viewer into its own bundles: the page itself loads on first visit.
 */
export const EPANET_PATH = '/epanet'

/** The game screens an address can open: the "Kylie Saves Downingtown" alien game (level 1), the level map, and levels 2 to 8. */
export const MISSIONS = ['alien', 'water', 'towers', 'pumps', 'pipes', 'loops', 'fire', 'leaks', 'fresh'] as const
export type MissionName = (typeof MISSIONS)[number]
/** The game an address asks for (#/epanet?mission=alien), or null for the viewer. */
export function missionIn(search: string): MissionName | null {
  const m = new URLSearchParams(search).get('mission')
  return MISSIONS.find((x) => x === m) ?? null
}

/** Sections only EPANET files have; a file with any SWMM-only section is SWMM. */
export function looksLikeEpanet(text: string): boolean {
  const s = new Set([...text.matchAll(/^[ \t]*\[([A-Za-z_]+)\]/gm)].map((m) => m[1].toUpperCase()))
  const ep = ['PIPES', 'RESERVOIRS', 'TANKS', 'VALVES', 'DEMANDS', 'EMITTERS', 'ENERGY', 'MIXING', 'REACTIONS'].some((k) => s.has(k))
  const swmm = ['CONDUITS', 'SUBCATCHMENTS', 'OUTFALLS', 'XSECTIONS', 'RAINGAGES', 'STORAGE', 'SUBAREAS'].some((k) => s.has(k))
  return ep && !swmm
}

/** EPANET files picked on a SWMM page, waiting for the EPANET page to take them. */
let pending: File[] | null = null
export function handOffToEpanet(files: File[]): void {
  pending = files
}
export function takeHandedOff(): File[] | null {
  const f = pending
  pending = null
  return f
}

/** Of these files, the ones that make an EPANET model (an EPANET .inp and any .out), or null. */
export async function epanetFilesIn(files: File[]): Promise<File[] | null> {
  const inps = files.filter((f) => /\.inp$/i.test(f.name))
  for (const f of inps) {
    if (looksLikeEpanet(await f.text())) return files.filter((g) => g === f || /\.out$/i.test(g.name))
  }
  return null
}

/** EPANET examples for the start page's EPANET tab (thumbnails in public/examples/thumbs). */
export type EpanetExampleCard = { key: string; thumb: string; title: string; place: string; size: string; about: string; tags: string[]; real: boolean }
export const EPANET_EXAMPLES: EpanetExampleCard[] = [
  {
    key: 'gwinnett', thumb: 'epanet-gwinnett', title: 'Gwinnett County water system', place: 'Gwinnett County, Georgia', size: 'About 3 MB', real: true,
    about: 'A whole county from its own public GIS: 2,000 miles of real mains with the county’s sizes, materials and years, the Lanier and Shoal Creek plants on Lake Lanier, nine tanks at seven real sites, and 80 MGD of demand from 291,000 meter locations. Zone grades, PRVs, pumps and controls are a best guess. Opens with 7 scenarios: a summer day, a school fire, a plant outage, a 78 inch main break and more.',
    tags: ['9,900 junctions', '2 plants, 9 tanks', '7 scenarios'],
  },
  {
    key: 'downingtown', thumb: 'epanet-downingtown', title: 'Downingtown water system', place: 'Downingtown, Chester County, Pennsylvania', size: 'Under 1 MB', real: true,
    about: 'As close to the real Downingtown Municipal Water Authority system as public data allows: its PA DEP service area, all 228 of its fire hydrants on the county map as junctions, parcels and addresses for demand scaled to the 1.6 MGD it reports, lidar ground, the plant on Water Plant Way and the Norwood Road and Boot Road tanks. Pipe sizes and pumps are a best guess. Opens with 8 scenarios: fire flow, a plant outage, tank painting, a main break, a thirsty alien and more.',
    tags: ['717 junctions', '228 real hydrants', '8 scenarios'],
  },
  {
    key: 'philly', thumb: 'epanet-philly', title: 'Philadelphia showcase', place: 'Manayunk and Roxborough, Philadelphia, Pennsylvania', size: 'Under 1 MB', real: true,
    about: 'Every tool in one model. Real city streets, lidar ground and 10,000 buildings from the Schuylkill up to Ridge Avenue, on an invented three-zone water system: river plant, variable-speed booster, standpipe, bowl tank, PRVs, an emergency interconnect, isolation valves, leaks and chlorine. Opens with 7 scenarios, graphs and profiles ready to explore.',
    tags: ['606 junctions', '3 pressure zones', '7 scenarios'],
  },
  {
    key: 'drexel', thumb: 'epanet-drexel', title: 'Drexel campus showcase', place: 'Drexel, Powelton Village and Mantua, Philadelphia, Pennsylvania', size: 'Under 1 MB', real: true,
    about: 'Every tool again, on a city campus. Real streets, lidar ground and 1,800 buildings from the towers by the Schuylkill through Powelton Village to Mantua, on an invented three-zone water system: river plant, variable-speed booster, standpipe, elevated tank, PRVs, a chiller plant behind a backflow preventer, an emergency interconnect, isolation valves, leaks and chlorine. Opens with 7 scenarios, graphs and profiles ready to explore.',
    tags: ['214 junctions', '3 pressure zones', '7 scenarios'],
  },
  {
    key: 'exton', thumb: 'epanet-exton', title: 'Exton water system', place: 'Exton, Pennsylvania, United States', size: 'Under 1 MB', real: true,
    about: 'Real streets, lidar ground and 1,042 buildings in Exton village, on an invented water system: an elevated tank, a supply pump, a hilltop booster and three PRVs for the low end of town. Chlorine decay over 3 days.',
    tags: ['289 junctions', 'Tank, pumps, PRVs', 'Chlorine'],
  },
  {
    key: 'net1', thumb: 'epanet-net1', title: 'Net1', place: 'EPANET tutorial network', size: 'Under 1 MB', real: false,
    about: 'The classic EPANET example: a looped grid fed by a pumped river source with one elevated tank, and chlorine decay over a day.',
    tags: ['9 junctions', 'Pump and tank', 'Chlorine'],
  },
  {
    key: 'net2', thumb: 'epanet-net2', title: 'Net2', place: 'EPANET tutorial network', size: 'Under 1 MB', real: false,
    about: 'A gravity-fed system with one tank and a 55-hour fluoride tracer study, used to show calibration against field samples.',
    tags: ['35 junctions', 'Tank', 'Fluoride tracer'],
  },
  {
    key: 'net3', thumb: 'epanet-net3', title: 'Net3', place: 'North Marin Water District, California', size: 'Under 1 MB', real: true,
    about: 'Two sources, a lake and a river, three tanks and two pumps. Trace how much of each house’s water comes from the lake over the day.',
    tags: ['92 junctions', '2 sources, 3 tanks', 'Source trace'],
  },
]

/** An example picked on the start page, waiting for the EPANET page to open it. */
let pendingExample: string | null = null
export function handOffEpanetExample(key: string): void {
  pendingExample = key
}
export function takeEpanetExample(): string | null {
  const k = pendingExample
  pendingExample = null
  return k
}
