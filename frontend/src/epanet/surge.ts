/**
 * Surge (water hammer): what a valve closing, a pump tripping or a hydrant
 * shutting does to pressures in the first seconds to minutes, which EPANET's
 * steady and extended-period solver can't show.
 *
 * Method of characteristics (Wylie & Streeter, "Fluid Transients in Systems",
 * ch. 3-4), the same family as HAMMER, InfoSurge and TSNet:
 * - Starts from one EPANET steady state (heads and flows at a report time).
 * - Each open pipe is cut into reaches one wave-travel step long. Pipes whose
 *   length isn't a whole number of steps get their wave speed nudged to fit;
 *   pipes shorter than one step carry one reach and a slower wave (reported).
 * - Friction is steady and fitted to the EPANET headloss of each pipe, so the
 *   start is exactly the EPANET state. Semi-implicit (stable for short pipes).
 * - Junction demands act as orifices (flow ∝ √pressure) from their EPANET flow.
 * - Reservoirs hold their head; tanks hold a level that moves with net flow.
 * - Pumps and valves are links with no length, solved with their end nodes
 *   (Newton). Control valves (PRV, FCV…) hold the opening they had.
 * - A tripped pump spins down from its inertia; a check valve shuts it on
 *   reverse flow. No four-quadrant curves: a pump without a check valve
 *   running backwards is only approximate.
 * - Vapour cavities at pipe points and junctions (discrete vapour cavity
 *   model): pressure can't fall below vapour; the cavity grows and collapses,
 *   which can send a spike higher than the first wave.
 * - Air vessels (hydropneumatic tanks): gas at a node, pV^1.2 = constant.
 *
 * Units are the model's: ft, cfs, psi for US models; m, m³/s, m for SI.
 */
import type { EpModel } from './inp'

export type SurgeEvent =
  /**
   * A valve or pipe closes (or partly closes) from fully open to stroke `to`
   * (0 open … 1 shut, default 1) over `over` s, starting at `at`, its stem
   * moving at a steady rate. Pipes close at the end `end` (default: the
   * downstream end). `valve` sets how the opening chokes the flow.
   */
  | { kind: 'close'; link: string; at: number; over: number; to?: number; end?: 'from' | 'to'; valve?: ValveType }
  /** A valve or pipe opens from stroke `from` (default 1, shut) to fully open over `over` s. The steady state must be the shut one. */
  | { kind: 'open'; link: string; at: number; over: number; from?: number; valve?: ValveType }
  /** Power fails at a pump. Inertia in lb·ft² (US) or kg·m² (SI); default from its power. */
  | { kind: 'trip'; link: string; at: number; inertia?: number; checkValve?: boolean }
  /** An extra fixed flow at a node (a hydrant) changes from `from` to `to` over `over` s. Flows in cfs (US) or m³/s (SI). */
  | { kind: 'demand'; node: string; at: number; over: number; from: number; to: number }

/** An air vessel at a node: total size and the share full of gas at the start (both at the steady pressure). */
export type Vessel = { node: string; volume: number; gasShare?: number }

export type Steady = {
  /** Hydraulic head at each node (ft or m). */
  head: Map<string, number>
  /** Flow in each link, from-node to to-node (cfs or m³/s). */
  flow: Map<string, number>
  /** Links that are closed at the start (EPANET status closed). */
  closed: Set<string>
}

export type SurgeInput = {
  model: EpModel
  steady: Steady
  us: boolean
  events: SurgeEvent[]
  /** Wave speed (ft/s or m/s) for every pipe, unless `waveSpeeds` names one. */
  waveSpeed: number
  waveSpeeds?: Map<string, number>
  /** Seconds to simulate. */
  duration: number
  vessels?: Vessel[]
  /** Shut-off head of each pump's curve (ft or m), when the model has one. */
  shutoff?: Map<string, number>
  /** Pump efficiency (0-1) for the spin-down; default 0.75. */
  efficiency?: Map<string, number>
  /** Most pipe points × time steps to spend (default 3e8). */
  budget?: number
  /** Fixed time step (s); otherwise chosen from the pipe lengths and budget. */
  dt?: number
  /** Vapour cavities on (default true). */
  cavitation?: boolean
  progress?: (share: number) => void
  shouldStop?: () => boolean
}

export type SurgeResult = {
  us: boolean
  dt: number
  steps: number
  points: number
  /** Node ids in result order and their elevations (ft or m). */
  nodeIds: string[]
  elevation: Float64Array
  /** Highest / lowest head at each node (ft or m), and when (s). */
  hMax: Float64Array
  hMin: Float64Array
  tMax: Float64Array
  tMin: Float64Array
  /** Starting head at each node. */
  h0: Float64Array
  /** Heads of every node at `frameTimes` (row per frame). */
  frames: Float32Array
  frameTimes: number[]
  /** Each pipe's worst pressures along its length (pressure head, ft or m) and where (0-1 from its from-node). */
  pipes: Map<string, { pMax: number; pMin: number; atMax: number; atMin: number; reaches: number; hMax: Float32Array; hMin: Float32Array; z0: number; z1: number }>
  /** Nodes and pipes where a vapour cavity formed. */
  cavities: { nodes: Set<string>; pipes: Set<string> }
  /** Speed (share of full) of tripped pumps over time, at `frameTimes`. */
  pumpSpeed: Map<string, number[]>
  /** Gas volume of each vessel at `frameTimes`. */
  vesselGas: Map<string, number[]>
  /** Things the person should know about how close this is. */
  notes: string[]
  /** Pipes whose wave speed was changed by more than 15 % to fit the time step. */
  adjusted: { count: number; lengthShare: number; worst: number }
  stopped?: boolean
}

const G_US = 32.174
const G_SI = 9.80665
/** Atmospheric pressure head (ft / m of water). */
const ATM_US = 33.9
const ATM_SI = 10.33
/** Vapour pressure head at ~20 °C, as gauge head (absolute vapour minus atmosphere). */
const VAP_US = 0.78 - ATM_US
const VAP_SI = 0.24 - ATM_SI
/** Loss coefficient of a fully open line valve. */
const K_OPEN = 0.2
const RATED_RPM = 1780

/** Pressure (psi or m) from pressure head (ft or m). */
export const toPressure = (head: number, us: boolean) => (us ? head * 0.4335 : head)
/** Vapour pressure as gauge pressure head (ft or m). */
export const vapourHead = (us: boolean) => (us ? VAP_US : VAP_SI)

