/**
 * Three.js meshes for the 3D network: see-through pipe shells with water
 * inside, manhole shafts, and flood markers at ground level.
 *
 * Geometry is ground-relative: every manhole's rim sits on the map (z = 0) and
 * pipes hang at their real depth below it, times the vertical exaggeration.
 * That keeps the network under its 2D position at any camera angle and makes
 * flooding (water above the rim) rise above the map.
 */

import * as THREE from 'three'
import { planSpanMeters, type VerticalLink, type VerticalNetwork, type VerticalNode } from './buildVerticalNetwork'
import { createModelOrigin, toLocalMeters, type ModelOrigin } from './mercatorScene'
import type { JunctionWaterState, LinkWaterState } from './updateWaterLevels'

const LINK_COLORS: Record<string, number> = {
  conduit: 0xcbd5e1,
  pump: 0xec4899,
  orifice: 0x8b5cf6,
  weir: 0xf59e0b,
  outlet: 0xf97316,
}
export const WATER_COLOR = 0x0ea5e9
export const SURCHARGE_COLOR = 0xef4444
export const FLOOD_COLOR = 0xf97316
const SHAFT_COLORS: Record<string, number> = { junction: 0x64748b, storage: 0xd97706, outfall: 0x16a34a }

const TUBE_RADIAL = 8
const SHAFT_RADIAL = 12

/**
 * One pipe's slice of the merged water geometry, and what is needed to cut it
 * flat at its fill level without touching the other pipes.
 */
export type PipeWaterRange = {
  /** First vertex of this pipe in the merged buffers. */
  start: number
  count: number
  segs: number
  /** Vertices per ring. */
  per: number
  origY: Float32Array
  origNormal: Float32Array
  /** Each ring's lowest and highest point. */
  lo: Float32Array
  hi: Float32Array
  last: string
  color: number
}

export type Network3DMeshes = {
  group: THREE.Group
  origin: ModelOrigin
  verticalExaggeration: number
  /** All pipe shells in one mesh (one draw call). */
  pipeShells: THREE.Mesh | null
  /** All pipe water in one mesh; each pipe's vertices are cut at its fill level. */
  pipeWater: THREE.Mesh | null
  pipeWaterRanges: Map<string, PipeWaterRange>
  /** All manhole shafts in one mesh. */
  shafts: THREE.Mesh | null
  /** Junction water columns and flood discs, one instance per node. */
  junctionWater: THREE.InstancedMesh | null
  floods: THREE.InstancedMesh | null
  /** Node id → instance index, with the shaft geometry needed to size its water. */
  nodeInstances: Map<string, { index: number; x: number; y: number; z: number; bottomY: number }>
  /** Plan position of every shaft top (debugging). */
  shaftTops: Map<string, THREE.Vector3>
  dispose: () => void
}

function disposeObject(obj: THREE.Object3D) {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh
    if (mesh.geometry) mesh.geometry.dispose()
    const mat = mesh.material
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose())
    else if (mat) mat.dispose()
  })
}

/** Depth of a point below its manhole rim (negative = below ground), meters. */
function linkRelZ(link: VerticalLink, t: number, from: VerticalNode, to: VerticalNode) {
  const us = link.invertUs - from.rim
  const ds = link.invertDs - to.rim
  return us + (ds - us) * Math.min(1, Math.max(0, t))
}

function material(opacity: number, vertexColors = true) {
  return new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 0.99,
  })
}

/**
 * Concatenates many small geometries into one, with a flat colour per part, so
 * thousands of pipes or shafts draw in a single call. Drops uvs (unused).
 */
class Merger {
  private parts: { geom: THREE.BufferGeometry; color: THREE.Color; matrix?: THREE.Matrix4 }[] = []
  vertexCount = 0

  /** Adds a part and returns its first vertex in the merged buffers. */
  add(geom: THREE.BufferGeometry, color: number, matrix?: THREE.Matrix4): number {
    const start = this.vertexCount
    this.parts.push({ geom, color: new THREE.Color(color), matrix })
    this.vertexCount += geom.getAttribute('position').count
    return start
  }

  get empty() {
    return this.parts.length === 0
  }

