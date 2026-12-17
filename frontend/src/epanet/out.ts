/**
 * Reads EPANET's binary results (.out), as written by EPANET 2.2 / 2.3.
 * Layout from OWA EPANET src/outfile/src/epanet_output.c: a fixed 884-byte
 * prolog, IDs (32 bytes each), network tables, a pump energy block, then per
 * report period 4 node values and 8 link values (float32), and a 28-byte epilog.
 *
 * Flows are turned into cfs for US models (Saturday-SWMM never shows gpm);
 * metric models keep their own units.
 */

const MAGIC = 516114521
const PROLOG = 884
const ID = 32

export const FLOW_UNITS = ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD', 'LPS', 'LPM', 'MLD', 'CMH', 'CMD', 'CMS'] as const
const PRESS_UNITS = ['psi', 'kPa', 'm', 'bar', 'ft']
/** Multiply a US flow by this to get cfs. */
const TO_CFS: Record<string, number> = { CFS: 1, GPM: 1 / 448.831169, MGD: 1.5472286, IMGD: 1.8581441, AFD: 0.50416667 }

export type NodeVar = 'demand' | 'head' | 'pressure' | 'quality'
export type LinkVar = 'flow' | 'velocity' | 'headloss' | 'quality' | 'status' | 'setting' | 'reaction' | 'friction'
export const NODE_VARS: NodeVar[] = ['demand', 'head', 'pressure', 'quality']
export const LINK_VARS: LinkVar[] = ['flow', 'velocity', 'headloss', 'quality', 'status', 'setting', 'reaction', 'friction']

/** Link status codes in the results (EPANET's StatusType). */
export const STATUS_TEXT = ['Closed (head too high)', 'Temporarily closed', 'Closed', 'Open', 'Active', 'Open (flow too high)', 'Open (check valve)', 'Open (pressure too low)']

export class EpanetOutError extends Error {}

/**
 * One pump's energy over the run, from the results file. kWh per 1,000 ft³
 * pumped for US models (EPANET writes kWh per million gallons), kWh/m³ else.
 */
export type PumpEnergy = { id: string; utilization: number; efficiency: number; kwhPerVolume: number; avgKw: number; peakKw: number; costPerDay: number }

/** kWh per million gallons → kWh per 1,000 ft³. */
const MGAL_TO_KFT3 = 1000 / 133680.556

export class EpanetOut {
  readonly nNodes: number
  readonly nTanks: number
  readonly nLinks: number
  readonly nPumps: number
  readonly qualityKind: 'none' | 'chemical' | 'age' | 'trace'
  readonly flowUnits: string
  readonly us: boolean
  readonly pressureUnit: string
  readonly reportStart: number
  readonly reportStep: number
  readonly duration: number
  readonly periods: number
  readonly chemName: string
  readonly chemUnits: string
  readonly nodeIds: string[] = []
  readonly linkIds: string[] = []
  readonly warnings: boolean
  readonly pumps: PumpEnergy[] = []
  readonly demandCharge: number
  private readonly f: Float32Array
  private readonly start: number
  private readonly perPeriod: number
  private readonly flowScale: number

  constructor(buf: ArrayBuffer) {
    if (buf.byteLength < PROLOG + 28) throw new EpanetOutError('This file is too small to be EPANET results.')
    const dv = new DataView(buf)
    const i = (o: number) => dv.getInt32(o, true)
    const end = buf.byteLength
    if (i(0) !== MAGIC || i(end - 4) !== MAGIC) throw new EpanetOutError('This isn’t a complete EPANET results file. The run may not have finished.')
    this.nNodes = i(8)
    this.nTanks = i(12)
    this.nLinks = i(16)
    this.nPumps = i(20)
    this.qualityKind = (['none', 'chemical', 'age', 'trace'] as const)[i(28)] ?? 'none'
    this.flowUnits = FLOW_UNITS[i(36)] ?? 'GPM'
    this.us = i(36) <= 4
    this.pressureUnit = PRESS_UNITS[i(40)] ?? 'psi'
    this.reportStart = i(48)
    this.reportStep = i(52)
    this.duration = i(56)
    const td = new TextDecoder('latin1')
    const str = (o: number, n: number) => td.decode(new Uint8Array(buf, o, n)).replace(/\0.*$/s, '').trim()
    this.chemName = str(60 + 240 + 520, 32)
    this.chemUnits = str(60 + 240 + 520 + 32, 32)
    let o = PROLOG
    for (let k = 0; k < this.nNodes; k++, o += ID) this.nodeIds.push(str(o, ID))
    for (let k = 0; k < this.nLinks; k++, o += ID) this.linkIds.push(str(o, ID))
    o += 4 * (3 * this.nLinks + 2 * this.nTanks + this.nNodes + 2 * this.nLinks)
    for (let k = 0; k < this.nPumps; k++, o += 28) {
      const fl = (n: number) => dv.getFloat32(o + 4 + 4 * n, true)
      this.pumps.push({
        id: this.linkIds[i(o) - 1] ?? String(i(o)),
        utilization: fl(0),
        efficiency: fl(1),
        kwhPerVolume: this.us ? fl(2) * MGAL_TO_KFT3 : fl(2),
        avgKw: fl(3),
        peakKw: fl(4),
        costPerDay: fl(5),
      })
    }
    this.demandCharge = dv.getFloat32(o, true)
    o += 4
    this.start = o
    this.perPeriod = 4 * this.nNodes + 8 * this.nLinks
    this.periods = i(end - 12)
    this.warnings = i(end - 8) !== 0
    if (this.start + this.periods * this.perPeriod * 4 > end) throw new EpanetOutError('These EPANET results are cut short.')
    if (this.start % 4 !== 0) throw new EpanetOutError('This EPANET results file isn’t laid out as expected.')
    this.f = new Float32Array(buf, this.start, this.periods * this.perPeriod)
    this.flowScale = this.us ? (TO_CFS[this.flowUnits] ?? 1) : 1
  }