/** Typical wave speeds by pipe material (ft/s), for the picker. */
export const WAVE_SPEEDS: { id: string; label: string; ft: number; m: number }[] = [
  { id: 'di', label: 'Ductile or cast iron', ft: 4000, m: 1200 },
  { id: 'steel', label: 'Steel', ft: 3900, m: 1180 },
  { id: 'ac', label: 'Asbestos cement / concrete', ft: 3300, m: 1000 },
  { id: 'pvc', label: 'PVC', ft: 1400, m: 430 },
  { id: 'hdpe', label: 'HDPE / polyethylene', ft: 1000, m: 300 },
]

/** Joukowsky's head rise for a sudden velocity change (ft or m). */
export function joukowsky(waveSpeed: number, dv: number, us: boolean): number {
  return (waveSpeed * Math.abs(dv)) / (us ? G_US : G_SI)
}

/**
 * Rotating inertia of a pump and its motor (lb·ft² US, kg·m² SI) from power,
 * by Thorley's fits (Thorley & Faithfull 1992), at 1,780 rpm.
 */
export function pumpInertia(kw: number, us: boolean, rpm = RATED_RPM): number {
  const n = rpm / 1000
  const kgm2 = 0.03768 * (kw / n ** 3) ** 0.9556 + 0.0043 * (kw / n) ** 1.48
  return us ? kgm2 * 23.73 : kgm2
}

/** Power a pump draws at its steady point (kW). */
export function pumpKw(q: number, h: number, us: boolean, eff = 0.75): number {
  const qm = us ? q * 0.0283168 : q
  const hm = us ? h * 0.3048 : h
  return (9.80665 * qm * Math.max(0, hm)) / Math.max(0.2, eff)
}

export type ValveType = 'gate' | 'butterfly' | 'ball' | 'ideal'
export const VALVE_TYPES: { id: ValveType; label: string }[] = [
  { id: 'gate', label: 'Gate valve' },
  { id: 'butterfly', label: 'Butterfly valve' },
  { id: 'ball', label: 'Ball or plug valve' },
  { id: 'ideal', label: 'Even flow cut (ideal)' },
]
/**
 * Loss coefficient K against stroke (0 open … 1 shut), from Crane TP-410 and
 * manufacturers' typical curves. τ = √(K_open / K) is the relative opening.
 */
const VALVE_K: Record<Exclude<ValveType, 'ideal'>, [number, number][]> = {
  gate: [
    [0, 0.2],
    [0.25, 1.15],
    [0.5, 5.6],
    [0.75, 24],
    [0.875, 100],
    [0.95, 800],
  ],
  butterfly: [
    [0, 0.3],
    [0.111, 0.52],
    [0.222, 1.54],
    [0.333, 3.91],
    [0.444, 10.8],
    [0.556, 32.6],
    [0.667, 118],
    [0.778, 751],
    [0.9, 5000],
  ],
  ball: [
    [0, 0.05],
    [0.111, 0.29],
    [0.222, 1.56],
    [0.333, 5.47],
    [0.444, 17.3],
    [0.556, 52.6],
    [0.667, 206],
    [0.778, 1000],
    [0.9, 8000],
  ],
}
/** Relative opening τ (1 open … 0 shut) of a valve at stroke s. */
export function valveTau(type: ValveType, s: number): number {
  if (s <= 0) return 1
  if (s >= 1) return 0
  if (type === 'ideal') return 1 - s
  const tab = VALVE_K[type]
  const k0 = tab[0][1]
  const last = tab[tab.length - 1]
  if (s >= last[0]) return Math.sqrt(k0 / last[1]) * ((1 - s) / (1 - last[0]))
  let i = 0
  while (s > tab[i + 1][0]) i++
  const [s0, ka] = tab[i]
  const [s1, kb] = tab[i + 1]
  const k = Math.exp(Math.log(ka) + ((Math.log(kb) - Math.log(ka)) * (s - s0)) / (s1 - s0))
  return Math.sqrt(k0 / k)
}

/** A stroke (0 … 1) at time t for a stem moving at a steady rate. */
function ramp(t: number, at: number, over: number, a: number, b: number): number {
  if (t <= at) return a
  if (over <= 0 || t >= at + over) return b
  return a + ((b - a) * (t - at)) / over
}

type PointLink = {
  id: string
  a: number
  b: number
  kind: 'valve' | 'pump'
  q: number
  /** Valve: head loss = k·q|q| / τ². */
  k: number
  tau: (t: number) => number
  /** Pump: head gain = n²·A − B·q|q|. */
  A: number
  B: number
  n: number
  /** Flow at the start (pumps). */
  q0: number
  trip: { at: number; inertia: number; tr: number; omega: number; checkValve: boolean } | null
  cvShut: boolean
  /** Speed at frames (tripped pumps). */
  speeds: number[]
}

type Pipe = {
  id: string
  a: number
  b: number
  n: number
  off: number
  B: number
  Rs: number
  z0: number
  z1: number
}

/** Diameter in ft (US inches) or m (SI mm). */
const diaOf = (d: unknown, us: boolean) => {
  const x = Number(d)
  return Number.isFinite(x) && x > 0 ? (us ? x / 12 : x / 1000) : us ? 0.5 : 0.15
}

/**
 * Friction per unit length for a pipe with (almost) no steady flow, from
 * Hazen-Williams at 1 ft/s (0.3 m/s) as a quadratic: hf = R·L·q|q|.
 */
function fallbackR(c: number, d: number, us: boolean): number {
  const A = (Math.PI * d * d) / 4
  const v = us ? 1 : 0.3
  const q = v * A
  const C = Number.isFinite(c) && c > 20 ? c : 120
  const hfPerL = us ? (4.727 * q ** 1.852) / (C ** 1.852 * d ** 4.871) : (10.667 * q ** 1.852) / (C ** 1.852 * d ** 4.871)
  return hfPerL / (q * q)
}

/** Choose the time step: the largest number of points the budget allows, then the step that best fits pipe lengths. */
export function chooseStep(lengths: number[], speeds: number[], duration: number, budget: number): number {
  const ideal = lengths.map((L, i) => L / speeds[i])
  const sorted = [...ideal].sort((a, b) => a - b)
  const pointsAt = (dt: number) => ideal.reduce((s, x) => s + Math.max(1, Math.round(x / dt)) + 1, 0)
  // Smallest step the budget allows: points(dt) * duration / dt <= budget.
  let lo = Math.max(1e-4, sorted[0] ?? 0.01)
  for (let k = 0; k < 60 && pointsAt(lo) * (duration / lo) > budget; k++) lo *= 1.25
  // Among steps from lo to 4·lo, the one that changes wave speeds least (length weighted).
  let best = lo
  let bestErr = Infinity
  const total = lengths.reduce((s, L) => s + L, 0) || 1
  for (let k = 0; k <= 60; k++) {
    const dt = lo * 4 ** (k / 60)
    let err = 0
    ideal.forEach((x, i) => {
      const n = Math.max(1, Math.round(x / dt))
      err += (Math.abs(x / (n * dt) - 1) * lengths[i]) / total
    })
    if (err < bestErr - 1e-9) {
      best = dt
      bestErr = err
    }
  }
  return best
}

