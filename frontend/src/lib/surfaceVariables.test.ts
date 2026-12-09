import { describe, expect, it } from 'vitest'
import { depthToRgba } from './meshDepthColors'
import { meshDepthColorExpr } from './resultsSymbology'
import { SURFACE_VARIABLES, surfaceCssGradient, surfaceVariableInfo } from './surfaceVariables'

describe('surface variables', () => {
  it('falls back to flood depth', () => {
    expect(surfaceVariableInfo('nope').id).toBe('depth')
    expect(surfaceVariableInfo(undefined).id).toBe('depth')
  })

  it('every palette runs 0 to 1', () => {
    for (const v of SURFACE_VARIABLES) {
      expect(v.stops[0].t).toBe(0)
      expect(v.stops[v.stops.length - 1].t).toBe(1)
    }
  })

  it('colours a groundwater value with its own palette', () => {
    const stops = surfaceVariableInfo('gw_depth').stops
    // Water table at the ground: the palette's dark blue, fully opaque.
    expect(depthToRgba(0, 10, stops)).toEqual([0x1e / 255, 0x3a / 255, 0x8a / 255, 1])
    // Flood depth keeps its transparent zero.
    expect(depthToRgba(0, 10)[3]).toBe(0)
  })

  it('builds a MapLibre ramp and a legend gradient from the same stops', () => {
    const stops = surfaceVariableInfo('gw_rise').stops
    const expr = meshDepthColorExpr(2, stops) as unknown[]
    expect(expr.slice(0, 2)).toEqual(['interpolate', ['linear']])
    expect(expr[3]).toBe(0)
    expect(expr[expr.length - 2]).toBe(2)
    // The transparent zero stop is left out of the legend bar.
    expect(surfaceCssGradient('gw_rise')).not.toContain('rgba(45,212,191,0)')
    expect(surfaceCssGradient('gw_depth')).toContain('#1e3a8a')
  })
})

describe('robustMax', () => {
  it('ignores a few outlying cells', async () => {
    const { robustMax } = await import('../hooks/useResultsPlayback')
    const v = new Float32Array(200).fill(1)
    v[0] = 50
    v[1] = 40
    expect(robustMax(v, 50)).toBe(1)
    expect(robustMax(new Float32Array(0), 3)).toBe(3)
    expect(robustMax(new Float32Array([0, 0]), 3)).toBe(3)
  })
})
