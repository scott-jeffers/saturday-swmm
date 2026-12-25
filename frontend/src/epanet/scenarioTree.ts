/**
 * Scenario tree: children that keep their parent's changes, out-of-date
 * markers, bringing a child up to date with its parent, making a scenario the
 * base, and the numbers the compare table shows for many scenarios at once.
 */
import { parseEpanet, tokens, type EpModel } from './inp'
import type { EpanetOut } from './out'
import { inputChanges, type Scenario, type ScenarioSet } from './scenarios'
import type { ShareScenarios } from './share'

/** A scenario with its tree fields (all optional, so older saved sets still load). */
export type TreeScenario = Scenario & {
  /** The scenario it was made from. None for the base. */
  parent?: string
  /** The parent's text when this one was made or last brought up to date. */
  base?: string
  notes?: string
  locked?: boolean
}

export const parentOf = (set: ScenarioSet, s: TreeScenario) => (s.parent ? (set.items.find((x) => x.id === s.parent) as TreeScenario | undefined) : undefined)

/** Scenarios in tree order (parents before children), with their depth. */
export function treeOrder(set: ScenarioSet): { s: TreeScenario; depth: number }[] {
  const items = set.items as TreeScenario[]
  const ids = new Set(items.map((s) => s.id))
  const kids = new Map<string, TreeScenario[]>()
  const roots: TreeScenario[] = []
  items.forEach((s, i) => {
    // The first is the base; anything else without a known parent hangs off the base.
    const p = i === 0 ? null : s.parent && ids.has(s.parent) && s.parent !== s.id ? s.parent : items[0].id
    if (p == null) roots.push(s)
    else kids.set(p, [...(kids.get(p) ?? []), s])
  })
  const out: { s: TreeScenario; depth: number }[] = []
  const seen = new Set<string>()
  const walk = (s: TreeScenario, d: number) => {
    if (seen.has(s.id)) return
    seen.add(s.id)
    out.push({ s, depth: d })
    for (const k of kids.get(s.id) ?? []) walk(k, d + 1)
  }
  roots.forEach((r) => walk(r, 0))
  for (const s of items) if (!seen.has(s.id)) walk(s, 1)
  return out
}

/** True when the parent has changed since this child was made. */
export function outOfDate(set: ScenarioSet, s: TreeScenario): boolean {
  const p = parentOf(set, s)
  return Boolean(p && s.base != null && s.base !== p.text)
}

/** Ids of a scenario and everything below it. */
export function descendants(set: ScenarioSet, id: string): Set<string> {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const s of set.items as TreeScenario[]) if (s.parent && out.has(s.parent) && !out.has(s.id)) (out.add(s.id), (grew = true))
  }
  return out
}

// ---- Bringing a child up to date: a keyed three-way merge of .inp lines ----

const WHOLE = new Set(['TITLE', 'CONTROLS', 'RULES', 'LABELS', 'BACKDROP', 'END'])
const ALL_BUT_LAST = new Set(['ENERGY', 'REACTIONS'])
const TWO_WORD = new Set([
  'SPECIFIC',
  'DEMAND',
  'EMITTER',
  'MINIMUM',
  'REQUIRED',
  'PRESSURE',
  'BACKFLOW',
  'HYDRAULIC',
  'QUALITY',
  'PATTERN',
  'REPORT',
  'START',
  'RULE',
  'CHECK',
  'MAXIMUM',
  'DAMP',
  'FLOWCHANGE',
  'HEADERROR',
])

/** The key a data line is matched by: its ID, or its option name. */
function lineKey(sec: string, line: string): string {
  if (WHOLE.has(sec)) return '*'
  const t = tokens(line)
  if (!t.length) return ''
  if (ALL_BUT_LAST.has(sec))
    return t
      .slice(0, Math.max(1, t.length - 1))
      .join(' ')
      .toUpperCase()
  if (sec === 'OPTIONS' || sec === 'TIMES' || sec === 'REPORT') {
    const two = t.length > 2 && TWO_WORD.has(t[0].toUpperCase()) && !/^[-\d.]/.test(t[1])
    return (two ? `${t[0]} ${t[1]}` : t[0]).toUpperCase()
  }
  return t[0]
}