  build(): THREE.BufferGeometry {
    const n = this.vertexCount
    const pos = new Float32Array(n * 3)
    const nor = new Float32Array(n * 3)
    const col = new Float32Array(n * 3)
    let indexCount = 0
    for (const p of this.parts) indexCount += p.geom.index ? p.geom.index.count : p.geom.getAttribute('position').count
    const idx = n > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount)
    let v = 0
    let i = 0
    for (const p of this.parts) {
      const g = p.geom
      if (p.matrix) g.applyMatrix4(p.matrix)
      const gp = g.getAttribute('position') as THREE.BufferAttribute
      const gn = g.getAttribute('normal') as THREE.BufferAttribute
      pos.set(gp.array as Float32Array, v * 3)
      nor.set(gn.array as Float32Array, v * 3)
      for (let k = 0; k < gp.count; k++) {
        col[(v + k) * 3] = p.color.r
        col[(v + k) * 3 + 1] = p.color.g
        col[(v + k) * 3 + 2] = p.color.b
      }
      if (g.index) {
        const gi = g.index.array
        for (let k = 0; k < gi.length; k++) idx[i + k] = gi[k]! + v
        i += gi.length
      } else {
        for (let k = 0; k < gp.count; k++) idx[i + k] = v + k
        i += gp.count
      }
      v += gp.count
      g.dispose()
    }
    const out = new THREE.BufferGeometry()
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
    out.setAttribute('color', new THREE.BufferAttribute(col, 3))
    out.setIndex(new THREE.BufferAttribute(idx, 1))
    this.parts = []
    return out
  }
}

/**
 * @param metersPerPixel ground size of one screen pixel at the current zoom;
 *   pipes and shafts are kept a few pixels wide (real size when larger).
 */
