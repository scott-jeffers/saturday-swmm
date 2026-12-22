/**
 * A quick read of .inp text for the INP text editor: where each section starts,
 * which line defines each object, and the problems EPA SWMM would stop on
 * (unknown sections, missing fields, words where numbers go, names that point
 * at nothing, duplicate names). It runs on every edit, so it stays simple and
 * linear; the model check after saving does the deeper checks.
 */

import T from '../viewer/tables.json'

export type ObjKind = 'node' | 'link' | 'subcatchment' | 'raingage' | 'lid' | 'curve' | 'timeseries' | 'pattern' | 'transect' | 'pollutant' | 'landuse' | 'aquifer' | 'snowpack' | 'hydrograph' | 'street' | 'inlet'

export type Token = { text: string; start: number; end: number }
export type InpSection = { name: string; line: number; endLine: number; rows: number }
export type InpDef = { kind: ObjKind; section: string; line: number; start: number; end: number }
export type InpProblem = { line: number; start: number; end: number; severity: 'error' | 'warning'; message: string; section: string | null }
export type InpAnalysis = {
  sections: InpSection[]
  /** id → where it is defined (an id can be, say, both a node and a curve). */
  defs: Map<string, InpDef[]>
  problems: InpProblem[]
  errors: number
  warnings: number
}

export const KIND_LABEL: Record<ObjKind, string> = {
  node: 'Node',
  link: 'Link',
  subcatchment: 'Subcatchment',
  raingage: 'Rain gage',
  lid: 'LID control',
  curve: 'Curve',
  timeseries: 'Time series',
  pattern: 'Pattern',
  transect: 'Transect',
  pollutant: 'Pollutant',
  landuse: 'Land use',
  aquifer: 'Aquifer',
  snowpack: 'Snow pack',
  hydrograph: 'Unit hydrograph',
  street: 'Street',
  inlet: 'Inlet',
}

/** Sections whose rows define an object, keyed by the first field. */
const DEFINES: Record<string, ObjKind> = {
  JUNCTIONS: 'node',
  OUTFALLS: 'node',
  STORAGE: 'node',
  DIVIDERS: 'node',
  CONDUITS: 'link',
  PUMPS: 'link',
  ORIFICES: 'link',
  WEIRS: 'link',
  OUTLETS: 'link',
  SUBCATCHMENTS: 'subcatchment',
  RAINGAGES: 'raingage',
  LID_CONTROLS: 'lid',
  CURVES: 'curve',
  TIMESERIES: 'timeseries',
  PATTERNS: 'pattern',
  POLLUTANTS: 'pollutant',
  LANDUSES: 'landuse',
  AQUIFERS: 'aquifer',
  SNOWPACKS: 'snowpack',
  HYDROGRAPHS: 'hydrograph',
  STREETS: 'street',
  INLETS: 'inlet',
}
/** Sections with one row per object, where a repeated name is a mistake. */
const ONE_ROW_EACH = new Set([
  'JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS', 'CONDUITS', 'PUMPS', 'ORIFICES', 'WEIRS', 'OUTLETS', 'SUBCATCHMENTS',
  'RAINGAGES', 'XSECTIONS', 'SUBAREAS', 'COORDINATES', 'POLLUTANTS', 'AQUIFERS', 'LOSSES', 'GROUNDWATER',
])
/** The fewest fields a row may have. */
const MIN_FIELDS: Record<string, number> = {
  JUNCTIONS: 2, OUTFALLS: 3, STORAGE: 6, DIVIDERS: 4, CONDUITS: 7, PUMPS: 4, ORIFICES: 6, WEIRS: 6, OUTLETS: 6,
  XSECTIONS: 3, LOSSES: 4, SUBCATCHMENTS: 7, SUBAREAS: 7, INFILTRATION: 4, RAINGAGES: 6, LID_USAGE: 8,
  COORDINATES: 3, VERTICES: 3, POLYGONS: 3, SYMBOLS: 3, DWF: 3, INFLOWS: 3, TAGS: 3, USER_FLAGS: 2, USER_FLAG_VALUES: 4, COVERAGES: 3, POLLUTANTS: 2,
}
/** Fields (0-based) that must be numbers when present. */
const NUMERIC: Record<string, number[]> = {
  JUNCTIONS: [1, 2, 3, 4, 5],
  OUTFALLS: [1],
  STORAGE: [1, 2, 3],
  DIVIDERS: [1],
  CONDUITS: [3, 4, 5, 6, 7, 8],
  SUBCATCHMENTS: [3, 4, 5, 6, 7],
  SUBAREAS: [1, 2, 3, 4, 5, 7],
  LOSSES: [1, 2, 3],
  COORDINATES: [1, 2],
  VERTICES: [1, 2],
  POLYGONS: [1, 2],
  SYMBOLS: [1, 2],
  LID_USAGE: [2, 3, 4, 5, 6],
  DWF: [2],
}

