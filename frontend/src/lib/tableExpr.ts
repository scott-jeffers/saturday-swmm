/**
 * Expressions for the Elements table: "select by expression" and the field calculator.
 *
 * What an engineer would type, close to a spreadsheet or QGIS:
 *   area > 0.5 and pct_imperv < 50
 *   contains(outlet, "MH0") or id = "P001"
 *   width * 1.1          round(sqrt(area * 43560), 1)
 *   if(slope < 0.5, 0.5, slope)
 *
 * Fields are named by their key (case-insensitive) or by their column label in
 * square brackets, e.g. [% impervious]. Numbers compare as numbers; text
 * compares without case. No `eval`: a small recursive-descent parser.
 */

export type Value = number | string | boolean | null

export class ExprError extends Error {
  at: number
  constructor(message: string, at = -1) {
    super(message)
    this.at = at
  }
}

type Node =
  | { t: 'lit'; v: Value }
  | { t: 'field'; name: string }
  | { t: 'un'; op: string; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; fn: string; args: Node[]; at: number }

type Tok = { k: 'num' | 'str' | 'id' | 'field' | 'op' | 'end'; v: string; at: number }

const OPS = ['>=', '<=', '!=', '<>', '==', '&&', '||', '>', '<', '=', '+', '-', '*', '/', '%', '^', '(', ')', ',', '!']

function lex(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    const at = i
    if (/[0-9.]/.test(c)) {
      const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(src.slice(i))
      if (!m) throw new ExprError(`Unexpected “${c}”`, at)
      out.push({ k: 'num', v: m[0], at })
      i += m[0].length
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      let s = ''
      while (j < src.length && src[j] !== c) s += src[j++]
      if (j >= src.length) throw new ExprError('Text is missing its closing quote', at)
      out.push({ k: 'str', v: s, at })
      i = j + 1
      continue
    }
    if (c === '[') {
      const j = src.indexOf(']', i)
      if (j < 0) throw new ExprError('Field name is missing its closing ]', at)
      out.push({ k: 'field', v: src.slice(i + 1, j).trim(), at })
      i = j + 1
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      out.push({ k: 'id', v: m[0], at })
      i += m[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) throw new ExprError(`Unexpected “${c}”`, at)
    out.push({ k: 'op', v: op, at })
    i += op.length
  }
  out.push({ k: 'end', v: '', at: src.length })
  return out
}

const KEYWORDS: Record<string, Value> = { true: true, false: false, null: null, blank: null, pi: Math.PI }

function parse(src: string): Node {
  const toks = lex(src)
  let p = 0
  const peek = () => toks[p]!
  const isOp = (...v: string[]) => peek().k === 'op' && v.includes(peek().v)
  const isWord = (...v: string[]) => peek().k === 'id' && v.includes(peek().v.toLowerCase())
  const expect = (v: string) => {
    if (!isOp(v)) throw new ExprError(peek().k === 'end' ? `Missing “${v}”` : `Expected “${v}” here`, peek().at)
    p++
  }

  const or = (): Node => {
    let a = and()
    while (isOp('||') || isWord('or')) {
      p++
      a = { t: 'bin', op: 'or', a, b: and() }
    }
    return a
  }
  const and = (): Node => {
    let a = not()
    while (isOp('&&') || isWord('and')) {
      p++
      a = { t: 'bin', op: 'and', a, b: not() }
    }
    return a
  }
  const not = (): Node => {
    if (isOp('!') || isWord('not')) {
      p++
      return { t: 'un', op: 'not', a: not() }
    }
    return cmp()
  }
  const cmp = (): Node => {
    const a = add()
    if (isOp('=', '==', '!=', '<>', '<', '<=', '>', '>=')) {
      let op = toks[p++]!.v
      if (op === '==') op = '='
      if (op === '<>') op = '!='
      return { t: 'bin', op, a, b: add() }
    }
    return a
  }
  const add = (): Node => {
    let a = mul()
    while (isOp('+', '-')) {
      const op = toks[p++]!.v
      a = { t: 'bin', op, a, b: mul() }
    }
    return a
  }
  const mul = (): Node => {
    let a = unary()
    while (isOp('*', '/', '%')) {
      const op = toks[p++]!.v
      a = { t: 'bin', op, a, b: unary() }
    }
    return a
  }
  const unary = (): Node => {
    if (isOp('-')) {
      p++
      return { t: 'un', op: 'neg', a: unary() }
    }
    if (isOp('+')) {
      p++
      return unary()
    }
    return pow()
  }
  const pow = (): Node => {
    const a = primary()
    if (isOp('^')) {
      p++
      return { t: 'bin', op: '^', a, b: unary() }
    }
    return a
  }
  const primary = (): Node => {
    const tok = peek()
    if (tok.k === 'num') {
      p++
      return { t: 'lit', v: Number(tok.v) }
    }
    if (tok.k === 'str') {
      p++
      return { t: 'lit', v: tok.v }
    }
    if (tok.k === 'field') {
      p++
      return { t: 'field', name: tok.v }
    }
    if (tok.k === 'id') {
      p++
      if (isOp('(')) {
        p++
        const args: Node[] = []
        if (!isOp(')')) {
          args.push(or())
          while (isOp(',')) {
            p++
            args.push(or())
          }
        }
        expect(')')
        return { t: 'call', fn: tok.v.toLowerCase(), args, at: tok.at }
      }
      const kw = tok.v.toLowerCase()
      if (kw in KEYWORDS) return { t: 'lit', v: KEYWORDS[kw]! }
      return { t: 'field', name: tok.v }
    }
    if (isOp('(')) {
      p++
      const e = or()
      expect(')')
      return e
    }
    if (tok.k === 'end') throw new ExprError('The expression ends too soon', tok.at)
    throw new ExprError(`Unexpected “${tok.v}”`, tok.at)
  }

  if (peek().k === 'end') throw new ExprError('Type an expression')
  const e = or()
  if (peek().k !== 'end') throw new ExprError(`Unexpected “${peek().v}”`, peek().at)
  return e
}

