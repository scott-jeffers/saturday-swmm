/**
 * Every SWMM input the Elements table shows, per element type, in column groups.
 * Keys are the network/patch field names the backend reads and writes.
 */

export type TabKind = 'junctions' | 'outfalls' | 'storage' | 'conduits' | 'pumps' | 'orifices' | 'weirs' | 'outlets' | 'subcatchments'

export type UnitKind = 'len' | 'area' | 'subarea' | 'pct' | 'flow' | 'depth' | 'rate'

export type ColDef = {
  key: string
  label: string
  group: string
  num?: boolean
  unit?: UnitKind
  /** A fixed list of SWMM keywords: edited with a dropdown. */
  options?: readonly string[]
  readOnly?: boolean
  /** Shown on hover over the column header. */
  hint?: string
  /** A unit that isn't one of the model's (report columns): shown as written. */
  unitText?: string
  /** Not a model input: worked out from the inputs, or the last run's results. Read-only. */
  source?: 'derived' | 'result'
  /** Hidden until ticked in Columns. */
  optional?: boolean
}

import { FLOW_LENGTH_HINT } from './flowLength'

const YES_NO = ['YES', 'NO'] as const
const XSECTION_SHAPES = [
  'CIRCULAR', 'FORCE_MAIN', 'FILLED_CIRCULAR', 'RECT_CLOSED', 'RECT_OPEN', 'TRAPEZOIDAL', 'TRIANGULAR',
  'HORIZ_ELLIPSE', 'VERT_ELLIPSE', 'ARCH', 'PARABOLIC', 'POWER', 'RECT_TRIANGULAR', 'RECT_ROUND',
  'MODBASKETHANDLE', 'EGG', 'HORSESHOE', 'GOTHIC', 'CATENARY', 'SEMIELLIPTICAL', 'BASKETHANDLE',
  'SEMICIRCULAR', 'DUMMY', 'CUSTOM', 'IRREGULAR', 'STREET',
] as const
export const LINK_KINDS = ['conduit', 'pump', 'orifice', 'weir', 'outlet'] as const

const ID: ColDef = { key: 'id', label: 'ID', group: '', readOnly: true }
const XY: ColDef[] = [
  { key: 'x', label: 'X', group: 'Location', num: true },
  { key: 'y', label: 'Y', group: 'Location', num: true },
]
const CONNECTION: ColDef[] = [
  { key: 'link_kind', label: 'Type', group: 'Connection', options: LINK_KINDS },
  { key: 'from_node', label: 'From', group: 'Connection' },
  { key: 'to_node', label: 'To', group: 'Connection' },
]
const geom = (group: string, labels: [string, string?][]): ColDef[] =>
  (['diameter', 'geom2', 'geom3', 'geom4'] as const).slice(0, labels.length).map((key, i) => ({
    key,
    label: labels[i]![0],
    group,
    num: true,
    hint: labels[i]![1],
    unit: i === 0 ? ('len' as const) : undefined,
  }))

const INFIL_LABELS: Record<string, [string, UnitKind?][]> = {
  HORTON: [['Max. infil. rate', 'rate'], ['Min. infil. rate', 'rate'], ['Decay constant'], ['Drying time'], ['Max. volume', 'depth']],
  MODIFIED_HORTON: [['Max. infil. rate', 'rate'], ['Min. infil. rate', 'rate'], ['Decay constant'], ['Drying time'], ['Max. volume', 'depth']],
  GREEN_AMPT: [['Suction head', 'depth'], ['Conductivity', 'rate'], ['Initial deficit'], ['Param 4'], ['Param 5']],
  MODIFIED_GREEN_AMPT: [['Suction head', 'depth'], ['Conductivity', 'rate'], ['Initial deficit'], ['Param 4'], ['Param 5']],
  CURVE_NUMBER: [['Curve number'], ['Conductivity (unused)'], ['Drying time'], ['Param 4'], ['Param 5']],
}

