/**
 * EPANET .inp reading for the EPANET viewer: the network, its coordinates and
 * the options the viewer shows. Self-contained: it shares nothing with the
 * SWMM parser (viewer/inp.ts), so a change to either can't break the other.
 */

export type NodeKind = 'junction' | 'reservoir' | 'tank'
export type LinkKind = 'pipe' | 'pump' | 'valve'
export type XY = [number, number]

export type EpNode = { id: string; kind: NodeKind; attrs: Record<string, string | number> }
export type EpLink = { id: string; kind: LinkKind; from: string; to: string; attrs: Record<string, string | number> }

export type EpModel = {
  title: string
  nodes: Map<string, EpNode>
  links: Map<string, EpLink>
  coords: Map<string, XY>
  vertices: Map<string, XY[]>
  options: Record<string, string>
  times: Record<string, string>
  /** Sections found, in file order, with how many data lines each has. */
  sections: { name: string; lines: number }[]
  /** Data lines (tokens joined by one space) of the sections that aren't elements, so scenarios can say what changed there. */
  other?: Record<string, string[]>
}

/** Sections kept in `EpModel.other`. */
export const OTHER_SECTIONS = ['STATUS', 'CONTROLS', 'RULES', 'DEMANDS', 'PATTERNS', 'CURVES', 'ENERGY', 'EMITTERS', 'LEAKAGE', 'SOURCES', 'REACTIONS', 'MIXING', 'QUALITY']

/** Tokens of a data line: whitespace split, quotes stripped, `;` comment dropped. */
export function tokens(line: string): string[] {
  const out: string[] = []
  const re = /"([^"]*)"|([^\s;"]+)|(;)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) {
    if (m[3]) break
    out.push(m[1] ?? m[2])
  }
  return out
}

const num = (s: string | undefined): number | string => {
  if (s === undefined) return ''
  const n = Number(s)
  return Number.isFinite(n) ? n : s
}

/** True for an EPANET model, false for SWMM (or anything else). */
export { looksLikeEpanet as isEpanetText } from './entry'

const TWO_WORD = new Set([
  'SPECIFIC GRAVITY', 'DEMAND MULTIPLIER', 'EMITTER EXPONENT', 'DEMAND MODEL', 'MINIMUM PRESSURE', 'REQUIRED PRESSURE',
  'PRESSURE EXPONENT', 'BACKFLOW ALLOWED', 'EMITTER BACKFLOW', 'HYDRAULIC TIMESTEP', 'QUALITY TIMESTEP', 'PATTERN TIMESTEP',
  'PATTERN START', 'REPORT TIMESTEP', 'REPORT START', 'START CLOCKTIME', 'RULE TIMESTEP',
])

export function parseEpanet(text: string): EpModel {
  const m: EpModel = { title: '', nodes: new Map(), links: new Map(), coords: new Map(), vertices: new Map(), options: {}, times: {}, sections: [] }
  const title: string[] = []
  let sec = ''
  const sectionLines = new Map<string, number>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const head = /^\[([A-Za-z_]+)\]/.exec(line)
    if (head) {
      sec = head[1].toUpperCase()
      if (!sectionLines.has(sec)) sectionLines.set(sec, 0)
      continue
    }
    if (sec === 'TITLE') {
      if (line && !line.startsWith(';')) title.push(line)
      continue
    }
    const t = tokens(line)
    if (!t.length) continue
    sectionLines.set(sec, (sectionLines.get(sec) ?? 0) + 1)
    if (OTHER_SECTIONS.includes(sec)) ((m.other ??= {})[sec] ??= []).push(t.join(' '))
    switch (sec) {
      case 'JUNCTIONS':
        m.nodes.set(t[0], { id: t[0], kind: 'junction', attrs: { Elevation: num(t[1] ?? '0'), 'Base demand': num(t[2] ?? '0'), 'Demand pattern': t[3] ?? '' } })
        break
      case 'RESERVOIRS':
        m.nodes.set(t[0], { id: t[0], kind: 'reservoir', attrs: { 'Total head': num(t[1]), 'Head pattern': t[2] ?? '' } })
        break
      case 'TANKS':
        m.nodes.set(t[0], {
          id: t[0],
          kind: 'tank',
          attrs: {
            Elevation: num(t[1]),
            'Initial level': num(t[2]),
            'Minimum level': num(t[3]),
            'Maximum level': num(t[4]),
            Diameter: num(t[5]),
            'Minimum volume': num(t[6] ?? '0'),
            'Volume curve': t[7] && t[7] !== '*' ? t[7] : '',
            Overflow: t[8] ?? '',
          },
        })
        break
      case 'PIPES':
        m.links.set(t[0], {
          id: t[0],
          kind: 'pipe',
          from: t[1],
          to: t[2],
          attrs: { Length: num(t[3]), Diameter: num(t[4]), Roughness: num(t[5]), 'Minor loss': num(t[6] ?? '0'), 'Initial status': t[7] ?? 'Open' },
        })
        break
      case 'PUMPS': {
        const attrs: Record<string, string | number> = {}
        for (let i = 3; i + 1 < t.length; i += 2) attrs[t[i].charAt(0).toUpperCase() + t[i].slice(1).toLowerCase()] = num(t[i + 1])
        m.links.set(t[0], { id: t[0], kind: 'pump', from: t[1], to: t[2], attrs })
        break
      }
      case 'VALVES':
        m.links.set(t[0], {
          id: t[0],
          kind: 'valve',
          from: t[1],
          to: t[2],
          attrs: { Diameter: num(t[3]), Type: (t[4] ?? '').toUpperCase(), Setting: num(t[5]), 'Minor loss': num(t[6] ?? '0') },
        })
        break
      case 'COORDINATES': {
        const x = Number(t[1])
        const y = Number(t[2])
        if (Number.isFinite(x) && Number.isFinite(y)) m.coords.set(t[0], [x, y])
        break
      }
      case 'VERTICES': {
        const x = Number(t[1])
        const y = Number(t[2])
        if (!Number.isFinite(x) || !Number.isFinite(y)) break
        const v = m.vertices.get(t[0]) ?? []
        v.push([x, y])
        m.vertices.set(t[0], v)
        break
      }
      case 'OPTIONS':
      case 'TIMES': {
        // Keys can be one or two words ("Demand Multiplier", "Hydraulic Timestep").
        const two = t.length > 2 && TWO_WORD.has(`${t[0]} ${t[1]}`.toUpperCase())
        const key = (two ? `${t[0]} ${t[1]}` : t[0]).toUpperCase()
        const val = t.slice(two ? 2 : 1).join(' ')
        ;(sec === 'OPTIONS' ? m.options : m.times)[key] = val
        break
      }
    }
  }
  m.title = title.join(' ').trim()
  m.sections = [...sectionLines].map(([name, lines]) => ({ name, lines }))
  return m
}

/** The model's flow units as written (EPANET's default is GPM). */
export function modelFlowUnits(m: EpModel): string {
  return (m.options.UNITS ?? 'GPM').toUpperCase()
}

export function nodeCounts(m: EpModel) {
  const c = { junction: 0, reservoir: 0, tank: 0, pipe: 0, pump: 0, valve: 0 }
  for (const n of m.nodes.values()) c[n.kind]++
  for (const l of m.links.values()) c[l.kind]++
  return c
}

/** Bounds of the coordinates (nodes and vertices), or null when there are none. */
export function bounds(m: EpModel): [number, number, number, number] | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const add = ([x, y]: XY) => {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  m.coords.forEach(add)
  m.vertices.forEach((v) => v.forEach(add))
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null
}