// ---------------------------------------------------------------- evaluation

const toNum = (v: Value): number | null => {
  if (v === null || v === '') return null
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  return Number.isFinite(n) ? n : null
}
const toStr = (v: Value): string => (v === null ? '' : typeof v === 'number' ? String(Number(v.toPrecision(12))) : String(v))
export const truthy = (v: Value): boolean => {
  if (v === null || v === '') return false
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  return !['no', 'false', '0'].includes(v.trim().toLowerCase())
}
const needNum = (v: Value, what: string): number => {
  const n = toNum(v)
  if (n === null) throw new ExprError(`${what} needs a number, got “${toStr(v)}”`)
  return n
}

function compare(op: string, a: Value, b: Value): boolean {
  const na = toNum(a)
  const nb = toNum(b)
  if (na !== null && nb !== null) {
    switch (op) {
      case '=': return Math.abs(na - nb) <= 1e-9 * Math.max(1, Math.abs(na), Math.abs(nb))
      case '!=': return !(Math.abs(na - nb) <= 1e-9 * Math.max(1, Math.abs(na), Math.abs(nb)))
      case '<': return na < nb
      case '<=': return na <= nb
      case '>': return na > nb
      default: return na >= nb
    }
  }
  if ((a === null || a === '') && (op === '<' || op === '>' || op === '<=' || op === '>=')) return false
  const sa = toStr(a).toLowerCase()
  const sb = toStr(b).toLowerCase()
  const c = sa.localeCompare(sb, undefined, { numeric: true })
  switch (op) {
    case '=': return sa === sb
    case '!=': return sa !== sb
    case '<': return c < 0
    case '<=': return c <= 0
    case '>': return c > 0
    default: return c >= 0
  }
}

type Fn = { min: number; max: number; f: (a: Value[]) => Value }
const n1 = (name: string, f: (x: number) => number): Fn => ({ min: 1, max: 1, f: ([a]) => f(needNum(a!, name)) })
const FNS: Record<string, Fn> = {
  abs: n1('abs', Math.abs),
  sqrt: n1('sqrt', Math.sqrt),
  exp: n1('exp', Math.exp),
  ln: n1('ln', Math.log),
  log: n1('log', Math.log),
  log10: n1('log10', Math.log10),
  floor: n1('floor', Math.floor),
  ceil: n1('ceil', Math.ceil),
  sin: n1('sin', Math.sin),
  cos: n1('cos', Math.cos),
  tan: n1('tan', Math.tan),
  atan: n1('atan', Math.atan),
  round: {
    min: 1,
    max: 2,
    f: ([a, d]) => {
      const x = needNum(a!, 'round')
      const k = d === undefined ? 0 : needNum(d, 'round')
      const m = 10 ** k
      return Math.round(x * m) / m
    },
  },
  pow: { min: 2, max: 2, f: ([a, b]) => needNum(a!, 'pow') ** needNum(b!, 'pow') },
  min: { min: 1, max: 99, f: (a) => Math.min(...a.map((v) => needNum(v, 'min'))) },
  max: { min: 1, max: 99, f: (a) => Math.max(...a.map((v) => needNum(v, 'max'))) },
  if: { min: 2, max: 3, f: ([c, a, b]) => (truthy(c!) ? a! : (b ?? null)) },
  num: { min: 1, max: 1, f: ([a]) => toNum(a!) },
  str: { min: 1, max: 1, f: ([a]) => toStr(a!) },
  upper: { min: 1, max: 1, f: ([a]) => toStr(a!).toUpperCase() },
  lower: { min: 1, max: 1, f: ([a]) => toStr(a!).toLowerCase() },
  trim: { min: 1, max: 1, f: ([a]) => toStr(a!).trim() },
  len: { min: 1, max: 1, f: ([a]) => toStr(a!).length },
  concat: { min: 1, max: 99, f: (a) => a.map(toStr).join('') },
  contains: { min: 2, max: 2, f: ([a, b]) => toStr(a!).toLowerCase().includes(toStr(b!).toLowerCase()) },
  startswith: { min: 2, max: 2, f: ([a, b]) => toStr(a!).toLowerCase().startsWith(toStr(b!).toLowerCase()) },
  endswith: { min: 2, max: 2, f: ([a, b]) => toStr(a!).toLowerCase().endsWith(toStr(b!).toLowerCase()) },
  replace: { min: 3, max: 3, f: ([a, b, c]) => toStr(a!).split(toStr(b!)).join(toStr(c!)) },
  isblank: { min: 1, max: 1, f: ([a]) => a === null || toStr(a!).trim() === '' },
  coalesce: { min: 1, max: 99, f: (a) => a.find((v) => v !== null && v !== '') ?? null },
}
export const FUNCTION_NAMES = Object.keys(FNS)

