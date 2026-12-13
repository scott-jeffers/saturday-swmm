import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { pipeWaterShape, shapeWaterRange } from './buildMeshes'

describe('3D pipe fullness', () => {
  it('cuts the water flat at the fill level, sloping along the pipe', () => {
    const path = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0))
    const geom = new THREE.TubeGeometry(path, 4, 1, 8, false)
    const range = pipeWaterShape(geom, 4)
    shapeWaterRange(geom, range, 0.5, 0.25)
    const pos = geom.getAttribute('position')
    const per = range.per
    const ringTop = (i: number) => Math.max(...Array.from({ length: per }, (_, j) => pos.getY(i * per + j)))
    expect(ringTop(0)).toBeCloseTo(0, 1) // half full: level at the axis
    expect(ringTop(4)).toBeCloseTo(-0.5, 1) // a quarter full at the far end
    // The cut surface faces up.
    const nor = geom.getAttribute('normal')
    const topIdx = Array.from({ length: per }, (_, j) => j).find((j) => pos.getY(j) === ringTop(0) && nor.getY(j) === 1)
    expect(topIdx).toBeDefined()
    // Back to full restores the round tube.
    shapeWaterRange(geom, range, 1, 1)
    expect(ringTop(0)).toBeCloseTo(1, 1)
  })
})
