/**
 * Line patches: the changes from one text to another as a short list of hunks,
 * small enough to ride in a share link. A hunk is [start line in the old text,
 * lines removed, ...lines put in their place]. Hunks are in order and apply to
 * the old text's line numbers.
 */
export type Hunk = [number, number, ...string[]]

const split = (s: string) => s.split('\n')

/**
 * The hunks that turn `a` into `b` (Myers' diff on lines). Past `maxEdits`
 * changed lines it gives one hunk from the first change to the last, which is
 * still right, only longer.
 */
export function makePatch(a: string, b: string, maxEdits = 4000): Hunk[] {
  if (a === b) return []
  const A = split(a)
  const B = split(b)
  // Trim what's the same at both ends: most edits touch a few lines.
  let pre = 0
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++
  let suf = 0
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++
  const a2 = A.slice(pre, A.length - suf)
  const b2 = B.slice(pre, B.length - suf)
  const ops = myers(a2, b2, maxEdits)
  if (!ops) return [[pre, a2.length, ...b2]]
  // ops: per old line kept (=) or deleted (-), inserts (+) carry the new line.
  const hunks: Hunk[] = []
  let i = 0
  let cur: Hunk | null = null
  for (const op of ops) {
    if (op.t === '=') {
      if (cur) hunks.push(cur)
      cur = null
      i++
      continue
    }
    if (!cur) cur = [pre + i, 0]
    if (op.t === '-') {
      cur[1]++
      i++
    } else cur.push(op.s)
  }
  if (cur) hunks.push(cur)
  return hunks
}

type Op = { t: '=' } | { t: '-' } | { t: '+'; s: string }

function myers(a: string[], b: string[], max: number): Op[] | null {
  const n = a.length
  const m = b.length
  const off = n + m
  const v = new Int32Array(2 * off + 2)
  const trace: Int32Array[] = []
  for (let d = 0; d <= Math.min(n + m, max); d++) {
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }
      v[off + k] = x
      if (x >= n && y >= m) return backtrack(trace, a, b, off, d)
    }
  }
  return null
}

function backtrack(trace: Int32Array[], a: string[], b: string[], off: number, dEnd: number): Op[] {
  const ops: Op[] = []
  let x = a.length
  let y = b.length
  for (let d = dEnd; d > 0; d--) {
    const v = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? k + 1 : k - 1
    const px = v[off + prevK]
    const py = px - prevK
    while (x > px && y > py) {
      ops.push({ t: '=' })
      x--
      y--
    }
    if (x === px) ops.push({ t: '+', s: b[--y] })
    else {
      ops.push({ t: '-' })
      x--
    }
  }
  while (x > 0 && y > 0) {
    ops.push({ t: '=' })
    x--
    y--
  }
  return ops.reverse()
}

/** Apply hunks from makePatch. Null when they don't fit the text (a different base). */
export function applyPatch(a: string, hunks: Hunk[]): string | null {
  const A = split(a)
  const out: string[] = []
  let at = 0
  for (const h of hunks) {
    const [start, del] = h
    if (!Number.isInteger(start) || !Number.isInteger(del) || start < at || del < 0 || start + del > A.length) return null
    for (let i = at; i < start; i++) out.push(A[i])
    for (let i = 2; i < h.length; i++) out.push(h[i] as string)
    at = start + del
  }
  for (let i = at; i < A.length; i++) out.push(A[i])
  return out.join('\n')
}

/** Hunks read from a link: well formed or null. */
export function cleanPatch(raw: unknown, maxLines = 200_000): Hunk[] | null {
  if (!Array.isArray(raw)) return null
  let lines = 0
  const out: Hunk[] = []
  for (const h of raw) {
    if (!Array.isArray(h) || h.length < 2 || !Number.isInteger(h[0]) || !Number.isInteger(h[1]) || h[0] < 0 || h[1] < 0) return null
    if (!h.slice(2).every((s) => typeof s === 'string')) return null
    lines += h.length - 2
    if (lines > maxLines) return null
    out.push(h as Hunk)
  }
  return out
}
