/** Pure helpers for the Simulation options page ([OPTIONS] dates and steps, [REPORT]). */

export const REPORT_LISTS: [key: string, label: string][] = [
  ['SUBCATCHMENTS', 'Subcatchments'],
  ['NODES', 'Nodes'],
  ['LINKS', 'Links'],
]
export type Row = { values: string[]; comment?: string }

export function reportState(rows: Row[]) {
  const s: Record<string, string> = {}
  for (const r of rows) {
    const k = (r.values[0] ?? '').toUpperCase()
    const rest = r.values.slice(1)
    if (REPORT_LISTS.some(([x]) => x === k)) {
      const v = rest.join(' ').toUpperCase()
      // A list of names (maybe over several lines) counts the names.
      if (v === 'ALL' || v === 'NONE') s[k] = v
      else s[k] = String((Number(s[k]) || 0) + rest.length)
    } else if (k) s[k] = (rest[0] ?? '').toUpperCase()
  }
  return s
}

export function applyReport(rows: Row[], edits: Record<string, string>): Row[] {
  const out = rows.filter((r) => !((r.values[0] ?? '').toUpperCase() in edits))
  for (const [k, v] of Object.entries(edits)) if (v) out.push({ values: [k, v] })
  return out
}

/** MM/DD/YYYY + HH:MM:SS → the value of a datetime-local input. */
export function toLocalInput(date?: string | null, time?: string | null): string {
  if (!date) return ''
  const dp = date.replace(/-/g, '/').split('/')
  let y = 0
  let m = 0
  let d = 0
  if (dp.length === 3) {
    if (dp[0].length === 4) [y, m, d] = dp.map(Number)
    else [m, d, y] = dp.map(Number)
  }
  if (!y || !m || !d) return ''
  const tp = (time || '00:00:00').split(':')
  const hh = String(Number(tp[0] || 0)).padStart(2, '0')
  const mi = String(Number(tp[1] || 0)).padStart(2, '0')
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${hh}:${mi}`
}

export function fromLocalInput(value: string): { date: string; time: string } | null {
  const [datePart, timePart] = value.split('T')
  if (!datePart || !timePart) return null
  const [y, m, d] = datePart.split('-').map(Number)
  const [hh, mi] = timePart.split(':').map(Number)
  if (!y || !m || !d) return null
  return {
    date: `${String(m).padStart(2, '0')}/${String(d).padStart(2, '0')}/${y}`,
    time: `${String(hh || 0).padStart(2, '0')}:${String(mi || 0).padStart(2, '0')}:00`,
  }
}

/** Seconds in "H:MM:SS", "MM:SS" or plain seconds; NaN when it isn't one. */
export function seconds(t: string): number {
  const s = t.trim()
  if (!s) return NaN
  if (!s.includes(':')) return /^\d+(\.\d+)?$/.test(s) ? Number(s) : NaN
  const p = s.split(':')
  if (p.length > 3 || p.some((x) => !/^\d+$/.test(x))) return NaN
  return p.map(Number).reduce((a, x) => a * 60 + x, 0)
}