type Groups = { order: string[]; groups: Map<string, string[]>; sections: string[] }

/** Data lines grouped by section and key (comments and blank lines left out). */
function groupLines(text: string): Groups {
  const groups = new Map<string, string[]>()
  const order: string[] = []
  const sections: string[] = []
  let sec = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const head = /^\[([A-Za-z_]+)\]/.exec(line)
    if (head) {
      sec = head[1].toUpperCase()
      if (!sections.includes(sec)) sections.push(sec)
      continue
    }
    if (!line || (line.startsWith(';') && !WHOLE.has(sec))) continue
    const k = lineKey(sec, line)
    if (!k) continue
    const key = `${sec}|${k}`
    if (!groups.has(key)) (groups.set(key, []), order.push(key))
    groups.get(key)!.push(line.replace(/\s+/g, ' '))
  }
  return { order, groups, sections }
}

const sameGroup = (a?: string[], b?: string[]) => (a ?? []).join('\n') === (b ?? []).join('\n')

/** A child's own changes from its base, by key: the lines it has now, or null where it removed them. */
export type Patch = [string, string[] | null][]

export function patchOf(base: string, child: string): Patch {
  const B = groupLines(base)
  const C = groupLines(child)
  const out: Patch = []
  for (const k of new Set([...B.order, ...C.order])) if (!sameGroup(B.groups.get(k), C.groups.get(k))) out.push([k, C.groups.get(k) ?? null])
  return out
}

/** `parent` with a patch's lines put in place of (or beside) its own. */
export function applyPatch(parent: string, patch: Patch): string {
  if (!patch.length) return parent
  const P = groupLines(parent)
  const C = new Map(patch)
  const order = patch.map(([k]) => k)
  const secs: string[] = []
  for (const k of order) {
    const s = k.slice(0, k.indexOf('|'))
    if (!secs.includes(s)) secs.push(s)
  }
  const lines = parent.split(/\r?\n/)
  const out: string[] = []
  const done = new Set<string>()
  const pending = (sec: string) => order.filter((k) => k.startsWith(`${sec}|`) && !done.has(k) && !P.groups.has(k) && C.get(k))
  const flushAdded = (sec: string) => {
    if (!sec) return
    for (const k of pending(sec)) {
      out.push(...C.get(k)!)
      done.add(k)
    }
  }
  let sec = ''
  for (const raw of lines) {
    const line = raw.trim()
    const head = /^\[([A-Za-z_]+)\]/.exec(line)
    if (head) {
      // Added groups go before the trailing blank lines of the section they belong to.
      const tail: string[] = []
      while (out.length && out[out.length - 1].trim() === '') tail.unshift(out.pop()!)
      flushAdded(sec)
      out.push(...tail)
      sec = head[1].toUpperCase()
      if (sec === 'END') {
        // Whole sections the parent doesn't have.
        for (const s of secs) if (!P.sections.includes(s) && pending(s).length) (out.push(`[${s}]`), flushAdded(s), out.push(''))
      }
      out.push(raw)
      continue
    }
    if (!line || (line.startsWith(';') && !WHOLE.has(sec))) {
      out.push(raw)
      continue
    }
    const key = `${sec}|${lineKey(sec, line)}`
    if (!C.has(key)) {
      out.push(raw)
      continue
    }
    if (done.has(key)) continue
    done.add(key)
    out.push(...(C.get(key) ?? []))
  }
  flushAdded(sec)
  if (!P.sections.includes('END')) for (const s of secs) if (!P.sections.includes(s) && pending(s).length) (out.push(`[${s}]`), flushAdded(s))
  return out.join('\n')
}

/**
 * The child's own changes (base → child) applied onto the parent's new text.
 * Where the parent changed the same thing, the child's version wins
 * (`overridden` counts those).
 */