/** The columns for one tab. Infiltration labels follow the model's infiltration method. */
/**
 * `flowLength`: the "Flow length instead of width" preference. The subcatchments tab then shows
 * `flow_length` (area ÷ width) in Width's place; the table saves it back as Width.
 */
export function columnsFor(tab: TabKind, infiltration?: string | null, flowLength = false): ColDef[] {
  switch (tab) {
    case 'junctions':
      return [
        ID,
        ...XY,
        { key: 'elevation', label: 'Invert elev.', group: 'Junction', num: true, unit: 'len' },
        { key: 'max_depth', label: 'Max depth', group: 'Junction', num: true, unit: 'len' },
        { key: 'init_depth', label: 'Initial depth', group: 'Junction', num: true, unit: 'len' },
        { key: 'sur_depth', label: 'Surcharge depth', group: 'Junction', num: true, unit: 'len' },
        { key: 'aponded', label: 'Ponded area', group: 'Junction', num: true, unit: 'area' },
      ]
    case 'outfalls':
      return [
        ID,
        ...XY,
        { key: 'elevation', label: 'Invert elev.', group: 'Outfall', num: true, unit: 'len' },
        { key: 'type', label: 'Outfall type', group: 'Outfall', options: ['FREE', 'NORMAL', 'FIXED', 'TIDAL', 'TIMESERIES'] },
        { key: 'stage_data', label: 'Stage data', group: 'Outfall', hint: 'Fixed stage, tidal curve or time series name' },
        { key: 'gated', label: 'Flap gate', group: 'Outfall', options: YES_NO },
        { key: 'route_to', label: 'Route to', group: 'Outfall', hint: 'Subcatchment that receives the outfall flow' },
      ]
    case 'storage':
      return [
        ID,
        ...XY,
        { key: 'elevation', label: 'Invert elev.', group: 'Storage', num: true, unit: 'len' },
        { key: 'max_depth', label: 'Max depth', group: 'Storage', num: true, unit: 'len' },
        { key: 'init_depth', label: 'Initial depth', group: 'Storage', num: true, unit: 'len' },
        { key: 'fevap', label: 'Evap. factor', group: 'Storage', num: true },
        { key: 'shape', label: 'Shape', group: 'Storage curve', options: ['FUNCTIONAL', 'TABULAR', 'CYLINDRICAL', 'CONICAL', 'PARABOLIC', 'PYRAMIDAL'] },
        { key: 'curve', label: 'Curve name', group: 'Storage curve', hint: 'TABULAR: the storage curve' },
        { key: 'coeff_a', label: 'Coeff. A', group: 'Storage curve', num: true, hint: 'FUNCTIONAL: area = A·depth^B + C' },
        { key: 'coeff_b', label: 'Exponent B', group: 'Storage curve', num: true, hint: 'FUNCTIONAL: area = A·depth^B + C' },
        { key: 'coeff_c', label: 'Constant C', group: 'Storage curve', num: true, hint: 'FUNCTIONAL: area = A·depth^B + C' },
        { key: 'coeff_d', label: 'Coeff. D', group: 'Storage curve', num: true },
      ]
    case 'conduits':
      return [
        ID,
        ...CONNECTION,
        { key: 'length', label: 'Length', group: 'Conduit', num: true, unit: 'len' },
        { key: 'roughness', label: "Manning's n", group: 'Conduit', num: true },
        { key: 'in_offset', label: 'Inlet offset', group: 'Conduit', num: true, unit: 'len' },
        { key: 'out_offset', label: 'Outlet offset', group: 'Conduit', num: true, unit: 'len' },
        { key: 'init_flow', label: 'Initial flow', group: 'Conduit', num: true, unit: 'flow' },
        { key: 'max_flow', label: 'Max flow', group: 'Conduit', num: true, unit: 'flow', hint: '0 = no limit' },
        { key: 'shape', label: 'Shape', group: 'Cross-section', options: XSECTION_SHAPES },
        ...geom('Cross-section', [
          ['Geom1 (height / dia.)', 'Full height or diameter'],
          ['Geom2', 'Width, or the shape’s second parameter'],
          ['Geom3', 'The shape’s third parameter (e.g. side slope)'],
          ['Geom4', 'The shape’s fourth parameter'],
        ]),
        { key: 'barrels', label: 'Barrels', group: 'Cross-section', num: true },
      ]
    case 'pumps':
      return [
        ID,
        ...CONNECTION,
        { key: 'pump_curve', label: 'Pump curve', group: 'Pump', hint: '* for an ideal pump' },
        { key: 'status', label: 'Initial status', group: 'Pump', options: ['ON', 'OFF'] },
        { key: 'startup', label: 'Startup depth', group: 'Pump', num: true, unit: 'len' },
        { key: 'shutoff', label: 'Shutoff depth', group: 'Pump', num: true, unit: 'len' },
      ]
    case 'orifices':
      return [
        ID,
        ...CONNECTION,
        { key: 'orifice_type', label: 'Orifice type', group: 'Orifice', options: ['SIDE', 'BOTTOM'] },
        { key: 'offset', label: 'Offset', group: 'Orifice', num: true, unit: 'len' },
        { key: 'qcoeff', label: 'Discharge coeff.', group: 'Orifice', num: true },
        { key: 'gated', label: 'Flap gate', group: 'Orifice', options: YES_NO },
        { key: 'close_time', label: 'Open/close time', group: 'Orifice', num: true, hint: 'Hours to open or close fully' },
        { key: 'shape', label: 'Shape', group: 'Opening', options: ['CIRCULAR', 'RECT_CLOSED'] },
        ...geom('Opening', [['Height / dia.'], ['Width', 'RECT_CLOSED only']]),
      ]
    case 'weirs':
      return [
        ID,
        ...CONNECTION,
        { key: 'weir_type', label: 'Weir type', group: 'Weir', options: ['TRANSVERSE', 'SIDEFLOW', 'V-NOTCH', 'TRAPEZOIDAL', 'ROADWAY'] },
        { key: 'crest_height', label: 'Crest height', group: 'Weir', num: true, unit: 'len' },
        { key: 'qcoeff', label: 'Discharge coeff.', group: 'Weir', num: true },
        { key: 'gated', label: 'Flap gate', group: 'Weir', options: YES_NO },
        { key: 'end_con', label: 'End contractions', group: 'Weir', num: true },
        { key: 'end_coeff', label: 'End coeff.', group: 'Weir', num: true, hint: 'Discharge coefficient of the triangular ends (trapezoidal weirs)' },
        { key: 'shape', label: 'Shape', group: 'Opening', options: ['RECT_OPEN', 'TRAPEZOIDAL', 'TRIANGULAR'] },
        ...geom('Opening', [['Height'], ['Length', 'Crest length (not V-notch)'], ['Side slope', 'Trapezoidal or V-notch'], ['Side slope 2', 'Trapezoidal']]),
      ]
    case 'outlets':
      return [
        ID,
        ...CONNECTION,
        { key: 'offset', label: 'Offset', group: 'Outlet', num: true, unit: 'len' },
        { key: 'outlet_type', label: 'Rating type', group: 'Outlet', options: ['FUNCTIONAL/DEPTH', 'FUNCTIONAL/HEAD', 'TABULAR/DEPTH', 'TABULAR/HEAD'] },
        { key: 'qcoeff_or_curve', label: 'Coeff. / curve', group: 'Outlet' },
        { key: 'qexpon', label: 'Exponent', group: 'Outlet', num: true },
        { key: 'gated', label: 'Flap gate', group: 'Outlet', options: YES_NO },
      ]
    case 'subcatchments': {
      const method = String(infiltration ?? '').toUpperCase()
      const il = INFIL_LABELS[method]
      return [
        ID,
        { key: 'raingage', label: 'Rain gage', group: 'Subcatchment' },
        { key: 'outlet', label: 'Outlet', group: 'Subcatchment' },
        { key: 'area', label: 'Area', group: 'Subcatchment', num: true, unit: 'subarea' },
        { key: 'pct_imperv', label: '% impervious', group: 'Subcatchment', num: true, unit: 'pct' },
        flowLength
          ? { key: 'flow_length', label: 'Flow length', group: 'Subcatchment', num: true, unit: 'len', hint: FLOW_LENGTH_HINT }
          : { key: 'width', label: 'Width', group: 'Subcatchment', num: true, unit: 'len' },
        { key: 'slope', label: 'Slope', group: 'Subcatchment', num: true, unit: 'pct' },
        { key: 'curb_len', label: 'Curb length', group: 'Subcatchment', num: true, unit: 'len' },
        { key: 'snow_pack', label: 'Snow pack', group: 'Subcatchment' },
        { key: 'n_imperv', label: 'N imperv.', group: 'Subareas', num: true, hint: "Manning's n, impervious area" },
        { key: 'n_perv', label: 'N perv.', group: 'Subareas', num: true, hint: "Manning's n, pervious area" },
        { key: 's_imperv', label: 'Dstore imperv.', group: 'Subareas', num: true, unit: 'depth', hint: 'Depression storage, impervious area' },
        { key: 's_perv', label: 'Dstore perv.', group: 'Subareas', num: true, unit: 'depth', hint: 'Depression storage, pervious area' },
        { key: 'pct_zero', label: '% zero imperv.', group: 'Subareas', num: true, unit: 'pct', hint: '% of impervious area with no depression storage' },
        { key: 'subarea_route_to', label: 'Route to', group: 'Subareas', options: ['OUTLET', 'IMPERVIOUS', 'PERVIOUS'] },
        { key: 'pct_routed', label: '% routed', group: 'Subareas', num: true, unit: 'pct' },
        ...[1, 2, 3, 4, 5].map((i) => ({
          key: `infil_p${i}`,
          label: il?.[i - 1]?.[0] ?? `Infil. param ${i}`,
          group: method ? `Infiltration (${method.replace(/_/g, ' ').toLowerCase()})` : 'Infiltration',
          num: true,
          unit: il?.[i - 1]?.[1],
        })),
      ]
    }
  }
}

