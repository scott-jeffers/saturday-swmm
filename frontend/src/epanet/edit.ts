/**
 * Editing an EPANET model by editing its .inp text, line by line. The text stays
 * the model: every edit changes only the lines it must, so comments, curves,
 * patterns, controls, rules and anything this viewer doesn't show are kept exactly
 * as they were. Undo is the previous text.
 */
import { tokens, type EpModel, type LinkKind, type NodeKind, type XY } from './inp'

export type EditResult = { text: string } | { error: string }

const SECTION: Record<NodeKind | LinkKind, string> = {
  junction: 'JUNCTIONS',
  reservoir: 'RESERVOIRS',
  tank: 'TANKS',
  pipe: 'PIPES',
  pump: 'PUMPS',
  valve: 'VALVES',
}

/** Where each attribute the inspector shows lives on its element's line (token index). */
const FIELD: Record<string, Record<string, number>> = {
  junction: { Elevation: 1, 'Base demand': 2, 'Demand pattern': 3 },
  reservoir: { 'Total head': 1, 'Head pattern': 2 },
  tank: { Elevation: 1, 'Initial level': 2, 'Minimum level': 3, 'Maximum level': 4, Diameter: 5, 'Minimum volume': 6, 'Volume curve': 7, Overflow: 8 },
  pipe: { Length: 3, Diameter: 4, Roughness: 5, 'Minor loss': 6, 'Initial status': 7 },
  valve: { Diameter: 3, Type: 4, Setting: 5, 'Minor loss': 6 },
}
/** Pump attributes are keyword pairs: HEAD curve, POWER kW/hp, SPEED, PATTERN. */
const PUMP_KEYS = ['Head', 'Power', 'Speed', 'Pattern']

/** Attributes the inspector may edit, for an element kind. */
export function editableAttrs(kind: NodeKind | LinkKind): string[] {
  return kind === 'pump' ? PUMP_KEYS : Object.keys(FIELD[kind] ?? {})
}

/** Text-valued attributes (the rest are numbers). */
export const TEXT_ATTRS = new Set(['Demand pattern', 'Head pattern', 'Volume curve', 'Overflow', 'Initial status', 'Type', 'Head', 'Pattern'])

type Lines = string[]
const split = (text: string): Lines => text.split(/\r?\n/)
const join = (l: Lines, eol: string) => l.join(eol)
const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n')
const sectionOf = (line: string) => /^\s*\[([A-Za-z_]+)\]/.exec(line)?.[1].toUpperCase() ?? null

/** Each data line's section, so edits can find lines by section and first token. */
function walk(lines: Lines, fn: (i: number, sec: string, t: string[]) => void) {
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

function findLine(lines: Lines, sec: string, match: (t: string[]) => boolean): number {
  let at = -1
  walk(lines, (i, s, t) => {
    if (at < 0 && s === sec && match(t)) at = i
  })
  return at
}

/** The comment at the end of a line (from its first `;` outside quotes), or ''. */
function commentOf(line: string): string {
  let q = false
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q
    else if (line[i] === ';' && !q) return line.slice(i)
  }
  return ''
}

const quote = (s: string) => (/\s/.test(s) ? `"${s}"` : s)

/** A data line in EPANET's own layout: tab-separated columns 16 wide, then the comment. */
export function formatLine(t: string[], comment = ';'): string {
  const out = [...t]
  while (out.length && out[out.length - 1] === '') out.pop()
  const cols = out.map((x) => quote(x === '' ? '*' : x).padEnd(16))
  return ` ${cols.join('\t')}\t${comment || ';'}`
}

/** Insert a line at the end of a section (before its trailing blank lines), making the section if it's missing. */
export function appendLine(lines: string[], sec: string, line: string): void {
  let start = -1
  for (let i = 0; i < lines.length; i++) if (sectionOf(lines[i]) === sec) start = i
  if (start < 0) {
    let end = lines.findIndex((l) => sectionOf(l) === 'END')
    if (end < 0) end = lines.length
    lines.splice(end, 0, `[${sec}]`, line, '')
    return
  }
  let i = start + 1
  while (i < lines.length && !sectionOf(lines[i])) i++
  while (i > start + 1 && !lines[i - 1].trim()) i--
  lines.splice(i, 0, line)
}

const numText = (v: number | string) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(8)))) : v)

