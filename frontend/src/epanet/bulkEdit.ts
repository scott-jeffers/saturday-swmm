/**
 * Edits on many elements at once, still line by line in the .inp text: one value
 * on many, bends, reversing links, copying a piece of network, joining two pipes.
 */
import { tokens, type EpModel, type LinkKind, type NodeKind, type XY } from './inp'
import { addLink, appendLine, deleteNodes, formatLine, setAttr, TEXT_ATTRS, type EditResult } from './edit'

const sectionOf = (line: string) => /^\s*\[([A-Za-z_]+)\]/.exec(line)?.[1].toUpperCase() ?? null
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')
const fmtCoord = (v: number) => String(Number(v.toFixed(Math.abs(v) < 1000 ? 6 : 3)))

function commentOf(line: string): string {
  let q = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q
    else if (line[i] === ';' && !q) return line.slice(i)
  }
  return ''
}

/** Each data line with its section. */
function eachLine(lines: string[], fn: (i: number, sec: string, t: string[]) => void) {
  let sec = ''
  for (let i = 0; i < lines.length; i++) {
    const s = sectionOf(lines[i])
    if (s) {
      sec = s
      continue
    }
    const t = tokens(lines[i])
    if (t.length) fn(i, sec, t)
  }
}

export type Keyed = { kind: 'node' | 'link'; id: string }
const parseKey = (k: string): Keyed => {
  const i = k.indexOf(':')
  return { kind: k.slice(0, i) as 'node' | 'link', id: k.slice(i + 1) }
}

/** The element kind (junction, pipe…) of a selection key. */
export function kindOfKey(m: EpModel, k: string): NodeKind | LinkKind | null {
  const s = parseKey(k)
  return (s.kind === 'node' ? m.nodes.get(s.id)?.kind : m.links.get(s.id)?.kind) ?? null
}

/** What one attribute holds across many elements: one value, or a spread. */
export type Spread = { same: number | string | null; min: number | null; max: number | null; n: number }
export function spreadOf(m: EpModel, keys: string[], attr: string): Spread {
  const vals = keys.map((k) => {
    const s = parseKey(k)
    return (s.kind === 'node' ? m.nodes.get(s.id) : m.links.get(s.id))?.attrs[attr]
  })
  const nums = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const first = vals[0]
  const same = vals.every((v) => v === first) && first != null && first !== '' ? first : null
  return { same, min: nums.length ? Math.min(...nums) : null, max: nums.length ? Math.max(...nums) : null, n: keys.length }
}

/**
 * Set one attribute on many elements. `value` is a number or text, or a function of
 * each element's old value (for "scale by" edits). One edit, so one undo.
 */
export function setMany(text: string, m: EpModel, keys: string[], attr: string, value: number | string | ((old: number | string | undefined) => number | string)): EditResult & { count?: number } {
  let t = text
  let n = 0
  for (const k of keys) {
    const s = parseKey(k)
    const el = s.kind === 'node' ? m.nodes.get(s.id) : m.links.get(s.id)
    if (!el) continue
    const v = typeof value === 'function' ? value(el.attrs[attr]) : value
    const r = setAttr(t, m, s, attr, TEXT_ATTRS.has(attr) ? String(v) : v)
    if ('error' in r) return r
    t = r.text
    n++
  }
  return { text: t, count: n }
}

/** Replace a link's bends (the [VERTICES] lines), in place where they were. */
export function setVertices(text: string, id: string, verts: XY[]): EditResult {
  const lines = text.split(/\r?\n/)
  const drop: number[] = []
  eachLine(lines, (i, sec, t) => sec === 'VERTICES' && t[0] === id && drop.push(i))
  const rows = verts.map((v) => formatLine([id, fmtCoord(v[0]), fmtCoord(v[1])], ''))
  if (drop.length) {
    const at = drop[0]
    for (let j = drop.length - 1; j >= 0; j--) lines.splice(drop[j], 1)
    lines.splice(at, 0, ...rows)
  } else for (const r of rows) appendLine(lines, 'VERTICES', r)
  return { text: lines.join(eolOf(text)) }
}

/** Where to put a new bend on a link: the index in its bend list for the segment nearest `p`. */
export function bendIndex(pts: XY[], p: XY): number {
  let best = Infinity
  let at = 0
  for (let i = 0; i + 1 < pts.length; i++) {
    const d = segDist(p, pts[i], pts[i + 1])
    if (d < best) {
      best = d
      at = i
    }
  }
  return at
}

function segDist(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const L = dx * dx + dy * dy
  const u = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0
  return Math.hypot(p[0] - (a[0] + u * dx), p[1] - (a[1] + u * dy))
}

/** Turn links round: swap their start and end nodes, and their bends' order. */
export function reverseLinks(text: string, m: EpModel, ids: string[]): EditResult {
  const set = new Set(ids)
  const lines = text.split(/\r?\n/)
  eachLine(lines, (i, sec, t) => {
    if ((sec === 'PIPES' || sec === 'PUMPS' || sec === 'VALVES') && set.has(t[0]) && t.length >= 3) {
      ;[t[1], t[2]] = [t[2], t[1]]
      lines[i] = formatLine(t, commentOf(lines[i]))
    }
  })
  let r: EditResult = { text: lines.join(eolOf(text)) }
  for (const id of ids) {
    const v = m.vertices.get(id)
    if (v && v.length > 1 && !('error' in r)) r = setVertices(r.text, id, [...v].reverse())
  }
  return r
}

