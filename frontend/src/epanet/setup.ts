/**
 * Model setup logic: patterns, curves, simple controls, rule checks and flow
 * unit conversion, all as edits of the .inp text.
 */
import { tokens, type EpModel } from './inp'
import { formatLine, sectionBody } from './edit'

// ---- Patterns ----

export type Pattern = { id: string; values: number[]; note: string }

/** Patterns in file order, with the comment line just above each (its description). */
export function readPatterns(text: string): Pattern[] {
  const out = new Map<string, Pattern>()
  let note = ''
  for (const raw of sectionBody(text, 'PATTERNS').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith(';')) {
      const n = line.replace(/^;+\s*/, '')
      // EPANET's own column header ("ID  Multipliers") isn't a description.
      note = /^id\s/i.test(n) ? '' : n
      continue
    }
    const t = tokens(line)
    if (!t.length) continue
    const p = out.get(t[0]) ?? { id: t[0], values: [], note }
    if (!out.has(t[0])) out.set(t[0], p)
    for (const v of t.slice(1)) {
      const x = Number(v)
      if (Number.isFinite(x)) p.values.push(x)
    }
    note = ''
  }
  return [...out.values()]
}

const num = (x: number) => String(Number(x.toPrecision(6)))

/** The [PATTERNS] body: a description comment, then six values a line. */
export function writePatterns(ps: Pattern[]): string {
  const lines = [';ID              \tMultipliers']
  for (const p of ps) {
    if (p.note) lines.push(`;${p.note}`)
    for (let i = 0; i < Math.max(1, p.values.length); i += 6)
      lines.push(
        ` ${p.id.padEnd(16)}\t${p.values
          .slice(i, i + 6)
          .map(num)
          .join('\t')}`,
      )
  }
  return lines.join('\n')
}

/** Which elements use each pattern (demands, reservoir heads, pump speeds, energy prices). */
export function patternUse(m: EpModel, text: string): { counts: Map<string, number>; defaultId: string } {
  const counts = new Map<string, number>()
  const add = (id: string | number | undefined) => {
    const k = String(id ?? '').trim()
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const ids = new Set(readPatterns(text).map((p) => p.id))
  // EPANET's default: the PATTERN option, else pattern "1" if there is one.
  const opt = (m.options.PATTERN ?? '').trim()
  const defaultId = opt || (ids.has('1') ? '1' : '')
  const withDemands = new Set<string>()
  for (const l of sectionBody(text, 'DEMANDS').split('\n')) {
    const t = tokens(l)
    if (t.length >= 2) {
      withDemands.add(t[0])
      add(t[2] ?? defaultId)
    }
  }
  for (const n of m.nodes.values()) {
    if (n.kind === 'junction' && !withDemands.has(n.id) && Number(n.attrs['Base demand'])) add(n.attrs['Demand pattern'] || defaultId)
    if (n.kind === 'reservoir') add(n.attrs['Head pattern'])
  }
  for (const l of m.links.values()) if (l.kind === 'pump') add(l.attrs.Pattern)
  for (const line of sectionBody(text, 'ENERGY').split('\n')) {
    const t = tokens(line)
    const i = t.findIndex((x) => x.toUpperCase() === 'PATTERN')
    if (i > 0 && t[i + 1]) add(t[i + 1])
  }
  return { counts, defaultId }
}

export const average = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)

/** Multipliers scaled so they average 1. */
export function scaleToAverage(v: number[]): number[] {
  const a = average(v)
  return a > 0 ? v.map((x) => Number((x / a).toPrecision(4))) : v
}

/** Numbers pasted from a spreadsheet column or row. */
export function parseNumbers(s: string): number[] {
  return s
    .split(/[\s,;]+/)
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x))
}

/**
 * A daily pattern from readings: rows of time and value (hours, h:mm, or a
 * date and time), averaged into `steps` buckets over the day and scaled to an
 * average of 1.
 */
