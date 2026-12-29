/**
 * Private models behind a username and password: `#/?locked=<site>`, where <site> is the
 * base64url of the https address of a folder that holds `lock.json` (salt and iteration
 * count) and `data/viewer.bin` (the model, encrypted).
 *
 * viewer.bin is AES-256-GCM (12-byte nonce first) over gzip of a package: the bytes "SSLK1",
 * a little-endian u32 header length, a JSON header, then each file's bytes in header order.
 * The key comes from PBKDF2-SHA256 over "<username>\n<password>" and the salt, so the
 * page never holds anything readable until the right pair is typed, and nothing about the
 * model is in this repository or the link.
 *
 * lock.json may also hold `notice`, plain text from the model's owner (a blank line starts a
 * new paragraph). The sign-in screen shows it before the model can be opened.
 *
 * The header may also list background GIS layers (`layers`): each is a GeoJSON file in the
 * package (lon/lat, EPSG:4326) or a web service, added to the map's Layers panel in order,
 * shown or hidden as the header says.
 */

import type { GisLayerStyle, GisWebSource } from '../api/client'

/** One run. `storm` names its entry in the package's storms/storms.json (the Runs page's storm column). */
export type LockedRun = { rpt: string; out?: string; ss2d?: string; label: string; storm?: string; storm_name?: string }
/** A background layer: a GeoJSON file in the package, or a web service. */
export type LockedLayer = {
  name: string
  /** A GeoJSON file in the package (lon/lat). */
  file?: string
  web?: GisWebSource
  /** Shown when the model opens (default true). */
  visible?: boolean
  opacity?: number
  style?: GisLayerStyle
  /** The Layers panel group it sits in (one checkbox turns the group on or off). */
  group?: string
}
export type LockedHeader = {
  title: string
  subtitle?: string
  crs?: string
  inp: string
  /** The 2D package shown for runs without their own. */
  ss2d?: string
  files: { name: string; size: number }[]
  runs: LockedRun[]
  /** Background GIS layers, bottom first. */
  layers?: LockedLayer[]
  /** The basemap the model opens on (e.g. 'topo'); the viewer's usual choice when absent. */
  basemap?: string
}
export type LockedPackage = { header: LockedHeader; files: Map<string, Uint8Array<ArrayBuffer>> }

/** lock.json: how the key is made, and what the owner wants read before the model opens. */
export type Lock = { salt: string; iterations: number; notice?: string }
export type LockCache = { lock?: Lock; blob?: ArrayBuffer }

export class LockedModelError extends Error {}

const MAGIC = 'SSLK1'

/** The folder a `locked=` value names, or null if it isn't an https address. */
export function lockedSite(param: string | null): string | null {
  if (!param) return null
  try {
    const b64 = param.replace(/-/g, '+').replace(/_/g, '/')
    const url = new URL(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)))
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) return null
    return url.href.endsWith('/') ? url.href : `${url.href}/`
  } catch {
    return null
  }
}

/** The `locked=` value for a folder address (for building links). */
export function lockedParam(site: string): string {
  return btoa(site).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

const hex = (s: string) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)))

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}

/** Split an unlocked package into its header and files. */
export function readPackage(plain: ArrayBuffer): LockedPackage {
  const bytes = new Uint8Array(plain)
  if (new TextDecoder().decode(bytes.subarray(0, MAGIC.length)) !== MAGIC) throw new LockedModelError('This isn’t a Saturday-SWMM private model package.')
  const n = new DataView(plain, MAGIC.length, 4).getUint32(0, true)
  const start = MAGIC.length + 4
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + n))) as LockedHeader
  const files = new Map<string, Uint8Array<ArrayBuffer>>()
  let at = start + n
  for (const f of header.files) {
    if (at + f.size > bytes.length) throw new LockedModelError('The model package is cut short. Try again, or ask for a new link.')
    files.set(f.name, bytes.subarray(at, at + f.size))
    at += f.size
  }
  return { header, files }
}

/** The owner's notice as paragraphs; none when there isn't one. */
export function noticeOf(lock: Lock | undefined): string[] {
  return typeof lock?.notice === 'string' ? lock.notice.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean) : []
}

/** Read lock.json, once per cache. */
export async function readLock(site: string, cache: LockCache): Promise<Lock> {
  if (!cache.lock) {
    const r = await fetch(`${site}lock.json`, { cache: 'no-store' })
    if (!r.ok) throw new LockedModelError('The private model isn’t at this address any more. Ask for a new link.')
    cache.lock = (await r.json()) as Lock
  }
  return cache.lock
}

/**
 * Fetch and unlock a private model. Wrong credentials throw a LockedModelError that says so;
 * the ciphertext is kept between tries so a second attempt doesn't download it again.
 */
export async function unlockModel(
  site: string,
  user: string,
  password: string,
  cache: LockCache,
  onProgress?: (mb: number) => void,
): Promise<LockedPackage> {
  const lock = await readLock(site, cache)
  if (!cache.blob) {
    const r = await fetch(`${site}data/viewer.bin`, { cache: 'no-store' })
    if (!r.ok || !r.body) throw new LockedModelError('The private model isn’t at this address any more. Ask for a new link.')
    const reader = r.body.getReader()
    const parts: Uint8Array[] = []
    let got = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      got += value.length
      onProgress?.(got / 1e6)
    }
    const all = new Uint8Array(got)
    let o = 0
    for (const p of parts) {
      all.set(p, o)
      o += p.length
    }
    cache.blob = all.buffer
  }
  const enc = new TextEncoder()
  const base = await crypto.subtle.importKey('raw', enc.encode(`${user}\n${password}`), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: hex(lock.salt), iterations: lock.iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  )
  let sealed: ArrayBuffer
  try {
    sealed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: cache.blob!.slice(0, 12) }, key, cache.blob!.slice(12))
  } catch {
    throw new LockedModelError('That username and password don’t open this model.')
  }
  return readPackage(await gunzip(sealed))
}