export function buildNetwork3DMeshes(net: VerticalNetwork, verticalExaggeration: number, metersPerPixel?: number): Network3DMeshes {
  const group = new THREE.Group()
  group.name = 'network-3d'
  const ve = verticalExaggeration

  // Origin at the node centroid keeps float precision good across the network.
  let ox = 0
  let oy = 0
  for (const n of net.nodes) {
    ox += n.lng
    oy += n.lat
  }
  const origin =
    net.nodes.length > 0
      ? createModelOrigin(ox / net.nodes.length, oy / net.nodes.length, 0)
      : createModelOrigin(net.bounds ? (net.bounds.west + net.bounds.east) / 2 : 0, net.bounds ? (net.bounds.south + net.bounds.north) / 2 : 0, 0)

  // Real sizes vanish at town scale; keep pipes ~3 px and shafts ~5 px wide.
  const mpp = metersPerPixel ?? planSpanMeters(net) / 1200
  const minPipeR = Math.max(mpp * 2.2, 0.05)
  const pipeR = (d: number) => Math.max(d / 2, minPipeR)
  const shaftR = Math.max(mpp * 2.4, 0.4)

  const shellsSeeThrough = new Merger()
  const shellsSolid = new Merger()
  const waters = new Merger()
  const pipeWaterRanges = new Map<string, PipeWaterRange>()

  for (const link of net.links) {
    const from = net.nodeById.get(link.fromNode)
    const to = net.nodeById.get(link.toNode)
    if (!from || !to) continue
    const pts = link.coordinates.map(([lng, lat], i) => {
      const t = link.lengthFractions[i] ?? i / Math.max(1, link.coordinates.length - 1)
      return toLocalMeters(lng, lat, linkRelZ(link, t, from, to) + link.diameter / 2, origin, ve)
    })
    if (pts.length < 2) continue
    // A straight pipe needs one segment; bends get a few per vertex.
    const path = pts.length === 2 ? new THREE.LineCurve3(pts[0]!, pts[1]!) : new THREE.CatmullRomCurve3(pts, false, 'centripetal')
    const segs = pts.length === 2 ? 2 : Math.min(48, pts.length * 3)
    const conduit = link.linkKind === 'conduit'
    const r = conduit ? pipeR(link.diameter) : minPipeR * 1.4
    const color = LINK_COLORS[link.linkKind] ?? LINK_COLORS.conduit!
    ;(conduit ? shellsSeeThrough : shellsSolid).add(new THREE.TubeGeometry(path, segs, r, TUBE_RADIAL, false), color)

    if (conduit) {
      const geom = new THREE.TubeGeometry(path, segs, r * 0.78, TUBE_RADIAL, false)
      const shape = pipeWaterShape(geom, segs)
      const start = waters.add(geom, WATER_COLOR)
      pipeWaterRanges.set(link.id, { ...shape, start, count: shape.origY.length, color: WATER_COLOR })
    }
  }

  let pipeShells: THREE.Mesh | null = null
  if (!shellsSeeThrough.empty) {
    pipeShells = new THREE.Mesh(shellsSeeThrough.build(), material(0.6))
    pipeShells.name = 'pipe-shells'
    pipeShells.renderOrder = 2
    group.add(pipeShells)
  }
  if (!shellsSolid.empty) {
    const solid = new THREE.Mesh(shellsSolid.build(), material(1))
    solid.name = 'link-shells'
    solid.renderOrder = 2
    group.add(solid)
  }

  let pipeWater: THREE.Mesh | null = null
  if (!waters.empty) {
    pipeWater = new THREE.Mesh(waters.build(), material(0.9))
    pipeWater.name = 'pipe-water'
    pipeWater.renderOrder = 1
    // Start empty: every pipe collapsed to its invert until a period is shown.
    for (const range of pipeWaterRanges.values()) shapeWaterRange(pipeWater.geometry, range, 0, 0)
    group.add(pipeWater)
  }

  const shaftMerger = new Merger()
  const nodeInstances = new Map<string, { index: number; x: number; y: number; z: number; bottomY: number }>()
  const shaftTops = new Map<string, THREE.Vector3>()
  const m = new THREE.Matrix4()
  net.nodes.forEach((node, index) => {
    const depth = Math.max(node.rim - node.elevation, 0.3)
    const h = depth * ve
    const top = toLocalMeters(node.lng, node.lat, 0, origin, ve)
    shaftMerger.add(
      new THREE.CylinderGeometry(shaftR, shaftR, h, SHAFT_RADIAL, 1, true),
      SHAFT_COLORS[node.nodeKind] ?? SHAFT_COLORS.junction!,
      m.clone().makeTranslation(top.x, top.y - h / 2, top.z),
    )
    nodeInstances.set(node.id, { index, x: top.x, y: top.y, z: top.z, bottomY: top.y - h })
    shaftTops.set(node.id, top)
  })

  let shafts: THREE.Mesh | null = null
  let junctionWater: THREE.InstancedMesh | null = null
  let floods: THREE.InstancedMesh | null = null
  if (!shaftMerger.empty) {
    shafts = new THREE.Mesh(shaftMerger.build(), material(0.55))
    shafts.name = 'shafts'
    shafts.renderOrder = 3
    group.add(shafts)

    // Water column: unit-height cylinder scaled to the water depth each period.
    const n = net.nodes.length
    junctionWater = new THREE.InstancedMesh(new THREE.CylinderGeometry(shaftR * 0.82, shaftR * 0.82, 1, SHAFT_RADIAL), material(0.9, false), n)
    junctionWater.name = 'junction-water'
    junctionWater.renderOrder = 1
    const floodH = Math.max(shaftR * 0.25, 0.2)
    floods = new THREE.InstancedMesh(new THREE.CylinderGeometry(shaftR * 2.6, shaftR * 2.6, floodH, 20), material(0.85, false), n)
    floods.name = 'floods'
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0)
    const water = new THREE.Color(WATER_COLOR)
    const flood = new THREE.Color(FLOOD_COLOR)
    for (let i = 0; i < n; i++) {
      junctionWater.setMatrixAt(i, hidden)
      junctionWater.setColorAt(i, water)
      floods.setMatrixAt(i, hidden)
      floods.setColorAt(i, flood)
    }
    group.add(junctionWater)
    group.add(floods)
  }

  group.traverse((o) => {
    o.frustumCulled = false
  })

  return {
    group,
    origin,
    verticalExaggeration: ve,
    pipeShells,
    pipeWater,
    pipeWaterRanges,
    shafts,
    junctionWater,
    floods,
    nodeInstances,
    shaftTops,
    dispose: () => {
      disposeObject(group)
      pipeWaterRanges.clear()
      nodeInstances.clear()
      shaftTops.clear()
    },
  }
}

/** Each ring's lowest and highest point and the tube's own heights and normals, so the water can be cut flat at its level. */
export function pipeWaterShape(geom: THREE.BufferGeometry, segs: number) {
  const pos = geom.getAttribute('position') as THREE.BufferAttribute
  const nor = geom.getAttribute('normal') as THREE.BufferAttribute
  const per = TUBE_RADIAL + 1
  const origY = new Float32Array(pos.count)
  const origNormal = new Float32Array(nor.array as Float32Array)
  const lo = new Float32Array(segs + 1).fill(Infinity)
  const hi = new Float32Array(segs + 1).fill(-Infinity)
  for (let k = 0; k < pos.count; k++) {
    const y = pos.getY(k)
    origY[k] = y
    const i = Math.min(segs, Math.floor(k / per))
    if (y < lo[i]!) lo[i] = y
    if (y > hi[i]!) hi[i] = y
  }
  return { origY, origNormal, lo, hi, segs, per, last: '' }
}