/** Change one attribute of a node or link. */
export function setAttr(text: string, model: EpModel, sel: { kind: 'node' | 'link'; id: string }, attr: string, value: number | string): EditResult {
  const el = sel.kind === 'node' ? model.nodes.get(sel.id) : model.links.get(sel.id)
  if (!el) return { error: `${sel.id} isn’t in the model.` }
  const lines = split(text)
  const sec = SECTION[el.kind]
  const at = findLine(lines, sec, (t) => t[0] === sel.id)
  if (at < 0) return { error: `Couldn’t find ${sel.id} in [${sec}].` }
  const t = tokens(lines[at])
  const v = numText(value)
  if (el.kind === 'pump') {
    if (!PUMP_KEYS.includes(attr)) return { error: `Pumps have no ${attr}.` }
    let k = -1
    for (let i = 3; i + 1 < t.length; i += 2) if (t[i].toUpperCase() === attr.toUpperCase()) k = i
    if (v === '') {
      if (k >= 0) t.splice(k, 2)
    } else if (k >= 0) t[k + 1] = v
    else t.push(attr.toUpperCase(), v)
  } else {
    const idx = FIELD[el.kind]?.[attr]
    if (idx == null) return { error: `${attr} can’t be edited here.` }
    while (t.length <= idx) t.push('')
    t[idx] = v
    // Fill the gaps before it with EPANET's defaults.
    if (el.kind === 'pipe') for (let i = 3; i < idx; i++) if (t[i] === '') t[i] = '0'
    if (el.kind === 'tank' && idx > 6 && t[6] === '') t[6] = '0'
  }
  lines[at] = formatLine(t, commentOf(lines[at]))
  return { text: join(lines, eolOf(text)) }
}

/** Move a node: its [COORDINATES] line. */
export function moveNode(text: string, id: string, xy: XY): EditResult {
  const lines = split(text)
  const at = findLine(lines, 'COORDINATES', (t) => t[0] === id)
  const line = formatLine([id, fmtCoord(xy[0]), fmtCoord(xy[1])], '')
  if (at >= 0) lines[at] = line
  else appendLine(lines, 'COORDINATES', line)
  return { text: join(lines, eolOf(text)) }
}

const fmtCoord = (v: number) => String(Number(v.toFixed(Math.abs(v) < 1000 ? 6 : 3)))

/** The first free ID like J1, J2… (and not taken by any node or link, which share no namespace in EPANET but read better apart). */
export function nextId(model: EpModel, prefix: string): string {
  let n = 1
  for (const id of [...model.nodes.keys(), ...model.links.keys()]) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(id)
    if (m) n = Math.max(n, Number(m[1]) + 1)
  }
  while (model.nodes.has(`${prefix}${n}`) || model.links.has(`${prefix}${n}`)) n++
  return `${prefix}${n}`
}

export const ID_PREFIX: Record<NodeKind | LinkKind, string> = { junction: 'J', reservoir: 'R', tank: 'T', pipe: 'P', pump: 'PU', valve: 'V' }

/** A new node with its coordinates. `attrs` fills its line (Elevation etc.). */
export function addNode(text: string, kind: NodeKind, id: string, xy: XY, attrs: Record<string, number | string> = {}): EditResult {
  const lines = split(text)
  const t: string[] = [id]
  const f = FIELD[kind]
  const defaults: Record<NodeKind, Record<string, number | string>> = {
    junction: { Elevation: 0, 'Base demand': 0 },
    reservoir: { 'Total head': 100 },
    tank: { Elevation: 0, 'Initial level': 10, 'Minimum level': 0, 'Maximum level': 20, Diameter: 50, 'Minimum volume': 0 },
  }
  const all = { ...defaults[kind], ...attrs }
  for (const [k, i] of Object.entries(f)) if (all[k] != null) {
    while (t.length <= i) t.push('')
    t[i] = numText(all[k])
  }
  appendLine(lines, SECTION[kind], formatLine(t))
  appendLine(lines, 'COORDINATES', formatLine([id, fmtCoord(xy[0]), fmtCoord(xy[1])], ''))
  return { text: join(lines, eolOf(text)) }
}

/** A new pipe, pump or valve between two nodes, with any bends. */
export function addLink(text: string, kind: LinkKind, id: string, from: string, to: string, vertices: XY[], attrs: Record<string, number | string> = {}): EditResult {
  if (from === to) return { error: 'A link needs two different nodes.' }
  const lines = split(text)
  let t: string[]
  if (kind === 'pipe') t = [id, from, to, numText(attrs.Length ?? 100), numText(attrs.Diameter ?? 8), numText(attrs.Roughness ?? 100), numText(attrs['Minor loss'] ?? 0), String(attrs['Initial status'] ?? 'Open')]
  else if (kind === 'valve') t = [id, from, to, numText(attrs.Diameter ?? 8), String(attrs.Type ?? 'PRV'), numText(attrs.Setting ?? 50), numText(attrs['Minor loss'] ?? 0)]
  else {
    t = [id, from, to]
    if (attrs.Head) t.push('HEAD', String(attrs.Head))
    else t.push('POWER', numText(attrs.Power ?? 20))
  }
  appendLine(lines, SECTION[kind], formatLine(t))
  for (const v of vertices) appendLine(lines, 'VERTICES', formatLine([id, fmtCoord(v[0]), fmtCoord(v[1])], ''))
  return { text: join(lines, eolOf(text)) }
}