export function patternFromReadings(csv: string, steps = 24): number[] | null {
  const sums = new Array(steps).fill(0)
  const counts = new Array(steps).fill(0)
  for (const line of csv.split(/\r?\n/)) {
    const cells = line.split(/[,\t;]/).map((c) => c.trim())
    if (cells.length < 2) continue
    const value = Number(cells[cells.length - 1])
    if (!Number.isFinite(value)) continue
    const tm = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(cells[0]) ?? /[ T](\d{1,2}):(\d{2})/.exec(cells[0])
    const hours = tm ? Number(tm[1]) + Number(tm[2]) / 60 : Number(cells[0])
    if (!Number.isFinite(hours)) continue
    const day = ((hours % 24) + 24) % 24
    const b = Math.min(steps - 1, Math.floor((day / 24) * steps))
    sums[b] += value
    counts[b]++
  }
  if (counts.every((c) => c === 0)) return null
  const means = sums.map((s, i) => (counts[i] ? s / counts[i] : NaN))
  // Fill empty buckets from their neighbours.
  for (let i = 0; i < steps; i++)
    if (!Number.isFinite(means[i])) {
      let a = i
      let b = i
      while (!Number.isFinite(means[(a + steps) % steps])) a--
      while (!Number.isFinite(means[b % steps])) b++
      means[i] = (means[(a + steps) % steps] + means[b % steps]) / 2
    }
  return scaleToAverage(means)
}

// ---- Curves ----

export type CurveType = 'PUMP' | 'EFFICIENCY' | 'VOLUME' | 'HEADLOSS' | 'GENERIC'
export type Curve = { id: string; type: CurveType; pts: [number, number][]; note: string }

export const CURVE_AXES: Record<CurveType, [string, string]> = {
  PUMP: ['Flow', 'Head'],
  EFFICIENCY: ['Flow', 'Efficiency %'],
  VOLUME: ['Depth', 'Volume'],
  HEADLOSS: ['Flow', 'Head loss'],
  GENERIC: ['X', 'Y'],
}

/** Which curves are pump, efficiency, tank volume or valve head-loss curves, from where they are used. */
export function curveUse(m: EpModel, text: string): Map<string, { type: CurveType; by: string[] }> {
  const use = new Map<string, { type: CurveType; by: string[] }>()
  const add = (id: unknown, type: CurveType, by: string) => {
    const k = String(id ?? '').trim()
    if (!k) return
    const u = use.get(k) ?? { type, by: [] }
    u.by.push(by)
    use.set(k, u)
  }
  for (const l of m.links.values()) {
    if (l.kind === 'pump') add(l.attrs.Head, 'PUMP', `pump ${l.id}`)
    if (l.kind === 'valve' && String(l.attrs.Type).toUpperCase() === 'GPV') add(l.attrs.Setting, 'HEADLOSS', `valve ${l.id}`)
  }
  for (const n of m.nodes.values()) if (n.kind === 'tank') add(n.attrs['Volume curve'], 'VOLUME', `tank ${n.id}`)
  for (const line of sectionBody(text, 'ENERGY').split('\n')) {
    const t = tokens(line)
    const i = t.findIndex((x) => x.toUpperCase() === 'EFFIC' || x.toUpperCase() === 'EFFICIENCY')
    if (i > 0 && t[i + 1] && t[0].toUpperCase() === 'PUMP') add(t[i + 1], 'EFFICIENCY', `pump ${t[1]}`)
    else if (i > 0 && t[i + 1] && t[0].toUpperCase() === 'GLOBAL') add(t[i + 1], 'EFFICIENCY', 'all pumps')
  }
  return use
}

export function readCurves(text: string, m?: EpModel): Curve[] {
  const out = new Map<string, Curve>()
  let note = ''
  let typed: CurveType | null = null
  for (const raw of sectionBody(text, 'CURVES').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith(';')) {
      const c = line.replace(/^;+\s*/, '')
      const k = /^(PUMP|EFFICIENCY|VOLUME|HEADLOSS)\s*:\s*(.*)$/i.exec(c)
      if (k) [typed, note] = [k[1].toUpperCase() as CurveType, k[2].trim()]
      else if (!/^id\s/i.test(c)) [typed, note] = [null, c]
      continue
    }
    const t = tokens(line)
    if (t.length < 3) continue
    const c = out.get(t[0]) ?? { id: t[0], type: typed ?? 'GENERIC', pts: [], note }
    if (!out.has(t[0])) out.set(t[0], c)
    const x = Number(t[1])
    const y = Number(t[2])
    if (Number.isFinite(x) && Number.isFinite(y)) c.pts.push([x, y])
    note = ''
    typed = null
  }
  if (m) {
    const use = curveUse(m, text)
    for (const c of out.values()) if (c.type === 'GENERIC' && use.has(c.id)) c.type = use.get(c.id)!.type
  }
  return [...out.values()]
}

