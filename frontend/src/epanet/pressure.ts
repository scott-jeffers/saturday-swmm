/**
 * Pressure-driven demand and leakage, using what EPANET 2.3 already does:
 * [OPTIONS] Demand Model PDA (junctions get less than they ask when pressure
 * is low) and the [LEAKAGE] section (FAVAD leaks along each pipe: an area per
 * 100 length units that can grow with pressure). The run's report ends with a
 * flow balance that splits supply into consumer demand, deficit, emitters and
 * leakage; that's what the panel shows.
 */
import { setOption } from './edit'
import type { EpModel } from './inp'
import { cfsToModel } from './demands'

export type Balance = {
  inflow: number
  consumer: number
  deficit: number
  emitter: number
  leakage: number
  outflow: number
  storage: number
}

/** The flow balance at the end of the report (in the model's flow units), or null. */
export function readBalance(rpt: string): Balance | null {
  const i = rpt.lastIndexOf('Hydraulic Flow Balance')
  if (i < 0) return null
  const s = rpt.slice(i, i + 800)
  const num = (label: string) => {
    const m = new RegExp(`${label}:\\s*(-?[\\d.]+)`).exec(s)
    return m ? Number(m[1]) : 0
  }
  return {
    inflow: num('Total Inflow'),
    consumer: num('Consumer Demand'),
    deficit: num('Demand Deficit'),
    emitter: num('Emitter Flow'),
    leakage: num('Leakage Flow'),
    outflow: num('Total Outflow'),
    storage: num('Storage Flow'),
  }
}

/** A balance in cfs (the model's units divided out). */
export function balanceCfs(b: Balance, units: string): Balance {
  const k = 1 / cfsToModel(1, units)
  return Object.fromEntries(Object.entries(b).map(([key, v]) => [key, v * k])) as Balance
}

export type DemandModel = {
  pda: boolean
  min: number
  req: number
  exp: number
}

export function readDemandModel(m: EpModel): DemandModel {
  const o = m.options
  return {
    pda: /^PDA/i.test(o['DEMAND MODEL'] ?? ''),
    min: Number(o['MINIMUM PRESSURE'] ?? 0) || 0,
    req: Number(o['REQUIRED PRESSURE'] ?? 0) || 0,
    exp: Number(o['PRESSURE EXPONENT'] ?? 0.5) || 0.5,
  }
}

const ok = (r: { text: string } | { error: string }) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}

export function setDemandModel(text: string, d: DemandModel): string {
  let t = ok(setOption(text, 'OPTIONS', 'Demand Model', d.pda ? 'PDA' : 'DDA'))
  if (d.pda) {
    t = ok(setOption(t, 'OPTIONS', 'Minimum Pressure', String(d.min)))
    t = ok(setOption(t, 'OPTIONS', 'Required Pressure', String(d.req)))
    t = ok(setOption(t, 'OPTIONS', 'Pressure Exponent', String(d.exp)))
  }
  return t
}

