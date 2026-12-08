/**
 * SWMM control rules ([CONTROLS]), read for display and checked for edits.
 *
 *   RULE name
 *   IF   <condition>
 *   AND  <condition>      (or OR)
 *   THEN <action>
 *   AND  <action>
 *   ELSE <action>
 *   PRIORITY value
 *
 * A condition is `Object ID Attribute Relation Value`, `SIMULATION Attribute
 * Relation Value`, or a named VARIABLE / EXPRESSION; the value can itself be
 * `Object ID Attribute`. An action is `Object ID Attribute = Value`, where the
 * value can be a number, ON/OFF, OPEN/CLOSED, CURVE x, TIMESERIES x or PID a b c.
 *
 * Each rule keeps its own text, comments and all, so saving one edited rule
 * leaves every other line of the section exactly as it was.
 */

export type ObjectKind = 'node' | 'link' | 'subcatchment' | 'gage' | 'simulation' | 'variable'

export type Operand = {
  /** SWMM keyword: NODE, PUMP, SIMULATION… or a variable's name. */
  object: string
  id?: string
  attr: string
  kind: ObjectKind
}

export type Condition = {
  join: 'IF' | 'AND' | 'OR'
  left: Operand
  op: string
  right: Operand | string
}

export type Action = {
  branch: 'THEN' | 'ELSE'
  target: Operand
  value: string
}

export type Rule = {
  name: string
  /** The rule's own lines, as written. */
  text: string
  conditions: Condition[]
  actions: Action[]
  priority: number | null
  errors: string[]
}

export type ControlsDoc = {
  /** Lines before the first rule (comments, VARIABLE and EXPRESSION lines). */
  preamble: string
  rules: Rule[]
  variables: string[]
}

/*
 * What EPA SWMM 5.2 accepts, checked clause by clause against the engine
 * (swmm-toolkit 0.17). Where the manual's table and the engine differ (links
 * have no MAXDEPTH, pumps no DEPTH), the engine wins.
 */
const LINK_ATTRS = ['FLOW', 'FULLFLOW', 'DEPTH', 'FULLDEPTH', 'VELOCITY', 'LENGTH', 'SLOPE', 'STATUS', 'TIMEOPEN', 'TIMECLOSED']
const REGULATOR_ATTRS = ['FLOW', 'SETTING', 'TIMEOPEN', 'TIMECLOSED']
export const CONDITION_ATTRS: Record<string, string[]> = {
  NODE: ['DEPTH', 'MAXDEPTH', 'HEAD', 'VOLUME', 'INFLOW'],
  LINK: LINK_ATTRS,
  CONDUIT: LINK_ATTRS,
  PUMP: ['FLOW', 'STATUS', 'SETTING', 'TIMEOPEN', 'TIMECLOSED'],
  ORIFICE: REGULATOR_ATTRS,
  WEIR: REGULATOR_ATTRS,
  OUTLET: REGULATOR_ATTRS,
  GAGE: ['INTENSITY', 'n-HR_DEPTH'],
  SIMULATION: ['TIME', 'DATE', 'CLOCKTIME', 'DAY', 'MONTH', 'DAYOFYEAR'],
}
/** What an action may set on each kind of link. */
export const ACTION_ATTRS: Record<string, string[]> = {
  CONDUIT: ['STATUS'],
  PUMP: ['STATUS', 'SETTING'],
  ORIFICE: ['SETTING'],
  WEIR: ['SETTING'],
  OUTLET: ['SETTING'],
}
const ACTION_OBJ = new Set(Object.keys(ACTION_ATTRS))
const RELATIONS = new Set(['=', '<>', '<', '<=', '>', '>='])
const ATTR_WORDS = new Set([...Object.values(CONDITION_ATTRS).flat(), 'INTENSITY'])
/** Object words people reach for that SWMM doesn't read in a rule. */
const NOT_A_RULE_OBJECT: Record<string, string> = {
  JUNCTION: 'NODE',
  OUTFALL: 'NODE',
  STORAGE: 'NODE',
  DIVIDER: 'NODE',
  RAINGAGE: 'GAGE',
}

