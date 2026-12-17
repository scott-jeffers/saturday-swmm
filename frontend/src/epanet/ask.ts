/**
 * Ask the model: plain-English questions answered from the network and its
 * results, in the browser, with no AI service. A small grammar picks out
 * what to measure (pressure, flow, diameter…), on what (junctions, pipes…),
 * which statistic (lowest, highest, average, total, how many), a filter
 * (below 40, between 4 and 8, larger than 12 in) and when (at 7 am, now,
 * over the run). Answers name the elements so they can be shown on the map.
 */
import type { EpModel, LinkKind, NodeKind } from './inp'
import { clock, type EpanetOut, type LinkVar, type NodeVar } from './out'
import { runStats } from './stats'

export type Answer = { text: string; nodes: string[]; links: string[]; focus?: { kind: 'node' | 'link'; id: string } }
export type AskContext = { model: EpModel; out: EpanetOut | null; period: number; us: boolean }

type Kind = 'node' | 'link'
type Measure = { kind: Kind; key: string; label: string; result?: NodeVar | LinkVar; attr?: string; unit: (c: AskContext) => string; abs?: boolean }

const MEASURES: [RegExp, Measure][] = [
  [/\bpressures?\b|\bpsi\b/, { kind: 'node', key: 'pressure', label: 'pressure', result: 'pressure', unit: (c) => c.out?.pressureUnit ?? (c.us ? 'psi' : 'm') }],
  [/\b(heads?|hgl|hydraulic grade)\b/, { kind: 'node', key: 'head', label: 'head', result: 'head', unit: (c) => (c.us ? 'ft' : 'm') }],
  [/\b(demands?|use|usage|consumption|draws?)\b/, { kind: 'node', key: 'demand', label: 'demand', result: 'demand', unit: (c) => c.out?.flowUnit ?? (c.us ? 'cfs' : '') }],
  [/\b(chlorine|quality|concentration|water age|age)\b/, { kind: 'node', key: 'quality', label: 'water quality', result: 'quality', unit: (c) => c.out?.unit('node', 'quality') ?? '' }],
  [/\b(elevations?|heights?|altitude|ground)\b/, { kind: 'node', key: 'elevation', label: 'elevation', attr: 'Elevation', unit: (c) => (c.us ? 'ft' : 'm') }],
  [/\b(levels?)\b/, { kind: 'node', key: 'level', label: 'tank level', result: 'head', unit: (c) => (c.us ? 'ft' : 'm') }],
  [
    /\b(velocity|velocities|speed|fast|faster|fastest|slow|slower|slowest|ft\/s|m\/s)\b/,
    { kind: 'link', key: 'velocity', label: 'velocity', result: 'velocity', unit: (c) => (c.us ? 'ft/s' : 'm/s'), abs: true },
  ],
  [/\b(flows?|flowing|carr(y|ies))\b/, { kind: 'link', key: 'flow', label: 'flow', result: 'flow', unit: (c) => c.out?.flowUnit ?? (c.us ? 'cfs' : ''), abs: true }],
  [/\b(head ?loss|friction loss|losses)\b/, { kind: 'link', key: 'headloss', label: 'head loss', result: 'headloss', unit: (c) => (c.us ? 'ft/1000 ft' : 'm/km') }],
  [
    /\b(diameters?|sizes?|bigg?est pipe|smallest pipe|wide|widest|narrow|\d+ ?(in|inch|inches|mm))\b/,
    { kind: 'link', key: 'diameter', label: 'diameter', attr: 'Diameter', unit: (c) => (c.us ? 'in' : 'mm') },
  ],
  [/\b(lengths?|long|longest|shortest|miles?|km)\b/, { kind: 'link', key: 'length', label: 'length', attr: 'Length', unit: (c) => (c.us ? 'ft' : 'm') }],
  [/\b(roughness|c-?factor|c value|hazen)\b/, { kind: 'link', key: 'roughness', label: 'roughness', attr: 'Roughness', unit: () => '' }],
]

const NODE_WORDS: [RegExp, NodeKind | 'node'][] = [
  [/\b(junctions?|hydrants?|customers?)\b/, 'junction'],
  [/\btanks?\b/, 'tank'],
  [/\breservoirs?|sources?\b/, 'reservoir'],
  [/\bnodes?\b/, 'node'],
]
const LINK_WORDS: [RegExp, LinkKind | 'link'][] = [
  [/\b(pipes?|mains?)\b/, 'pipe'],
  [/\bpumps?\b/, 'pump'],
  [/\bvalves?|prvs?\b/, 'valve'],
  [/\blinks?\b/, 'link'],
]

