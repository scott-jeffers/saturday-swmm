import { describe, expect, it } from 'vitest'
import { shareParamOf } from '../components/ShareLinkOpener'
import { decodeShare, encodeShare, sanitizeShare, shareUrl, type ShareState } from './shareLink'

const full: ShareState = {
  m: { e: 'drexel' },
  c: [-75.18912, 39.95612, 16.4, 12.5, 48],
  p: { bm: 'satellite', b3: '1', wl: '1', ws: '0.6', 'l:junction': 'name' },
  s: { junction: { size: 1.6, color: '#ef4444' }, conduit: { graduated: { attr: 'diameter', palette: 'Viridis', mode: 'classes', classes: 5, method: 'jenks', widths: true } } },
  h: ['subcatchment', 'weir'],
  f: { hs: true, tr: false, fl: true },
  sv: 'depth',
  t: 42,
  r: 'With LID',
  k: 'No LID (campus today)',
  g: [
    { n: 'Building footprints', v: false, o: 0.5, s: { color: '#6b7280', fill_opacity: 0.35 } },
    { n: 'Lidar hillshade', v: true, o: 0.5, w: { kind: 'xyz', url: 'https://example.org/{z}/{x}/{y}.png' } },
  ],
}

describe('share links', () => {
  it('round-trips the whole state through a short link', async () => {
    const v = await encodeShare(full)
    expect(v).toMatch(/^1z[A-Za-z0-9_-]+$/)
    expect(v.length).toBeLessThan(600)
    expect(await decodeShare(v)).toEqual(full)
  })

  it('reads a plain (uncompressed) link', async () => {
    const b64 = Buffer.from(JSON.stringify({ m: { e: 'lid' }, t: -1 })).toString('base64url')
    expect(await decodeShare(`1j${b64}`)).toEqual({ m: { e: 'lid' }, t: -1 })
  })

  it('keeps a library model, and refuses paths out of the repository', () => {
    const l = { repo: 'SWMMBobSWMM6/1729-SWMM5-Models-2030', branch: 'main', path: 'Training/a b.inp', rpt: '.rpt', out: '.out' }
    expect(sanitizeShare({ m: { l } })).toEqual({ m: { l } })
    expect(sanitizeShare({ m: { l: { ...l, path: '../x.inp' } } })).toBeNull()
    expect(sanitizeShare({ m: { l: { ...l, repo: 'not a repo' } } })).toBeNull()
    expect(sanitizeShare({ m: { l: { ...l, path: 'x.txt' } } })).toBeNull()
  })

  it('opens the model from a link it only partly understands', () => {
    const s = sanitizeShare({
      m: { e: 'ext2d' },
      future: { anything: 1 },
      c: [999, 0, 3],
      s: { junction: { size: 'big', color: 'url(javascript:1)', opacity: 4 }, nonsense: { size: 2 } },
      h: ['junction', 'bogus'],
      t: 1.5,
      g: [{ n: 'Web', v: 1, w: { kind: 'xyz', url: 'javascript:alert(1)' } }, { v: true }],
    })
    expect(s).toEqual({ m: { e: 'ext2d' }, s: { junction: { opacity: 1 } }, h: ['junction'], g: [{ n: 'Web', v: true }] })
  })

  it('gives null for a link cut short or not a share link', async () => {
    const v = await encodeShare(full)
    expect(await decodeShare(v.slice(0, 40))).toBeNull()
    expect(await decodeShare('hello')).toBeNull()
    expect(await decodeShare('1j' + Buffer.from('{"c":[1,2,3]}').toString('base64url'))).toBeNull()
  })

  it('puts the state in the hash route of the map', () => {
    expect(shareUrl('1zabc', { origin: 'https://saturday-swmm.com', pathname: '/app/' })).toBe('https://saturday-swmm.com/app/#/map?share=1zabc')
  })

  it('finds the link in new and old addresses', () => {
    expect(shareParamOf('#/map?share=1zabc')).toBe('1zabc')
    expect(shareParamOf('#/?share=1zabc')).toBe('1zabc')
    expect(shareParamOf('#/map')).toBeNull()
  })
})