/** Replace a section's body (making the section if it's missing, dropping it if `body` is empty). */
function replaceSection(text: string, sec: string, body: string[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((l) => new RegExp(`^\\s*\\[${sec}\\]`, 'i').test(l))
  if (start >= 0) {
    let end = start + 1
    while (end < lines.length && !/^\s*\[/.test(lines[end])) end++
    lines.splice(start, end - start, ...(body.length ? [`[${sec}]`, ...body, ''] : []))
  } else if (body.length) {
    let at = lines.findIndex((l) => /^\s*\[END\]/i.test(l))
    if (at < 0) at = lines.length
    lines.splice(at, 0, `[${sec}]`, ...body, '')
  }
  return lines.join(eol)
}

/** Leak area (mm² per 100 length units) and expansion (mm² per unit of pressure head) on every pipe; 0 clears. */
export function setLeakage(text: string, m: EpModel, area: number, expansion = 0): string {
  if (area <= 0 && expansion <= 0) return replaceSection(text, 'LEAKAGE', [])
  const body = [
    ';Pipe           \tArea/100      \tExpansion',
    ...[...m.links.values()].filter((l) => l.kind === 'pipe').map((l) => ` ${l.id.padEnd(16)}\t${Number(area.toPrecision(5))}\t${Number(expansion.toPrecision(5))}`),
  ]
  return replaceSection(text, 'LEAKAGE', body)
}

/** The leak area the model has now (the most common one in [LEAKAGE]), or 0. */
export function readLeakArea(text: string): number {
  const m = /^\s*\[LEAKAGE\]([\s\S]*?)(?=^\s*\[)/im.exec(text)
  if (!m) return 0
  const count = new Map<number, number>()
  for (const line of m[1].split(/\r?\n/)) {
    const t = line.split(';')[0].trim().split(/\s+/)
    if (t.length >= 2 && Number.isFinite(Number(t[1]))) count.set(Number(t[1]), (count.get(Number(t[1])) ?? 0) + 1)
  }
  let best = 0
  let n = 0
  for (const [k, c] of count) if (c > n) [best, n] = [k, c]
  return best
}

/** Leakage as a share of what's supplied to customers and leaks (0 to 1). */
export const leakShare = (b: Balance) => (b.consumer + b.leakage > 0 ? b.leakage / (b.consumer + b.leakage) : 0)

/**
 * The uniform leak area that gives `target` leakage share: bisection on a log
 * scale, one run per step (`solve` returns the run's balance).
 */
export async function fitLeakArea(
  text: string,
  m: EpModel,
  target: number,
  solve: (t: string) => Promise<Balance | null>,
  steps = 14,
  progress?: (i: number) => void,
): Promise<{ area: number; share: number }> {
  let lo = Math.log(1e-3)
  let hi = Math.log(1e4)
  let best = { area: 0, share: 0 }
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2
    const area = Math.exp(mid)
    const b = await solve(setLeakage(text, m, area))
    progress?.(i + 1)
    if (!b) {
      hi = mid
      continue
    }
    const s = leakShare(b)
    best = { area, share: s }
    if (s > target) hi = mid
    else lo = mid
  }
  return best
}

/**
 * Lower system pressure by `dp` (psi for US models, m otherwise): pressure
 * reducing valves get lower settings; with none, every reservoir's head is
 * lowered by the same head. Returns the text and what was changed.
 */
export function lowerPressure(text: string, m: EpModel, dp: number, us: boolean): { text: string; changed: string } {
  const prvs = [...m.links.values()].filter((l) => l.kind === 'valve' && String(l.attrs.Type).toUpperCase() === 'PRV')
  const lines = text.split(/\r?\n/)
  let sec = ''
  const head = us ? dp * 2.30666 : dp
  let n = 0
  for (let i = 0; i < lines.length; i++) {
    const h = /^\s*\[([A-Za-z_]+)\]/.exec(lines[i])
    if (h) {
      sec = h[1].toUpperCase()
      continue
    }
    const semi = lines[i].indexOf(';')
    const body = semi >= 0 ? lines[i].slice(0, semi) : lines[i]
    const t = body.trim().split(/\s+/)
    if (!t[0]) continue
    if (prvs.length && sec === 'VALVES' && prvs.some((v) => v.id === t[0]) && t.length >= 6) {
      // PRV settings are in pressure units already.
      t[5] = String(Math.max(0, Number((Number(t[5]) - dp).toPrecision(6))))
      n++
    } else if (!prvs.length && sec === 'RESERVOIRS' && t.length >= 2) {
      t[1] = String(Number((Number(t[1]) - head).toPrecision(7)))
      n++
    } else continue
    lines[i] = ` ${t.join('\t')}\t${semi >= 0 ? lines[i].slice(semi) : ';'}`
  }
  const changed = prvs.length
    ? `${n} pressure reducing valve${n === 1 ? '' : 's'} set ${dp} ${us ? 'psi' : 'm'} lower`
    : `${n} reservoir head${n === 1 ? '' : 's'} lowered ${Number(head.toFixed(1))} ${us ? 'ft' : 'm'}`
  return { text: lines.join(text.includes('\r\n') ? '\r\n' : '\n'), changed }
}
