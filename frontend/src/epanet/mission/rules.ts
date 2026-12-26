/**
 * What a level is, with no screen code. Each level's rules live in its own file
 * (towers.ts, pumps.ts, pipes.ts, loops.ts, fire.ts, leaks.ts, fresh.ts) and are played
 * from start to finish by rules.test.ts; LevelGame.tsx runs any of them on the screen.
 */
import { appendLine, setAttr, setOption, setSectionBody } from '../edit'
import { FIRE_PATTERN, freezeAt } from '../fireflow'
import type { EpModel, XY } from '../inp'
import type { EpanetOut } from '../out'
import type { Line } from './lines'
import { GOOD_PSI, homeWeights, START_HOUR, WEAK_PSI, withoutQuality } from './alien'

/** A run's values by name, at any of its report periods. */
export class Run {
  private nodes: Map<string, number>
  private links: Map<string, number>
  private read = new Map<string, Float32Array>()
  readonly out: EpanetOut
  constructor(out: EpanetOut) {
    this.out = out
    this.nodes = new Map(out.nodeIds.map((id, i) => [id, i]))
    this.links = new Map(out.linkIds.map((id, i) => [id, i]))
  }
  get last() {
    return this.out.periods - 1
  }
  node(id: string, what: 'pressure' | 'head' | 'demand' | 'quality' = 'pressure', period = 0): number {
    const i = this.nodes.get(id)
    return i == null ? NaN : this.values('node', what, period)[i]
  }
  flow(id: string, period = 0): number {
    const i = this.links.get(id)
    return i == null ? 0 : this.values('link', 'flow', period)[i]
  }
  private values(kind: 'node' | 'link', what: 'pressure' | 'head' | 'demand' | 'quality' | 'flow', period: number): Float32Array {
    const key = `${what} ${period}`
    let v = this.read.get(key)
    if (!v) this.read.set(key, (v = kind === 'node' ? this.out.values('node', what as 'pressure', period) : this.out.values('link', 'flow', period)))
    return v
  }
}

/** Why a try ended. Each has a line the crew says. */
export type Loss = 'burst' | 'spent' | 'low' | 'over' | 'coins' | 'late' | 'dug'
/** `label`: two words at most, shown over the bar. */
export type Meter = { icon: string; label: string; what: string; /** 0 to 1. */ share: number }
export type Status = { meters: Meter[]; won: boolean; lost?: Loss }

export type StageRules<S> = {
  title: string
  /** The town before the alien came, and as it left it. */
  before: S
  start: S
  /** Seconds before the hand points. */
  hint: number
  /** A stage against the clock: how many model hours, and seconds of play for each. */
  clock?: { hours: number; sec: number }
}

export type Rules<S> = {
  id: string
  stages: StageRules<S>[]
  /** What the map shows: pressure, water age, or nothing that gives the answer away. */
  shows: 'pressure' | 'age' | 'nothing'
  /** The town made ready once, from the example and its run. */
  prepare(text: string, model: EpModel, day: EpanetOut): string
  /** The model runs behind a state (more than one when several breaks are tried). */
  runs(base: string, stage: number, s: S): string[]
  /** States with the same key share their runs. */
  key?(stage: number, s: S): unknown
  status(stage: number, s: S, runs: Run[], hour: number): Status
  /** The state after a tap, or null when it can't be done. */
  tap(stage: number, s: S, key: string, hour: number): S | null
  /** What the hand points to. */
  hint(stage: number, s: S, runs: Run[], hour: number): string | null
  /** What to do now, in one short line: the goal at first, then what's wrong and how to fix it. */
  tell(stage: number, s: S, runs: Run[], hour: number): Line
  /** 1 to 3 for a win, given how many tries it took. */
  stars(stage: number, s: S, tries: number): number
  /** Which run the map shows (the first when left out). */
  shown?(stage: number, runs: Run[]): number
  /** Junctions the alien zaps. */
  zaps(stage: number): string[]
}

