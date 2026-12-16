import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findRunner, getJob, requestPairing, RunnerError, waitForPairing } from './runner'

const mem = new Map<string, string>()
beforeEach(() => {
  mem.clear()
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) })
})
afterEach(() => vi.unstubAllGlobals())

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('runner client', () => {
  it('finds the Runner on whichever port answers', async () => {
    const fetch = vi.fn(async (url: string) => (url.includes(':8767/') ? json({ name: 'Saturday-SWMM Runner', version: '1', engines: {}, cores: 8, paired: false, running: 0, queued: 0 }) : Promise.reject(new TypeError('refused'))))
    vi.stubGlobal('fetch', fetch)
    const h = await findRunner(50)
    expect(h?.port).toBe(8767)
    expect(mem.get('saturday-swmm-runner-port')).toBe('8767')
  })

  it('keeps the token once the Runner allows the page, and sends it after', async () => {
    const seen: Record<string, string>[] = []
    let polls = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      seen.push(init.headers as Record<string, string>)
      if (url.endsWith('/pair')) return json({ id: 'p1', code: 'ABC-123' })
      if (url.includes('/pair/p1')) return json(++polls < 2 ? { status: 'pending' } : { status: 'approved', token: 'tok' })
      return json({ id: 'j1', status: 'running', progress: 5 })
    }))
    expect((await requestPairing(8765)).code).toBe('ABC-123')
    expect(await waitForPairing(8765, 'p1')).toBe('approved')
    await getJob(8765, 'j1')
    expect(seen.at(-1)).toMatchObject({ 'X-Saturday-SWMM': '1', 'X-Runner-Token': 'tok' })
  })

  it('forgets a token the Runner no longer knows', async () => {
    mem.set('saturday-swmm-runner-token', 'old')
    vi.stubGlobal('fetch', vi.fn(async () => json({ detail: 'Pair this page with the Runner first' }, 401)))
    await expect(getJob(8765, 'x')).rejects.toBeInstanceOf(RunnerError)
    expect(mem.has('saturday-swmm-runner-token')).toBe(false)
  })
})