/** The [CURVES] body, each curve with EPANET's ";TYPE: note" comment above it. */
export function writeCurves(cs: Curve[]): string {
  const lines = [';ID              \tX-Value     \tY-Value']
  for (const c of cs) {
    lines.push(`;${c.type}: ${c.note}`.trimEnd())
    for (const [x, y] of c.pts) lines.push(` ${c.id.padEnd(16)}\t${num(x).padEnd(12)}\t${num(y)}`)
  }
  return lines.join('\n')
}

/** Problems with a curve that EPANET would refuse or that look wrong. */
export function curveProblems(c: Curve): string[] {
  const p: string[] = []
  if (!c.pts.length) p.push('It has no points.')
  for (let i = 1; i < c.pts.length; i++)
    if (c.pts[i][0] <= c.pts[i - 1][0]) {
      p.push('X values must go up from one point to the next.')
      break
    }
  if (c.type === 'PUMP') {
    if (c.pts.length === 2) p.push('A pump curve needs 1, 3 or more points (2 is not allowed).')
    for (let i = 1; i < c.pts.length; i++)
      if (c.pts[i][1] >= c.pts[i - 1][1]) {
        p.push('Head must fall as flow rises.')
        break
      }
  }
  return p
}

// ---- Simple controls ----

export type Control = { link: string; action: string; kind: 'node' | 'time' | 'clock'; node?: string; rel?: 'ABOVE' | 'BELOW'; value?: number; time?: string }

/** One [CONTROLS] line, or null when it isn't one of the four simple forms. */
export function parseControl(line: string): Control | null {
  const t = tokens(line).map((x, i) => (i === 1 ? x : x))
  if (t.length < 6 || t[0].toUpperCase() !== 'LINK') return null
  const link = t[1]
  const action = t[2].toUpperCase() === 'OPEN' || t[2].toUpperCase() === 'CLOSED' ? t[2].toUpperCase() : t[2]
  const u = t.map((x) => x.toUpperCase())
  if (u[3] === 'IF' && u[4] === 'NODE' && t.length >= 8 && (u[6] === 'ABOVE' || u[6] === 'BELOW') && Number.isFinite(Number(t[7])))
    return { link, action, kind: 'node', node: t[5], rel: u[6] as 'ABOVE' | 'BELOW', value: Number(t[7]) }
  if (u[3] === 'AT' && u[4] === 'TIME') return { link, action, kind: 'time', time: t[5] }
  if (u[3] === 'AT' && u[4] === 'CLOCKTIME') return { link, action, kind: 'clock', time: t.slice(5).join(' ') }
  return null
}

export function formatControl(c: Control): string {
  const head = `LINK ${c.link} ${c.action}`
  if (c.kind === 'node') return `${head} IF NODE ${c.node} ${c.rel} ${num(c.value ?? 0)}`
  if (c.kind === 'time') return `${head} AT TIME ${c.time}`
  return `${head} AT CLOCKTIME ${c.time}`
}

/** Plain words for a control. */
export function describeControl(c: Control, units: { node: (id: string) => string }): string {
  const what = c.action === 'OPEN' ? 'Open' : c.action === 'CLOSED' ? 'Close' : `Set ${c.link} to ${c.action}:`
  const who = c.action === 'OPEN' || c.action === 'CLOSED' ? ` ${c.link}` : ''
  if (c.kind === 'node') return `${what}${who} when ${c.node} is ${c.rel === 'ABOVE' ? 'above' : 'below'} ${num(c.value ?? 0)} ${units.node(c.node ?? '')}`
  if (c.kind === 'time') return `${what}${who} ${c.time} h into the run`
  return `${what}${who} at ${c.time} each day`
}