/** A free copy of an ID: J5 → J5_c, J5_c2… */
function copyId(m: EpModel, taken: Set<string>, id: string): string {
  for (let i = 1; ; i++) {
    const c = i === 1 ? `${id}_c` : `${id}_c${i}`
    if (!m.nodes.has(c) && !m.links.has(c) && !taken.has(c)) {
      taken.add(c)
      return c
    }
  }
}

const NODE_COPY = new Set(['JUNCTIONS', 'RESERVOIRS', 'TANKS', 'DEMANDS', 'EMITTERS', 'QUALITY'])
const LINK_COPY = new Set(['PIPES', 'PUMPS', 'VALVES'])

/**
 * Copy selected elements, moved by `offset` (model units). The ends of selected
 * links come too; links between copied nodes keep their attributes. Returns the
 * new elements' keys.
 */
export function copyElements(text: string, m: EpModel, keys: string[], offset: XY): EditResult & { keys?: string[] } {
  const nodes = new Set<string>()
  const links = new Set<string>()
  for (const k of keys) {
    const s = parseKey(k)
    if (s.kind === 'node' && m.nodes.has(s.id)) nodes.add(s.id)
    const l = s.kind === 'link' ? m.links.get(s.id) : undefined
    if (l) {
      links.add(l.id)
      nodes.add(l.from)
      nodes.add(l.to)
    }
  }
  if (!nodes.size) return { error: 'Select something to copy first.' }
  const taken = new Set<string>()
  const nid = new Map([...nodes].map((id) => [id, copyId(m, taken, id)]))
  const lid = new Map([...links].map((id) => [id, copyId(m, taken, id)]))
  const lines = text.split(/\r?\n/)
  const add: { sec: string; line: string }[] = []
  eachLine(lines, (i, sec, t) => {
    const c = commentOf(lines[i])
    if (NODE_COPY.has(sec) && nid.has(t[0])) add.push({ sec, line: formatLine([nid.get(t[0])!, ...t.slice(1)], c) })
    else if (LINK_COPY.has(sec) && lid.has(t[0])) add.push({ sec, line: formatLine([lid.get(t[0])!, nid.get(t[1]) ?? t[1], nid.get(t[2]) ?? t[2], ...t.slice(3)], c) })
    else if (sec === 'COORDINATES' && nid.has(t[0])) add.push({ sec, line: formatLine([nid.get(t[0])!, fmtCoord(Number(t[1]) + offset[0]), fmtCoord(Number(t[2]) + offset[1])], '') })
    else if (sec === 'VERTICES' && lid.has(t[0])) add.push({ sec, line: formatLine([lid.get(t[0])!, fmtCoord(Number(t[1]) + offset[0]), fmtCoord(Number(t[2]) + offset[1])], '') })
  })
  for (const a of add) appendLine(lines, a.sec, a.line)
  return { text: lines.join(eolOf(text)), keys: [...[...nid.values()].map((id) => `node:${id}`), ...[...lid.values()].map((id) => `link:${id}`)] }
}

/** Join the two pipes that meet at a junction into one pipe (lengths add; the first pipe's size and roughness stay). */
export function joinPipes(text: string, m: EpModel, junction: string): EditResult & { id?: string } {
  const j = m.nodes.get(junction)
  if (!j || j.kind !== 'junction') return { error: 'Pick a junction where two pipes meet.' }
  const touching = [...m.links.values()].filter((l) => l.from === junction || l.to === junction)
  if (touching.length !== 2 || touching.some((l) => l.kind !== 'pipe')) return { error: `${junction} joins ${touching.length} links; it needs exactly two pipes.` }
  if (Number(j.attrs['Base demand']) || 0) return { error: `${junction} has a demand; move it first, or it would be lost.` }
  const [a, b] = touching
  if (a.attrs.Diameter !== b.attrs.Diameter) return { error: `${a.id} and ${b.id} are different sizes (${a.attrs.Diameter} and ${b.attrs.Diameter}).` }
  const here = m.coords.get(junction)
  // The first pipe runs into the junction, the second out of it.
  const aStart = a.from === junction ? a.to : a.from
  const bEnd = b.from === junction ? b.to : b.from
  const av = m.vertices.get(a.id) ?? []
  const bv = m.vertices.get(b.id) ?? []
  const verts = [...(a.to === junction ? av : [...av].reverse()), ...(here ? [here] : []), ...(b.from === junction ? bv : [...bv].reverse())]
  let r: EditResult = deleteNodes(text, m, [junction])
  if ('error' in r) return r
  const len = Math.round(((Number(a.attrs.Length) || 0) + (Number(b.attrs.Length) || 0)) * 100) / 100
  r = addLink(r.text, 'pipe', a.id, aStart, bEnd, verts, { ...a.attrs, Length: len })
  return 'error' in r ? r : { text: r.text, id: a.id }
}

/** Defaults for new elements, kept in this browser. */
export type NewDefaults = { pipe: { Diameter?: number; Roughness?: number }; junction: { 'Base demand'?: number; 'Demand pattern'?: string }; valve: { Type?: string; Setting?: number } }
const DEF_KEY = 'epanet-new-defaults'
export function loadDefaults(): NewDefaults {
  try {
    const x = JSON.parse(localStorage.getItem(DEF_KEY) ?? '{}')
    return { pipe: x.pipe ?? {}, junction: x.junction ?? {}, valve: x.valve ?? {} }
  } catch {
    return { pipe: {}, junction: {}, valve: {} }
  }
}
export function saveDefaults(d: NewDefaults) {
  localStorage.setItem(DEF_KEY, JSON.stringify(d))
}
