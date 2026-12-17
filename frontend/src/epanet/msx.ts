/**
 * EPANET-MSX: many interacting species (chlorine, organic carbon, by-products…).
 * Reads the .msx species list, writes a starter chemistry for any model, and
 * reads MSX's binary output (layout from msxout.c, EPANET-MSX 2.0).
 */
import type { EpModel } from './inp'
import type { EpanetOut } from './out'

const MAGIC = 516114521

export type MsxSpecies = { id: string; units: string; kind: 'bulk' | 'wall' }

/** Species named in a .msx file, in order. */
export function msxSpecies(text: string): MsxSpecies[] {
  const out: MsxSpecies[] = []
  let sec = ''
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/;.*/, '').trim()
    const h = /^\[([A-Za-z_]+)\]/.exec(l)
    if (h) {
      sec = h[1].toUpperCase()
      continue
    }
    if (sec !== 'SPECIES' || !l) continue
    const t = l.split(/\s+/)
    if (t.length >= 3 && /^(BULK|WALL)$/i.test(t[0])) out.push({ kind: t[0].toUpperCase() === 'WALL' ? 'wall' : 'bulk', id: t[1], units: t[2].toUpperCase() })
  }
  return out
}

/** "MG" → "mg/L"; wall species are per area. */
export function concUnits(units: string, kind: 'bulk' | 'wall' = 'bulk', areaUnits = 'FT2'): string {
  const u = units.toUpperCase()
  const mass = u === 'UG' ? 'µg' : u === 'MG' ? 'mg' : u === 'MOLE' ? 'mol' : u === 'MMOL' ? 'mmol' : u.toLowerCase()
  if (kind === 'wall') return `${mass}/${areaUnits.toUpperCase() === 'M2' ? 'm²' : areaUnits.toUpperCase() === 'CM2' ? 'cm²' : 'ft²'}`
  return `${mass}/L`
}

/** Lines of one section of a .inp, comments and blanks removed, split into tokens. */
function sectionRows(text: string, name: string): string[][] {
  const rows: string[][] = []
  let sec = ''
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/;.*/, '').trim()
    const h = /^\[([A-Za-z_]+)\]/.exec(l)
    if (h) sec = h[1].toUpperCase()
    else if (sec === name && l) rows.push(l.split(/\s+/))
  }
  return rows
}

/**
 * A starter chemistry any model can run: chlorine reacting with organic carbon
 * (second order) plus wall demand, and the trihalomethanes that reaction forms.
 * When the model already traces chlorine, its starting values and boosters
 * carry over; otherwise every reservoir feeds `cl2` and pipes start at half that.
 */
export function starterMsx(m: EpModel, text = '', opt: { cl2?: number; toc?: number } = {}): string {
  const cl2 = opt.cl2 ?? 1.2
  const toc = opt.toc ?? 2.0
  const us = !/^(LPS|LPM|MLD|CMH|CMD|CMS)$/i.test(m.options.UNITS ?? 'GPM')
  const chlorine = /^chlorine/i.test(m.options.QUALITY ?? '')
  const init = chlorine ? sectionRows(text, 'QUALITY').filter((t) => t.length >= 2 && m.nodes.has(t[0]) && Number.isFinite(Number(t[1]))) : []
  const boosters = chlorine ? sectionRows(text, 'SOURCES').filter((t) => t.length >= 3 && m.nodes.has(t[0]) && /^(CONCEN|MASS|SETPOINT|FLOWPACED)$/i.test(t[1])) : []
  const reservoirs = [...m.nodes.values()].filter((n) => n.kind === 'reservoir').map((n) => n.id)
  // MSX starts pipes from [QUALITY] GLOBAL or LINK lines only (EPANET averages the
  // end nodes), so set the common value globally and each odd node and pipe after it.
  let cl2Lines = [`  GLOBAL  CL2  ${Number((cl2 / 2).toPrecision(3))}`, ...reservoirs.map((id) => `  NODE    ${id}  CL2  ${cl2}`)]
  if (init.length) {
    const at = new Map(init.map((t) => [t[0], Number(t[1])]))
    const count = new Map<number, number>()
    for (const v of at.values()) count.set(v, (count.get(v) ?? 0) + 1)
    const common = [...count].sort((a, b) => b[1] - a[1])[0][0]
    const v = (id: string) => at.get(id) ?? 0
    cl2Lines = [`  GLOBAL  CL2  ${common}`]
    for (const n of m.nodes.values()) if (v(n.id) !== common) cl2Lines.push(`  NODE    ${n.id}  CL2  ${v(n.id)}`)
    for (const l of m.links.values()) {
      const a = (v(l.from) + v(l.to)) / 2
      if (a !== common) cl2Lines.push(`  LINK    ${l.id}  CL2  ${Number(a.toPrecision(4))}`)
    }
  }
  return [
    '[TITLE]',
    'Chlorine, organic carbon and trihalomethanes',
    '',
    '[OPTIONS]',
    `  AREA_UNITS ${us ? 'FT2' : 'M2'}`,
    '  RATE_UNITS DAY',
    '  SOLVER     RK5',
    '  TIMESTEP   300',
    '  RTOL       0.001',
    '  ATOL       0.0001',
    '',
    '[SPECIES]',
    '  BULK CL2  MG   ;free chlorine',
    '  BULK TOC  MG   ;organic carbon',
    '  BULK THM  UG   ;trihalomethanes',
    '',
    '[COEFFICIENTS]',
    '  CONSTANT kb   0.3    ;chlorine-carbon reaction, L/mg/day',
    `  CONSTANT kw   ${us ? '0.15' : '0.05'}   ;wall demand, ${us ? 'ft' : 'm'}/day`,
    '  CONSTANT yc   0.05   ;carbon used per chlorine used',
    '  CONSTANT yt   40     ;THM formed per chlorine used, ug/mg',
    '',
    '[TERMS]',
    '  rb   kb*CL2*TOC',
    '',
    '[PIPES]',
    '  RATE  CL2  -rb - kw*Av*CL2',
    '  RATE  TOC  -yc*rb',
    '  RATE  THM  yt*rb',
    '',
    '[TANKS]',
    '  RATE  CL2  -rb',
    '  RATE  TOC  -yc*rb',
    '  RATE  THM  yt*rb',
    '',
    '[QUALITY]',
    `  GLOBAL  TOC  ${toc}`,
    ...cl2Lines,
    ...(boosters.length ? ['', '[SOURCES]', ...boosters.map((t) => `  ${t[1].toUpperCase()}  ${t[0]}  CL2  ${t[2]}`)] : []),
    '',
  ].join('\n')
}