function kindOf(obj: string): ObjectKind | null {
  if (obj === 'NODE') return 'node'
  if (obj === 'GAGE') return 'gage'
  if (obj === 'SIMULATION') return 'simulation'
  if (obj in CONDITION_ATTRS) return 'link'
  return null
}

const isNum = (v: string) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(v)
const isHours = (v: string) => isNum(v) || /^\d+:\d{1,2}(:\d{1,2})?$/.test(v)
const isDate = (v: string) => /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(v) || /^\d{4}-\d{1,2}-\d{1,2}$/.test(v)
const gageDepth = (a: string) => {
  const m = /^(\d+)-HR_DEPTH$/.exec(a)
  return m ? Number(m[1]) : null
}

const stripComment = (l: string) => {
  const i = l.indexOf(';')
  return (i >= 0 ? l.slice(0, i) : l).trim()
}
const tokens = (l: string) => stripComment(l).split(/\s+/).filter(Boolean)
const isRuleLine = (l: string) => /^\s*RULE(\s|$)/i.test(l)

/**
 * Split the section into its preamble and one text block per rule. Blocks
 * keep their own trailing blank lines, so joining them with newlines gives
 * back the section exactly.
 */
function splitRaw(text: string): { preamble: string[]; blocks: string[][] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const first = lines.findIndex(isRuleLine)
  if (first < 0) return { preamble: lines, blocks: [] }
  const blocks: string[][] = []
  for (const l of lines.slice(first)) {
    if (isRuleLine(l) || !blocks.length) blocks.push([])
    blocks[blocks.length - 1].push(l)
  }
  return { preamble: lines.slice(0, first), blocks }
}

export function splitRules(text: string): { preamble: string; blocks: string[] } {
  const { preamble, blocks } = splitRaw(text)
  return { preamble: trimEnd(preamble).join('\n'), blocks: blocks.map((b) => trimEnd(b).join('\n')) }
}

function trimEnd(ls: string[]) {
  const out = [...ls]
  while (out.length && !out[out.length - 1].trim()) out.pop()
  return out
}

/** Names declared with VARIABLE or EXPRESSION in these lines. */
function declaredIn(lines: string): string[] {
  const names: string[] = []
  for (const l of lines.split('\n')) {
    const t = tokens(l)
    if (t.length >= 2 && /^(VARIABLE|EXPRESSION)$/i.test(t[0])) names.push(t[1].replace(/=.*$/, '').toUpperCase())
  }
  return names
}

export type KnownIds = {
  nodes?: Set<string>
  links?: Set<string>
  subcatchments?: Set<string>
  gages?: Set<string>
  curves?: Set<string>
  timeseries?: Set<string>
  /** Link id → its kind (conduit, pump…), to check the action's object. */
  linkKinds?: Map<string, string>
}