/** Lines of [CONTROLS] and [RULES] that name this ID (deleting it would break them). */
function controlsNaming(lines: Lines, id: string): number {
  let n = 0
  walk(lines, (_i, s, t) => {
    if ((s === 'CONTROLS' || s === 'RULES') && t.some((x, i) => x === id && i > 0 && ELEMENT_WORDS.has(t[i - 1].toUpperCase()))) n++
  })
  return n
}

/** Words before an element ID in controls and rules ("LINK 9 OPEN IF NODE 2 BELOW 110"). */
const ELEMENT_WORDS = new Set(['LINK', 'NODE', 'PIPE', 'PUMP', 'VALVE', 'JUNCTION', 'TANK', 'RESERVOIR'])

function removeWhere(lines: Lines, pred: (sec: string, t: string[]) => boolean): Lines {
  const drop = new Set<number>()
  walk(lines, (i, s, t) => pred(s, t) && drop.add(i))
  return lines.filter((_, i) => !drop.has(i))
}

const NODE_REFS = new Set(['COORDINATES', 'DEMANDS', 'EMITTERS', 'QUALITY', 'SOURCES', 'MIXING', 'LEAKAGE'])
const LINK_REFS = new Set(['VERTICES', 'STATUS'])

/** Delete links and their bends, status, tags, energy and reaction lines. */
export function deleteLinks(text: string, model: EpModel, ids: string[]): EditResult {
  let lines = split(text)
  for (const id of ids) {
    const n = controlsNaming(lines, id)
    if (n) return { error: `${id} is named in ${n} control or rule line${n > 1 ? 's' : ''}. Edit those first (Model setup lists them).` }
  }
  const set = new Set(ids)
  lines = removeWhere(lines, (s, t) => {
    if ((s === 'PIPES' || s === 'PUMPS' || s === 'VALVES' || LINK_REFS.has(s)) && set.has(t[0])) return true
    if (s === 'TAGS' && /^LINK$/i.test(t[0]) && set.has(t[1])) return true
    if (s === 'ENERGY' && /^PUMP$/i.test(t[0]) && set.has(t[1])) return true
    if (s === 'REACTIONS' && /^(BULK|WALL)$/i.test(t[0]) && set.has(t[1])) return true
    return false
  })
  void model
  return { text: join(lines, eolOf(text)) }
}

/** Delete nodes, the links that touch them, and every line that names them. */
export function deleteNodes(text: string, model: EpModel, ids: string[]): EditResult {
  const set = new Set(ids)
  const links = [...model.links.values()].filter((l) => set.has(l.from) || set.has(l.to)).map((l) => l.id)
  const r = deleteLinks(text, model, links)
  if ('error' in r) return r
  let lines = split(r.text)
  for (const id of ids) {
    const n = controlsNaming(lines, id)
    if (n) return { error: `${id} is named in ${n} control or rule line${n > 1 ? 's' : ''}. Edit those first (Model setup lists them).` }
  }
  lines = removeWhere(lines, (s, t) => {
    if ((s === 'JUNCTIONS' || s === 'RESERVOIRS' || s === 'TANKS' || NODE_REFS.has(s)) && set.has(t[0])) return true
    if (s === 'TAGS' && /^NODE$/i.test(t[0]) && set.has(t[1])) return true
    if (s === 'LABELS' && t.length > 3 && set.has(t[3])) return true
    return false
  })
  return { text: join(lines, eolOf(text)) }
}

/** Split a pipe at a new junction: the new node sits on the pipe and the pipe becomes two. */
export function splitPipe(text: string, model: EpModel, pipeId: string, junctionId: string, xy: XY, at: number, elevation: number): EditResult {
  const p = model.links.get(pipeId)
  if (!p || p.kind !== 'pipe') return { error: 'Only pipes can be split.' }
  const len = Number(p.attrs.Length) || 0
  let r = deleteLinks(text, model, [pipeId])
  if ('error' in r) return r
  r = addNode(r.text, 'junction', junctionId, xy, { Elevation: elevation })
  if ('error' in r) return r
  const verts = model.vertices.get(pipeId) ?? []
  const a = model.coords.get(p.from)
  const b = model.coords.get(p.to)
  // Bends before and after the split point, by distance along the pipe.
  const pts = a && b ? [a, ...verts, b] : []
  let acc = 0
  const total = pts.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]), 0) || 1
  const before: XY[] = []
  const after: XY[] = []
  for (let i = 1; i < pts.length - 1; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    ;(acc / total < at ? before : after).push(pts[i])
  }
  const attrs = { ...p.attrs }
  const second = nextIdAfter(model, pipeId)
  r = addLink(r.text, 'pipe', pipeId, p.from, junctionId, before, { ...attrs, Length: round(len * at) })
  if ('error' in r) return r
  return addLink(r.text, 'pipe', second, junctionId, p.to, after, { ...attrs, Length: round(len * (1 - at)), 'Minor loss': 0 })
}