export const byTries = (tries: number) => Math.max(1, 4 - tries)

// ---- Pieces the levels are made of ----
export const ok = (r: { text: string } | { error: string }) => {
  if ('error' in r) throw new Error(r.error)
  return r.text
}
export function add(text: string, section: string, ...rows: string[]): string {
  const lines = text.split('\n')
  for (const r of rows) appendLine(lines, section, r)
  return lines.join('\n')
}
export const closed = (text: string, ...links: string[]) => add(text, 'STATUS', ...links.map((id) => `${id} CLOSED`))
export const PUMPS = ['HSP1', 'HSP2', 'HSP3']

/** The town held at one hour of the example's run, with taps that slow as pressure falls and no controls of its own. */
export function heldAt(text: string, model: EpModel, day: EpanetOut, hour = START_HOUR): string {
  let t = freezeAt(withoutQuality(text), model, day, hour)
  t = ok(setOption(t, 'OPTIONS', 'Demand Model', 'PDA'))
  t = ok(setOption(t, 'OPTIONS', 'Required Pressure', String(GOOD_PSI)))
  t = ok(setSectionBody(t, 'CONTROLS', ''))
  return ok(setSectionBody(t, 'RULES', ''))
}
/** Fed only by the Norwood Road tower, so every street hangs on the pipes from it. */
export const oneTower = (text: string) => closed(text, ...PUMPS, 'BOOT_RD_TANK_RISER')
/** Water drawn steadily at a junction (cfs). */
export const draw = (text: string, node: string, cfs: number) => add(text, 'DEMANDS', `${node} ${cfs} ${FIRE_PATTERN}`)
export const withDiameter = (text: string, model: EpModel, pipes: string[], inches: number) =>
  pipes.reduce((t, id) => ok(setAttr(t, model, { kind: 'link', id }, 'Diameter', inches)), text)

/** The share of homes with good pressure. */
export function homesShare(w: Map<string, number>, r: Run, period = 0): number {
  let good = 0
  let all = 0
  for (const [id, x] of w) {
    all += x
    if (r.node(id, 'pressure', period) >= WEAK_PSI) good += x
  }
  return good / all
}
/** This share of homes with good pressure counts as everyone. */
export const ENOUGH = 0.98
export const homeMeter = (share: number): Meter => ({ icon: '🏠', label: 'Homes', what: 'homes', share })

let kept: { text: string; w: Map<string, number> } | null = null
/** Homes' weights, worked out once. */
export function homes(text: string): Map<string, number> {
  if (kept?.text !== text) kept = { text, w: homeWeights(text) }
  return kept.w
}

const midOf = (a: XY, b: XY): XY => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
/** A pipe's line on the map. */
export function lineOf(m: EpModel, pipe: string): XY[] {
  const l = m.links.get(pipe)!
  return [m.coords.get(l.from)!, ...(m.vertices.get(pipe) ?? []), m.coords.get(l.to)!]
}
/** The middle of some pipes that follow one another: halfway along the middle one. */
export function middleOf(m: EpModel, pipes: string[]): XY {
  const line = lineOf(m, pipes[Math.floor(pipes.length / 2)])
  const i = Math.floor((line.length - 1) / 2)
  return midOf(line[i], line[i + 1])
}
export const between = (m: EpModel, a: string, b: string): XY => midOf(m.coords.get(a)!, m.coords.get(b)!)

/** Levels where the player picks a few of several things and can't take one back. */
export type Picks = { picked: string[] }
export const picks = (...picked: string[]): Picks => ({ picked })
export function pick(options: string[], coins: number, s: Picks, key: string): Picks | null {
  return options.includes(key) && !s.picked.includes(key) && s.picked.length < coins ? { picked: [...s.picked, key] } : null
}
export const nextPick = (best: string[], s: Picks) => best.find((k) => !s.picked.includes(k)) ?? null
