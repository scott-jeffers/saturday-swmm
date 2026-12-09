/**
 * What the 2D surface colours show. Flood depth is the default; the groundwater
 * variables come from OpenSWMM 6's aquifer under the mesh ([2D_AQUIFER]) and are
 * only offered when the run wrote them.
 */

import { MESH_DEPTH_COLORS } from './resultsSymbology'

export type SurfaceVariable = 'depth' | 'gw_depth' | 'gw_rise' | 'gw_dunne' | 'gw_infil'

export type PaletteStop = { t: number; c: string }

export type SurfaceVariableInfo = {
  id: SurfaceVariable
  /** Menu and legend name. */
  label: string
  /** One line under the menu. */
  hint: string
  /** Colour stops from 0 to the legend max. */
  stops: PaletteStop[]
  /** Legend's low-end label, when 0 needs words. */
  zeroLabel?: string
}

const DEPTH_STOPS: PaletteStop[] = [
  { t: 0, c: MESH_DEPTH_COLORS.zero },
  { t: 0.05, c: MESH_DEPTH_COLORS.low },
  { t: 0.35, c: MESH_DEPTH_COLORS.mid },
  { t: 0.65, c: MESH_DEPTH_COLORS.high },
  { t: 1, c: MESH_DEPTH_COLORS.max },
]

export const SURFACE_VARIABLES: SurfaceVariableInfo[] = [
  { id: 'depth', label: 'Flood depth', hint: 'Water standing on the surface.', stops: DEPTH_STOPS },
  {
    id: 'gw_depth',
    label: 'Depth to water table',
    hint: 'How far down the groundwater is. Dark blue reaches the ground.',
    zeroLabel: '0 (at ground)',
    stops: [
      { t: 0, c: '#1e3a8a' },
      { t: 0.12, c: '#1d4ed8' },
      { t: 0.35, c: '#38bdf8' },
      { t: 0.65, c: '#bae6fd' },
      { t: 1, c: 'rgba(214,196,160,0.75)' },
    ],
  },
  {
    id: 'gw_rise',
    label: 'Water table rise',
    hint: 'How much the water table has risen since the start.',
    stops: [
      { t: 0, c: 'rgba(45,212,191,0)' },
      { t: 0.04, c: '#99f6e4' },
      { t: 0.35, c: '#2dd4bf' },
      { t: 0.7, c: '#0d9488' },
      { t: 1, c: '#4338ca' },
    ],
  },
  {
    id: 'gw_dunne',
    label: 'Groundwater surfacing',
    hint: 'Where a full aquifer pushes water back onto the ground.',
    stops: [
      { t: 0, c: 'rgba(217,70,239,0)' },
      { t: 0.03, c: '#f0abfc' },
      { t: 0.35, c: '#d946ef' },
      { t: 0.7, c: '#a21caf' },
      { t: 1, c: '#581c87' },
    ],
  },
  {
    id: 'gw_infil',
    label: 'Soaking into the ground',
    hint: 'Rain and runoff entering the aquifer.',
    stops: [
      { t: 0, c: 'rgba(132,204,22,0)' },
      { t: 0.04, c: '#d9f99d' },
      { t: 0.35, c: '#84cc16' },
      { t: 0.7, c: '#15803d' },
      { t: 1, c: '#14532d' },
    ],
  },
]

export const surfaceVariableInfo = (id: string | null | undefined): SurfaceVariableInfo =>
  SURFACE_VARIABLES.find((v) => v.id === id) ?? SURFACE_VARIABLES[0]

export const isSurfaceVariable = (id: string): id is SurfaceVariable => SURFACE_VARIABLES.some((v) => v.id === id)

export function surfaceCssGradient(id: SurfaceVariable): string {
  const stops = surfaceVariableInfo(id).stops
  // The transparent zero stop reads as a gap in a legend bar; start it at the first colour.
  const shown = stops[0].c.startsWith('rgba') && stops[0].c.endsWith(',0)') ? stops.slice(1) : stops
  return `linear-gradient(90deg,${shown.map((s) => s.c).join(',')})`
}
