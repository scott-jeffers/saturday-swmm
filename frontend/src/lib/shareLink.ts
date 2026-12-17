/**
 * Share links (Saturday-SWMM Online): one URL that reopens a published model, an
 * example or a model from a GitHub library, with the map as the sender left it.
 *
 * The link carries where to fetch the model, the sender's edits to it as line
 * changes (if they tick that), their saved graphs, profiles and Problems limits,
 * and a small description of the view: layers and their styles, basemap, terrain, water,
 * flow lines, the camera, the run shown and compared, and the time step. It is
 * JSON, deflated and base64url-encoded into `#/map?share=` (older links: `#/?share=`). Every field is
 * optional and checked on the way in, so an old link, or one from a newer
 * version, still opens the model and keeps what it can.
 *
 * A model opened from the computer isn't anywhere a link can point to, so it
 * can't be shared (yet).
 */
import type { GisLayerStyle, GisWebSource } from '../api/client'
import type { Graduated, GradScale } from './graduated'
import { STYLE_KEYS, type ElementStyle, type MapStyle } from './mapStyle'
import { getPref, setPref, usePref } from './prefs'
import { cleanPatch, type Hunk } from './textPatch'

/** Where the model comes from: an example (by its key) or a GitHub library model. */
export type ShareModel = { e: string } | { l: { repo: string; branch: string; path: string; rpt?: string; out?: string } }

/** A background layer: the example's own layers by name, or a web layer by address. */
export type ShareGisLayer = { n: string; v: boolean; o?: number; s?: GisLayerStyle; w?: GisWebSource }

/** The map as it was shared. Short keys keep the link short. */
export type ShareMapState = {
  /** Camera: longitude, latitude, zoom, bearing, pitch. */
  c?: [number, number, number, number, number]
  /** Map settings kept as preferences (basemap, labels, water look, …), by short name. */
  p?: Record<string, string>
  /** Element styles: size, opacity, colour and graduated colours, per layer. */
  s?: MapStyle
  /** Element layers turned off (junction, conduit, …). */
  h?: string[]
  /** Switches: hs hillshade, tr 3D terrain, hz haze, fl flow lines, p3 3D pipes, mm mesh, md surface colours, mb boundaries. */
  f?: Record<string, boolean>
  /** What the 2D surface is coloured by. */
  sv?: string
  /** Time step shown; -1 for peaks over the run. */
  t?: number
}

export type ShareState = ShareMapState & {
  m: ShareModel
  /** The run shown (its label) and the run compared with, if any. */
  r?: string
  k?: string
  /** Background layers. */
  g?: ShareGisLayer[]
  /** The sender's edits to the model: line hunks (lib/textPatch) on the published text with fingerprint f. */
  x?: { f: string; d: Hunk[] }
  /** Saved graphs and saved profiles (checked again where they are read), and the Problems limits. */
  sg?: unknown[]
  sp?: unknown[]
  pl?: string
}

const VERSION = '1'

// ---------------------------------------------------------------- encoding

function toB64url(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await res.arrayBuffer())
}

const canZip = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined'

/** The `share=` value: version, then `z` (deflated) or `j` (plain JSON), then base64url. */
export async function encodeShare(state: ShareState): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(state))
  if (canZip()) {
    try {
      return `${VERSION}z${toB64url(await pipe(json, new CompressionStream('deflate-raw')))}`
    } catch {
      /* fall through to plain JSON */
    }
  }
  return `${VERSION}j${toB64url(json)}`
}

