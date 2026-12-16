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
