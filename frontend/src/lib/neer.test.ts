import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetNeerKey, neerKey, neerKeyRemembered, neerMe, NeerError, resetNeerRoute, setNeerKey, startNeerRun } from './neer'

const store = () => {
  const m = new Map<string, string>()
  return { m, api: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
}
let local: ReturnType<typeof store>
let session: ReturnType<typeof store>
beforeEach(() => {
  local = store()
  session = store()
  vi.stubGlobal('localStorage', local.api)
  vi.stubGlobal('sessionStorage', session.api)
  resetNeerRoute()
})
afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('NEER key', () => {
  it('stays in this tab unless remembered, and Forget removes it everywhere', () => {
    setNeerKey(' k1 ', false)
    expect(neerKey()).toBe('k1')
    expect(local.m.size).toBe(0)
    expect(neerKeyRemembered()).toBe(false)
    setNeerKey('k2', true)
    expect(local.m.get('saturday-swmm-neer-key')).toBe('k2')
    setNeerKey('k3', false)
    expect(local.m.size).toBe(0)
    forgetNeerKey()
    expect(neerKey()).toBeNull()
  })
})

describe('talking to NEER', () => {
  it('goes straight to NEER when it answers this website, with the key as a bearer token', async () => {
    setNeerKey('k', false)
    const calls: [string, RequestInit][] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push([url, init])
      return url.endsWith('/me') ? json({ email: 'a@b.c' }) : json({ ok: true })
    }))
    expect((await neerMe()).email).toBe('a@b.c')
    expect(calls.at(-1)![0]).toBe('https://api.neer.ai/v1/me')
    expect((calls.at(-1)![1].headers as Record<string, string>).Authorization).toBe('Bearer k')
  })

  it('goes through the paired Runner when the browser refuses NEER, with the key in X-NEER-Key only', async () => {
    setNeerKey('k', false)
    local.m.set('saturday-swmm-runner-token', 'tok')
    local.m.set('saturday-swmm-runner-port', '8765')
    const calls: [string, RequestInit][] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push([url, init])
      if (url.startsWith('https://api.neer.ai')) throw new TypeError('CORS')
      if (url.endsWith('/api/runner/hello')) return json({ name: 'Saturday-SWMM Runner', version: '1', engines: {}, cores: 8, paired: true, running: 0, queued: 0 })
      if (url.includes('/api/runner/neer/uploads')) return json({ upload: 'u', name: 'model.zip', partSize: 4, parts: [{ number: 1, url: 'https://s/1' }, { number: 2, url: 'https://s/2' }] })
      if (url.includes('/api/runner/neer-part')) return json({ etag: `"e${new URL(url).searchParams.get('url')!.slice(-1)}"` })
      if (url.includes('/api/runner/neer/simulations')) return json({ created: { id: 'sim1' } })
      return json({})
    }))
    const id = await startNeerRun(new Blob(['12345678']), { name: 'm', engineVersion: '6.0.0-alpha.4' })
    expect(id).toBe('sim1')
    const viaRunner = calls.filter(([u]) => u.includes('/api/runner/neer'))
    expect(viaRunner.length).toBe(4)
    for (const [u, init] of viaRunner) {
      const h = init.headers as Record<string, string>
      expect(h.Authorization).toBeUndefined()
      expect(h['X-Runner-Token']).toBe('tok')
      if (!u.includes('neer-part')) expect(h['X-NEER-Key']).toBe('k')
      else expect(h['X-NEER-Key']).toBeUndefined()
    }
    const sim = viaRunner.at(-1)!
    expect(JSON.parse(sim[1].body as string)).toEqual({
      type: 'swmm',
      name: 'm',
      engineVersion: '6.0.0-alpha.4',
      input: { upload: 'u', parts: [{ number: 1, etag: '"e1"' }, { number: 2, etag: '"e2"' }] },
    })
  })

  it('explains a refused key and the website block', async () => {
    setNeerKey('bad', false)
    vi.stubGlobal('fetch', vi.fn(async () => json({ title: 'Unauthorized', status: 401 }, 401)))
    await expect(neerMe()).rejects.toThrow(/didn’t accept the API key/)
    resetNeerRoute()
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('refused')
    }))
    const e = await neerMe().catch((x) => x)
    expect(e).toBeInstanceOf(NeerError)
    expect(e.message).toMatch(/Runner/)
  })

  it('asks for a key before calling anyone', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    await expect(neerMe()).rejects.toThrow(/API key/)
    expect(f).not.toHaveBeenCalled()
  })
})