/** Read a `share=` value. Null when it can't be read at all (no model to open). */
export async function decodeShare(value: string): Promise<ShareState | null> {
  try {
    const m = /^(\d+)([zj])([A-Za-z0-9_-]+)$/.exec(value.trim())
    if (!m) return null
    let bytes = fromB64url(m[3])
    if (m[2] === 'z') {
      if (!canZip()) return null
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'))
    }
    return sanitizeShare(JSON.parse(new TextDecoder().decode(bytes)))
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- checking

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max = 300): string | undefined => (typeof v === 'string' && v.length <= max ? v : undefined)
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const HEX = /^#[0-9a-f]{3,8}$/i
const clamp = (v: unknown, lo: number, hi: number) => {
  const n = num(v)
  return n == null ? undefined : Math.max(lo, Math.min(hi, n))
}

function cleanGraduated(raw: unknown): Graduated | undefined {
  if (!isObj(raw)) return undefined
  const attr = str(raw.attr, 80)
  const palette = str(raw.palette, 40)
  const method = str(raw.method, 12)
  if (!attr || !palette || !method || !['jenks', 'quantile', 'equal', 'pretty'].includes(method)) return undefined
  const g: Graduated = {
    attr,
    palette,
    mode: raw.mode === 'continuous' ? 'continuous' : 'classes',
    classes: Math.round(clamp(raw.classes, 2, 12) ?? 5),
    method: method as Graduated['method'],
  }
  if (raw.reverse === true) g.reverse = true
  if (raw.widths === true) g.widths = true
  return g
}

/** Element styles: known layers, numbers in range, colours as hex. */
export function cleanMapStyle(raw: unknown): MapStyle | undefined {
  if (!isObj(raw)) return undefined
  const out: MapStyle = {}
  for (const k of STYLE_KEYS) {
    const v = raw[k]
    if (!isObj(v)) continue
    const e: ElementStyle = {}
    const size = clamp(v.size, 0.1, 10)
    const opacity = clamp(v.opacity, 0, 1)
    const color = str(v.color, 9)
    if (size != null) e.size = size
    if (opacity != null) e.opacity = opacity
    if (color && HEX.test(color)) e.color = color
    if (v.colourBy === 'single') e.colourBy = 'single'
    const g = cleanGraduated(v.graduated)
    if (g) e.graduated = g
    if (Object.keys(e).length) out[k] = e
  }
  return out
}

/** A background layer's look. A graduated scale is kept with its computed classes. */
export function cleanGisStyle(raw: unknown): GisLayerStyle | undefined {
  if (!isObj(raw)) return undefined
  const s: GisLayerStyle = {}
  const color = str(raw.color, 9)
  if (color && HEX.test(color)) s.color = color
  const lw = clamp(raw.line_width, 0, 50)
  const fo = clamp(raw.fill_opacity, 0, 1)
  const pr = clamp(raw.point_radius, 0, 50)
  if (lw != null) s.line_width = lw
  if (fo != null) s.fill_opacity = fo
  if (pr != null) s.point_radius = pr
  const lf = str(raw.label_field, 80)
  if (lf != null) s.label_field = lf
  if (isObj(raw.graduated)) {
    const g = cleanGraduated(raw.graduated)
    const sc = raw.graduated.scale
    if (g) {
      const scale =
        isObj(sc) && Array.isArray(sc.edges) && Array.isArray(sc.colors) && sc.edges.every((x) => num(x) != null) && sc.colors.every((c) => typeof c === 'string' && HEX.test(c))
          ? ({ mode: sc.mode === 'continuous' ? 'continuous' : 'classes', edges: sc.edges as number[], colors: sc.colors as string[] } satisfies GradScale)
          : undefined
      s.graduated = scale ? { ...g, scale } : g
    }
  }
  return s
}

function cleanWeb(raw: unknown): GisWebSource | undefined {
  if (!isObj(raw)) return undefined
  const url = str(raw.url, 1000)
  const kind = raw.kind
  if (!url || !/^https:\/\//i.test(url) || (kind !== 'xyz' && kind !== 'wms' && kind !== 'arcgis')) return undefined
  const w: GisWebSource = { kind, url }
  const wl = str(raw.wms_layers, 300)
  const at = str(raw.attribution, 300)
  if (wl) w.wms_layers = wl
  if (at) w.attribution = at
  return w
}

/** Keep only what's well formed; drop the rest. Null when there's no model to open. */
export function sanitizeShare(raw: unknown): ShareState | null {
  if (!isObj(raw) || !isObj(raw.m)) return null
  let model: ShareModel | null = null
  const e = str(raw.m.e, 40)
  if (e && /^[\w-]+$/.test(e)) model = { e }
  else if (isObj(raw.m.l)) {
    const l = raw.m.l
    const repo = str(l.repo, 140)
    const branch = str(l.branch, 140)
    const path = str(l.path, 500)
    // A GitHub owner/repo, and a path to an .inp inside it (no way out of the repository).
    if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo) && branch && path && /\.inp$/i.test(path) && !path.split('/').includes('..')) {
      model = { l: { repo, branch, path } }
      const rpt = str(l.rpt, 20)
      const out = str(l.out, 20)
      if (rpt && /^\.[\w.]+$/.test(rpt)) model.l.rpt = rpt
      if (out && /^\.[\w.]+$/.test(out)) model.l.out = out
    }
  }
  if (!model) return null
  const s: ShareState = { m: model }

  if (Array.isArray(raw.c) && raw.c.length >= 3) {
    const [lng, lat, z, b = 0, p = 0] = raw.c.map(num)
    if (lng != null && lat != null && z != null && Math.abs(lng) <= 180 && Math.abs(lat) <= 90 && z >= 0 && z <= 24)
      s.c = [lng, lat, z, b ?? 0, Math.max(0, Math.min(85, p ?? 0))]
  }
  if (isObj(raw.p)) {
    const p: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.p)) if (/^[\w:-]{1,40}$/.test(k) && typeof v === 'string' && v.length <= 2000) p[k] = v
    if (Object.keys(p).length) s.p = p
  }
  const st = cleanMapStyle(raw.s)
  if (st) s.s = st
  if (Array.isArray(raw.h)) s.h = raw.h.filter((x): x is string => typeof x === 'string' && (STYLE_KEYS as readonly string[]).includes(x))
  if (isObj(raw.f)) {
    const f: Record<string, boolean> = {}
    for (const [k, v] of Object.entries(raw.f)) if (typeof v === 'boolean' || v === 0 || v === 1) f[k] = Boolean(v)
    s.f = f
  }
  const sv = str(raw.sv, 30)
  if (sv) s.sv = sv
  const t = num(raw.t)
  if (t != null && t >= -1 && Number.isInteger(t)) s.t = t
  const r = str(raw.r, 120)
  if (r) s.r = r
  const k = str(raw.k, 120)
  if (k) s.k = k
  if (Array.isArray(raw.g)) {
    const g: ShareGisLayer[] = []
    for (const x of raw.g.slice(0, 50)) {
      if (!isObj(x)) continue
      const n = str(x.n, 200)
      if (!n) continue
      const layer: ShareGisLayer = { n, v: Boolean(x.v) }
      const o = num(x.o)
      if (o != null) layer.o = Math.max(0, Math.min(1, o))
      const gs = cleanGisStyle(x.s)
      if (gs) layer.s = gs
      const w = cleanWeb(x.w)
      if (w) layer.w = w
      g.push(layer)
    }
    s.g = g
  }
  if (isObj(raw.x)) {
    const f = str(raw.x.f, 40)
    const d = cleanPatch(raw.x.d)
    if (f && d) s.x = { f, d }
  }
  // Saved items are kept as given (within a size) and checked by the code that takes them in.
  const small = (v: unknown, max: number) => Array.isArray(v) && JSON.stringify(v).length <= max
  if (small(raw.sg, 100_000)) s.sg = (raw.sg as unknown[]).slice(0, 100)
  if (small(raw.sp, 50_000)) s.sp = (raw.sp as unknown[]).slice(0, 100)
  const pl = str(raw.pl, 2000)
  if (pl) s.pl = pl
  return s
}