  /** The flow unit values are shown in: cfs for every US model. */
  get flowUnit(): string {
    return this.us ? 'cfs' : this.flowUnits
  }

  unit(kind: 'node' | 'link', v: NodeVar | LinkVar): string {
    const q = this.qualityKind === 'age' ? 'hr' : this.qualityKind === 'trace' ? '%' : this.chemUnits || 'mg/L'
    if (kind === 'node') return ({ demand: this.flowUnit, head: this.us ? 'ft' : 'm', pressure: this.pressureUnit, quality: q } as Record<string, string>)[v] ?? ''
    return (
      { flow: this.flowUnit, velocity: this.us ? 'ft/s' : 'm/s', headloss: this.us ? 'ft/1000 ft' : 'm/km', quality: q, status: '', setting: '', reaction: this.us ? 'mg/L/d' : 'mg/L/d', friction: '' } as Record<string, string>
    )[v] ?? ''
  }

  /** Seconds since the start of the simulation for report period `p`. */
  time(p: number): number {
    return this.reportStart + p * this.reportStep
  }

  private scale(kind: 'node' | 'link', v: NodeVar | LinkVar) {
    return (kind === 'node' && v === 'demand') || (kind === 'link' && v === 'flow') ? this.flowScale : 1
  }

  /** All nodes' (or links') values of one variable at period `p`. */
  values(kind: 'node' | 'link', v: NodeVar | LinkVar, p: number): Float32Array {
    const base = p * this.perPeriod + (kind === 'node' ? NODE_VARS.indexOf(v as NodeVar) * this.nNodes : 4 * this.nNodes + LINK_VARS.indexOf(v as LinkVar) * this.nLinks)
    const n = kind === 'node' ? this.nNodes : this.nLinks
    const out = this.f.slice(base, base + n)
    const s = this.scale(kind, v)
    if (s !== 1) for (let k = 0; k < n; k++) out[k] *= s
    return out
  }

  /** One element's values over every period. */
  series(kind: 'node' | 'link', v: NodeVar | LinkVar, index: number): number[] {
    const off = kind === 'node' ? NODE_VARS.indexOf(v as NodeVar) * this.nNodes : 4 * this.nNodes + LINK_VARS.indexOf(v as LinkVar) * this.nLinks
    const s = this.scale(kind, v)
    const out: number[] = []
    for (let p = 0; p < this.periods; p++) out.push(this.f[p * this.perPeriod + off + index] * s)
    return out
  }

  /** Smallest and largest value of a variable over the whole run (for a steady legend). */
  range(kind: 'node' | 'link', v: NodeVar | LinkVar, abs = false): [number, number] {
    let lo = Infinity
    let hi = -Infinity
    for (let p = 0; p < this.periods; p++) {
      for (const x of this.values(kind, v, p)) {
        const y = abs ? Math.abs(x) : x
        if (y < lo) lo = y
        if (y > hi) hi = y
      }
    }
    return Number.isFinite(lo) ? [lo, hi] : [0, 0]
  }
}

/** "h:mm" for a time in seconds. */
export function clock(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return `${h}:${String(m).padStart(2, '0')}`
}

/** "Day 3, 14:00" for a time in seconds from the start of the run. */
export function dayClock(sec: number): string {
  const day = Math.floor(sec / 86400) + 1
  const rest = sec - (day - 1) * 86400
  return `Day ${day}, ${clock(rest)}`
}