const fmt = (v: number) => (!Number.isFinite(v) ? '—' : Math.abs(v) >= 1000 ? Math.round(v).toLocaleString() : String(Number(v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2))))

/** "7am", "7:30 pm", "14:00", "hour 6" → seconds after midnight. */
function timeOf(q: string): number | null {
  const m = /\b(?:at|by|around)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b|\bhour\s+(\d{1,3})\b|\b(noon|midnight)\b/.exec(q)
  if (!m) return null
  if (m[5]) return m[5] === 'noon' ? 12 * 3600 : 0
  if (m[4]) return Number(m[4]) * 3600
  let h = Number(m[1])
  if (m[3] === 'pm' && h < 12) h += 12
  if (m[3] === 'am' && h === 12) h = 0
  if (!m[3] && !m[2] && h > 24) return null
  return h * 3600 + Number(m[2] ?? 0) * 60
}

function periodAt(out: EpanetOut, sec: number): number {
  let best = 0
  let d = Infinity
  for (let p = 0; p < out.periods; p++) {
    const t = out.time(p) % 86400
    const e = Math.abs(t - sec)
    if (e < d) [d, best] = [e, p]
  }
  return best
}

export const EXAMPLES = [
  'Where is the lowest pressure?',
  'Which pipes are faster than 5 ft/s at 7 am?',
  'How many junctions are below 40 psi over the run?',
  'Total demand',
  'Biggest pipe',
  'How long are the pipes?',
  'Tell me about the tank',
]