export function rebase(base: string, child: string, parent: string): { text: string; applied: number; overridden: number } {
  const patch = patchOf(base, child)
  if (!patch.length) return { text: parent, applied: 0, overridden: 0 }
  const B = groupLines(base)
  const P = groupLines(parent)
  let overridden = 0
  for (const [k, lines] of patch) if (!sameGroup(B.groups.get(k), P.groups.get(k)) && !sameGroup(lines ?? undefined, P.groups.get(k))) overridden++
  return { text: applyPatch(parent, patch), applied: patch.length, overridden }
}

/** The set with `id` brought up to date with its parent (its children are then out of date in turn). */
export function updateFromParent(set: ScenarioSet, id: string, activeText?: string): ScenarioSet {
  const items = set.items as TreeScenario[]
  const s = items.find((x) => x.id === id)
  const p = s && parentOf(set, s)
  if (!s || !p || s.base == null) return set
  const pText = p.id === set.active && activeText != null ? activeText : p.text
  const r = rebase(s.base, s.id === set.active && activeText != null ? activeText : s.text, pText)
  return { ...set, items: items.map((x) => (x.id === id ? { ...x, text: r.text, base: pText } : x)) }
}

/** A scenario's name as links write it: "Plant down for 12 hours" is plant-down-for-12-hours. */
export const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/**
 * The scenario a link names by `slug`, from an example's tour. A set that doesn't have
 * it (kept from before the tour did) gets it added under the base; the same set comes
 * back when nothing was needed. Null when the tour has no such scenario.
 */
export function withTourScenario(set: ScenarioSet, tour: ShareScenarios, slug: string, baseText: string): { set: ScenarioSet; id: string; name: string } | null {
  const t = tour.items.find((x) => slugOf(x.name) === slug)
  if (!t) return null
  const text = applyPatch(baseText, t.patch)
  const have = set.items.find((x) => x.name === t.name && x.text === text)
  if (have) return { set, id: have.id, name: t.name }
  const ids = new Set(set.items.map((x) => x.id))
  let id = `tour-${slug}`
  for (let n = 2; ids.has(id); n++) id = `tour-${slug}-${n}`
  const root = set.items[0]
  const added: TreeScenario = { id, name: t.name, text, parent: root.id, base: root.text, ...(t.notes ? { notes: t.notes } : {}) }
  return { set: { ...set, items: [...set.items, added] }, id, name: t.name }
}

/** Make `id` the base: it moves to the top with no parent, and the old base becomes its child. */
export function makeBase(set: ScenarioSet, id: string): ScenarioSet {
  const items = set.items as TreeScenario[]
  const s = items.find((x) => x.id === id)
  if (!s || items[0].id === id) return set
  const old = items[0]
  const next = items.map((x) => {
    if (x.id === id) return { ...x, parent: undefined, base: undefined }
    if (x.id === old.id) return { ...x, parent: id, base: s.text }
    return x
  })
  const top = next.find((x) => x.id === id)!
  return { ...set, items: [top, ...next.filter((x) => x.id !== id)] }
}

/** A few words on what a scenario changes from its parent ("Demand multiplier ×1.3", "3 pipes"). */
export function shortChange(parent: EpModel | null, m: EpModel): string {
  if (!parent) return 'base'
  const c = inputChanges(parent, m, 2)
  if (!c.count) return 'no changes'
  const first = c.lines[0]
  return c.lines.length > 1 ? `${first}, …` : first
}

// ---- Compare many ----

export type ScenarioNumbers = {
  lowest: number
  lowCount: number
  highCount: number
  fastest: number
  tanks: { id: string; lo: number; hi: number }[]
  pumpsOn: { id: string; share: number }[]
  peakDemand: number
}

