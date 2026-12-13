import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { pipeWaterShape, shapePipeWater } from './buildMeshes'

describe('3D pipe fullness', () => {
  it('cuts the water flat at the fill level, sloping along the pipe', () => {
    const path = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(10, 0, 0))
    const geom = new THREE.TubeGeometry(path, 4, 1, 10, false)
    const water = new THREE.Mesh(geom)
    water.userData = pipeWaterShape(geom, 4)
    shapePipeWater(water, 0.5, 0.25)
    const pos = geom.getAttribute('position')
    const per = 11
    const ringTop = (i: number) => Math.max(...Array.from({ length: per }, (_, j) => pos.getY(i * per + j)))
    expect(ringTop(0)).toBeCloseTo(0, 1) // half full: level at the axis
    expect(ringTop(4)).toBeCloseTo(-0.5, 1) // a quarter full at the far end
    // Back to full restores the round tube.
    shapePipeWater(water, 1, 1)
    expect(ringTop(0)).toBeCloseTo(1, 1)
  })
})