/**
 * Cut one pipe's water flat at the water surface: each ring keeps the part below
 * its fill level (sloping from the upstream to the downstream end), so a half-full
 * pipe shows a half-circle of water. Cut points face up so the surface lights
 * like a flat top. Fill 0 collapses the pipe to its invert (draws nothing).
 * After the OpenSWMM GUI's (SWMMVis) 3D pipe fullness.
 * @returns whether the geometry changed
 */
export function shapeWaterRange(
  geom: THREE.BufferGeometry,
  range: Pick<PipeWaterRange, 'origY' | 'origNormal' | 'lo' | 'hi' | 'segs' | 'per' | 'last'> & { start?: number },
  fillUs: number,
  fillDs: number,
): boolean {
  const a = Math.min(Math.max(fillUs, 0), 1)
  const b = Math.min(Math.max(fillDs, 0), 1)
  const key = `${a.toFixed(3)}:${b.toFixed(3)}`
  if (range.last === key) return false
  range.last = key
  const pos = geom.getAttribute('position') as THREE.BufferAttribute
  const nor = geom.getAttribute('normal') as THREE.BufferAttribute
  const P = pos.array as Float32Array
  const N = nor.array as Float32Array
  const s = range.start ?? 0
  const count = range.origY.length
  for (let k = 0; k < count; k++) {
    const i = Math.min(range.segs, Math.floor(k / range.per))
    const f = a + (b - a) * (i / Math.max(range.segs, 1))
    const level = range.lo[i]! + (range.hi[i]! - range.lo[i]!) * f
    const y0 = range.origY[k]!
    const j = (s + k) * 3
    if (y0 > level) {
      P[j + 1] = level
      N[j] = 0
      N[j + 1] = 1
      N[j + 2] = 0
    } else {
      P[j + 1] = y0
      N[j] = range.origNormal[k * 3]!
      N[j + 1] = range.origNormal[k * 3 + 1]!
      N[j + 2] = range.origNormal[k * 3 + 2]!
    }
  }
  pos.needsUpdate = true
  nor.needsUpdate = true
  return true
}

function setRangeColor(geom: THREE.BufferGeometry, range: PipeWaterRange, color: number) {
  if (range.color === color) return
  range.color = color
  const c = new THREE.Color(color)
  const col = geom.getAttribute('color') as THREE.BufferAttribute
  const C = col.array as Float32Array
  for (let k = 0; k < range.count; k++) {
    const j = (range.start + k) * 3
    C[j] = c.r
    C[j + 1] = c.g
    C[j + 2] = c.b
  }
  col.needsUpdate = true
}

export function applyWaterStates(meshes: Network3DMeshes, junctionStates: JunctionWaterState[], linkStates: LinkWaterState[]): void {
  const jw = meshes.junctionWater
  const fl = meshes.floods
  if (jw && fl) {
    const m = new THREE.Matrix4()
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0)
    const water = new THREE.Color(WATER_COLOR)
    const flood = new THREE.Color(FLOOD_COLOR)
    const floodY = Math.max(((fl.geometry as THREE.CylinderGeometry).parameters?.height ?? 0.2) * 0.6, 0.15)
    for (const st of junctionStates) {
      const inst = meshes.nodeInstances.get(st.id)
      if (!inst) continue
      if (st.height <= 0.001) {
        jw.setMatrixAt(inst.index, hidden)
      } else {
        const h = st.height * meshes.verticalExaggeration
        m.makeScale(1, h, 1).setPosition(inst.x, inst.bottomY + h / 2, inst.z)
        jw.setMatrixAt(inst.index, m)
        jw.setColorAt(inst.index, st.flooded ? flood : water)
      }
      if (st.flooded) fl.setMatrixAt(inst.index, m.makeTranslation(inst.x, inst.y + floodY, inst.z))
      else fl.setMatrixAt(inst.index, hidden)
    }
    jw.instanceMatrix.needsUpdate = true
    if (jw.instanceColor) jw.instanceColor.needsUpdate = true
    fl.instanceMatrix.needsUpdate = true
  }
  const pw = meshes.pipeWater
  if (pw) {
    const geom = pw.geometry as THREE.BufferGeometry
    for (const st of linkStates) {
      const range = meshes.pipeWaterRanges.get(st.id)
      if (!range) continue
      if (st.fill <= 0.02) {
        shapeWaterRange(geom, range, 0, 0)
        continue
      }
      setRangeColor(geom, range, st.surcharged ? SURCHARGE_COLOR : WATER_COLOR)
      shapeWaterRange(geom, range, st.fillUs ?? st.fill, st.fillDs ?? st.fill)
    }
  }
}
