/**
 * EPANET share links. Two forms, both kept working for good (share.test.ts holds
 * frozen examples of each):
 *   #/epanet?ex=<example key>            an example as it ships
 *   #/epanet?inp=1z<deflate-raw base64url> any model, its whole .inp text in the link
 * Optional `&crs=EPSG:nnnn` names the coordinate system of a projected model.
 */

const b64url = (bytes: Uint8Array) => {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream))
  return new Uint8Array(await out.arrayBuffer())
}

/** Links longer than this don't survive most chat and mail apps; offer the .inp file instead. */
export const MAX_LINK = 120_000

export async function encodeInp(text: string): Promise<string> {
  return `1z${b64url(await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw')))}`
}

export async function decodeInp(code: string): Promise<string> {
  if (!code.startsWith('1z')) throw new Error('This share link is from a newer Saturday-SWMM.')
  return new TextDecoder().decode(await pipe(fromB64url(code.slice(2)), new DecompressionStream('deflate-raw')))
}

export type ShareTarget = { example: string; crs?: string | null } | { inp: string; crs?: string | null }

/** The hash part of a share link (`#/epanet?...`). */
export async function shareHash(t: ShareTarget): Promise<string> {
  const q = new URLSearchParams()
  if ('example' in t) q.set('ex', t.example)
  else q.set('inp', await encodeInp(t.inp))
  if (t.crs?.startsWith('EPSG:')) q.set('crs', t.crs)
  return `#/epanet?${q.toString()}`
}

/** What a share link's query asks to open, or null. */
export async function readShare(search: string): Promise<{ example: string | null; inp: string | null; crs: string | null } | null> {
  const q = new URLSearchParams(search)
  const ex = q.get('ex')
  const inp = q.get('inp')
  if (!ex && !inp) return null
  return { example: ex, inp: inp ? await decodeInp(inp) : null, crs: q.get('crs') }
}

// ---- Optional extras (added Dec 2026). Old links have none of these and open as they always did. ----
//   &v=1z...    what the sender was looking at (tab, time, colours, selection, profile, map view)
//   &sc=1z...   scenarios, each as its changes from the model in the link
//   &kv=1z...   saved graphs and profiles, problem limits
//   &g=1z...    added map layers (web layers by address, small files with their features), their styles, the element styles
//   &ro=1       read only: no editing for whoever opens it
//   &embed=1    for an <iframe>: read only, without the top bar's tools

/** What the sender was looking at. Every field optional. */
export type ShareView = { t?: string; p?: number; n?: string; l?: string; s?: string; pf?: string; pt?: string; c?: [number, number]; z?: number; /** basemap */ b?: string }
/** Scenarios in a link: the base is the model in the link; others are patches (see scenarioTree.patchOf). */
export type ShareScenarios = { active: number; /** The scenario compared with, by index. */ compare?: number; items: { name: string; parent?: number; notes?: string; patch: [string, string[] | null][] }[] }
/** Added map layers as SWMM's links carry them: web layers by address, file layers with their features when small. */
export type ShareLayers = { layers: Record<string, unknown>[]; styles?: Record<string, unknown> }
export type ShareExtras = { view?: ShareView; scenarios?: ShareScenarios; kv?: Record<string, unknown>; layers?: ShareLayers; readOnly?: boolean; embed?: boolean }

export async function encodeJson(x: unknown): Promise<string> {
  return encodeInp(JSON.stringify(x))
}
export async function decodeJson<T>(code: string): Promise<T> {
  return JSON.parse(await decodeInp(code)) as T
}

/** The hash part of a share link with extras. Without extras it is exactly `shareHash`. */
export async function shareHashWith(t: ShareTarget, x: ShareExtras): Promise<string> {
  const q = new URLSearchParams((await shareHash(t)).split('?')[1])
  if (x.view && Object.keys(x.view).length) q.set('v', await encodeJson(x.view))
  if (x.scenarios && x.scenarios.items.length > 1) q.set('sc', await encodeJson(x.scenarios))
  if (x.kv && Object.keys(x.kv).length) q.set('kv', await encodeJson(x.kv))
  if (x.layers && (x.layers.layers.length || Object.keys(x.layers.styles ?? {}).length)) q.set('g', await encodeJson(x.layers))
  if (x.readOnly || x.embed) q.set('ro', '1')
  if (x.embed) q.set('embed', '1')
  return `#/epanet?${q.toString()}`
}

/** A link's extras; any part that can't be read is left out rather than failing the link. */
export async function readShareExtras(search: string): Promise<ShareExtras> {
  const q = new URLSearchParams(search)
  const out: ShareExtras = {}
  const take = async <T>(k: string): Promise<T | undefined> => {
    const v = q.get(k)
    if (!v) return undefined
    try {
      return await decodeJson<T>(v)
    } catch {
      return undefined
    }
  }
  out.view = await take<ShareView>('v')
  out.scenarios = await take<ShareScenarios>('sc')
  out.kv = await take<Record<string, unknown>>('kv')
  const g = await take<ShareLayers>('g')
  if (g && Array.isArray(g.layers)) out.layers = { layers: g.layers.filter((l) => l && typeof l === 'object' && typeof l.name === 'string').slice(0, 50), ...(g.styles && typeof g.styles === 'object' ? { styles: g.styles } : {}) }
  out.readOnly = q.get('ro') === '1' || q.get('embed') === '1'
  out.embed = q.get('embed') === '1'
  return out
}

/** Largest added file layer (its features as JSON) that rides in a link. */
export const MAX_LAYER_IN_LINK = 200_000

/** Added layers for a link: web layers as they are, file layers with features only when small. */
export function layersForLink(layers: Record<string, unknown>[]): { layers: Record<string, unknown>[]; left: string[] } {
  const out: Record<string, unknown>[] = []
  const left: string[] = []
  for (const l of layers) {
    if (l.web) {
      const { data: _d, ...rest } = l
      out.push(rest)
    } else if (l.data && JSON.stringify(l.data).length <= MAX_LAYER_IN_LINK) out.push(l)
    else left.push(String(l.name ?? 'layer'))
  }
  return { layers: out, left }
}

/** Add a link's layers to the ones kept for the model: by web address or name, nothing twice. */
export function mergeLayers(have: Record<string, unknown>[], incoming: Record<string, unknown>[]): Record<string, unknown>[] {
  const key = (l: Record<string, unknown>) => (l.web ? `w:${JSON.stringify((l.web as { url?: string }).url)}` : `n:${String(l.name)}`)
  const seen = new Set(have.map(key))
  return [
    ...have,
    ...incoming.filter((l) => {
      if (seen.has(key(l))) return false
      seen.add(key(l))
      return true
    }),
  ]
}