export function unitLabel(kind: UnitKind | undefined, us: boolean): string {
  if (!kind) return ''
  return {
    len: us ? 'ft' : 'm',
    area: us ? 'ft²' : 'm²',
    subarea: us ? 'ac' : 'ha',
    pct: '%',
    flow: us ? 'cfs' : 'm³/s',
    depth: us ? 'in' : 'mm',
    rate: us ? 'in/hr' : 'mm/hr',
  }[kind]
}

/** Values SWMM will reject or that are almost certainly wrong. */
export function cellProblem(col: ColDef, raw: string, nodeIds: Set<string>): string | null {
  const v = raw.trim()
  const c = col.key
  if ((c === 'from_node' || c === 'to_node') && v && !nodeIds.has(v)) return `No node called ${v}`
  if (col.options && v && !col.options.some((o) => o.toLowerCase() === v.toLowerCase()) && c !== 'shape')
    return `Not one of ${col.options.join(', ')}`
  if (!col.num || v === '') return null
  const n = Number(v)
  if (!Number.isFinite(n)) return 'Not a number'
  if (['length', 'roughness', 'area', 'width', 'flow_length'].includes(c) && n <= 0) return 'Must be greater than zero'
  if (['max_depth', 'init_depth', 'sur_depth', 'aponded', 'diameter', 'pct_imperv', 'slope', 'curb_len', 'n_imperv', 'n_perv', 's_imperv', 's_perv', 'pct_zero', 'pct_routed', 'geom2', 'barrels'].includes(c) && n < 0)
    return 'Cannot be negative'
  if (['pct_imperv', 'pct_zero', 'pct_routed'].includes(c) && n > 100) return 'Cannot exceed 100 %'
  if (c === 'fevap' && n > 1) return 'Must be between 0 and 1'
  if (c === 'barrels' && (n < 1 || !Number.isInteger(n))) return 'Must be a whole number, 1 or more'
  if (c === 'roughness' && n > 0.1) return "Unusually high Manning's n (> 0.1)"
  return null
}