/** Solve a small dense system in place (Gaussian elimination, partial pivoting). */
function solveDense(M: Float64Array, rhs: Float64Array, n: number): boolean {
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r
    if (Math.abs(M[p * n + c]) < 1e-300) return false
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = M[c * n + k]
        M[c * n + k] = M[p * n + k]
        M[p * n + k] = t
      }
      const t = rhs[c]
      rhs[c] = rhs[p]
      rhs[p] = t
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c] / M[c * n + c]
      if (!f) continue
      for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k]
      rhs[r] -= f * rhs[c]
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = rhs[r]
    for (let k = r + 1; k < n; k++) s -= M[r * n + k] * rhs[k]
    rhs[r] = s / M[r * n + r]
  }
  return true
}

export function simulateSurge(inp: SurgeInput): SurgeResult {
  const { model, steady, us } = inp
  const g = us ? G_US : G_SI
  const atm = us ? ATM_US : ATM_SI
  const vap = vapourHead(us)
  const cavOn = inp.cavitation !== false
  const notes: string[] = []

  // ---- Nodes ----
  const nodeIds = [...model.nodes.keys()]
  const idx = new Map(nodeIds.map((id, i) => [id, i]))
  const virtual: { of: number }[] = []
  const addVirtual = (of: number) => {
    virtual.push({ of })
    return nodeIds.length + virtual.length - 1
  }

  const events = inp.events
  const closeOf = new Map<string, SurgeEvent & { kind: 'close' | 'open' }>()
  const tripOf = new Map<string, SurgeEvent & { kind: 'trip' }>()
  for (const e of events) {
    if (e.kind === 'close' || e.kind === 'open') closeOf.set(e.link, e)
    else if (e.kind === 'trip') tripOf.set(e.link, e)
  }

  // ---- Links ----
  const pipes: Pipe[] = []
  const plinks: PointLink[] = []
  const pipeLen: number[] = []
  const pipeSpeed: number[] = []
  const pipeRaw: { id: string; a: number; b: number; L: number; d: number; q: number; ha: number; hb: number; c: number }[] = []
  for (const l of model.links.values()) {
    const a = idx.get(l.from)
    const b = idx.get(l.to)
    if (a === undefined || b === undefined) continue
    const ev = closeOf.get(l.id)
    const shutAtStart = steady.closed.has(l.id)
    if (shutAtStart && ev?.kind !== 'open') continue
    const q = shutAtStart ? 0 : (steady.flow.get(l.id) ?? 0)
    const ha = steady.head.get(l.from) ?? 0
    const hb = steady.head.get(l.to) ?? 0
    if (l.kind === 'pipe') {
      const L = Math.max(1e-3, Number(l.attrs.Length) || 0)
      const d = diaOf(l.attrs.Diameter, us)
      pipeRaw.push({ id: l.id, a, b, L, d, q, ha, hb, c: Number(l.attrs.Roughness) })
      pipeLen.push(L)
      pipeSpeed.push(inp.waveSpeeds?.get(l.id) ?? inp.waveSpeed)
    } else if (l.kind === 'valve') {
      const d = diaOf(l.attrs.Diameter, us)
      const A = (Math.PI * d * d) / 4
      const kOpen = K_OPEN / (2 * g * A * A)
      const dh = Math.abs(ha - hb)
      const k = Math.abs(q) > 1e-9 ? Math.max(kOpen, dh / (q * q)) : kOpen
      plinks.push(valveLink(l.id, a, b, shutAtStart ? 0 : q, k, ev))
    } else {
      const trip = tripOf.get(l.id)
      if (q <= 1e-9 && !trip) continue // pump off and staying off: a closed link
      const h0 = hb - ha
      let A = inp.shutoff?.get(l.id) ?? (4 / 3) * h0
      if (!(A > h0 * 1.02)) A = (4 / 3) * Math.max(h0, 1e-3)
      const B = q > 1e-9 ? (A - h0) / (q * q) : A
      const eff = inp.efficiency?.get(l.id) ?? 0.75
      let tripInfo: PointLink['trip'] = null
      if (trip) {
        const kw = pumpKw(q, h0, us, eff)
        const inertia = trip.inertia ?? pumpInertia(kw, us)
        const omega = (RATED_RPM * 2 * Math.PI) / 60
        const iSi = us ? inertia / 23.73 : inertia
        tripInfo = { at: trip.at, inertia: iSi, tr: (kw * 1000) / omega, omega, checkValve: trip.checkValve !== false }
        if (kw <= 0) notes.push(`Pump ${l.id} wasn’t running at this time, so tripping it changes nothing.`)
      }
      plinks.push({ id: l.id, a, b, kind: 'pump', q, q0: q, k: 0, tau: () => 1, A, B, n: 1, trip: tripInfo, cvShut: false, speeds: [] })
    }
  }

  // A pipe closing gets a valve at one end: a new node between the pipe and its end node.
  for (const p of pipeRaw) {
    const ev = closeOf.get(p.id)
    if (!ev) continue
    const end = ev.kind === 'close' ? (ev.end ?? (p.q >= 0 ? 'to' : 'from')) : 'to'
    const A = (Math.PI * p.d * p.d) / 4
    const k = K_OPEN / (2 * g * A * A)
    if (end === 'to') {
      const v = addVirtual(p.b)
      plinks.push(valveLink(`${p.id}~valve`, v, p.b, p.q, k, ev))
      p.b = v
    } else {
      const v = addVirtual(p.a)
      plinks.push(valveLink(`${p.id}~valve`, p.a, v, p.q, k, ev))
      p.a = v
    }
  }
  for (const id of closeOf.keys()) if (!model.links.has(id)) notes.push(`There’s no link ${id} to close.`)
  for (const id of tripOf.keys()) if (model.links.get(id)?.kind !== 'pump') notes.push(`${id} isn’t a pump.`)

  const nAll = nodeIds.length + virtual.length
  const realOf = (i: number) => (i < nodeIds.length ? i : virtual[i - nodeIds.length].of)
  const z = new Float64Array(nAll)
  const H = new Float64Array(nAll)
  const kind: ('junction' | 'reservoir' | 'tank')[] = []
  const tankArea = new Float64Array(nAll)
  for (let i = 0; i < nAll; i++) {
    const n = model.nodes.get(nodeIds[realOf(i)])!
    const h = steady.head.get(n.id) ?? 0
    H[i] = h
    if (n.kind === 'reservoir') z[i] = h
    else z[i] = Number(n.attrs.Elevation) || 0
    kind.push(i < nodeIds.length ? n.kind : 'junction')
    if (n.kind === 'tank' && i < nodeIds.length) {
      const d = Number(n.attrs.Diameter)
      tankArea[i] = Number.isFinite(d) && d > 0 ? (Math.PI * d * d) / 4 : 0
    }
  }
  // Valve nodes sit at the valve's head: the open-valve loss on the pipe side.
  for (const pl of plinks) {
    if (pl.kind !== 'valve' || !pl.id.endsWith('~valve')) continue
    const loss = pl.k * pl.q * Math.abs(pl.q)
    if (pl.a >= nodeIds.length) H[pl.a] = H[pl.b] + loss
    else if (pl.b >= nodeIds.length) H[pl.b] = H[pl.a] - loss
  }

  // ---- Time step and pipe grid ----
  const budget = inp.budget ?? 3e8
  const dt = inp.dt ?? chooseStep(pipeLen, pipeSpeed, inp.duration, budget)
  let off = 0
  let adjCount = 0
  let adjLen = 0
  let adjWorst = 0
  const totalLen = pipeLen.reduce((s, L) => s + L, 0) || 1
  pipeRaw.forEach((p, i) => {
    const a0 = pipeSpeed[i]
    const n = Math.max(1, Math.round(p.L / (a0 * dt)))
    const a = p.L / (n * dt)
    const ch = a / a0 - 1
    if (Math.abs(ch) > 0.15) {
      adjCount++
      adjLen += p.L
    }
    if (Math.abs(ch) > Math.abs(adjWorst)) adjWorst = ch
    const A = (Math.PI * p.d * p.d) / 4
    const dx = p.L / n
    let R: number
    const dh = p.ha - p.hb
    if (Math.abs(p.q) > 1e-7 && dh * p.q > 0) R = dh / (p.L * p.q * Math.abs(p.q))
    else R = fallbackR(p.c, p.d, us)
    const za = z[p.a]
    const zb = z[p.b]
    // A reservoir has no ground of its own here: the pipe takes the other end's.
    const z0 = kind[p.a] === 'reservoir' ? (kind[p.b] === 'reservoir' ? Math.min(za, zb) : zb) : za
    const z1 = kind[p.b] === 'reservoir' ? z0 : zb
    pipes.push({ id: p.id, a: p.a, b: p.b, n, off, B: a / (g * A), Rs: R * dx, z0, z1 })
    off += n + 1
  })
  const nPts = off
  const pH = new Float64Array(nPts)
  const pQu = new Float64Array(nPts)
  const pQd = new Float64Array(nPts)
  const pCav = new Float64Array(nPts)
  const ptMax = new Float32Array(nPts)
  const ptMin = new Float32Array(nPts)
  const ptZ = new Float64Array(nPts)
  pipes.forEach((p, i) => {
    const r = pipeRaw[i]
    // Head falls along the pipe with friction; when the steady loss doesn't
    // match the flow's direction, ends are joined by a straight line.
    for (let k = 0; k <= p.n; k++) {
      const j = p.off + k
      const ha = H[p.a]
      pH[j] = Math.abs(r.q) > 1e-7 && (r.ha - r.hb) * r.q > 0 ? ha - k * p.Rs * r.q * Math.abs(r.q) : ha + ((H[p.b] - ha) * k) / p.n
      pQu[j] = r.q
      pQd[j] = r.q
      ptZ[j] = p.z0 + ((p.z1 - p.z0) * k) / p.n
      ptMax[j] = pH[j]
      ptMin[j] = pH[j]
    }
    pH[p.off + p.n] = H[p.b]
  })

  // ---- Node bookkeeping ----
  const ends: { pipe: number; at: 'start' | 'end' }[][] = Array.from({ length: nAll }, () => [])
  pipes.forEach((p, i) => {
    ends[p.a].push({ pipe: i, at: 'start' })
    ends[p.b].push({ pipe: i, at: 'end' })
  })
  // Demand: whatever the steady flows leave at each junction.
  const d0 = new Float64Array(nAll)
  pipes.forEach((p, i) => {
    d0[p.a] -= pipeRaw[i].q
    d0[p.b] += pipeRaw[i].q
  })
  for (const pl of plinks) {
    d0[pl.a] -= pl.q
    d0[pl.b] += pl.q
  }
  const fixedFlow = new Float64Array(nAll)
  const demandEvents = events.filter((e): e is SurgeEvent & { kind: 'demand' } => e.kind === 'demand')
  for (const e of demandEvents) {
    const i = idx.get(e.node)
    if (i === undefined) {
      notes.push(`There’s no node ${e.node}.`)
      continue
    }
    fixedFlow[i] += e.from
  }
  const dBase = new Float64Array(nAll)
  const p0 = new Float64Array(nAll)
  for (let i = 0; i < nAll; i++) {
    if (kind[i] !== 'junction') continue
    dBase[i] = d0[i] - fixedFlow[i]
    p0[i] = H[i] - z[i]
  }
  const fixedFlowAt = (i: number, t: number) => {
    let q = 0
    for (const e of demandEvents) if (idx.get(e.node) === i) q += ramp(t, e.at, e.over, e.from, e.to)
    return q
  }
  const demandNodes = new Set(demandEvents.map((e) => idx.get(e.node)).filter((i): i is number => i !== undefined))

  // Air vessels.
  const vessels = (inp.vessels ?? [])
    .map((v) => {
      const i = idx.get(v.node)
      if (i === undefined) {
        notes.push(`There’s no node ${v.node} for an air vessel.`)
        return null
      }
      const gas0 = v.volume * Math.min(0.95, Math.max(0.05, v.gasShare ?? 0.5))
      const pAbs = H[i] - z[i] + atm
      return { node: i, id: v.node, total: v.volume, gas: gas0, q: 0, C: pAbs * gas0 ** 1.2, series: [] as number[] }
    })
    .filter((v): v is NonNullable<typeof v> => v !== null)
  const vesselAt = new Map(vessels.map((v) => [v.node, v]))

  // Clusters: nodes joined by pumps or valves are solved together.
  const parent = Array.from({ length: nAll }, (_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (const pl of plinks) parent[find(pl.a)] = find(pl.b)
  const clusterMap = new Map<number, { nodes: number[]; links: PointLink[] }>()
  for (const pl of plinks) {
    const r = find(pl.a)
    const c = clusterMap.get(r) ?? { nodes: [], links: [] }
    c.links.push(pl)
    clusterMap.set(r, c)
  }
  for (let i = 0; i < nAll; i++) clusterMap.get(find(i))?.nodes.push(i)
  const clusters = [...clusterMap.values()]
  const inCluster = new Uint8Array(nAll)
  for (const c of clusters) for (const i of c.nodes) inCluster[i] = 1

  // ---- Results ----
  const steps = Math.max(1, Math.ceil(inp.duration / dt))
  const maxFloats = 8e6
  const frameEvery = Math.max(1, Math.ceil((steps + 1) / Math.max(2, Math.min(4000, Math.floor(maxFloats / Math.max(1, nodeIds.length))))))
  const nFrames = Math.floor(steps / frameEvery) + 1
  const frames = new Float32Array(nFrames * nodeIds.length)
  const frameTimes: number[] = []
  const hMax = new Float64Array(nodeIds.length)
  const hMin = new Float64Array(nodeIds.length)
  const tMax = new Float64Array(nodeIds.length)
  const tMin = new Float64Array(nodeIds.length)
  const h0 = new Float64Array(nodeIds.length)
  for (let i = 0; i < nodeIds.length; i++) {
    hMax[i] = hMin[i] = h0[i] = H[i]
  }
  const nodeCav = new Float64Array(nAll)
  const cavNodes = new Set<string>()
  const cavPipes = new Set<string>()
  const tripped = plinks.filter((p) => p.trip)
  /** A cavity at a node; at a valve's own node it counts for the pipe it closes. */
  const markCavity = (i: number) => {
    if (i < nodeIds.length) cavNodes.add(nodeIds[i])
    else for (const e of ends[i]) cavPipes.add(pipes[e.pipe].id)
  }
  let frame = 0
  const record = (t: number) => {
    frames.set(H.subarray(0, nodeIds.length), frame * nodeIds.length)
    frameTimes.push(t)
    for (const p of tripped) p.speeds.push(p.n)
    for (const v of vessels) v.series.push(v.gas)
    frame++
  }
  record(0)

  // ---- Per-step scratch ----
  const Cn = new Float64Array(nAll)
  const Sn = new Float64Array(nAll)
  const Hn = new Float64Array(nPts)
  const Qun = new Float64Array(nPts)
  const Qdn = new Float64Array(nPts)

  /** Demand at node i for head h, and its slope dD/dh. */
  const demand = (i: number, h: number, t: number): [number, number] => {
    let d = 0
    let dd = 0
    const b = dBase[i]
    if (b !== 0) {
      if (p0[i] > 0.5) {
        const p = h - z[i]
        if (p > 0) {
          const s = Math.sqrt(p / p0[i])
          d = b * s
          dd = (b * 0.5) / (Math.sqrt(p * p0[i]) + 1e-9)
        }
      } else d = b
    }
    if (demandNodes.has(i)) d += Math.max(0, fixedFlowAt(i, t))
    return [d, dd]
  }
  /** Flow into an air vessel at node i for head h this step, and its slope. */
  const vesselFlow = (i: number, h: number): [number, number] => {
    const v = vesselAt.get(i)
    if (!v) return [0, 0]
    const pAbs = Math.max(0.05 * atm, h - z[i] + atm)
    let gasNew = (v.C / pAbs) ** (1 / 1.2)
    if (gasNew > v.total) gasNew = v.total
    const q = (2 * (v.gas - gasNew)) / dt - v.q
    const dq = (2 / dt) * (gasNew / (1.2 * pAbs))
    return [q, dq]
  }

  const linkDh = (pl: PointLink, q: number, t: number): [number, number] => {
    // Head rise from a to b and its slope in q.
    if (pl.kind === 'pump') {
      const n = pl.n
      return [n * n * pl.A - pl.B * q * Math.abs(q), -2 * pl.B * Math.abs(q)]
    }
    const tau = pl.tau(t)
    const k = pl.k / Math.max(tau * tau, 1e-12)
    return [-k * q * Math.abs(q), -2 * k * Math.abs(q) - 1e-12]
  }
  const linkShut = (pl: PointLink, t: number) => (pl.kind === 'valve' ? pl.tau(t) <= 1e-6 : pl.cvShut)

  // ---- Time loop ----
  let stopped = false
  for (let s = 1; s <= steps; s++) {
    const t = s * dt
    if ((s & 255) === 0) {
      inp.progress?.(s / steps)
      if (inp.shouldStop?.()) {
        stopped = true
        break
      }
    }
    Cn.fill(0)
    Sn.fill(0)
    // Interior points, and the characteristics arriving at pipe ends.
    for (let pi = 0; pi < pipes.length; pi++) {
      const p = pipes[pi]
      const { B, Rs, off: o, n } = p
      for (let k = 0; k <= n; k++) {
        const j = o + k
        let cp = 0
        let bp = 0
        let cm = 0
        let bm = 0
        if (k > 0) {
          const qa = pQd[j - 1]
          cp = pH[j - 1] + B * qa
          bp = B + Rs * Math.abs(qa)
        }
        if (k < n) {
          const qb = pQu[j + 1]
          cm = pH[j + 1] - B * qb
          bm = B + Rs * Math.abs(qb)
        }
        if (k === 0) {
          Cn[p.a] += cm / bm
          Sn[p.a] += 1 / bm
          Hn[j] = cm
          Qun[j] = bm // stash for the end update
          continue
        }
        if (k === n) {
          Cn[p.b] += cp / bp
          Sn[p.b] += 1 / bp
          Hn[j] = cp
          Qun[j] = bp
          continue
        }
        let h = (cp * bm + cm * bp) / (bp + bm)
        const zp = ptZ[j]
        if (cavOn && (h - zp < vap || pCav[j] > 0)) {
          // A vapour cavity holds vapour pressure; flows each side follow their own characteristic.
          h = zp + vap
          const qu = (cp - h) / bp
          const qd = (h - cm) / bm
          const vol = pCav[j] + 0.5 * dt * (qd - qu + (pQd[j] - pQu[j]))
          if (vol > 0) {
            pCav[j] = vol
            Hn[j] = h
            Qun[j] = qu
            Qdn[j] = qd
            cavPipes.add(p.id)
            continue
          }
          pCav[j] = 0
          h = (cp * bm + cm * bp) / (bp + bm)
        }
        const q = (cp - cm) / (bp + bm)
        Hn[j] = h
        Qun[j] = q
        Qdn[j] = q
      }
    }

    // Nodes outside clusters: one equation each.
    for (let i = 0; i < nAll; i++) {
      if (inCluster[i]) continue
      if (kind[i] !== 'junction') continue // reservoirs and tanks hold their head this step
      if (Sn[i] === 0 && !demandNodes.has(i)) continue
      let h = H[i]
      for (let it = 0; it < 30; it++) {
        const [d, dd] = demand(i, h, t)
        const [qv, dqv] = vesselFlow(i, h)
        const f = Cn[i] - Sn[i] * h - d - qv
        const df = -Sn[i] - dd - dqv
        const step = f / df
        h -= Math.abs(df) > 1e-300 ? step : 0
        if (Math.abs(step) < 1e-9) break
      }
      if (!Number.isFinite(h)) h = H[i]
      if (cavOn && (h - z[i] < vap || nodeCav[i] > 0)) {
        const hv = z[i] + vap
        const [d] = demand(i, hv, t)
        const net = Cn[i] - Sn[i] * hv - d // inflow minus outflow with the cavity
        const vol = nodeCav[i] - net * dt
        if (vol > 0) {
          nodeCav[i] = vol
          h = hv
          markCavity(i)
        } else nodeCav[i] = 0
      }
      H[i] = h
    }

    // Clusters: nodes and point links together (Newton).
    for (const c of clusters) solveCluster(c, t)

    // Tanks: level moves with net inflow.
    for (let i = 0; i < nodeIds.length; i++) {
      if (kind[i] !== 'tank' || !(tankArea[i] > 0)) continue
      let net = Cn[i] - Sn[i] * H[i]
      for (const pl of plinks) {
        if (pl.b === i) net += pl.q
        if (pl.a === i) net -= pl.q
      }
      H[i] += (net * dt) / tankArea[i]
    }

    // Pipe ends take their node's head.
    for (const p of pipes) {
      const j0 = p.off
      const j1 = p.off + p.n
      const ha = H[p.a]
      const hb = H[p.b]
      const qa = (ha - Hn[j0]) / Qun[j0]
      const qb = (Hn[j1] - hb) / Qun[j1]
      Hn[j0] = ha
      Qun[j0] = qa
      Qdn[j0] = qa
      Hn[j1] = hb
      Qun[j1] = qb
      Qdn[j1] = qb
    }
    pH.set(Hn)
    pQu.set(Qun)
    pQd.set(Qdn)

    // Pump spin-down (explicit).
    for (const pl of tripped) {
      const tr = pl.trip!
      if (t <= tr.at || pl.n <= 0) continue
      // Torque against speed and flow, normalised to the rated point: about 45 % at shut-off
      // (a typical centrifugal pump), rising in step with flow.
      const v = pl.q0 > 1e-9 ? pl.q / pl.q0 : 0
      const torque = tr.tr * Math.max(0, 0.45 * pl.n * pl.n + 0.55 * pl.n * v)
      pl.n -= (torque * dt) / tr.inertia / tr.omega
      if (pl.n < 0.005) pl.n = 0
    }
    for (const v of vessels) {
      const [qv] = vesselFlow(v.node, H[v.node])
      const gasNew = Math.min(v.total, (v.C / Math.max(0.05 * atm, H[v.node] - z[v.node] + atm)) ** (1 / 1.2))
      v.gas = gasNew
      v.q = qv
    }

    // Envelopes.
    for (let i = 0; i < nodeIds.length; i++) {
      const h = H[i]
      if (h > hMax[i]) {
        hMax[i] = h
        tMax[i] = t
      }
      if (h < hMin[i]) {
        hMin[i] = h
        tMin[i] = t
      }
    }
    for (let j = 0; j < nPts; j++) {
      const h = pH[j]
      if (h > ptMax[j]) ptMax[j] = h
      if (h < ptMin[j]) ptMin[j] = h
    }
    if (s % frameEvery === 0) record(t)
  }
  inp.progress?.(1)

  function solveCluster(c: { nodes: number[]; links: PointLink[] }, t: number) {
    // Unknowns: heads of free nodes, then link flows.
    // A node holding a vapour cavity keeps vapour pressure: a fixed head this step.
    for (const i of c.nodes) if (nodeCav[i] > 0) H[i] = z[i] + vap
    const free = c.nodes.filter((i) => kind[i] === 'junction' && !(nodeCav[i] > 0))
    const fi = new Map(free.map((i, k) => [i, k]))
    for (const pl of c.links) {
      if (pl.kind === 'pump' && pl.trip?.checkValve) {
        // A shut check valve opens again when the pump can beat the head across it.
        if (pl.cvShut && pl.n * pl.n * pl.A > H[pl.b] - H[pl.a]) pl.cvShut = false
      }
    }
    for (let pass = 0; pass < 2; pass++) {
      const nU = free.length + c.links.length
      const x = new Float64Array(nU)
      free.forEach((i, k) => (x[k] = H[i]))
      c.links.forEach((pl, k) => (x[free.length + k] = linkShut(pl, t) ? 0 : pl.q))
      const hOf = (i: number) => {
        const k = fi.get(i)
        return k === undefined ? H[i] : x[k]
      }
      for (let it = 0; it < 40; it++) {
        const M = new Float64Array(nU * nU)
        const F = new Float64Array(nU)
        free.forEach((i, k) => {
          const h = x[k]
          const [d, dd] = demand(i, h, t)
          const [qv, dqv] = vesselFlow(i, h)
          F[k] = Cn[i] - Sn[i] * h - d - qv
          M[k * nU + k] = -Sn[i] - dd - dqv
        })
        c.links.forEach((pl, m) => {
          const r = free.length + m
          const q = x[r]
          const ka = fi.get(pl.a)
          const kb = fi.get(pl.b)
          if (ka !== undefined) {
            F[ka] -= q
            M[ka * nU + r] -= 1
          }
          if (kb !== undefined) {
            F[kb] += q
            M[kb * nU + r] += 1
          }
          if (linkShut(pl, t)) {
            F[r] = q
            M[r * nU + r] = 1
            return
          }
          const [dh, ddh] = linkDh(pl, q, t)
          F[r] = hOf(pl.b) - hOf(pl.a) - dh
          if (kb !== undefined) M[r * nU + kb] += 1
          if (ka !== undefined) M[r * nU + ka] -= 1
          M[r * nU + r] = -ddh
        })
        const rhs = F.map((v) => -v)
        if (!solveDense(M, rhs, nU)) break
        let big = 0
        for (let k = 0; k < nU; k++) {
          x[k] += rhs[k]
          big = Math.max(big, Math.abs(rhs[k]))
        }
        if (big < 1e-9) break
      }
      let again = false
      c.links.forEach((pl, m) => {
        const q = x[free.length + m]
        if (pl.kind === 'pump' && pl.trip?.checkValve && !pl.cvShut && q < 0 && t > pl.trip.at) {
          pl.cvShut = true
          again = true
        }
      })
      if (again && pass === 0) continue
      free.forEach((i, k) => {
        const h = x[k]
        H[i] = Number.isFinite(h) ? h : H[i]
      })
      c.links.forEach((pl, m) => {
        const q = x[free.length + m]
        pl.q = Number.isFinite(q) ? q : pl.q
      })
      if (cavOn) {
        for (const i of c.nodes) {
          if (kind[i] !== 'junction' || (H[i] - z[i] >= vap && !(nodeCav[i] > 0))) continue
          const hv = z[i] + vap
          let net = Cn[i] - Sn[i] * hv - demand(i, hv, t)[0]
          for (const pl of c.links) {
            if (pl.b === i) net += pl.q
            if (pl.a === i) net -= pl.q
          }
          const vol = nodeCav[i] - net * dt
          if (vol > 0) {
            nodeCav[i] = vol
            H[i] = hv
            markCavity(i)
          } else nodeCav[i] = 0
        }
      }
      break
    }
  }

  // ---- Pipe envelopes ----
  const pipeOut: SurgeResult['pipes'] = new Map()
  for (const p of pipes) {
    let pMax = -Infinity
    let pMin = Infinity
    let atMax = 0
    let atMin = 0
    for (let k = 0; k <= p.n; k++) {
      const j = p.off + k
      const z0 = ptZ[j]
      if (ptMax[j] - z0 > pMax) {
        pMax = ptMax[j] - z0
        atMax = k / p.n
      }
      if (ptMin[j] - z0 < pMin) {
        pMin = ptMin[j] - z0
        atMin = k / p.n
      }
    }
    pipeOut.set(p.id, { pMax, pMin, atMax, atMin, reaches: p.n, hMax: ptMax.slice(p.off, p.off + p.n + 1), hMin: ptMin.slice(p.off, p.off + p.n + 1), z0: p.z0, z1: p.z1 })
  }

  if (adjCount) {
    notes.push(`${adjCount} pipe${adjCount === 1 ? '' : 's'} (${Math.round((100 * adjLen) / totalLen)}% of the length) carry a wave speed more than 15% off, to fit a ${fmtDt(dt)} time step.`)
  }
  if (cavNodes.size || cavPipes.size)
    notes.push('Pressure fell to vapour pressure, so the water column split. The spike when it rejoins is modelled simply; treat it as a warning, not a number to design to.')
  if (tripped.some((p) => !p.trip!.checkValve)) notes.push('A pump without a check valve runs backwards after a trip. Its reverse flow is only approximate here (no four-quadrant curve).')
  if (plinks.some((p) => p.kind === 'valve' && !p.id.endsWith('~valve') && !closeOf.has(p.id)))
    notes.push('Pressure-reducing and other control valves hold the opening they had; in real life they move, usually slowly.')
  notes.push('Pipes run straight between their end nodes, so high points between nodes (where air and vapour collect) aren’t seen.')

  return {
    us,
    dt,
    steps,
    points: nPts,
    nodeIds,
    elevation: z.slice(0, nodeIds.length),
    hMax,
    hMin,
    tMax,
    tMin,
    h0,
    frames: frames.subarray(0, frame * nodeIds.length),
    frameTimes,
    pipes: pipeOut,
    cavities: { nodes: cavNodes, pipes: cavPipes },
    pumpSpeed: new Map(tripped.map((p) => [p.id, p.speeds])),
    vesselGas: new Map(vessels.map((v) => [v.id, v.series])),
    notes,
    adjusted: { count: adjCount, lengthShare: adjLen / totalLen, worst: adjWorst },
    stopped,
  }
}

function valveLink(id: string, a: number, b: number, q: number, k: number, ev: SurgeEvent | undefined): PointLink {
  let tau: (t: number) => number = () => 1
  if (ev?.kind === 'close') {
    const to = Math.min(1, Math.max(0, ev.to ?? 1))
    const type = ev.valve ?? 'gate'
    tau = (t) => valveTau(type, ramp(t, ev.at, ev.over, 0, to))
  } else if (ev?.kind === 'open') {
    const from = Math.min(1, Math.max(0, ev.from ?? 1))
    const type = ev.valve ?? 'gate'
    tau = (t) => valveTau(type, ramp(t, ev.at, ev.over, from, 0))
  }
  return { id, a, b, kind: 'valve', q, q0: q, k, tau, A: 0, B: 0, n: 1, trip: null, cvShut: false, speeds: [] }
}

export function fmtDt(dt: number): string {
  return dt >= 1 ? `${dt.toFixed(2)} s` : `${(dt * 1000).toFixed(dt < 0.01 ? 2 : 1)} ms`
}

const SI_TO_CMS: Record<string, number> = { LPS: 1e-3, LPM: 1e-3 / 60, MLD: 1000 / 86400, CMH: 1 / 3600, CMD: 1 / 86400, CMS: 1 }

/** The steady state at report period `p` of an EPANET run, in the units the surge solver wants (cfs or m³/s). */
export function steadyFrom(
  out: { nodeIds: string[]; linkIds: string[]; us: boolean; flowUnits: string; values: (k: 'node' | 'link', v: 'head' | 'flow' | 'status', p: number) => ArrayLike<number> },
  p: number,
): Steady {
  const hv = out.values('node', 'head', p)
  const qv = out.values('link', 'flow', p)
  const sv = out.values('link', 'status', p)
  const f = out.us ? 1 : (SI_TO_CMS[out.flowUnits] ?? 1)
  const head = new Map<string, number>()
  const flow = new Map<string, number>()
  const closed = new Set<string>()
  out.nodeIds.forEach((id, i) => head.set(id, hv[i]))
  out.linkIds.forEach((id, i) => {
    flow.set(id, qv[i] * f)
    if (sv[i] <= 2) closed.add(id)
  })
  return { head, flow, closed }
}

/** Flow in the model's units from cfs or m³/s (for showing). */
export function flowToModel(q: number, out: { us: boolean; flowUnits: string }): number {
  return out.us ? q : q / (SI_TO_CMS[out.flowUnits] ?? 1)
}

/** Shut-off head of each pump from its curve (EPANET's rule for one design point: 4/3 of its head). */
export function pumpShutoffs(model: EpModel, curve: (id: string) => [number, number][]): Map<string, number> {
  const m = new Map<string, number>()
  for (const l of model.links.values()) {
    if (l.kind !== 'pump') continue
    const id = String(l.attrs.Head ?? '')
    const pts = id ? curve(id) : []
    if (!pts.length) continue
    if (pts.length === 1) m.set(l.id, (4 / 3) * pts[0][1])
    else m.set(l.id, Math.max(...pts.map((p) => p[1])))
  }
  return m
}

export type SurgeSummary = {
  lowest: { id: string; p: number; t: number } | null
  highest: { id: string; p: number; t: number } | null
  /** Junctions whose pressure falls below zero (gauge). */
  below: string[]
  /** Junctions above the pipe rating. */
  over: string[]
  /** Biggest rise and drop from the start (pressure units). */
  rise: number
  drop: number
}

/** The worst of a run at junctions, in psi (US) or m (SI). */
export function summarizeSurge(r: SurgeResult, model: EpModel, rating: number): SurgeSummary {
  let lo: SurgeSummary['lowest'] = null
  let hi: SurgeSummary['highest'] = null
  const below: string[] = []
  const over: string[] = []
  let rise = 0
  let drop = 0
  r.nodeIds.forEach((id, i) => {
    if (model.nodes.get(id)?.kind !== 'junction') return
    const pMin = toPressure(r.hMin[i] - r.elevation[i], r.us)
    const pMax = toPressure(r.hMax[i] - r.elevation[i], r.us)
    if (!lo || pMin < lo.p) lo = { id, p: pMin, t: r.tMin[i] }
    if (!hi || pMax > hi.p) hi = { id, p: pMax, t: r.tMax[i] }
    if (pMin < 0) below.push(id)
    if (pMax > rating) over.push(id)
    rise = Math.max(rise, toPressure(r.hMax[i] - r.h0[i], r.us))
    drop = Math.max(drop, toPressure(r.h0[i] - r.hMin[i], r.us))
  })
  return { lowest: lo, highest: hi, below, over, rise, drop }
}

/** Pressure (psi or m) at one node over the run, from the stored frames. */
export function pressureSeries(r: SurgeResult, id: string): { t: number[]; p: number[] } {
  const i = r.nodeIds.indexOf(id)
  const n = r.nodeIds.length
  if (i < 0) return { t: [], p: [] }
  const p = r.frameTimes.map((_, f) => toPressure(r.frames[f * n + i] - r.elevation[i], r.us))
  return { t: r.frameTimes, p }
}

/** Pressure at every node at frame `f`, by id. */
export function framePressures(r: SurgeResult, f: number): Map<string, number> {
  const n = r.nodeIds.length
  const m = new Map<string, number>()
  const k = Math.max(0, Math.min(r.frameTimes.length - 1, f))
  r.nodeIds.forEach((id, i) => m.set(id, toPressure(r.frames[k * n + i] - r.elevation[i], r.us)))
  return m
}

/** CSV rows of the envelope at every node. */
export function surgeRows(r: SurgeResult, model: EpModel): (string | number)[][] {
  const u = r.us ? 'psi' : 'm'
  const rows: (string | number)[][] = [['Node', 'Kind', `Start (${u})`, `Lowest (${u})`, 'Lowest at (s)', `Highest (${u})`, 'Highest at (s)', 'Vapour']]
  const f = (x: number) => Math.round(toPressure(x, r.us) * 10) / 10
  r.nodeIds.forEach((id, i) => {
    const z = r.elevation[i]
    rows.push([
      id,
      model.nodes.get(id)?.kind ?? '',
      f(r.h0[i] - z),
      f(r.hMin[i] - z),
      Math.round(r.tMin[i] * 100) / 100,
      f(r.hMax[i] - z),
      Math.round(r.tMax[i] * 100) / 100,
      r.cavities.nodes.has(id) ? 'yes' : '',
    ])
  })
  return rows
}

/** Flow in cfs or m³/s from the model's shown units (cfs for US models). */
export function flowFromModel(q: number, out: { us: boolean; flowUnits: string }): number {
  return out.us ? q : q * (SI_TO_CMS[out.flowUnits] ?? 1)
}
<<<<<<< HEAD

/** One point of the surge envelope along a profile path: distance, highest and lowest head, ground. */
export type EnvelopePoint = { at: number; hMax: number; hMin: number; ground: number }

/**
 * The surge envelope along a path (nodes with the link that reaches each and
 * the distance along), using every computed point inside each pipe.
 */
export function surgeAlong(model: EpModel, path: { node: string; link: string | null; at: number }[], r: SurgeResult): EnvelopePoint[] {
  const pts: EnvelopePoint[] = []
  const nodeAt = (id: string, at: number) => {
    const i = r.nodeIds.indexOf(id)
    if (i < 0) return
    const n = model.nodes.get(id)
    if (n?.kind === 'reservoir') return
    pts.push({ at, hMax: r.hMax[i], hMin: r.hMin[i], ground: r.elevation[i] })
  }
  path.forEach((step, k) => {
    if (k > 0 && step.link) {
      const prev = path[k - 1]
      const p = r.pipes.get(step.link)
      const l = model.links.get(step.link)
      if (p && l && p.reaches > 1) {
        const forward = l.from === prev.node
        const n = p.reaches
        for (let j = 1; j < n; j++) {
          const idx = forward ? j : n - j
          const f = j / n
          const z = p.z0 + ((p.z1 - p.z0) * idx) / n
          pts.push({ at: prev.at + (step.at - prev.at) * f, hMax: p.hMax[idx], hMin: p.hMin[idx], ground: z })
        }
      }
    }
    nodeAt(step.node, step.at)
  })
  return pts
}

/** What the Report shows for the last surge run: the event, its worst numbers and any fixes tried. */
export type SurgeReport = { label: string; rows: [string, string][]; fixes: { head: string[]; rows: string[][] } | null }

const f1 = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(1))

/** The surge section of the Report. `fixes` are other runs of the same event, labelled. */
export function surgeReport(label: string, start: string, r: SurgeResult, sum: SurgeSummary, rating: number, fixes: { label: string; sum: SurgeSummary }[] = []): SurgeReport {
  const u = r.us ? 'psi' : 'm'
  const at = (x: { id: string; p: number; t: number } | null) => (x ? `${f1(x.p)} ${u} at ${x.id}, ${f1(x.t)} s` : '—')
  const rows: [string, string][] = [
    ['Event', label],
    ['Starting state', start],
    ['Lowest pressure', at(sum.lowest)],
    ['Highest pressure', at(sum.highest)],
    [`Junctions below 0 ${u}`, String(sum.below.length)],
    [`Junctions over the ${rating} ${u} rating`, String(sum.over.length)],
    ['Vapour (column separation)', r.cavities.nodes.size || r.cavities.pipes.size ? `yes: ${r.cavities.nodes.size} junctions, ${r.cavities.pipes.size} pipes` : 'no'],
    ['Solver', `method of characteristics, ${r.points.toLocaleString()} points, ${r.steps.toLocaleString()} steps of ${fmtDt(r.dt)}`],
  ]
  const all = [{ label: 'As set up', sum }, ...fixes]
  return {
    label,
    rows,
    fixes: fixes.length
      ? {
          head: ['', `Lowest (${u})`, `Highest (${u})`, `Below 0 ${u}`, `Over ${rating} ${u}`],
          rows: all.map((x) => [x.label, x.sum.lowest ? f1(x.sum.lowest.p) : '—', x.sum.highest ? f1(x.sum.highest.p) : '—', String(x.sum.below.length), String(x.sum.over.length)]),
        }
      : null,
  }
}
=======
>>>>>>> origin/main