const round = (v: number) => Math.round(v * 100) / 100

function nextIdAfter(model: EpModel, id: string): string {
  for (let i = 1; ; i++) {
    const c = `${id}_${i}`
    if (!model.links.has(c) && !model.nodes.has(c)) return c
  }
}

/** Set an [OPTIONS] or [TIMES] value (keys like "Units" or "Hydraulic Timestep"). Empty removes it. */
export function setOption(text: string, sec: 'OPTIONS' | 'TIMES', key: string, value: string): EditResult {
  const lines = split(text)
  const words = key.trim().split(/\s+/)
  const at = findLine(lines, sec, (t) => words.every((w, i) => (t[i] ?? '').toUpperCase() === w.toUpperCase()) && (words.length > 1 || !TWO_WORD_FIRST.has(`${t[0]} ${t[1] ?? ''}`.toUpperCase())))
  const line = ` ${words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ').padEnd(20)}\t${value}`
  if (at >= 0) {
    if (value.trim() === '') lines.splice(at, 1)
    else lines[at] = line
  } else if (value.trim() !== '') appendLine(lines, sec, line)
  return { text: join(lines, eolOf(text)) }
}
const TWO_WORD_FIRST = new Set(['DEMAND MULTIPLIER', 'DEMAND MODEL', 'EMITTER EXPONENT', 'EMITTER BACKFLOW', 'SPECIFIC GRAVITY', 'PATTERN TIMESTEP', 'PATTERN START', 'QUALITY TIMESTEP', 'REPORT TIMESTEP', 'REPORT START'])

/** Replace the [TITLE] text. */
export function setTitle(text: string, title: string): EditResult {
  const lines = split(text)
  const at = lines.findIndex((l) => sectionOf(l) === 'TITLE')
  const body = title.split(/\r?\n/).map((l) => l.replace(/^\[/, ' ['))
  if (at < 0) return { text: join([`[TITLE]`, ...body, '', ...lines], eolOf(text)) }
  let end = at + 1
  while (end < lines.length && !sectionOf(lines[end])) end++
  while (end > at + 1 && !lines[end - 1].trim()) end--
  lines.splice(at + 1, end - at - 1, ...body)
  return { text: join(lines, eolOf(text)) }
}

/** A section's lines as text (no header, no blank lines at either end), or '' if it's missing. */
export function sectionBody(text: string, sec: string): string {
  const out: string[] = []
  let cur = ''
  for (const l of split(text)) {
    const s = sectionOf(l)
    if (s) {
      cur = s
      continue
    }
    if (cur === sec) out.push(l)
  }
  return out.join('\n').replace(/^(\s*\n)+/, '').replace(/\s+$/, '')
}

/** The [CONTROLS] and [RULES] text. */
export function controlText(text: string): { controls: string; rules: string } {
  return { controls: sectionBody(text, 'CONTROLS'), rules: sectionBody(text, 'RULES') }
}

/** Replace the body of [CONTROLS] or [RULES] (made if missing). */
export function setSectionBody(text: string, sec: 'CONTROLS' | 'RULES' | 'PATTERNS' | 'CURVES', body: string): EditResult {
  const lines = split(text)
  const at = lines.findIndex((l) => sectionOf(l) === sec)
  const rows = body.split(/\r?\n/).map((l) => l.replace(/^\[/, ' ['))
  if (at < 0) {
    if (!body.trim()) return { text }
    let end = lines.findIndex((l) => sectionOf(l) === 'END')
    if (end < 0) end = lines.length
    lines.splice(end, 0, `[${sec}]`, ...rows, '')
    return { text: join(lines, eolOf(text)) }
  }
  let end = at + 1
  while (end < lines.length && !sectionOf(lines[end])) end++
  lines.splice(at + 1, end - at - 1, ...rows, '')
  return { text: join(lines, eolOf(text)) }
}

/** Distance between two lon/lat points, metres. */
export function metresBetween(a: [number, number], b: [number, number]): number {
  const R = 6371008.8
  const r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r
  const dLon = (b[0] - a[0]) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
