import { describe, expect, it } from 'vitest'
import { lockedParam, lockedSite, LockedModelError, noticeOf, readPackage, unlockModel } from './lockedModel'

function pack(files: Record<string, string>, extra: object = {}): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder()
  const bodies = Object.entries(files).map(([name, text]) => ({ name, bytes: enc.encode(text) }))
  const header = enc.encode(JSON.stringify({ title: 'T', inp: 'm.inp', runs: [], ...extra, files: bodies.map((b) => ({ name: b.name, size: b.bytes.length })) }))
  const out = new Uint8Array(5 + 4 + header.length + bodies.reduce((s, b) => s + b.bytes.length, 0))
  out.set(enc.encode('SSLK1'))
  new DataView(out.buffer).setUint32(5, header.length, true)
  out.set(header, 9)
  let at = 9 + header.length
  for (const b of bodies) {
    out.set(b.bytes, at)
    at += b.bytes.length
  }
  return out
}

async function seal(plain: Uint8Array<ArrayBuffer>, user: string, password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<ArrayBuffer> {
  const gz = await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${user}\n${password}`), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, gz))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return out.buffer
}

describe('locked model links', () => {
  it('round-trips the folder address and refuses non-https', () => {
    const site = 'https://example.github.io/private-thing/'
    expect(lockedSite(lockedParam(site))).toBe(site)
    expect(lockedSite(lockedParam('https://example.github.io/x'))).toBe('https://example.github.io/x/')
    expect(lockedSite(lockedParam('javascript:alert(1)'))).toBeNull()
    expect(lockedSite(lockedParam('http://example.com/'))).toBeNull()
    expect(lockedSite('%%%')).toBeNull()
    expect(lockedSite(null)).toBeNull()
  })

  it('splits a package into its files', () => {
    const p = readPackage(pack({ 'm.inp': '[TITLE]\n', 'm.rpt': 'report' }).buffer as ArrayBuffer)
    expect(p.header.title).toBe('T')
    expect(new TextDecoder().decode(p.files.get('m.rpt'))).toBe('report')
    expect(() => readPackage(new TextEncoder().encode('nope....').buffer as ArrayBuffer)).toThrow(LockedModelError)
  })

  it('carries background layers in the header', () => {
    const layers = [{ name: 'BMPs', file: 'gis/bmps.geojson', visible: true, style: { color: '#2a9d8f' } }, { name: 'Hillshade', web: { kind: 'xyz', url: 'https://x.test/{z}/{y}/{x}' }, visible: false }]
    const p = readPackage(pack({ 'm.inp': '[TITLE]\n', 'gis/bmps.geojson': '{"type":"FeatureCollection","features":[]}' }, { layers }).buffer as ArrayBuffer)
    expect(p.header.layers).toEqual(layers)
    expect(JSON.parse(new TextDecoder().decode(p.files.get('gis/bmps.geojson'))).type).toBe('FeatureCollection')
  })

  it('reads the owner’s notice from lock.json, when there is one', () => {
    const lock = { salt: '00', iterations: 1000 }
    expect(noticeOf({ ...lock, notice: 'A planning draft.\n\nNot for design.\n' })).toEqual(['A planning draft.', 'Not for design.'])
    expect(noticeOf(lock)).toEqual([])
    expect(noticeOf({ ...lock, notice: 7 as unknown as string })).toEqual([])
    expect(noticeOf(undefined)).toEqual([])
  })

  it('opens with the right username and password only', async () => {
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const hex = [...salt].map((b) => b.toString(16).padStart(2, '0')).join('')
    const blob = await seal(pack({ 'm.inp': '[TITLE]\nhello\n' }), 'city', 'correct horse', salt, 1000)
    const cache = { lock: { salt: hex, iterations: 1000 }, blob }
    await expect(unlockModel('https://x.test/', 'city', 'wrong', cache)).rejects.toThrow('don’t open this model')
    const p = await unlockModel('https://x.test/', 'city', 'correct horse', cache)
    expect(new TextDecoder().decode(p.files.get('m.inp'))).toContain('hello')
  })
})