/** The compare table's numbers for one run. Pump suction junctions are left out of "lowest". */
export function scenarioNumbers(m: EpModel, out: EpanetOut, low: number, high: number): ScenarioNumbers {
  const suction = new Set([...m.links.values()].filter((l) => l.kind === 'pump').map((l) => l.from))
  const junction = out.nodeIds.map((id) => m.nodes.get(id)?.kind === 'junction')
  let lowest = Infinity
  const lowSet = new Set<number>()
  const highSet = new Set<number>()
  let peak = 0
  for (let p = 0; p < out.periods; p++) {
    const pr = out.values('node', 'pressure', p)
    const dem = out.values('node', 'demand', p)
    let total = 0
    for (let i = 0; i < pr.length; i++) {
      if (!junction[i]) continue
      total += dem[i]
      if (pr[i] < low) lowSet.add(i)
      if (pr[i] > high) highSet.add(i)
      if (!suction.has(out.nodeIds[i]) && pr[i] < lowest) lowest = pr[i]
    }
    peak = Math.max(peak, total)
  }
  let fastest = 0
  out.linkIds.forEach((id, i) => {
    if (m.links.get(id)?.kind !== 'pipe') return
    for (const v of out.series('link', 'velocity', i)) fastest = Math.max(fastest, Math.abs(v))
  })
  const tanks = out.nodeIds
    .map((id, i) => ({ id, i, n: m.nodes.get(id) }))
    .filter((t) => t.n?.kind === 'tank')
    .map((t) => {
      const s = out.series('node', 'head', t.i).map((h) => h - (Number(t.n!.attrs.Elevation) || 0))
      return { id: t.id, lo: Math.min(...s), hi: Math.max(...s) }
    })
  const pumpsOn = out.linkIds
    .map((id, i) => ({ id, i }))
    .filter((x) => m.links.get(x.id)?.kind === 'pump')
    .map((x) => {
      const q = out.series('link', 'flow', x.i)
      return { id: x.id, share: q.filter((v) => Math.abs(v) > 1e-6).length / Math.max(1, q.length) }
    })
  return { lowest: Number.isFinite(lowest) ? lowest : NaN, lowCount: lowSet.size, highCount: highSet.size, fastest, tanks, pumpsOn, peakDemand: peak }
}

export type CompareRow = { label: string; values: (number | string | null)[]; better: 'up' | 'down' | null; digits?: number }

/** Rows of the compare table, one value per scenario (null where it hasn't run). */
export function compareRows(nums: (ScenarioNumbers | null)[], u: { p: string; v: string; l: string; q: string }, low: number, high: number): CompareRow[] {
  const pick = <T>(f: (n: ScenarioNumbers) => T) => nums.map((n) => (n ? f(n) : null))
  const rows: CompareRow[] = [
    { label: `Lowest pressure, ${u.p} (not pump suction)`, values: pick((n) => n.lowest), better: 'up' },
    { label: `Junctions under ${low} ${u.p}`, values: pick((n) => n.lowCount), better: 'down', digits: 0 },
    { label: `Junctions over ${high} ${u.p}`, values: pick((n) => n.highCount), better: 'down', digits: 0 },
    { label: `Fastest water, ${u.v}`, values: pick((n) => n.fastest), better: 'down' },
  ]
  const tankIds = [...new Set(nums.flatMap((n) => n?.tanks.map((t) => t.id) ?? []))]
  for (const id of tankIds)
    rows.push({
      label: `Tank ${id} range, ${u.l}`,
      values: pick((n) => {
        const t = n.tanks.find((x) => x.id === id)
        return t ? `${t.lo.toFixed(1)} to ${t.hi.toFixed(1)}` : '—'
      }),
      better: null,
    })
  const pumpIds = [...new Set(nums.flatMap((n) => n?.pumpsOn.map((p) => p.id) ?? []))]
  for (const id of pumpIds) rows.push({ label: `Pump ${id} on`, values: pick((n) => `${Math.round((n.pumpsOn.find((x) => x.id === id)?.share ?? 0) * 100)}%`), better: null })
  rows.push({ label: `Peak demand, ${u.q}`, values: pick((n) => n.peakDemand), better: null })
  return rows
}

/** Parse each scenario once (keyed by text). */
const parsed = new Map<string, EpModel>()
export function modelOf(text: string): EpModel {
  let m = parsed.get(text)
  if (!m) {
    if (parsed.size > 12) parsed.clear()
    m = parseEpanet(text)
    parsed.set(text, m)
  }
  return m
}
