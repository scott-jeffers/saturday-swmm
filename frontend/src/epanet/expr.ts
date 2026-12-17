/**
 * A small expression language for the Table: `Pressure < 35 and Elevation > 400`,
 * `Diameter * 1.1`, `Type = PRV`. Column names may hold spaces; they are matched
 * case-insensitively, longest first. Words that aren't columns are text.
 */
export type Value = number | string | boolean | null
export type Expr = (row: (col: number) => Value) => Value

type Tok = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'col'; v: number } | { t: 'op'; v: string }

export class ExprError extends Error {}

function lex(src: string, cols: string[]): Tok[] {
  const order = cols.map((c, i) => ({ c: c.toLowerCase(), i })).filter((x) => x.c).sort((a, b) => b.c.length - a.c.length)
  const out: Tok[] = []
  let i = 0
  const s = src
  const lower = s.toLowerCase()
  const isWord = (ch: string | undefined) => !!ch && /[A-Za-z0-9_.]/.test(ch)
  while (i < s.length) {
    const ch = s[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }
    const two = s.slice(i, i + 2)
    if (['<=', '>=', '!=', '<>', '=='].includes(two)) {
      out.push({ t: 'op', v: two === '<>' ? '!=' : two === '==' ? '=' : two })
      i += 2
      continue
    }
    if ('<>=+-*/()'.includes(ch)) {
      out.push({ t: 'op', v: ch })
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      const j = s.indexOf(ch, i + 1)
      if (j < 0) throw new ExprError('A quote isn’t closed.')
      out.push({ t: 'str', v: s.slice(i + 1, j) })
      i = j + 1
      continue
    }
    // A column name (longest match, ending at a word boundary)?
    const hit = order.find((o) => lower.startsWith(o.c, i) && !isWord(s[i + o.c.length]))
    if (hit) {
      out.push({ t: 'col', v: hit.i })
      i += hit.c.length
      continue
    }
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(s.slice(i))
    if (m && !isWord(s[i + m[0].length])) {
      out.push({ t: 'num', v: Number(m[0]) })
      i += m[0].length
      continue
    }
    const w = /^[^\s<>=!+\-*/()"']+/.exec(s.slice(i))![0]
    const lw = w.toLowerCase()
    if (lw === 'and' || lw === 'or' || lw === 'not') out.push({ t: 'op', v: lw })
    else out.push({ t: 'str', v: w })
    i += w.length
  }
  return out
}

const num = (v: Value): number | null => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const truthy = (v: Value) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : v != null && v !== '')

function compare(a: Value, op: string, b: Value): boolean {
  const x = num(a)
  const y = num(b)
  if (x != null && y != null) {
    return op === '<' ? x < y : op === '<=' ? x <= y : op === '>' ? x > y : op === '>=' ? x >= y : op === '=' ? x === y : x !== y
  }
  const p = String(a ?? '').toLowerCase()
  const q = String(b ?? '').toLowerCase()
  if (op === '=') return p === q
  if (op === '!=') return p !== q
  if (a == null || b == null) return false
  return op === '<' ? p < q : op === '<=' ? p <= q : op === '>' ? p > q : p >= q
}

/** Parse an expression over the given column names. Throws ExprError with a plain message. */
export function parseExpr(src: string, cols: string[]): Expr {
  const toks = lex(src, cols)
  if (!toks.length) throw new ExprError('Type an expression, such as Pressure < 35.')
  let i = 0
  const peek = () => toks[i]
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v
  const take = (v: string) => {
    if (!isOp(v)) throw new ExprError(`Expected “${v}”.`)
    i++
  }
  const or = (): Expr => {
    let l = and()
    while (isOp('or')) {
      i++
      const a = l
      const b = and()
      l = (r) => truthy(a(r)) || truthy(b(r))
    }
    return l
  }
  const and = (): Expr => {
    let l = not()
    while (isOp('and')) {
      i++
      const a = l
      const b = not()
      l = (r) => truthy(a(r)) && truthy(b(r))
    }
    return l
  }
  const not = (): Expr => {
    if (isOp('not')) {
      i++
      const a = not()
      return (r) => !truthy(a(r))
    }
    return cmp()
  }
  const cmp = (): Expr => {
    const l = add()
    const t = peek()
    if (t?.t === 'op' && ['<', '<=', '>', '>=', '=', '!='].includes(t.v)) {
      i++
      const r = add()
      return (row) => compare(l(row), t.v, r(row))
    }
    return l
  }
  const arith = (a: Expr, b: Expr, op: string): Expr => (r) => {
    const x = num(a(r))
    const y = num(b(r))
    if (x == null || y == null) return null
    return op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : y === 0 ? null : x / y
  }
  const add = (): Expr => {
    let l = mul()
    while (isOp('+') || isOp('-')) {
      const op = (toks[i++] as { v: string }).v
      l = arith(l, mul(), op)
    }
    return l
  }
  const mul = (): Expr => {
    let l = unary()
    while (isOp('*') || isOp('/')) {
      const op = (toks[i++] as { v: string }).v
      l = arith(l, unary(), op)
    }
    return l
  }
  const unary = (): Expr => {
    if (isOp('-')) {
      i++
      const a = unary()
      return (r) => {
        const x = num(a(r))
        return x == null ? null : -x
      }
    }
    return atom()
  }
  const atom = (): Expr => {
    const t = peek()
    if (!t) throw new ExprError('The expression ends too soon.')
    if (t.t === 'op' && t.v === '(') {
      i++
      const e = or()
      take(')')
      return e
    }
    i++
    if (t.t === 'num') return () => t.v
    if (t.t === 'str') return () => t.v
    if (t.t === 'col') return (r) => r(t.v)
    throw new ExprError(`“${t.v}” is out of place.`)
  }
  const e = or()
  if (i < toks.length) {
    const t = toks[i]
    throw new ExprError(`I don’t understand “${t.t === 'col' ? cols[t.v] : String(t.v)}” there.`)
  }
  return e
}

export const isTrue = truthy
export const asNumber = num
