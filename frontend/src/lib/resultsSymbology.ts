import type maplibregl from 'maplibre-gl'

/** Shared result color ramps — keep MapLegend and NetworkMap in sync. */

export const MESH_DEPTH_COLORS = {
  zero: 'rgba(14,165,233,0)',
  low: '#0ea5e9',
  mid: '#22c55e',
  high: '#eab308',
  max: '#ef4444',
} as const

/** Quiet grey while a manhole has room, amber as it fills, red at the top. */
export const NODE_DEPTH_COLORS = {
  zero: '#9aa7b2',
  q25: '#a8b3bc',
  q60: '#f0a13a',
  max: '#d4361f',
} as const

/** One blue, light to deep, so pipe flow never competes with the flooding colours. */
export const LINK_FLOW_COLORS = {
  zero: '#93b6dc',
  low: '#7fa8d8',
  q25: '#5f97d6',
  q50: '#4a8fd6',
  q75: '#0a62c2',
  max: '#06305f',
} as const

/** Pale land to a muted green: runoff reads without shouting over the pipes. */
export const RUNOFF_COLORS = {
  zero: '#d6e0d2',
  q25: '#bcd2b5',
  q60: '#8db98f',
  max: '#4f8f62',
} as const

export function meshDepthCssGradient(): string {
  return `linear-gradient(90deg,${MESH_DEPTH_COLORS.low},${MESH_DEPTH_COLORS.mid},${MESH_DEPTH_COLORS.high},${MESH_DEPTH_COLORS.max})`
}

export function nodeDepthCssGradient(): string {
  return `linear-gradient(90deg,${NODE_DEPTH_COLORS.zero},${NODE_DEPTH_COLORS.q25},${NODE_DEPTH_COLORS.q60},${NODE_DEPTH_COLORS.max})`
}

export function linkFlowCssGradient(): string {
  return `linear-gradient(90deg,${LINK_FLOW_COLORS.zero},${LINK_FLOW_COLORS.low},${LINK_FLOW_COLORS.q25},${LINK_FLOW_COLORS.q50},${LINK_FLOW_COLORS.q75},${LINK_FLOW_COLORS.max})`
}

export function runoffCssGradient(): string {
  return `linear-gradient(90deg,${RUNOFF_COLORS.zero},${RUNOFF_COLORS.q25},${RUNOFF_COLORS.q60},${RUNOFF_COLORS.max})`
}

export function meshDepthColorExpr(
  depthMax: number,
  /** Colour stops 0..1 of another surface variable (surfaceVariables.ts); flood depth when absent. */
  palette?: readonly { t: number; c: string }[],
): maplibregl.ExpressionSpecification {
  const max = Math.max(depthMax, 0.001)
  if (palette) {
    return [
      'interpolate',
      ['linear'],
      ['coalesce', ['get', 'depth'], 0],
      ...palette.flatMap((s) => [max * s.t, s.c]),
    ] as unknown as maplibregl.ExpressionSpecification
  }
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['get', 'depth'], 0],
    0,
    MESH_DEPTH_COLORS.zero,
    max * 0.05,
    MESH_DEPTH_COLORS.low,
    max * 0.35,
    MESH_DEPTH_COLORS.mid,
    max * 0.65,
    MESH_DEPTH_COLORS.high,
    max,
    MESH_DEPTH_COLORS.max,
  ]
}

/**
 * "Change" colouring while comparing two runs: values are current minus
 * compared, blue where the current run is lower, red where it is higher.
 */
// The network's result values (depth, flow, runoff) are feature state, not feature
// properties: NetworkMap.pushNetworkSource sets them per time step without re-tiling.

export const CHANGE_COLORS = { lower: '#1d4ed8', lowerSoft: '#7fb0f5', same: '#c3c8d0', higherSoft: '#f4a07f', higher: '#c2261a' }
let changeMode = false
export function setChangeSymbology(on: boolean) {
  changeMode = on
}
export const isChangeSymbology = () => changeMode

function changeColorExpr(prop: string, maxAbs: number): maplibregl.ExpressionSpecification {
  const m = Math.max(maxAbs, 0.001)
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['feature-state', prop], 0],
    -m,
    CHANGE_COLORS.lower,
    -m * 0.3,
    CHANGE_COLORS.lowerSoft,
    -m * 0.02,
    CHANGE_COLORS.same,
    m * 0.02,
    CHANGE_COLORS.same,
    m * 0.3,
    CHANGE_COLORS.higherSoft,
    m,
    CHANGE_COLORS.higher,
  ]
}

export function junctionDepthColorExpr(depthMax: number): maplibregl.ExpressionSpecification {
  if (changeMode) return changeColorExpr('depth', depthMax)
  const max = Math.max(depthMax, 0.001)
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['feature-state', 'depth'], 0],
    0,
    NODE_DEPTH_COLORS.zero,
    max * 0.25,
    NODE_DEPTH_COLORS.q25,
    max * 0.6,
    NODE_DEPTH_COLORS.q60,
    max,
    NODE_DEPTH_COLORS.max,
  ]
}

export function linkFlowColorExpr(flowMax: number): maplibregl.ExpressionSpecification {
  if (changeMode) return changeColorExpr('flow', flowMax)
  const max = Math.max(flowMax, 0.001)
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['feature-state', 'flow'], 0],
    0,
    LINK_FLOW_COLORS.zero,
    max * 0.08,
    LINK_FLOW_COLORS.low,
    max * 0.28,
    LINK_FLOW_COLORS.q25,
    max * 0.52,
    LINK_FLOW_COLORS.q50,
    max * 0.76,
    LINK_FLOW_COLORS.q75,
    max,
    LINK_FLOW_COLORS.max,
  ]
}

export function linkFlowWidthExpr(flowMax: number): maplibregl.ExpressionSpecification {
  const max = Math.max(flowMax, 0.001)
  return [
    'interpolate',
    ['linear'],
    changeMode ? ['abs', ['coalesce', ['feature-state', 'flow'], 0]] : ['coalesce', ['feature-state', 'flow'], 0],
    0,
    1.4,
    max * 0.15,
    2,
    max * 0.4,
    2.8,
    max * 0.7,
    4,
    max,
    5.5,
  ]
}

export function runoffColorExpr(runoffMax: number): maplibregl.ExpressionSpecification {
  if (changeMode) return changeColorExpr('runoff', runoffMax)
  const max = Math.max(runoffMax, 0.001)
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['feature-state', 'runoff'], 0],
    0,
    RUNOFF_COLORS.zero,
    max * 0.25,
    RUNOFF_COLORS.q25,
    max * 0.6,
    RUNOFF_COLORS.q60,
    max,
    RUNOFF_COLORS.max,
  ]
}

/** Junction size by depth: small and quiet when dry, larger as the water rises. */
export function junctionDepthSizeExpr(depthMax: number): maplibregl.ExpressionSpecification {
  const max = Math.max(depthMax, 0.001)
  if (changeMode) return ['interpolate', ['linear'], ['abs', ['coalesce', ['feature-state', 'depth'], 0]], 0, 0.5, max, 1.3] as maplibregl.ExpressionSpecification
  return ['interpolate', ['linear'], ['coalesce', ['feature-state', 'depth'], 0], 0, 0.45, max * 0.6, 0.85, max, 1.35] as maplibregl.ExpressionSpecification
}
