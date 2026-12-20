/**
 * The open model's 2D mesh as text, the way the desktop app keeps it: either
 * [2D_VERTICES] / [2D_TRIANGLES] sections inside the .inp, or a separate mesh
 * file (OpenSWMM's .2dm, the same sections) named by [2D_MESH_FILE] FILE and
 * kept with the project's other files. Mirrors backend twod_mesh_service.py
 * (parse_2d_mesh_file_ref, resolve_mesh_file, parse_2d_*, write_mannings), so
 * Saturday-SWMM Online can read and edit Manning's n and a desktop run uses it.
 */
import { getProject, setProjectFile, type ViewerProject } from './store'
import { getModelSource } from '../lib/shareLink'
import { EXAMPLES } from './examples'
import { pushFiles } from './py/backend'

const dec = new TextDecoder()
const enc = new TextEncoder()

/** Tokens of a data line, like the backend's _tokenize: comments cut, "quoted values" whole. */
function tokenize(line: string): string[] {
  if (!line.includes('"')) return line.split(';', 1)[0]!.split(/\s+/).filter(Boolean)
  const out: string[] = []
  for (const m of line.matchAll(/"([^"]*)"|(;.*$)|(\S+)/g)) {
    if (m[2]) break
    out.push(m[1] ?? m[3]!)
  }
  return out
}
const isComment = (line: string) => {
  const s = line.trim()
  return !s || s.startsWith(';')
}

/** The FILE named under [2D_MESH_FILE], if any. */
export function meshFileRef(inpText: string): string | null {
  let inSec = false
  for (const raw of inpText.split(/\r?\n/)) {
    const t = raw.trim()
    if (t.startsWith('[')) {
      inSec = t.toUpperCase().startsWith('[2D_MESH_FILE]')
      continue
    }
    if (!inSec || isComment(raw)) continue
    const toks = tokenize(raw)
    if (toks.length >= 2 && toks[0]!.toUpperCase() === 'FILE') return toks[1]!
    if (toks.length === 1 && !toks[0]!.startsWith('[')) return toks[0]!
  }
  return null
}

/** A mesh file reference made a path inside the project folder ("../../x.2dm" from a scenario → "x.2dm"). */
export function resolveRef(inpPath: string, ref: string): string | null {
  if (/^([a-z]:)?[\\/]/i.test(ref)) return null // absolute: a file on someone's computer
  const parts = inpPath.split('/').slice(0, -1)
  for (const seg of ref.split(/[\\/]/)) {
    if (seg === '..') {
      if (!parts.length) return null
      parts.pop()
    } else if (seg && seg !== '.') parts.push(seg)
  }
  return parts.join('/')
}

export type MeshText = {
  vertices: Float64Array // x, y per vertex
  triangles: Uint32Array // v1, v2, v3 per triangle cell (0-based)
  /** v1..v4 per quad cell ([2D_QUADS], river channels); cells are numbered triangles first. */
  quads: Uint32Array
  n: Float64Array // Manning's n per cell (triangles, then quads)
  z: Float64Array // ground per vertex
}

/** Line indices of the cell rows write_mannings rewrites: [2D_TRIANGLES] (3+ tokens), then [2D_QUADS] (4+). */
function cellRows(lines: string[]): { line: number; nv: number }[] {
  const tri: { line: number; nv: number }[] = []
  const quad: { line: number; nv: number }[] = []
  let sec = ''
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!
    const t = raw.trimStart()
    if (t.startsWith('[')) {
      sec = t.slice(0, t.indexOf(']') + 1).toUpperCase()
      continue
    }
    if (isComment(raw)) continue
    if (sec === '[2D_TRIANGLES]' && tokenize(raw).length >= 3) tri.push({ line: i, nv: 3 })
    else if (sec === '[2D_QUADS]' && tokenize(raw).length >= 4) quad.push({ line: i, nv: 4 })
  }
  return [...tri, ...quad]
}

/** Read [2D_VERTICES], [2D_TRIANGLES] and [2D_QUADS] (null when there are no vertices or cells). */
export function parseMesh(text: string): MeshText | null {
  const xs: number[] = []
  const zs: number[] = []
  const tri: number[] = []
  const quad: number[] = []
  const nt: number[] = []
  const nq: number[] = []
  let sec = ''
  for (const raw of text.split('\n')) {
    const t = raw.trimStart()
    if (t.startsWith('[')) {
      sec = t.slice(0, t.indexOf(']') + 1).toUpperCase()
      continue
    }
    if (sec !== '[2D_VERTICES]' && sec !== '[2D_TRIANGLES]' && sec !== '[2D_QUADS]') continue
    if (isComment(raw)) continue
    const k = tokenize(raw)
    if (sec === '[2D_VERTICES]') {
      if (k.length < 2) continue
      const x = Number(k[0]), y = Number(k[1])
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      xs.push(x, y)
      const z = k.length >= 3 ? Number(k[2]) : 0
      zs.push(Number.isFinite(z) ? z : 0)
    } else {
      const nv = sec === '[2D_QUADS]' ? 4 : 3
      if (k.length < nv) continue
      const vs = k.slice(0, nv).map(Number)
      if (!vs.every((v) => Number.isInteger(v))) continue
      const n = k.length > nv ? Number(k[nv]) : 0
      if (nv === 3) {
        tri.push(...vs)
        nt.push(Number.isFinite(n) ? n : 0)
      } else {
        quad.push(...vs)
        nq.push(Number.isFinite(n) ? n : 0)
      }
    }
  }
  if (!xs.length || !(tri.length || quad.length)) return null
  return {
    vertices: Float64Array.from(xs),
    triangles: Uint32Array.from(tri),
    quads: Uint32Array.from(quad),
    n: Float64Array.from([...nt, ...nq]),
    z: Float64Array.from(zs),
  }
}