type Ref = { field: number; kind: ObjKind | ObjKind[]; severity?: 'error' | 'warning'; skip?: (t: string[]) => boolean }
const LINK_ENDS: Ref[] = [
  { field: 1, kind: 'node' },
  { field: 2, kind: 'node' },
]
const REFS: Record<string, Ref[]> = {
  CONDUITS: LINK_ENDS,
  PUMPS: [...LINK_ENDS, { field: 3, kind: 'curve', skip: (t) => t[3] === '*' }],
  ORIFICES: LINK_ENDS,
  WEIRS: LINK_ENDS,
  OUTLETS: LINK_ENDS,
  DIVIDERS: [{ field: 2, kind: 'link' }],
  XSECTIONS: [
    { field: 0, kind: 'link' },
    { field: 3, kind: 'curve', skip: (t) => (t[1] ?? '').toUpperCase() !== 'CUSTOM' },
    { field: 2, kind: 'transect', skip: (t) => (t[1] ?? '').toUpperCase() !== 'IRREGULAR' },
  ],
  LOSSES: [{ field: 0, kind: 'link' }],
  SUBCATCHMENTS: [
    { field: 1, kind: 'raingage' },
    { field: 2, kind: ['node', 'subcatchment'], skip: (t) => t[2] === '*' },
  ],
  SUBAREAS: [{ field: 0, kind: 'subcatchment' }],
  INFILTRATION: [{ field: 0, kind: 'subcatchment' }],
  LID_USAGE: [
    { field: 0, kind: 'subcatchment' },
    { field: 1, kind: 'lid' },
  ],
  COVERAGES: [
    { field: 0, kind: 'subcatchment' },
    { field: 1, kind: 'landuse' },
  ],
  LOADINGS: [{ field: 0, kind: 'subcatchment' }],
  GROUNDWATER: [
    { field: 0, kind: 'subcatchment' },
    { field: 1, kind: 'aquifer' },
  ],
  RAINGAGES: [{ field: 5, kind: 'timeseries', skip: (t) => (t[4] ?? '').toUpperCase() !== 'TIMESERIES' }],
  STORAGE: [{ field: 5, kind: 'curve', skip: (t) => (t[4] ?? '').toUpperCase() !== 'TABULAR' }],
  OUTFALLS: [
    { field: 3, kind: 'timeseries', skip: (t) => (t[2] ?? '').toUpperCase() !== 'TIMESERIES' },
    { field: 3, kind: 'curve', skip: (t) => (t[2] ?? '').toUpperCase() !== 'TIDAL' },
  ],
  INFLOWS: [
    { field: 0, kind: 'node' },
    { field: 2, kind: 'timeseries', skip: (t) => !t[2] || t[2] === '""' },
  ],
  DWF: [{ field: 0, kind: 'node' }],
  RDII: [{ field: 0, kind: 'node' }, { field: 1, kind: 'hydrograph' }],
  TREATMENT: [{ field: 0, kind: 'node' }],
  COORDINATES: [{ field: 0, kind: 'node', severity: 'warning' }],
  VERTICES: [{ field: 0, kind: 'link', severity: 'warning' }],
  POLYGONS: [{ field: 0, kind: 'subcatchment', severity: 'warning' }],
  SYMBOLS: [{ field: 0, kind: 'raingage', severity: 'warning' }],
}

