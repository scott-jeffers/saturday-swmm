/**
 * The model's own 2D mesh in Saturday-SWMM Online, before any 2D results: drawn from the
 * .inp's [2D_*] sections (or its mesh file), made in the page (meshBrowser.ts) and written by
 * the desktop's Python code in the page. Answers /api/2d/info, /api/2d/mesh,
 * /api/2d/boundaries and /api/2d/mesh/{preview,generate} when no .ss2d package is loaded.
 */
import type { MeshGenerateRequest } from '../api/client'
import { displayTriangles, meshPlace, meshTextAt, parseMesh, type MeshText } from './meshFile'
import { callBackend } from './py/backend'
import { getProject } from './store'

type Reply = { status: number; json: unknown }
const ok = (json: unknown): Reply => ({ status: 200, json })
const err = (status: number, detail: string): Reply => ({ status, json: { detail } })

let cache: { text: string; mesh: MeshText | null } | null = null

/** The open model's mesh, parsed once per text. */
export function modelMesh(): MeshText | null {
  const p = getProject()
  if (!p) return null
  const place = meshPlace(p)
  if (!place || place.kind === 'missing') return null
  const text = meshTextAt(place, p)
  if (cache?.text !== text) cache = { text, mesh: parseMesh(text) }
  return cache.mesh
}

function boundaryCount(text: string): number {
  let sec = ''
  let n = 0
  for (const raw of text.split('\n')) {
    const t = raw.trim()
    if (t.startsWith('[')) {
      sec = t.slice(0, t.indexOf(']') + 1).toUpperCase()
      continue
    }
    if (sec === '[2D_BOUNDARY_CONDITIONS]' && t && !t.startsWith(';')) n++
  }
  return n
}

function optionOf(text: string, key: string): string | null {
  const m = new RegExp(`^\\s*${key}\\s+(\\S+)`, 'im').exec(text.slice(text.search(/^\s*\[2D_OPTIONS\]/im) >>> 0))
  return m?.[1] ?? null
}

export function modelInfo() {
  const p = getProject()
  const m = modelMesh()
  const text = p?.inpText ?? ''
  if (!m) return { has_mesh: false, vertex_count: 0, triangle_count: 0, quad_count: 0, output_file: null, report_2d: false, dry_depth: null, twod_path: null, has_results: false, mesh_file: null, boundary_edge_count: 0 }
  const place = meshPlace(p)
  const dry = Number(optionOf(text, 'DRY_DEPTH'))
  return {
    has_mesh: true,
    vertex_count: m.vertices.length / 2,
    triangle_count: m.triangles.length / 3,
    quad_count: m.quads.length / 4,
    output_file: null,
    report_2d: /^\s*REPORT_2D\s+(YES|TRUE|1)/im.test(text),
    dry_depth: Number.isFinite(dry) && dry > 0 ? dry : null,
    twod_path: null,
    has_results: false,
    mesh_file: place?.kind === 'file' ? place.ref : null,
    boundary_edge_count: boundaryCount(text),
  }
}

export function modelMeshPayload() {
  const p = getProject()!
  const m = modelMesh()
  if (!m) return null
  const nv = m.vertices.length / 2
  const vertices: number[][] = new Array(nv)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < nv; i++) {
    const x = m.vertices[2 * i]!, y = m.vertices[2 * i + 1]!
    vertices[i] = [x, y]
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  const { triangles: tri, cellOf } = displayTriangles(m)
  const triangles: number[][] = new Array(tri.length / 3)
  for (let i = 0; i < tri.length / 3; i++) triangles[i] = [tri[3 * i]!, tri[3 * i + 1]!, tri[3 * i + 2]!]
  const place = meshPlace(p)
  return {
    crs: p.crs ?? '',
    bounds: { minx: x0, miny: y0, maxx: x1, maxy: y1 },
    geojson: { type: 'FeatureCollection', features: [] },
    vertices,
    triangles,
    cell_of: cellOf ? Array.from(cellOf) : null,
    counts: { vertices: nv, triangles: triangles.length, cells: m.triangles.length / 3 + m.quads.length / 4, quads: m.quads.length / 4 },
    options: {},
    mesh_file: place?.kind === 'file' ? place.ref : null,
  }
}

/** Mesh routes for a model with no 2D results loaded; null when the path isn't one. */
export async function handleModelMesh(method: string, path: string, body: unknown): Promise<Reply | null> {
  const p = getProject()
  if (!p) return null
  if (method === 'GET' && path === '/api/2d/info') return ok(modelInfo())
  if (method === 'GET' && path === '/api/2d/mesh') {
    const m = modelMeshPayload()
    return m ? ok(m) : err(404, 'Project has no 2D mesh')
  }
  if (path === '/api/2d/boundaries' && (method === 'GET' || method === 'PUT')) {
    if (!modelMesh()) return method === 'GET' ? ok({ crs: p.crs ?? '', geojson: { type: 'FeatureCollection', features: [] }, count: 0, bc_types: [] }) : err(404, 'Project has no 2D mesh')
    return callBackend(method, '/api/model/2d-boundaries', p.crs ? `crs=${encodeURIComponent(p.crs)}` : '', body)
  }
  if (method === 'POST' && (path === '/api/2d/mesh/preview' || path === '/api/2d/mesh/generate')) {
    const mb = await import('./meshBrowser')
    const req = body as MeshGenerateRequest
    try {
      const mesh = await mb.buildMesh(req)
      if (path === '/api/2d/mesh/preview') return ok(mb.previewPayload(mesh, req))
      const r = await callBackend('POST', '/api/model/2d-mesh', '', mb.writeBody(mesh, req))
      if (r.status >= 400) return r
      cache = null
      return ok({ info: modelInfo(), mesh: modelMeshPayload(), warnings: mesh.warnings, written: (r.json as { written?: unknown }).written ?? {} })
    } catch (e) {
      if (e instanceof mb.MeshError) return err(e.status, e.message)
      throw e
    }
  }
  return null
}