const oxford = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`)

function operand(t: string[], vars: Set<string>): { op: Operand; used: number } | null {
  const obj = (t[0] ?? '').toUpperCase()
  const kind = kindOf(obj)
  if (kind === 'simulation') return t.length >= 2 ? { op: { object: obj, attr: t[1].toUpperCase(), kind }, used: 2 } : null
  if (kind) return t.length >= 3 ? { op: { object: obj, id: t[1], attr: t[2].toUpperCase(), kind }, used: 3 } : null
  if (vars.has(obj)) return { op: { object: t[0], attr: '', kind: 'variable' }, used: 1 }
  return null
}

/** Why SWMM wouldn't read this operand's object word, or null. */
function objectProblem(word: string, line: number): string {
  const w = word.toUpperCase()
  if (NOT_A_RULE_OBJECT[w]) return `Line ${line}: SWMM reads ${NOT_A_RULE_OBJECT[w]} here, not ${w}.`
  if (w === 'SUBCATCH' || w === 'SUBCATCHMENT') return `Line ${line}: rules can’t watch a subcatchment; watch the node it drains to.`
  return `Line ${line}: “${word}” isn’t NODE, LINK, CONDUIT, PUMP, ORIFICE, WEIR, OUTLET, GAGE, SIMULATION or a declared variable.`
}

/** Problems with an operand's attribute, for a condition. */
function attrProblem(o: Operand, line: number): string | null {
  if (o.kind === 'variable') return null
  const allowed = CONDITION_ATTRS[o.object] ?? []
  if (o.object === 'GAGE') {
    if (o.attr === 'INTENSITY') return null
    const n = gageDepth(o.attr)
    if (n != null) return n >= 1 && n <= 48 ? null : `Line ${line}: n-HR_DEPTH takes 1 to 48 hours, not ${n}.`
  } else if (allowed.includes(o.attr)) return null
  const what = o.object === 'SIMULATION' ? 'SIMULATION' : `A ${o.object.toLowerCase()}`
  return `Line ${line}: ${what} has no ${o.attr || 'attribute'} in a rule. Use ${oxford(allowed)}.`
}

/** Problems with the value a condition compares against. */
function valueProblem(o: Operand, v: string, line: number): string | null {
  const a = o.attr
  if (o.kind === 'variable') return isNum(v) ? null : `Line ${line}: compare ${o.object} with a number or another variable.`
  if (a === 'STATUS') return /^(ON|OFF|OPEN|CLOSED)$/i.test(v) ? null : `Line ${line}: STATUS is ON, OFF, OPEN or CLOSED, not “${v}”.`
  if (a === 'TIME' || a === 'TIMEOPEN' || a === 'TIMECLOSED') return isHours(v) ? null : `Line ${line}: ${a} takes decimal hours or h:mm, not “${v}”.`
  if (a === 'CLOCKTIME') return /^\d{1,2}:\d{1,2}(:\d{1,2})?$/.test(v) || isNum(v) ? null : `Line ${line}: CLOCKTIME takes a time of day such as 22:45:00.`
  if (a === 'DATE') return isDate(v) ? null : `Line ${line}: DATE takes month/day/year, such as 06/15/2024.`
  if (a === 'DAY') return /^[1-7]$/.test(v) ? null : `Line ${line}: DAY is the day of the week, 1 (Sunday) to 7.`
  if (a === 'MONTH') return /^([1-9]|1[0-2])$/.test(v) ? null : `Line ${line}: MONTH is 1 (January) to 12.`
  if (a === 'DAYOFYEAR') return /^\d{1,3}$/.test(v) || /^\d{1,2}\/\d{1,2}$/.test(v) ? null : `Line ${line}: DAYOFYEAR is 1 to 365.`
  return isNum(v) ? null : `Line ${line}: ${a} is compared with a number, not “${v}”.`
}

/** Problems with an action's value, for the object and attribute it sets. */
function actionProblem(obj: string, attr: string, v: string, line: number, known: KnownIds): string | null {
  const up = v.toUpperCase()
  if (attr === 'STATUS') {
    const ok = obj === 'PUMP' ? ['ON', 'OFF'] : ['OPEN', 'CLOSED']
    return ok.includes(up) ? null : `Line ${line}: a ${obj.toLowerCase()}’s STATUS is ${ok.join(' or ')}, not “${v}”.`
  }
  const t = v.split(/\s+/)
  const head = t[0].toUpperCase()
  if (head === 'CURVE' || head === 'TIMESERIES') {
    if (t.length !== 2) return `Line ${line}: write ${head} and the name of one ${head === 'CURVE' ? 'curve' : 'time series'}.`
    const set = head === 'CURVE' ? known.curves : known.timeseries
    if (set && !set.has(t[1])) return `Line ${line}: there is no ${head === 'CURVE' ? 'curve' : 'time series'} ${t[1]} in the model.`
    return null
  }
  if (head === 'PID') {
    if (t.length !== 4 || !t.slice(1).every(isNum)) return `Line ${line}: PID takes three numbers: gain, integral time and derivative time (minutes).`
    return null
  }
  if (!isNum(v)) return `Line ${line}: SETTING takes a number, CURVE name, TIMESERIES name or PID kp ki kd, not “${v}”.`
  const n = Number(v)
  if ((obj === 'ORIFICE' || obj === 'WEIR') && (n < 0 || n > 1)) return `Line ${line}: an ${obj === 'WEIR' ? 'weir' : 'orifice'}’s SETTING is a fraction open, from 0 to 1.`
  if (n < 0) return `Line ${line}: SETTING can’t be negative.`
  return null
}

export function parseRule(text: string, vars: Set<string> = new Set(), known: KnownIds = {}): Rule {
  const rule: Rule = { name: '', text, conditions: [], actions: [], priority: null, errors: [] }
  let phase: 'start' | 'if' | 'then' | 'else' | 'priority' = 'start'
  // a condition line was written, even if it didn't read
  let triedCondition = false
  const err = (m: string) => rule.errors.push(m)
  const checkId = (o: Operand, line: number) => {
    if (!o.id) return
    const set = o.kind === 'node' ? known.nodes : o.kind === 'link' ? known.links : o.kind === 'gage' ? known.gages : undefined
    const noun = o.kind === 'link' && o.object !== 'LINK' ? o.object.toLowerCase() : o.kind === 'gage' ? 'rain gage' : o.kind
    if (set && set.size && !set.has(o.id)) {
      err(`Line ${line}: there is no ${noun} ${o.id} in the model.`)
      return
    }
    if (o.kind === 'link' && known.linkKinds && o.object !== 'LINK') {
      const k = known.linkKinds.get(o.id)
      if (k && k.toUpperCase() !== o.object) err(`Line ${line}: ${o.id} is a ${k}, so write ${k.toUpperCase()} ${o.id}.`)
    }
  }

  text.split('\n').forEach((raw, i) => {
    const line = i + 1
    const t = tokens(raw)
    if (!t.length) return
    const kw = t[0].toUpperCase()
    const rest = t.slice(1)
    if (kw === 'RULE') {
      if (phase !== 'start') err(`Line ${line}: a second RULE line; each rule starts with its own RULE.`)
      rule.name = rest.join(' ')
      if (!rule.name) err('The rule needs a name after RULE.')
      else if (rest.length > 1) err(`Line ${line}: a rule name can’t contain spaces.`)
      phase = 'if'
      return
    }
    if (phase === 'start') {
      err(`Line ${line}: a rule starts with RULE and its name.`)
      phase = 'if'
    }
    if (kw === 'PRIORITY') {
      const p = Number(rest[0])
      if (!Number.isFinite(p)) err(`Line ${line}: PRIORITY needs a number.`)
      else rule.priority = p
      phase = 'priority'
      return
    }
    if (phase === 'priority') {
      err(`Line ${line}: PRIORITY is the rule’s last line.`)
      return
    }
    const isCondition = kw === 'IF' || ((kw === 'AND' || kw === 'OR') && phase === 'if')
    if (isCondition) {
      triedCondition = true
      if (kw === 'IF' && rule.conditions.length) err(`Line ${line}: only the first condition starts with IF; use AND or OR.`)
      if (kw !== 'IF' && !rule.conditions.length) err(`Line ${line}: the first condition starts with IF.`)
      const l = operand(rest, vars)
      if (!l) {
        err(rest[0] && kindOf(rest[0].toUpperCase()) ? `Line ${line}: ${rest[0].toUpperCase()} needs an ID and an attribute.` : objectProblem(rest[0] ?? '', line))
        return
      }
      const op = rest[l.used]
      if (!op || !RELATIONS.has(op)) {
        err(`Line ${line}: expected a comparison (=, <>, <, <=, >, >=) after ${rest.slice(0, l.used).join(' ')}.`)
        return
      }
      const after = rest.slice(l.used + 1)
      if (!after.length) {
        err(`Line ${line}: the condition needs a value to compare with.`)
        return
      }
      const r = operand(after, vars)
      const right = r && r.used === after.length ? r.op : after.join(' ')
      const problems = [attrProblem(l.op, line), typeof right === 'string' ? null : attrProblem(right, line)].filter(Boolean) as string[]
      problems.forEach(err)
      checkId(l.op, line)
      if (typeof right !== 'string') checkId(right, line)
      else if (!problems.length) {
        const vp = valueProblem(l.op, right, line)
        if (vp) err(vp)
      }
      rule.conditions.push({ join: kw as Condition['join'], left: l.op, op, right })
      return
    }
    if (kw === 'THEN' || kw === 'ELSE' || (kw === 'AND' && (phase === 'then' || phase === 'else'))) {
      if (kw === 'THEN') {
        if (phase === 'then' || phase === 'else') err(`Line ${line}: only one THEN per rule; add more actions with AND.`)
        if (!rule.conditions.length && !triedCondition) err(`Line ${line}: THEN comes after at least one IF condition.`)
        phase = 'then'
      } else if (kw === 'ELSE') {
        if (phase !== 'then') err(`Line ${line}: ELSE comes after THEN.`)
        phase = 'else'
      }
      const obj = (rest[0] ?? '').toUpperCase()
      if (!ACTION_OBJ.has(obj)) {
        err(`Line ${line}: actions change a PUMP, ORIFICE, WEIR, OUTLET or CONDUIT, not “${rest[0] ?? ''}”.`)
        return
      }
      if (rest.length < 5 || rest[3] !== '=') {
        err(`Line ${line}: an action reads ${obj} id ${ACTION_ATTRS[obj][0]} = value.`)
        return
      }
      const attr = rest[2].toUpperCase()
      const target: Operand = { object: obj, id: rest[1], attr, kind: 'link' }
      const value = rest.slice(4).join(' ')
      if (!ACTION_ATTRS[obj].includes(attr)) err(`Line ${line}: an action sets a ${obj.toLowerCase()}’s ${oxford(ACTION_ATTRS[obj])}, not ${attr}.`)
      else {
        const p = actionProblem(obj, attr, value, line, known)
        if (p) err(p)
      }
      checkId(target, line)
      const branch = phase === 'else' ? 'ELSE' : 'THEN'
      rule.actions.push({ branch, target, value })
      return
    }
    // SWMM reads declarations anywhere; they apply from the next rule on.
    if (kw === 'VARIABLE' || kw === 'EXPRESSION') return
    err(`Line ${line}: “${t[0]}” isn’t a rule keyword (IF, AND, OR, THEN, ELSE, PRIORITY).`)
  })
  if (!rule.name && !rule.errors.length) err('The rule needs a RULE line with its name.')
  if (!rule.conditions.length && !triedCondition && !rule.errors.some((e) => e.includes('IF'))) err('The rule has no IF condition.')
  if (!rule.actions.some((a) => a.branch === 'THEN') && !rule.errors.some((e) => e.includes('THEN'))) err('The rule has no THEN action.')
  return rule
}

/** Check VARIABLE / EXPRESSION lines: each `VARIABLE name = object id attribute`. */
export function checkDeclarations(text: string, known: KnownIds = {}): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  text.split('\n').forEach((raw, i) => {
    const line = i + 1
    const s = stripComment(raw)
    if (!s) return
    const m = /^(VARIABLE|EXPRESSION)\s+(\S+?)\s*=\s*(.*)$/i.exec(s)
    if (!m) {
      errors.push(/^(VARIABLE|EXPRESSION)\b/i.test(s) ? `Line ${line}: write ${s.split(/\s/)[0].toUpperCase()} name = …` : `Line ${line}: only VARIABLE and EXPRESSION lines go above the rules.`)
      return
    }
    const [, kw, name, def] = m
    const up = name.toUpperCase()
    if (ATTR_WORDS.has(up)) errors.push(`Line ${line}: ${name} is an attribute name; pick another name.`)
    if (seen.has(up)) errors.push(`Line ${line}: ${name} is declared twice.`)
    seen.add(up)
    if (kw.toUpperCase() === 'VARIABLE') {
      const t = def.split(/\s+/).filter(Boolean)
      const o = operand(t, new Set())
      if (!o || o.used !== t.length) errors.push(`Line ${line}: a variable reads NODE id DEPTH, LINK id FLOW, SIMULATION TIME and so on.`)
      else {
        const p = attrProblem(o.op, line)
        if (p) errors.push(p)
        const set = o.op.kind === 'node' ? known.nodes : o.op.kind === 'link' ? known.links : o.op.kind === 'gage' ? known.gages : undefined
        if (o.op.id && set?.size && !set.has(o.op.id)) errors.push(`Line ${line}: there is no ${o.op.kind === 'gage' ? 'rain gage' : o.op.kind} ${o.op.id} in the model.`)
      }
    } else {
      const words = def.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []
      const fns = new Set(['ABS', 'SGN', 'STEP', 'SQRT', 'LOG', 'LOG10', 'EXP', 'SIN', 'COS', 'TAN', 'COT', 'ASIN', 'ACOS', 'ATAN', 'ACOT', 'SINH', 'COSH', 'TANH', 'COTH'])
      for (const w of words) if (!fns.has(w.toUpperCase()) && !seen.has(w.toUpperCase())) errors.push(`Line ${line}: ${w} isn’t a variable declared above it.`)
    }
  })
  return errors
}

export function parseControls(text: string, known: KnownIds = {}): ControlsDoc {
  const { preamble, blocks } = splitRules(text)
  // A variable can be used only below the line that declares it.
  const vars = new Set(declaredIn(preamble))
  const rules = blocks.map((b) => {
    const r = parseRule(b, new Set(vars), known)
    for (const n of declaredIn(b)) vars.add(n)
    return r
  })
  const seen = new Map<string, number>()
  for (const r of rules) {
    const k = r.name.toUpperCase()
    seen.set(k, (seen.get(k) ?? 0) + 1)
  }
  for (const r of rules) if (r.name && (seen.get(r.name.toUpperCase()) ?? 0) > 1) r.errors.push(`Another rule is also named ${r.name}.`)
  return { preamble, rules, variables: [...vars] }
}

/** The section with its preamble (VARIABLE / EXPRESSION lines) replaced. */
export function replacePreamble(text: string, next: string): string {
  const { blocks } = splitRaw(text)
  const head = trimEnd(next.replace(/\r\n/g, '\n').split('\n'))
  if (blocks.length && head.length) head.push('')
  return trimEnd([...head, ...blocks.flat()]).join('\n')
}

/** Move rule `index` up (-1) or down (+1); order breaks ties in priority. */
export function moveRule(text: string, index: number, by: -1 | 1): string {
  const { preamble, blocks } = splitRaw(text)
  const j = index + by
  if (j < 0 || j >= blocks.length) return text
  const gap = (b: string[]) => b.length - trimEnd(b).length
  const a = trimEnd(blocks[index])
  const b = trimEnd(blocks[j])
  const ga = gap(blocks[index])
  const gb = gap(blocks[j])
  // swap the bodies, keep the spacing where it was
  blocks[index] = [...b, ...Array(ga).fill('')]
  blocks[j] = [...a, ...Array(gb).fill('')]
  return trimEnd([...preamble, ...blocks.flat()]).join('\n')
}

/** A name like `base_2` that no rule uses yet. */
export function freeName(base: string, taken: string[]): string {
  const up = new Set(taken.map((n) => n.toUpperCase()))
  const stem = base.replace(/_\d+$/, '')
  let n = 2
  while (up.has(`${stem}_${n}`.toUpperCase())) n++
  return `${stem}_${n}`
}

/**
 * The section's text with rule `index` replaced (or removed with null, or
 * appended at -1). Every other line, blank lines included, stays as it was.
 */
export function replaceRule(text: string, index: number, ruleText: string | null): string {
  const fresh = ruleText == null ? null : ruleText.replace(/\s+$/, '').split('\n')
  if (!text.trim()) return fresh && index < 0 ? fresh.join('\n') : text
  const { preamble, blocks } = splitRaw(text)
  const next = blocks.map((b) => [...b])
  if (index < 0) {
    if (fresh) {
      // keep the spacing the file already uses between rules, with at least a blank line
      const gap = Math.max(1, next.length > 1 ? next[0].length - trimEnd(next[0]).length : 1)
      const last = next[next.length - 1]
      if (last) {
        const body = trimEnd(last)
        next[next.length - 1] = [...body, ...Array(gap).fill('')]
      } else if (trimEnd(preamble).length) preamble.push('')
      next.push(fresh)
    }
  } else if (!fresh) next.splice(index, 1)
  else {
    const old = next[index]
    next[index] = [...fresh, ...Array(old.length - trimEnd(old).length).fill('')]
  }
  return trimEnd([...preamble, ...next.flat()]).join('\n')
}

/** Every link a rule acts on → the rules that act on it. */
export function rulesByTarget(rules: Rule[]): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const r of rules)
    for (const a of r.actions) {
      const id = a.target.id!
      const list = m.get(id) ?? []
      if (!list.includes(r.name)) list.push(r.name)
      m.set(id, list)
    }
  return m
}

// ------------------------------------------------------------- display text

const ATTR: Record<string, string> = {
  DEPTH: 'depth',
  MAXDEPTH: 'max depth',
  HEAD: 'head',
  VOLUME: 'volume',
  INFLOW: 'inflow',
  FLOW: 'flow',
  FULLFLOW: 'full flow',
  FULLDEPTH: 'full depth',
  VELOCITY: 'velocity',
  LENGTH: 'length',
  SLOPE: 'slope',
  STATUS: 'status',
  SETTING: 'setting',
  TIMEOPEN: 'has been open for',
  TIMECLOSED: 'has been closed for',
  RUNOFF: 'runoff',
  GWFLOW: 'groundwater flow',
  GWELEV: 'groundwater elevation',
  SOILMOIST: 'soil moisture',
  INTENSITY: 'rain intensity',
  'INTENSITY(H)': 'rain intensity',
  TIME: 'elapsed time',
  DATE: 'date',
  CLOCKTIME: 'clock time',
  DAY: 'day of week',
  MONTH: 'month',
  DAYOFYEAR: 'day of year',
}

export const attrLabel = (a: string) => ATTR[a] ?? (/^INTENSITY|^RAINFALL/.test(a) ? 'rainfall' : a.toLowerCase())

const OP: Record<string, string> = { '=': '=', '<>': '≠', '<': '<', '<=': '≤', '>': '>', '>=': '≥' }
export const opLabel = (o: string) => OP[o] ?? o

/** Units for a compared value, where the attribute implies one. */
export function attrUnit(attr: string, us: boolean, flowUnits: string): string {
  if (['DEPTH', 'MAXDEPTH', 'HEAD', 'FULLDEPTH', 'LENGTH', 'GWELEV'].includes(attr)) return us ? 'ft' : 'm'
  if (['FLOW', 'INFLOW', 'FULLFLOW', 'RUNOFF', 'GWFLOW'].includes(attr)) return flowUnits.toLowerCase()
  if (attr === 'VELOCITY') return us ? 'ft/s' : 'm/s'
  if (attr === 'VOLUME') return us ? 'ft³' : 'm³'
  return ''
}

/** "00:02" or "0.0333" (hours) → "2 min". */
export function hoursLabel(v: string): string {
  let h: number
  if (v.includes(':')) {
    const p = v.split(':').map(Number)
    if (p.some((x) => !Number.isFinite(x))) return v
    h = p[0] + (p[1] ?? 0) / 60 + (p[2] ?? 0) / 3600
  } else {
    h = Number(v)
    if (!Number.isFinite(h)) return v
  }
  const s = Math.round(h * 3600)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.round(s / 60)} min`
  const m = Math.round(s / 60)
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
}

