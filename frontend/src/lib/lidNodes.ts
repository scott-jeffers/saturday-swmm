/**
 * OpenSWMM 6 storage-node LIDs: which storage node carries which NODE design
 * ([LID_NODES]), which layer each connected link drains from ([LID_NODE_OUTLETS])
 * and treatment per layer ([LID_LAYER_TREATMENT]).
 *
 *   [LID_NODES]            Node Control InitialSaturation% [BOTTOM CURRENT|SEALED|MESH_AQUIFER]
 *   [LID_NODE_OUTLETS]     Link Layer TOP|BOTTOM
 *   [LID_LAYER_TREATMENT]  Control Layer Pollutant Removal% DecayPerDay [Expression]
 */

type Row = { values: string[]; comment: string }

export type BottomMode = 'CURRENT' | 'SEALED' | 'MESH_AQUIFER'
export const BOTTOM_MODES: { id: BottomMode; label: string; help: string }[] = [
  { id: 'CURRENT', label: 'Seep to native soil', help: 'Uses the design’s bottom seepage rate (the default)' },
  { id: 'SEALED', label: 'Sealed liner', help: 'No water leaves through the bottom' },
  { id: 'MESH_AQUIFER', label: '2D mesh aquifer', help: 'Exchanges with the 2D groundwater layer (Richards designs only)' },
]

export type LidNode = { node: string; lid: string; initSat: string; bottom: BottomMode; comment: string }
export type LidNodeOutlet = { link: string; layer: string; position: 'TOP' | 'BOTTOM'; comment: string }
export type LidTreatment = { lid: string; layer: string; pollutant: string; removal: string; decay: string; expression: string; comment: string }

export function parseLidNodes(rows: Row[]): LidNode[] {
  return rows
    .filter((r) => r.values.length >= 2)
    .map((r) => {
      const v = r.values
      const bi = v.findIndex((x, i) => i >= 3 && x.toUpperCase() === 'BOTTOM')
      const mode = (bi >= 0 ? v[bi + 1] ?? 'CURRENT' : 'CURRENT').toUpperCase()
      return {
        node: v[0]!,
        lid: v[1]!,
        initSat: v[2] ?? '0',
        bottom: (['CURRENT', 'SEALED', 'MESH_AQUIFER'].includes(mode) ? mode : 'CURRENT') as BottomMode,
        comment: r.comment,
      }
    })
}

export function serializeLidNodes(list: LidNode[]): Row[] {
  return list.map((n) => ({
    values: [n.node, n.lid, n.initSat || '0', ...(n.bottom && n.bottom !== 'CURRENT' ? ['BOTTOM', n.bottom] : [])],
    comment: n.comment,
  }))
}

export function parseLidNodeOutlets(rows: Row[]): LidNodeOutlet[] {
  return rows
    .filter((r) => r.values.length >= 2)
    .map((r) => ({
      link: r.values[0]!,
      layer: r.values[1]!,
      position: (r.values[2] ?? 'BOTTOM').toUpperCase() === 'TOP' ? 'TOP' : 'BOTTOM',
      comment: r.comment,
    }))
}

export function serializeLidNodeOutlets(list: LidNodeOutlet[]): Row[] {
  return list.map((o) => ({ values: [o.link, o.layer, o.position], comment: o.comment }))
}

/** [LID_LAYER_TREATMENT] rows. The expression ("R = 0.2", "C = C * 0.9") is the rest of the line. */
export function parseLidTreatments(rows: Row[]): LidTreatment[] {
  return rows
    .filter((r) => r.values.length >= 3)
    .map((r) => {
      const [lid, layer, pollutant, removal, decay, ...rest] = r.values
      const expr = rest.join(' ').trim()
      return { lid: lid!, layer: layer!, pollutant: pollutant!, removal: removal ?? '0', decay: decay ?? '0', expression: expr === '-' ? '' : expr, comment: r.comment }
    })
}

/**
 * [LID_LAYER_TREATMENT] as section text. Written as text rather than rows so an
 * expression with spaces is not quoted (the engine reads it unquoted).
 */
export function serializeLidTreatmentsText(list: LidTreatment[]): string {
  const head = [';;Control       Layer Pollutant   Removal%  Decay/day Expression', ';;------------- ----- ----------- --------- --------- ----------']
  const body = list.map((t) => {
    const line = [t.lid.padEnd(15), t.layer.padEnd(5), t.pollutant.padEnd(11), (t.removal || '0').padEnd(9), (t.decay || '0').padEnd(9), t.expression.trim() || '-'].join(' ')
    return t.comment ? `${line} ;${t.comment}` : line
  })
  return [...head, ...body].join('\n')
}

/** What a design rename means for the three sections. */
export function renameLidRefs<T extends { lid: string }>(list: T[], from: string, to: string): T[] {
  return list.map((x) => (x.lid === from ? { ...x, lid: to } : x))
}
