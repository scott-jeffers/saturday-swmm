/**
 * Fire flow: how much water each hydrant (junction) can give at one moment of
 * the day while every junction stays at or above a residual pressure.
 *
 * Method: freeze the network at that time (tank levels from the run, demand
 * patterns shifted there, duration 0), solve it once without a fire (static
 * pressures) and once per hydrant with a test flow added. Each junction's drop
 * gives the flow that would bring it to the residual pressure, by the hydrant
 * flow-test relation Q_r = Q_t ((P_s − P_r) / (P_s − P_t))^0.54 (NFPA 291). The
 * hydrant's available flow is the smallest of those; the junction that sets it
 * is the limiting node.
 */
import { appendLine, formatLine, sectionBody, setAttr, setOption, setSectionBody } from './edit'
import { tokens, type EpModel } from './inp'
import type { EpanetOut } from './out'
import { clock } from './out'

export const FIRE_PATTERN = 'SSFIREFLAT'

/** The model frozen at report period `period`: one steady solve with that hour's demands and tank levels. */
export function freezeAt(text: string, model: EpModel, out: EpanetOut, period: number): string {
  let t = text
  const at = out.time(period)
  const ok = (r: { text: string } | { error: string }) => {
    if ('error' in r) throw new Error(r.error)
    return r.text
  }
  t = ok(setOption(t, 'TIMES', 'Duration', '0'))
  t = ok(setOption(t, 'TIMES', 'Pattern Start', clock(at)))
  t = ok(setOption(t, 'TIMES', 'Report Start', '0'))
  // Quality isn't needed and slows each run.
  t = ok(setOption(t, 'OPTIONS', 'Quality', 'NONE'))
  const head = out.values('node', 'head', period)
  out.nodeIds.forEach((id, i) => {
    const n = model.nodes.get(id)
    if (n?.kind !== 'tank') return
    const lvl = head[i] - Number(n.attrs.Elevation)
    const lo = Number(n.attrs['Minimum level'])
    const hi = Number(n.attrs['Maximum level'])
    if (Number.isFinite(lvl)) t = ok(setAttr(t, model, { kind: 'node', id }, 'Initial level', Math.round(Math.min(hi, Math.max(lo, lvl)) * 1000) / 1000))
  })
  // A flat pattern for the fire demand, so no demand pattern scales it.
  const pats = sectionBody(t, 'PATTERNS')
  t = ok(setSectionBody(t, 'PATTERNS', `${pats}\n ${FIRE_PATTERN}\t1`))
  return t
}

/**
 * The frozen model with a fire at `node`: `q` added (in the model's flow units,
 * before the demand multiplier). [DEMANDS] lines replace a junction's own
 * demand in EPANET, so its own demand is written there too.
 */
export function withFire(frozen: string, model: EpModel, node: string, q: number): string {
  const mult = Number(model.options['DEMAND MULTIPLIER'] ?? 1) || 1
  const lines = frozen.split(/\r?\n/)
  const own = sectionBody(frozen, 'DEMANDS')
    .split('\n')
    .map(tokens)
    .some((tk) => tk[0] === node)
  if (!own) {
    const j = model.nodes.get(node)
    const base = j ? Number(j.attrs['Base demand']) || 0 : 0
    const pat = j ? String(j.attrs['Demand pattern'] ?? '') : ''
    if (base) appendLine(lines, 'DEMANDS', formatLine(pat ? [node, String(base), pat] : [node, String(base)]))
  }
  appendLine(lines, 'DEMANDS', formatLine([node, String(q / mult), FIRE_PATTERN]))
  return lines.join('\n')
}

export type FireResult = {
  node: string
  /** Flow available at the residual pressure (cfs for US models), capped at `cap`. */
  available: number
  capped: boolean
  /** The junction whose pressure sets it (the hydrant itself or another). */
  limiting: string | null
  /** Pressure at the hydrant with the test flow. */
  residualAtTest: number
  /** Static pressure at the hydrant. */
  staticPressure: number
}

/**
 * Available flow at `node` from the static and test solves (pressures by
 * junction index in the same order). `qt` is the test flow; `pr` the residual.
 * Junctions already below `pr` without a fire are left out (they'd limit every
 * hydrant); `skip` marks them.
 */
export function availableFlow(node: string, nodeIndex: number, ids: string[], junction: boolean[], ps: Float32Array, pt: Float32Array, qt: number, pr: number, cap: number): FireResult {
  let best = Infinity
  let limiting: string | null = null
  for (let j = 0; j < ps.length; j++) {
    if (!junction[j] || ps[j] <= pr) continue
    const drop = ps[j] - pt[j]
    if (drop <= 0.01) continue
    const q = qt * Math.pow((ps[j] - pr) / drop, 0.54)
    if (q < best) {
      best = q
      limiting = ids[j]
    }
  }
  const capped = !Number.isFinite(best) || best > cap
  return { node, available: capped ? cap : best, capped, limiting: capped ? null : limiting, residualAtTest: pt[nodeIndex], staticPressure: ps[nodeIndex] }
}