export function ask(question: string, c: AskContext): Answer {
  const q = ` ${question
    .toLowerCase()
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ')} `
  const m = c.model
  const none = (text: string): Answer => ({ text, nodes: [], links: [] })

  // About one element by ID ("pressure at J12", "tell me about P5").
  const words = question.replace(/[?!,]/g, ' ').split(/\s+/).filter(Boolean)
  // A number is an ID only where an ID would go ("at 12", "pipe 12"), not "between 8 and 12 in".
  const BEFORE = /^(at|about|for|of|node|junction|pipe|link|tank|pump|valve|hydrant|through|in|is|reservoir|main)$/i
  const UNIT = /^(in|inch|inches|mm|psi|ft|feet|m|cfs|gpm|ft\/s|m\/s|%|am|pm|percent|mg\/l)$/i
  const isId = (w: string, i: number) =>
    (m.nodes.has(w) || m.links.has(w)) && (!/^\d+(\.\d+)?$/.test(w) || (BEFORE.test(words[i - 1] ?? '') && !UNIT.test(words[i + 1] ?? '') && !/^(and|between|than)$/i.test(words[i - 1] ?? '')))
  const idWord = words.find((w, i) => isId(w, i) && !/^\d/.test(w)) ?? words.find((w, i) => isId(w, i))
  const measure = MEASURES.find(([re]) => re.test(q))?.[1] ?? null
  const when = timeOf(q)
  const out = c.out
  const p = out && when != null ? periodAt(out, when) : c.period
  const overRun = /\b(over the (run|day|simulation)|ever|at any (time|point)|all day|worst|during)\b/.test(q)
  const stat: 'min' | 'max' | 'mean' | 'sum' | 'count' | null = /\bhow many\b|\bcount\b|\bnumber of\b/.test(q)
    ? 'count'
    : /\b(total|sum|altogether|combined)\b/.test(q)
      ? 'sum'
      : /\b(average|mean|typical)\b/.test(q)
        ? 'mean'
        : /\b(lowest|minimum|min|least|smallest|shortest|slowest|worst pressure|lowest)\b/.test(q)
          ? 'min'
          : /\b(highest|maximum|max|most|biggest|largest|longest|fastest|greatest|top)\b/.test(q)
            ? 'max'
            : null
  const whenText = (mode: 'now' | 'min' | 'max' | 'mean') => (!out ? '' : mode === 'now' ? ` at ${clock(out.time(p))}` : ' over the run')

  if (idWord && !stat) {
    const n = m.nodes.get(idWord)
    const l = n ? undefined : m.links.get(idWord)
    const kind: Kind = n ? 'node' : 'link'
    const parts: string[] = []
    if (n) {
      parts.push(`${idWord} is a ${n.kind}`)
      if (n.attrs.Elevation != null) parts.push(`elevation ${fmt(Number(n.attrs.Elevation))} ${c.us ? 'ft' : 'm'}`)
      if (n.kind === 'junction') parts.push(`base demand ${n.attrs['Base demand']} (model units)`)
    } else if (l) {
      parts.push(`${idWord} is a ${l.kind} from ${l.from} to ${l.to}`)
      if (l.kind === 'pipe') parts.push(`${fmt(Number(l.attrs.Length))} ${c.us ? 'ft' : 'm'} of ${l.attrs.Diameter} ${c.us ? 'in' : 'mm'}, roughness ${l.attrs.Roughness}`)
    }
    if (out) {
      const i = (kind === 'node' ? out.nodeIds : out.linkIds).indexOf(idWord)
      const vars: (NodeVar | LinkVar)[] = measure?.result && measure.kind === kind ? [measure.result] : kind === 'node' ? ['pressure', 'demand'] : ['flow', 'velocity']
      for (const v of vars) {
        const u = out.unit(kind, v)
        const s = runStats(out, kind, v, kind === 'link' && v === 'flow')
        parts.push(`${v} ${fmt(out.values(kind, v, p)[i])} ${u} at ${clock(out.time(p))} (${fmt(s.min[i])} to ${fmt(s.max[i])} over the run)`)
      }
    }
    return { text: `${parts.join('; ')}.`, nodes: n ? [idWord] : [], links: l ? [idWord] : [], focus: { kind, id: idWord } }
  }

  // Which elements?
  const nodeKind = NODE_WORDS.find(([re]) => re.test(q))?.[1]
  const linkKind = LINK_WORDS.find(([re]) => re.test(q))?.[1]
  let kind: Kind = measure?.kind ?? (linkKind && !nodeKind ? 'link' : 'node')
  if (!measure && linkKind && !nodeKind) kind = 'link'
  const sub =
    kind === 'node' ? (nodeKind && nodeKind !== 'node' ? nodeKind : measure?.key === 'level' ? 'tank' : measure?.result ? 'junction' : null) : linkKind && linkKind !== 'link' ? linkKind : 'pipe'
  const ids = kind === 'node' ? [...m.nodes.values()].filter((n) => !sub || n.kind === sub).map((n) => n.id) : [...m.links.values()].filter((l) => !sub || l.kind === sub).map((l) => l.id)
  const noun = (n: number) => `${sub ?? (kind === 'node' ? 'node' : 'link')}${n === 1 ? '' : 's'}`

  // "How many pumps", "how long are the pipes" without a measure filter.
  if (!measure || /\bhow long\b/.test(q) || (stat === 'count' && !/\b(below|under|above|over|less|more|greater|between|faster|slower|bigger|smaller|larger|lower|higher)\b/.test(q))) {
    if (measure?.key === 'length' || /\bhow long\b/.test(q)) {
      const L = ids.reduce((s, id) => s + (Number(m.links.get(id)?.attrs.Length) || 0), 0)
      return none(`${ids.length.toLocaleString()} ${noun(ids.length)}, ${c.us ? `${fmt(L / 5280)} miles (${Math.round(L).toLocaleString()} ft)` : `${fmt(L / 1000)} km`} in all.`)
    }
    if (!measure && /\b(tell me about|describe|summar|overview)\b/.test(q) && sub && ids.length <= 5) {
      const parts = ids.map((id) => ask(`tell me about ${id}`, c).text)
      return { text: parts.join(' '), nodes: kind === 'node' ? ids : [], links: kind === 'link' ? ids : [] }
    }
    if (!measure) return { text: `${ids.length.toLocaleString()} ${noun(ids.length)}.`, nodes: kind === 'node' ? ids : [], links: kind === 'link' ? ids : [] }
  }

  // Values for each element.
  let values: Map<string, number>
  let mode: 'now' | 'min' | 'max' | 'mean' = 'now'
  if (measure.attr) {
    values = new Map(ids.map((id) => [id, Number((kind === 'node' ? m.nodes.get(id) : m.links.get(id))?.attrs[measure.attr!])]))
  } else {
    if (!out) return none('Run the model first: that needs results.')
    const list = kind === 'node' ? out.nodeIds : out.linkIds
    const idx = new Map(list.map((id, i) => [id, i]))
    // "Lowest pressure" means the lowest at any time unless a time is given; filters use now unless "over the run".
    if (when == null && (overRun || stat === 'min' || stat === 'max')) mode = stat === 'max' || /\b(highest|max|most|fastest)\b/.test(q) ? 'max' : 'min'
    if (when == null && overRun && /\b(below|under|less|lower|slower)\b/.test(q)) mode = 'min'
    if (when == null && overRun && /\b(above|over \d|more|greater|higher|faster)\b/.test(q)) mode = 'max'
    const arr = mode === 'now' ? out.values(kind, measure.result!, p) : runStats(out, kind, measure.result!, !!measure.abs)[mode]
    const elev = (id: string) => Number(m.nodes.get(id)?.attrs.Elevation) || 0
    values = new Map(ids.filter((id) => idx.has(id)).map((id) => [id, (measure.abs ? Math.abs(arr[idx.get(id)!]) : arr[idx.get(id)!]) - (measure.key === 'level' ? elev(id) : 0)]))
  }
  const u = measure.unit(c)
  const tw = measure.attr ? '' : whenText(mode)

  // A filter: below / above / between.
  const num = '(-?\\d+(?:\\.\\d+)?)'
  const between = new RegExp(`\\bbetween ${num} and ${num}`).exec(q)
  const below = new RegExp(`\\b(?:below|under|less than|lower than|slower than|smaller than|<)\\s*${num}`).exec(q)
  const above = new RegExp(`\\b(?:above|over|more than|greater than|higher than|faster than|bigger than|larger than|>)\\s*${num}`).exec(q)
  let pick = [...values].filter(([, v]) => Number.isFinite(v))
  let filt = ''
  if (between) {
    const [a, b] = [Number(between[1]), Number(between[2])].sort((x, y) => x - y)
    pick = pick.filter(([, v]) => v >= a && v <= b)
    filt = ` with ${measure.label} between ${a} and ${b} ${u}`
  } else if (below) {
    pick = pick.filter(([, v]) => v < Number(below[1]))
    filt = ` with ${measure.label} below ${below[1]} ${u}`
  } else if (above) {
    pick = pick.filter(([, v]) => v > Number(above[1]))
    filt = ` with ${measure.label} above ${above[1]} ${u}`
  }
  const show = (list: [string, number][]) => ({ nodes: kind === 'node' ? list.map(([id]) => id) : [], links: kind === 'link' ? list.map(([id]) => id) : [] })
  if (filt) {
    pick.sort((x, y) => (below ? x[1] - y[1] : y[1] - x[1]))
    const top = pick.slice(0, 8).map(([id, v]) => `${id} (${fmt(v)})`)
    return {
      text: `${pick.length.toLocaleString()} of ${values.size.toLocaleString()} ${noun(values.size)}${filt}${tw}.${pick.length ? ` ${below ? 'Lowest' : 'Highest'}: ${top.join(', ')}${pick.length > 8 ? '…' : ''}.` : ''}`,
      ...show(pick),
    }
  }
  if (!pick.length) return none(`No ${measure.label} values for ${noun(2)}.`)
  if (stat === 'sum' || (stat === null && measure.key === 'demand' && /\btotal|all\b/.test(q))) {
    const s = pick.reduce((a, [, v]) => a + v, 0)
    return { text: `Total ${measure.label}${tw}: ${fmt(s)} ${u} across ${pick.length.toLocaleString()} ${noun(pick.length)}.`, nodes: [], links: [] }
  }
  if (stat === 'mean') {
    const s = pick.reduce((a, [, v]) => a + v, 0) / pick.length
    return none(`Average ${measure.label}${tw}: ${fmt(s)} ${u} over ${pick.length.toLocaleString()} ${noun(pick.length)}.`)
  }
  const wantMax = stat === 'max' || (stat === null && /\b(fast|big|large|long|high|most)\b/.test(q))
  pick.sort((x, y) => (wantMax ? y[1] - x[1] : x[1] - y[1]))
  const [id, v] = pick[0]
  const next = pick.slice(1, 5).map(([i, x]) => `${i} (${fmt(x)})`)
  return {
    text: `${wantMax ? 'Highest' : 'Lowest'} ${measure.label}${tw}: ${fmt(v)} ${u} at ${id}.${next.length ? ` Next: ${next.join(', ')}.` : ''}`,
    ...show(pick.slice(0, 5)),
    focus: { kind, id },
  }
}