export const KNOWN_SECTIONS = new Set<string>([
  ...Object.keys(T.section_columns as Record<string, string[]>),
  'TITLE', 'OPTIONS', 'REPORT', 'FILES', 'EVENTS', 'PROFILES', 'BACKDROP', 'LABELS', 'MAP', 'TAGS', 'CONTROLS', 'TRANSECTS',
])
const isKnown = (s: string) => KNOWN_SECTIONS.has(s) || s.startsWith('2D_')

const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

/** Split a line into fields: whitespace-separated, "quoted strings" kept whole, stopping at a ; comment. */
export function tokenize(line: string): Token[] {
  const out: Token[] = []
  let i = 0
  const n = line.length
  while (i < n) {
    const c = line[i]
    if (c === ';') break
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    const start = i
    if (c === '"') {
      i++
      while (i < n && line[i] !== '"') i++
      i = Math.min(n, i + 1)
    } else {
      while (i < n && line[i] !== ' ' && line[i] !== '\t' && line[i] !== ';' && line[i] !== '\r') i++
    }
    out.push({ text: line.slice(start, i), start, end: i })
  }
  return out
}

const HEADER = /^\s*\[([^\]]+)\]/

/** The section a header line opens, upper-cased, or null. */
export function headerOf(line: string): string | null {
  const m = line.match(HEADER)
  return m ? m[1].trim().toUpperCase() : null
}