/**
 * The mesh as the map draws it: the triangle cells, then each quad as (a, b, c) + (a, c, d),
 * and the cell of each drawn triangle (null when there are no quads). Matches the desktop's
 * twod_mesh_service.display_split.
 */
export function displayTriangles(mesh: Pick<MeshText, 'triangles' | 'quads'>): { triangles: Uint32Array; cellOf: Uint32Array | null } {
  const nq = mesh.quads.length / 4
  if (!nq) return { triangles: mesh.triangles, cellOf: null }
  const nt = mesh.triangles.length / 3
  const out = new Uint32Array(3 * (nt + 2 * nq))
  out.set(mesh.triangles)
  const cellOf = new Uint32Array(nt + 2 * nq)
  for (let i = 0; i < nt; i++) cellOf[i] = i
  for (let j = 0; j < nq; j++) {
    const a = mesh.quads[4 * j]!, b = mesh.quads[4 * j + 1]!, c = mesh.quads[4 * j + 2]!, d = mesh.quads[4 * j + 3]!
    out.set([a, b, c, a, c, d], 3 * (nt + 2 * j))
    cellOf[nt + 2 * j] = cellOf[nt + 2 * j + 1] = nt + j
  }
  return { triangles: out, cellOf }
}

/** Set every cell's Manning's n, changing only that token of each [2D_TRIANGLES] / [2D_QUADS] row
 *  (as the desktop's write_mannings does: "v1 v2 v3 n.nnnn rest…"). Values are triangles first, then quads. */
export function writeMannings(text: string, values: ArrayLike<number>): string {
  const lines = text.split('\n')
  const rows = cellRows(lines)
  if (rows.length !== values.length) throw new Error(`The mesh has ${rows.length} cells but ${values.length} values were given.`)
  rows.forEach(({ line: i, nv }, k) => {
    const raw = lines[i]!
    const cr = raw.endsWith('\r') ? '\r' : ''
    const toks = tokenize(raw)
    const rest = toks.slice(nv + 1)
    lines[i] = `${toks.slice(0, nv).join(' ')} ${values[k]!.toFixed(4)}${rest.map((t) => ` ${t}`).join('')}${cr}`
  })
  return lines.join('\n')
}

/** Where the open model's mesh is: inline in the open .inp, or a file of the project folder. */
export type MeshPlace = { kind: 'inline' } | { kind: 'file'; path: string; ref: string } | { kind: 'missing'; ref: string; path: string | null }

const hasInlineTriangles = (text: string) => /^\s*\[2D_(TRIANGLES|QUADS)\]/im.test(text) && cellRows(text.split('\n')).length > 0

export function meshPlace(p: ViewerProject | null = getProject()): MeshPlace | null {
  if (!p) return null
  if (hasInlineTriangles(p.inpText)) return { kind: 'inline' }
  const ref = meshFileRef(p.inpText)
  if (!ref) return null
  const path = resolveRef(p.activeInp ?? p.inpName, ref)
  if (path && p.projectFiles?.[path]) return { kind: 'file', path, ref }
  return { kind: 'missing', ref, path }
}

/** The example the open model came from (its folder under examples/), if it is one. */
function exampleDir(p: ViewerProject): string | null {
  const src = getModelSource(p.inpName)
  const key = src && 'e' in src.m ? (src.m.e as keyof typeof EXAMPLES) : null
  const first = key ? EXAMPLES[key]?.[0] : undefined
  return first && first.includes('/') ? first.slice(0, first.lastIndexOf('/')) : null
}

async function gunzipIfNeeded(buf: ArrayBuffer): Promise<Uint8Array> {
  const h = new Uint8Array(buf, 0, Math.min(2, buf.byteLength))
  if (h[0] === 0x1f && h[1] === 0x8b) return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  return new Uint8Array(buf)
}

export class MeshMissing extends Error {}

/**
 * Make sure the mesh file is in the project folder: an example's comes from the website
 * (the build puts each example's .2dm beside its .inp, gzipped). Returns where it is.
 */
export async function ensureMesh(): Promise<Exclude<MeshPlace, { kind: 'missing' }>> {
  const p = getProject()
  const place = meshPlace(p)
  if (!p || !place) throw new MeshMissing('This model has no 2D mesh. Make one in the desktop app (Settings → 2D surface).')
  if (place.kind !== 'missing') return place
  const name = place.ref.split(/[\\/]/).pop()!
  const dir = exampleDir(p)
  if (dir && place.path && !place.path.includes('/')) {
    const r = await fetch(`${import.meta.env.BASE_URL}examples/${dir}/${name}.gz`).catch(() => null)
    if (r?.ok) {
      const bytes = await gunzipIfNeeded(await r.arrayBuffer())
      if (/\[2D_(TRIANGLES|QUADS)\]/i.test(dec.decode(bytes))) {
        await setProjectFile(place.path, bytes)
        await pushFiles([{ path: place.path, data: bytes }])
        return { kind: 'file', path: place.path, ref: place.ref }
      }
    }
  }
  throw new MeshMissing(
    `The model’s 2D mesh file (${name}) isn’t in this browser. Open the project .zip saved from the desktop app, or drop ${name} here together with the .inp.`,
  )
}

/** The mesh text where it is kept now. */
export function meshTextAt(place: Exclude<MeshPlace, { kind: 'missing' }>, p: ViewerProject = getProject()!): string {
  if (place.kind === 'inline') return p.inpText
  return dec.decode(p.projectFiles![place.path]!)
}

/** Bytes of a mesh text, for the project folder. */
export const meshBytes = (text: string) => enc.encode(text)
