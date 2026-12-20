/**
 * Build deduplicated triangle-edge line segments for large-mesh wireframe rendering.
 * Positions are MapLibre mercator (x, y) pairs, suitable for gl.LINES.
 */

import { MercatorCoordinate } from 'maplibre-gl'

export type CompactMeshWireframeInput = {
  vertices: number[][]
  triangles: number[][]
  /** Cell of each triangle when quads are drawn as two: their shared diagonal isn't drawn. */
  cellOf?: ArrayLike<number> | null
}

/** Pack undirected edge (lo, hi) into a numeric set key. */
export function meshEdgeKey(lo: number, hi: number, vertexCount: number): number {
  return lo * vertexCount + hi
}

export function buildMeshEdgeLinePositions(mesh: CompactMeshWireframeInput): Float32Array {
  return buildMeshEdges(mesh).pos
}

/**
 * The mesh's edges, each once: Mercator x, y pairs for gl.LINES (`pos`) and the
 * same ends as longitude, latitude (`lngLat`, for sampling ground heights).
 * Each vertex is converted once, not once per edge end: big meshes have
 * hundreds of thousands of edges.
 */
export function buildMeshEdges(mesh: CompactMeshWireframeInput): { pos: Float32Array; lngLat: Float64Array } {
  const { vertices, triangles } = mesh
  const nVerts = vertices.length
  if (nVerts === 0 || triangles.length === 0) return { pos: new Float32Array(0), lngLat: new Float64Array(0) }

  const mx = new Float64Array(nVerts)
  const my = new Float64Array(nVerts)
  const ok = new Uint8Array(nVerts)
  for (let i = 0; i < nVerts; i++) {
    const v = vertices[i]
    if (!v) continue
    const mc = MercatorCoordinate.fromLngLat({ lng: v[0] ?? 0, lat: v[1] ?? 0 }, 0)
    mx[i] = mc.x
    my[i] = mc.y
    ok[i] = 1
  }

  const seen = new Set<number>()
  const pos = new Float32Array(triangles.length * 3 * 4)
  const lngLat = new Float64Array(triangles.length * 3 * 4)
  let n = 0

  const appendEdge = (a: number, b: number) => {
    if (a === b) return
    const lo = a < b ? a : b
    const hi = a < b ? b : a
    const key = meshEdgeKey(lo, hi, nVerts)
    if (seen.has(key)) return
    seen.add(key)
    if (!ok[lo] || !ok[hi]) return
    pos[n] = mx[lo]!
    pos[n + 1] = my[lo]!
    pos[n + 2] = mx[hi]!
    pos[n + 3] = my[hi]!
    const va = vertices[lo]!
    const vb = vertices[hi]!
    lngLat[n] = va[0] ?? 0
    lngLat[n + 1] = va[1] ?? 0
    lngLat[n + 2] = vb[0] ?? 0
    lngLat[n + 3] = vb[1] ?? 0
    n += 4
  }

  const cellOf = mesh.cellOf
  for (let t = 0; t < triangles.length; t++) {
    const trip = triangles[t]
    if (!trip || trip.length < 3) continue
    // Quad (a, b, c, d) is drawn as (a, b, c) + (a, c, d); a-c is the diagonal, not a cell side.
    const first = cellOf != null && t + 1 < triangles.length && cellOf[t] === cellOf[t + 1]
    const second = cellOf != null && t > 0 && cellOf[t] === cellOf[t - 1]
    if (!second) appendEdge(trip[0], trip[1])
    appendEdge(trip[1], trip[2])
    if (!first) appendEdge(trip[2], trip[0])
  }

  return { pos: pos.slice(0, n), lngLat: lngLat.slice(0, n) }
}
