/**
 * Model QA: checks on the network itself (not results), the kind a utility
 * runs before trusting a model. Results-based warnings stay in Problems.
 */
import { sectionBody } from './edit'
import { tokens, type EpModel, type XY } from './inp'

export type Issue = { level: 'error' | 'warn' | 'info'; check: string; kind: 'node' | 'link'; id: string; text: string }

export const CHECKS: Record<string, string> = {
  orphan: 'Nodes with no links',
  island: 'Cut off from every tank and reservoir',
  short: 'Very short pipes',
  parallel: 'Pipes that share both ends',
  diameter: 'Odd pipe sizes',
  roughness: 'Roughness out of the usual range',
  elevation: 'Suspicious junction elevations',
  stacked: 'Nodes on top of each other',
  length: 'Pipe length far from its drawn length',
  tank: 'Tank levels that don’t fit',
  pump: 'Pumps without a curve or power',
  missing: 'Patterns or curves named but not defined',
}

/**
 * Run every check. `mapLength` gives a link's drawn length in model length
 * units when the model is placed; `stackTol` is how close (in coordinate
 * units) two nodes must be to count as stacked.
 */
export function checkModel(text: string, m: EpModel, o: { mapLength?: (id: string) => number | null; stackTol?: number } = {}): Issue[] {
  const mapLength = o.mapLength
  const us = ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD'].includes((m.options.UNITS ?? 'GPM').toUpperCase())
  const lu = us ? 'ft' : 'm'
  const du = us ? 'in' : 'mm'
  const issues: Issue[] = []
  const add = (level: Issue['level'], check: string, kind: Issue['kind'], id: string, t: string) => issues.push({ level, check, kind, id, text: t })
  const deg = new Map<string, number>()
  for (const id of m.nodes.keys()) deg.set(id, 0)
  for (const l of m.links.values()) {
    deg.set(l.from, (deg.get(l.from) ?? 0) + 1)
    deg.set(l.to, (deg.get(l.to) ?? 0) + 1)
  }
  for (const [id, n] of deg) if (n === 0) add('error', 'orphan', 'node', id, 'Not connected to anything.')

  // Islands: what can't reach a fixed-head node over any link.
  const adj = new Map<string, string[]>()
  for (const l of m.links.values()) {
    ;(adj.get(l.from) ?? adj.set(l.from, []).get(l.from)!).push(l.to)
    ;(adj.get(l.to) ?? adj.set(l.to, []).get(l.to)!).push(l.from)
  }
  const reached = new Set<string>()
  const stack = [...m.nodes.values()].filter((n) => n.kind !== 'junction').map((n) => n.id)
  stack.forEach((id) => reached.add(id))
  while (stack.length) for (const x of adj.get(stack.pop()!) ?? []) if (!reached.has(x)) (reached.add(x), stack.push(x))
  for (const n of m.nodes.values()) if (!reached.has(n.id) && deg.get(n.id)) add('error', 'island', 'node', n.id, 'No path to any tank or reservoir: it gets no water.')

  const shortLen = us ? 1 : 0.3
  const pairs = new Map<string, string>()
  const hw = !/^(D-W|C-M)/i.test(m.options.HEADLOSS ?? 'H-W')
  const dw = /^D-W/i.test(m.options.HEADLOSS ?? '')
  for (const l of m.links.values()) {
    if (l.kind !== 'pipe') continue
    const L = Number(l.attrs.Length)
    const D = Number(l.attrs.Diameter)
    const C = Number(l.attrs.Roughness)
    if (!(L > shortLen)) add('warn', 'short', 'link', l.id, `${L} ${lu} long.`)
    const key = [l.from, l.to].sort().join('\u0000')
    const other = pairs.get(key)
    if (other) add('info', 'parallel', 'link', l.id, `Runs alongside ${other} between ${l.from} and ${l.to}. Fine if real; often a duplicate.`)
    else pairs.set(key, l.id)
    const dIn = us ? D : D / 25.4
    if (!(D > 0)) add('error', 'diameter', 'link', l.id, 'No diameter.')
    else if (dIn < 2) add('warn', 'diameter', 'link', l.id, `${D} ${du}: smaller than a water main. Was it entered in ${us ? 'feet' : 'metres'}?`)
    else if (dIn > 120) add('warn', 'diameter', 'link', l.id, `${D} ${du}: larger than almost any main. Was it entered in ${us ? 'mm' : 'the wrong unit'}?`)
    if (hw && (C < 40 || C > 160)) add('warn', 'roughness', 'link', l.id, `Hazen-Williams C of ${C} (usual 60 to 150).`)
    if (dw && (C < 0 || C > (us ? 10 : 3))) add('warn', 'roughness', 'link', l.id, `Darcy-Weisbach roughness ${C} ${us ? 'millifeet' : 'mm'} is unusually large.`)
    const drawn = mapLength?.(l.id)
    if (drawn != null && drawn > 0 && L > 0) {
      const r = L / drawn
      if ((r > 2 || r < 0.5) && Math.abs(L - drawn) > (us ? 100 : 30)) add('info', 'length', 'link', l.id, `Length ${Math.round(L)} ${lu}, drawn ${Math.round(drawn)} ${lu}.`)
    }
  }

  // Elevations: zeros among non-zeros, and spikes against every neighbour.
  const elev = (id: string) => Number(m.nodes.get(id)?.attrs.Elevation)
  const juncs = [...m.nodes.values()].filter((n) => n.kind === 'junction')
  const nonZero = juncs.filter((n) => elev(n.id) !== 0).length
  const spike = us ? 100 : 30
  for (const n of juncs) {
    const z = elev(n.id)
    if (z === 0 && nonZero > juncs.length / 2) {
      add('warn', 'elevation', 'node', n.id, 'Elevation 0 while most junctions have one: probably missing.')
      continue
    }
    const nb = (adj.get(n.id) ?? []).filter((x) => m.nodes.get(x)?.kind === 'junction')
    if (nb.length >= 2 && nb.every((x) => Math.abs(elev(x) - z) > spike) && nb.every((x) => Math.sign(elev(x) - z) === Math.sign(elev(nb[0]) - z)))
      add('warn', 'elevation', 'node', n.id, `${Math.round(z)} ${lu}, more than ${spike} ${lu} off every neighbour.`)
  }

  // Stacked nodes: a grid by distance.
  const tol = o.stackTol ?? (us ? 0.5 : 0.15)
  if (tol > 0) {
    const grid = new Map<string, string[]>()
    const cell = (xy: XY) => `${Math.floor(xy[0] / tol)},${Math.floor(xy[1] / tol)}`
    for (const [id, xy] of m.coords) {
      const [cx, cy] = cell(xy).split(',').map(Number)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const o of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
            const q = m.coords.get(o)!
            if (Math.hypot(q[0] - xy[0], q[1] - xy[1]) <= tol) add('warn', 'stacked', 'node', id, `Sits on ${o}. If they should be one node, they aren’t joined.`)
          }
      ;(grid.get(cell(xy)) ?? grid.set(cell(xy), []).get(cell(xy))!).push(id)
    }
  }

  for (const n of m.nodes.values()) {
    if (n.kind !== 'tank') continue
    const lo = Number(n.attrs['Minimum level'])
    const hi = Number(n.attrs['Maximum level'])
    const init = Number(n.attrs['Initial level'])
    if (lo > hi) add('error', 'tank', 'node', n.id, `Minimum level ${lo} is above the maximum ${hi}.`)
    else if (init < lo || init > hi) add('error', 'tank', 'node', n.id, `Starts at ${init}, outside ${lo} to ${hi}.`)
    if (!(Number(n.attrs.Diameter) > 0) && !n.attrs['Volume curve']) add('error', 'tank', 'node', n.id, 'No diameter or volume curve.')
  }

  const patterns = new Set(
    sectionBody(text, 'PATTERNS')
      .split('\n')
      .map((l) => tokens(l)[0])
      .filter(Boolean),
  )
  const curves = new Set(
    sectionBody(text, 'CURVES')
      .split('\n')
      .map((l) => tokens(l)[0])
      .filter(Boolean),
  )
  for (const l of m.links.values()) {
    if (l.kind === 'pump') {
      const h = String(l.attrs.Head ?? '')
      if (!h && !(Number(l.attrs.Power) > 0)) add('error', 'pump', 'link', l.id, 'No head curve and no power.')
      if (h && !curves.has(h)) add('error', 'missing', 'link', l.id, `Head curve ${h} isn’t defined.`)
      const pat = String(l.attrs.Pattern ?? '')
      if (pat && !patterns.has(pat)) add('error', 'missing', 'link', l.id, `Speed pattern ${pat} isn’t defined.`)
    }
    if (l.kind === 'valve' && /^GPV$/i.test(String(l.attrs.Type)) && !curves.has(String(l.attrs.Setting))) add('error', 'missing', 'link', l.id, `Head loss curve ${l.attrs.Setting} isn’t defined.`)
  }
  for (const n of m.nodes.values()) {
    const p = String(n.attrs['Demand pattern'] ?? n.attrs['Head pattern'] ?? '')
    if (p && !patterns.has(p)) add('error', 'missing', 'node', n.id, `Pattern ${p} isn’t defined.`)
    const vc = String(n.attrs['Volume curve'] ?? '')
    if (vc && !curves.has(vc)) add('error', 'missing', 'node', n.id, `Volume curve ${vc} isn’t defined.`)
  }
  const order = { error: 0, warn: 1, info: 2 }
  return issues.sort((a, b) => order[a.level] - order[b.level])
}