/** Mistakes in controls and rules EPANET would stop on: unknown IDs, a rule missing IF or THEN. */
export function checkControls(m: EpModel, controls: string, rules: string): string[] {
  const out: string[] = []
  controls.split(/\r?\n/).forEach((line, i) => {
    const t = tokens(line)
    if (!t.length) return
    const c = parseControl(line)
    if (t[0].toUpperCase() !== 'LINK') out.push(`Control line ${i + 1}: should start with LINK.`)
    else if (!m.links.has(t[1])) out.push(`Control line ${i + 1}: there is no link ${t[1]}.`)
    if (c?.kind === 'node' && c.node && !m.nodes.has(c.node)) out.push(`Control line ${i + 1}: there is no node ${c.node}.`)
  })
  let rule = ''
  let hasIf = false
  let hasThen = false
  const close = () => {
    if (rule && (!hasIf || !hasThen)) out.push(`Rule ${rule}: needs both an IF and a THEN line.`)
  }
  for (const line of rules.split(/\r?\n/)) {
    const t = tokens(line)
    if (!t.length) continue
    const k = t[0].toUpperCase()
    if (k === 'RULE') {
      close()
      rule = t[1] ?? '?'
      hasIf = hasThen = false
    } else if (k === 'IF') hasIf = true
    else if (k === 'THEN') hasThen = true
    if ((k === 'IF' || k === 'AND' || k === 'OR' || k === 'THEN' || k === 'ELSE') && t.length >= 3) {
      const obj = t[1].toUpperCase()
      const id = t[2]
      const isNode = obj === 'NODE' || obj === 'JUNCTION' || obj === 'TANK' || obj === 'RESERVOIR'
      const isLink = obj === 'LINK' || obj === 'PIPE' || obj === 'PUMP' || obj === 'VALVE'
      if (isNode && !m.nodes.has(id)) out.push(`Rule ${rule}: there is no node ${id}.`)
      if (isLink && !m.links.has(id)) out.push(`Rule ${rule}: there is no link ${id}.`)
    }
  }
  close()
  return out
}

// ---- Flow units ----

export const FLOW_US = ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD']
export const FLOW_SI = ['LPS', 'LPM', 'MLD', 'CMH', 'CMD']
const TO_CFS: Record<string, number> = { CFS: 1, GPM: 1 / 448.831169, MGD: 1.5472286, IMGD: 1.8581441, AFD: 0.50416667 }
const TO_LPS: Record<string, number> = { LPS: 1, LPM: 1 / 60, MLD: 1e6 / 86400, CMH: 1000 / 3600, CMD: 1000 / 86400 }

export const flowFactor = (from: string, to: string): number | null => {
  const f = from.toUpperCase()
  const t = to.toUpperCase()
  if (TO_CFS[f] && TO_CFS[t]) return TO_CFS[f] / TO_CFS[t]
  if (TO_LPS[f] && TO_LPS[t]) return TO_LPS[f] / TO_LPS[t]
  return null
}

/**
 * Change the model's flow units and convert every flow in the file with them:
 * junction and [DEMANDS] demands, flows on pump, efficiency and head-loss
 * curves, FCV settings and emitter coefficients. Only within US units or
 * within metric units, where lengths and pressures stay as they are.
 */
export function convertFlowUnits(text: string, m: EpModel, to: string): { text: string; changed: number } | { error: string } {
  const from = (m.options.UNITS ?? 'GPM').toUpperCase()
  const f = flowFactor(from, to)
  if (f == null) return { error: `Converting from ${from} to ${to} would change lengths and pressures too. Only US to US or metric to metric flow units.` }
  const use = curveUse(m, text)
  const flowCurves = new Set([...use].filter(([, u]) => u.type === 'PUMP' || u.type === 'EFFICIENCY' || u.type === 'HEADLOSS').map(([id]) => id))
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  let sec = ''
  let changed = 0
  const scale = (t: string[], i: number) => {
    const x = Number(t[i])
    if (t[i] === undefined || !Number.isFinite(x) || x === 0) return false
    t[i] = num(x * f)
    return true
  }
  for (let k = 0; k < lines.length; k++) {
    const raw = lines[k]
    const head = /^\s*\[([A-Za-z_]+)\]/.exec(raw)
    if (head) {
      sec = head[1].toUpperCase()
      continue
    }
    const line = raw.trim()
    if (!line || line.startsWith(';')) continue
    const t = tokens(line)
    const ci = raw.indexOf(';')
    const comment = ci >= 0 ? raw.slice(ci) : ';'
    let hit = false
    if (sec === 'JUNCTIONS') hit = scale(t, 2)
    else if (sec === 'DEMANDS') hit = scale(t, 1)
    else if (sec === 'EMITTERS') hit = scale(t, 1)
    else if (sec === 'CURVES' && flowCurves.has(t[0])) hit = scale(t, 1)
    else if (sec === 'VALVES' && (t[4] ?? '').toUpperCase() === 'FCV') hit = scale(t, 5)
    if (hit) {
      lines[k] = formatLine(t, comment)
      changed++
    }
  }
  let out = lines.join(eol)
  // The UNITS option itself.
  const u = /^(\s*UNITS\s+)(\S+)/im
  if (u.test(out)) out = out.replace(u, (_a, p1) => `${p1}${to.toUpperCase()}`)
  else out = out.replace(/\[OPTIONS\][^\n]*\n/i, (h) => `${h} Units              \t${to.toUpperCase()}${eol}`)
  return { text: out, changed }
}
