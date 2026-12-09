/**
 * Storage-node LIDs layer by layer over a run: the record a run writes beside its
 * results (<stem>.lidnodes.json, backend/app/services/lid_node_record.py), and
 * what the roof or cell section draws from it.
 */

export type LidLayerInfo = { layer: number; kind: 'SURFACE' | 'MEDIA' | 'AGGREGATE'; thickness: number; porosity: number }
export type LidCell = { layer: number; bottom: number; top: number }

export type LidLayersResponse = {
  available: boolean
  nodes: string[]
  stale?: boolean
  units?: 'ft' | 'm'
  start?: string
  step_sec?: number
  count?: number
  node?: string
  control?: string
  layers?: LidLayerInfo[]
  /** Top cell first. */
  cells?: LidCell[]
  /** One row per report step, one value per cell. */
  moisture?: number[][]
}

/** The same answer the desktop's /lid-node-layers gives, from the record's text (the browser viewer). */
export function readLidLayers(text: string | undefined, node: string | null): LidLayersResponse {
  if (!text) return { available: false, nodes: [] }
  let doc: { units?: 'ft' | 'm'; start?: string; step_sec?: number; count?: number; nodes?: Record<string, Omit<LidLayersResponse, 'available' | 'nodes'>> }
  try {
    doc = JSON.parse(text)
  } catch {
    return { available: false, nodes: [] }
  }
  const all = doc.nodes ?? {}
  const names = Object.keys(all).sort()
  const head = { units: doc.units, start: doc.start, step_sec: doc.step_sec, count: doc.count }
  if (!node) return { available: true, nodes: names, ...head }
  const rec = all[node]
  if (!rec) return { available: false, nodes: names, ...head }
  return { available: true, nodes: names, ...head, node, ...rec }
}

/** Water in one cell at one step, as a depth of water in the model's length unit: moisture is
 *  water per volume of layer (for ponding, the share of the ponding depth that is full). */
export function cellWater(cell: LidCell, moisture: number): number {
  return Math.max(0, moisture) * (cell.top - cell.bottom)
}

/** How full a cell's pores are (0 to 1): its water over the water it could hold. */
export function cellFill(layer: LidLayerInfo | undefined, moisture: number): number {
  if (!layer || layer.kind === 'SURFACE') return Math.min(1, Math.max(0, moisture))
  return Math.min(1, Math.max(0, moisture / (layer.porosity || 1)))
}

/** Water held in the whole stack at each step, as a depth over the LID's area (model length unit). */
export function heldSeries(r: LidLayersResponse): number[] {
  const cells = r.cells ?? []
  return (r.moisture ?? []).map((row) => cells.reduce((a, c, i) => a + cellWater(c, row[i] ?? 0), 0))
}

/** The time of step i, as a Date (the record's start plus i report steps). */
export function stepTime(r: LidLayersResponse, i: number): Date | null {
  if (!r.start || !r.step_sec) return null
  // Model clock times carry no zone: read them as UTC and show them as UTC.
  const t = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(r.start) ? r.start : `${r.start}Z`)
  if (Number.isNaN(t.getTime())) return null
  return new Date(t.getTime() + i * r.step_sec * 1000)
}