/** A starting rule for the editor. */
export function ruleTemplate(name: string, link?: { id: string; kind: string }, node?: string): string {
  const obj = (link?.kind ?? 'pump').toUpperCase()
  const act = obj === 'PUMP' ? 'STATUS = ON' : obj === 'CONDUIT' ? 'STATUS = OPEN' : 'SETTING = 1'
  const off = obj === 'PUMP' ? 'STATUS = OFF' : obj === 'CONDUIT' ? 'STATUS = CLOSED' : 'SETTING = 0'
  return [`RULE ${name}`, `IF NODE ${node ?? 'J1'} DEPTH > 1.0`, `THEN ${obj} ${link?.id ?? 'P1'} ${act}`, `ELSE ${obj} ${link?.id ?? 'P1'} ${off}`, 'PRIORITY 1'].join('\n')
}

export type ClauseKind = 'condition' | 'then' | 'else' | 'priority'

/**
 * Put one clause in the right place in a rule's text: a condition after the
 * last condition (IF if it is the first), an action after the last THEN or
 * ELSE action, PRIORITY at the end. `clause` is the text after the keyword.
 */
export function insertClause(text: string, kind: ClauseKind, clause: string, join: 'AND' | 'OR' = 'AND'): string {
  const lines = text.replace(/\s+$/, '').split('\n')
  let lastRule = -1
  let lastCond = -1
  let lastThen = -1
  let lastElse = -1
  let prio = -1
  let phase: 'if' | 'then' | 'else' = 'if'
  lines.forEach((l, i) => {
    const kw = (tokens(l)[0] ?? '').toUpperCase()
    if (kw === 'RULE') lastRule = i
    else if (kw === 'IF' || ((kw === 'AND' || kw === 'OR') && phase === 'if')) lastCond = i
    else if (kw === 'THEN' || (kw === 'AND' && phase === 'then')) {
      phase = 'then'
      lastThen = i
    } else if (kw === 'ELSE' || (kw === 'AND' && phase === 'else')) {
      phase = 'else'
      lastElse = i
    } else if (kw === 'PRIORITY') prio = i
  })
  const at = (i: number, line: string) => [...lines.slice(0, i + 1), line, ...lines.slice(i + 1)].join('\n')
  if (kind === 'priority') {
    if (prio >= 0) return lines.map((l, i) => (i === prio ? `PRIORITY ${clause}` : l)).join('\n')
    return [...lines, `PRIORITY ${clause}`].join('\n')
  }
  if (kind === 'condition') return at(Math.max(lastCond, lastRule), `${lastCond >= 0 ? join : 'IF'} ${clause}`)
  if (kind === 'then') return at(lastThen >= 0 ? lastThen : Math.max(lastCond, lastRule), `${lastThen >= 0 ? 'AND' : 'THEN'} ${clause}`)
  const after = lastElse >= 0 ? lastElse : lastThen >= 0 ? lastThen : Math.max(lastCond, lastRule)
  return at(after, `${lastElse >= 0 ? 'AND' : 'ELSE'} ${clause}`)
}