export function analyzeInp(text: string): InpAnalysis {
  const lines = text.split('\n')
  const sections: InpSection[] = []
  const defs = new Map<string, InpDef[]>()
  const problems: InpProblem[] = []
  const rowsOf: { line: number; section: string; toks: Token[] }[] = []
  const seen = new Map<string, number>() // `${section}|${id}` or `${kind}|${id}` → first line
  let cur: InpSection | null = null

  const problem = (line: number, tok: { start: number; end: number } | null, severity: InpProblem['severity'], message: string) =>
    problems.push({ line, start: tok ? tok.start + 1 : 1, end: tok ? tok.end + 1 : (lines[line - 1]?.length ?? 0) + 1, severity, message, section: cur?.name ?? null })

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]
    const ln = i + 1
    const h = headerOf(raw)
    if (h !== null) {
      if (cur) cur.endLine = ln - 1
      cur = { name: h, line: ln, endLine: lines.length, rows: 0 }
      sections.push(cur)
      if (!isKnown(h)) {
        const open = raw.indexOf('[')
        problem(ln, { start: open, end: raw.indexOf(']') + 1 }, 'warning', `EPA SWMM doesn’t know a [${h}] section and stops when it reads one.`)
      }
      continue
    }
    const toks = tokenize(raw)
    if (!toks.length) continue
    if (!cur) {
      problem(ln, toks[0], 'error', 'This line is outside any section. Put it under a [SECTION] header.')
      continue
    }
    cur.rows++
    const sec = cur.name
    if (sec === 'TRANSECTS' && toks[0].text.toUpperCase() === 'X1' && toks[1]) {
      const list = defs.get(toks[1].text) ?? []
      list.push({ kind: 'transect', section: sec, line: ln, start: toks[1].start + 1, end: toks[1].end + 1 })
      defs.set(toks[1].text, list)
    }
    if (sec === 'TITLE' || sec === 'CONTROLS' || sec === 'TRANSECTS' || sec.startsWith('2D_') || !isKnown(sec)) continue
    rowsOf.push({ line: ln, section: sec, toks })

    const kind = DEFINES[sec]
    const id = toks[0].text
    if (kind) {
      const list = defs.get(id) ?? []
      // Multi-line objects (curves, series, LID layers…) are defined by their first row.
      if (!list.some((d) => d.kind === kind && d.section === sec)) {
        list.push({ kind, section: sec, line: ln, start: toks[0].start + 1, end: toks[0].end + 1 })
        defs.set(id, list)
      }
    }
    if (ONE_ROW_EACH.has(sec)) {
      const key = kind === 'node' || kind === 'link' ? `${kind}|${id}` : `${sec}|${id}`
      const first = seen.get(key)
      if (first != null) problem(ln, toks[0], 'error', `${id} is already defined on line ${first}${kind === 'node' || kind === 'link' ? ` (each ${kind} name must be unique)` : ''}.`)
      else seen.set(key, ln)
    }

    const min = MIN_FIELDS[sec]
    if (min && toks.length < min) {
      const cols = (T.section_columns as Record<string, string[]>)[sec] ?? []
      const missing = cols.slice(toks.length, min).join(', ')
      problem(ln, null, 'error', `[${sec}] rows need at least ${min} fields; this one has ${toks.length}.${missing ? ` Missing: ${missing}.` : ''}`)
    }
    const numeric = NUMERIC[sec]
    if (numeric) {
      const cols = (T.section_columns as Record<string, string[]>)[sec] ?? []
      for (const f of numeric) {
        const t = toks[f]
        if (t && !NUM.test(t.text)) problem(ln, t, 'error', `${cols[f] ?? `Field ${f + 1}`} must be a number, not “${t.text}”.`)
      }
    }
    if (sec === 'XSECTIONS') {
      const shape = (toks[1]?.text ?? '').toUpperCase()
      const t = toks[2]
      if (t && shape !== 'IRREGULAR' && shape !== 'STREET' && !NUM.test(t.text)) problem(ln, t, 'error', `The ${shape.toLowerCase()} shape’s first size (Geom1) must be a number, not “${t.text}”.`)
    }
  }

  // References are checked once every definition is known (sections come in any order).
  for (const r of rowsOf) {
    const refs = REFS[r.section]
    if (!refs) continue
    const words = r.toks.map((t) => t.text)
    for (const ref of refs) {
      const t = r.toks[ref.field]
      if (!t || ref.skip?.(words)) continue
      const kinds = Array.isArray(ref.kind) ? ref.kind : [ref.kind]
      const have = defs.get(t.text)
      if (have?.some((d) => kinds.includes(d.kind))) continue
      const what = kinds.map((k) => KIND_LABEL[k].toLowerCase()).join(' or ')
      problems.push({
        line: r.line,
        start: t.start + 1,
        end: t.end + 1,
        severity: ref.severity ?? 'error',
        message: `There is no ${what} called “${t.text}”.`,
        section: r.section,
      })
    }
  }

  problems.sort((a, b) => a.line - b.line || a.start - b.start)
  let errors = 0
  for (const p of problems) if (p.severity === 'error') errors++
  return { sections, defs, problems, errors, warnings: problems.length - errors }
}

/** The section that holds a 1-based line. */
export function sectionAtLine(sections: InpSection[], line: number): InpSection | null {
  let lo = 0
  let hi = sections.length - 1
  let hit: InpSection | null = null
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (sections[mid].line <= line) {
      hit = sections[mid]
      lo = mid + 1
    } else hi = mid - 1
  }
  return hit
}

/** The field a 1-based column falls in (or the one before a gap), with its token. */
export function fieldAt(line: string, column: number): { index: number; token: Token } | null {
  const toks = tokenize(line)
  const c = column - 1
  for (let i = 0; i < toks.length; i++) if (c >= toks[i].start && c <= toks[i].end) return { index: i, token: toks[i] }
  return null
}

/** Column names for a section, from the same table the grid view uses. */
export function columnsOf(section: string): string[] {
  return (T.section_columns as Record<string, string[]>)[section] ?? []
}

/** The map object a definition stands for, if it is on the map. */
export function mapKind(d: InpDef): 'node' | 'link' | 'subcatchment' | null {
  return d.kind === 'node' || d.kind === 'link' || d.kind === 'subcatchment' ? d.kind : null
}