function evaluate(n: Node, get: (name: string) => Value): Value {
  switch (n.t) {
    case 'lit':
      return n.v
    case 'field':
      return get(n.name)
    case 'un': {
      const a = evaluate(n.a, get)
      return n.op === 'not' ? !truthy(a) : -needNum(a, 'Minus')
    }
    case 'call': {
      const fn = FNS[n.fn]!
      if (n.fn === 'if') {
        const c = evaluate(n.args[0]!, get)
        const branch = truthy(c) ? n.args[1] : n.args[2]
        return branch ? evaluate(branch, get) : null
      }
      return fn.f(n.args.map((a) => evaluate(a, get)))
    }
    case 'bin': {
      if (n.op === 'and') return truthy(evaluate(n.a, get)) && truthy(evaluate(n.b, get))
      if (n.op === 'or') return truthy(evaluate(n.a, get)) || truthy(evaluate(n.b, get))
      const a = evaluate(n.a, get)
      const b = evaluate(n.b, get)
      if (['=', '!=', '<', '<=', '>', '>='].includes(n.op)) return compare(n.op, a, b)
      if (n.op === '+') {
        // Numbers add; anything else joins as text ("MH" + 1 → "MH1").
        if (typeof a === 'number' && typeof b === 'number') return a + b
        return toStr(a) + toStr(b)
      }
      const x = needNum(a, n.op)
      const y = needNum(b, n.op)
      switch (n.op) {
        case '-': return x - y
        case '*': return x * y
        case '/':
          if (y === 0) throw new ExprError('Division by zero')
          return x / y
        case '%': return x % y
        default: return x ** y
      }
    }
  }
}

export type Compiled = {
  /** Field keys the expression reads (resolved). */
  fields: string[]
  run: (row: (key: string) => Value) => Value
}

/**
 * Parse `src` and check its field and function names against `fields`
 * (key → label). Throws {@link ExprError} with a message for people.
 */
export function compileExpr(src: string, fields: Record<string, string>): Compiled {
  const tree = parse(src)
  const byName = new Map<string, string>()
  for (const [k, label] of Object.entries(fields)) {
    byName.set(k.toLowerCase(), k)
    byName.set(label.toLowerCase(), k)
  }
  const used = new Set<string>()
  const resolve = (n: Node): Node => {
    switch (n.t) {
      case 'field': {
        const k = byName.get(n.name.toLowerCase())
        if (!k) throw new ExprError(`No column called “${n.name}”`)
        used.add(k)
        return { t: 'field', name: k }
      }
      case 'un':
        return { ...n, a: resolve(n.a) }
      case 'bin':
        return { ...n, a: resolve(n.a), b: resolve(n.b) }
      case 'call': {
        const fn = FNS[n.fn]
        if (!fn) throw new ExprError(`No function called “${n.fn}”`, n.at)
        if (n.args.length < fn.min || n.args.length > fn.max)
          throw new ExprError(`${n.fn}() takes ${fn.min === fn.max ? fn.min : `${fn.min}–${fn.max === 99 ? 'any number of' : fn.max}`} value${fn.max === 1 ? '' : 's'}`, n.at)
        return { ...n, args: n.args.map(resolve) }
      }
      default:
        return n
    }
  }
  const tree2 = resolve(tree)
  return { fields: [...used], run: (row) => evaluate(tree2, row) }
}

/** A result as the text to put in a cell: numbers lose float noise (0.1 + 0.2 → 0.3). */
export function valueToCell(v: Value): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? 'YES' : 'NO'
  if (typeof v === 'number') return Number.isFinite(v) ? String(Number(v.toPrecision(10))) : ''
  return v
}

/** A cell's text as an expression value: numeric columns give numbers (or null when blank). */
export function cellToValue(raw: string | undefined, numeric: boolean): Value {
  const t = (raw ?? '').trim()
  if (!numeric) return t
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : t
}