export type MsxResults = {
  species: { id: string; units: string }[]
  nNodes: number
  nLinks: number
  /** Seconds between reported periods. */
  step: number
  nPeriods: number
  error: number
  node: (species: number, node: number, period: number) => number
  link: (species: number, link: number, period: number) => number
}

/** Read an EPANET-MSX binary output file. Throws on a bad or empty file. */
export function readMsxOut(buf: ArrayBuffer): MsxResults {
  const v = new DataView(buf)
  if (buf.byteLength < 40 || v.getInt32(0, true) !== MAGIC) throw new Error('Not an EPANET-MSX output file')
  const nNodes = v.getInt32(8, true)
  const nLinks = v.getInt32(12, true)
  const nSp = v.getInt32(16, true)
  const step = v.getInt32(20, true)
  const dec = new TextDecoder()
  let o = 24
  const species: { id: string; units: string }[] = []
  for (let s = 0; s < nSp; s++) {
    const len = v.getInt32(o, true)
    o += 4
    const id = dec
      .decode(new Uint8Array(buf, o, len))
      .replace(/\0.*$/s, '')
      .trim()
    o += len
    const units = dec
      .decode(new Uint8Array(buf, o, 16))
      .replace(/\0.*$/s, '')
      .trim()
    o += 16
    species.push({ id, units })
  }
  const end = buf.byteLength
  const resultsAt = v.getInt32(end - 16, true)
  const nPeriods = v.getInt32(end - 12, true)
  const error = v.getInt32(end - 8, true)
  if (v.getInt32(end - 4, true) !== MAGIC) throw new Error('EPANET-MSX output is incomplete')
  const per = nSp * (nNodes + nLinks)
  const data = new Float32Array(buf.slice(resultsAt, resultsAt + 4 * per * nPeriods))
  return {
    species,
    nNodes,
    nLinks,
    step,
    nPeriods,
    error,
    node: (s, i, p) => data[p * per + s * nNodes + i],
    link: (s, i, p) => data[p * per + nSp * nNodes + s * nLinks + i],
  }
}

/** A species at every node over the run, for a CSV: rows of [node, t0, t1, ...]. */
export function nodeSeries(r: MsxResults, s: number, ids: string[]): (string | number)[][] {
  const rows: (string | number)[][] = []
  for (let i = 0; i < Math.min(ids.length, r.nNodes); i++) {
    const row: (string | number)[] = [ids[i]]
    for (let p = 0; p < r.nPeriods; p++) row.push(Number(r.node(s, i, p).toPrecision(4)))
    rows.push(row)
  }
  return rows
}

const STILL_PER_CFS: Record<string, number> = { CFS: 1, LPS: 28.317, LPM: 1699, MLD: 2.4466, CMH: 101.94, CMD: 2446.6, CMS: 0.028317 }

/**
 * Junctions and links with no water moving through them at any time (dead
 * ends with no demand). MSX reports 0 for them, so the panel leaves them grey.
 */
export function noFlow(m: EpModel, out: EpanetOut): { nodes: Set<string>; links: Set<string> } {
  const touching = new Map<string, string[]>()
  for (const l of m.links.values())
    for (const n of [l.from, l.to]) {
      const a = touching.get(n)
      if (a) a.push(l.id)
      else touching.set(n, [l.id])
    }
  // EPANET's own "stagnant" flow, 0.005 gpm, in the flow units of the results.
  const still = 1.12e-5 * (STILL_PER_CFS[out.us ? 'CFS' : out.flowUnits.toUpperCase()] ?? 1)
  const linkAt = new Map(out.linkIds.map((id, i) => [id, i]))
  const moving = new Map<string, boolean>()
  const flows = (id: string) => {
    let v = moving.get(id)
    if (v === undefined) {
      const i = linkAt.get(id)
      v = i !== undefined && out.series('link', 'flow', i).some((q) => Math.abs(q) > still)
      moving.set(id, v)
    }
    return v
  }
  const stuck = new Set<string>()
  for (const n of m.nodes.values()) if (n.kind === 'junction' && !(touching.get(n.id) ?? []).some(flows)) stuck.add(n.id)
  const links = new Set([...m.links.keys()].filter((id) => !flows(id)))
  return { nodes: stuck, links }
}