/** Longest link we offer: browsers and chat apps cut longer ones. */
export const MAX_LINK = 120_000

// ---------------------------------------------------------------- the published text, to diff edits against

let sourceText: { fp: string; text: string } | null = null
/** Keep the text a model opened with (an example or library model), so edits can be put in a link. */
export function noteSourceText(text: string | null, fp: string) {
  sourceText = text == null ? null : { fp, text }
}
export const getSourceText = (fp: string): string | null => (sourceText?.fp === fp ? sourceText.text : null)

/** The address to send: this page's map, with the state. */
export function shareUrl(value: string, loc: { origin: string; pathname: string } = window.location): string {
  return `${loc.origin}${loc.pathname}#/map?share=${value}`
}

// ---------------------------------------------------------------- the open model's source

const SOURCE_PREF = 'share-source'

/** Where the open model came from, and its text's fingerprint then (to tell when it has been edited). */
export type ModelSource = { m: ShareModel; inp: string; fp: string }

/** Note what was just opened (an example or library model), or forget it (a model from the computer). */
export function setModelSource(src: ModelSource | null, text?: string) {
  setPref(SOURCE_PREF, src ? JSON.stringify(src) : '')
  noteSourceText(src && text != null ? text : null, src?.fp ?? '')
}

/**
 * Re-render when the open model's source is noted. An example notes itself after its
 * last change to the model, so without this the Share button kept its "not shareable"
 * look until something else redrew it (Helene, the biggest example, never did).
 */
export function useModelSourcePref(): string {
  return usePref(SOURCE_PREF)
}

export function getModelSource(inpName: string | null | undefined): ModelSource | null {
  try {
    const raw = getPref(SOURCE_PREF)
    if (!raw || !inpName) return null
    const v = JSON.parse(raw) as ModelSource
    // Another model opened since (New model, a file dropped in): it isn't shareable.
    return v && v.inp === inpName && sanitizeShare({ m: v.m }) ? v : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- handing the map its state

/** The map reads its part of a shared link once the model is open. */
let pendingMap: ShareMapState | null = null
const listeners = new Set<() => void>()

export function setPendingMapShare(s: ShareMapState | null) {
  pendingMap = s
  for (const f of listeners) f()
}
export const getPendingMapShare = () => pendingMap
export function subscribePendingMapShare(f: () => void) {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}

/** The map gives its current state when the Share button asks. */
let mapProvider: (() => ShareMapState) | null = null
export function registerMapShare(fn: (() => ShareMapState) | null) {
  mapProvider = fn
}
export function collectMapShare(): ShareMapState {
  return mapProvider?.() ?? {}
}
