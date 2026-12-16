/**
 * Saturday-SWMM Runner: the desktop backend started with --runner on someone's own
 * computer, which runs models for Saturday-SWMM Online (OpenSWMM 6 with 2D, or EPA
 * SWMM 5.2). The page finds it on 127.0.0.1, pairs once (a code the person allows on
 * the Runner's own page), then sends the project folder as a .zip and reads the
 * results back. Mirrors backend/app/api/runner.py.
 */

export const RUNNER_PORTS = [8765, 8766, 8767, 8768, 8769]
const TOKEN_KEY = 'saturday-swmm-runner-token'
const PORT_KEY = 'saturday-swmm-runner-port'
const H = { 'X-Saturday-SWMM': '1' }

export type RunnerHello = {
  name: string
  version: string
  engines: Record<string, string | null>
  cores: number
  paired: boolean
  running: number
  queued: number
  port: number
}

export type RunnerJob = {
  id: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  progress: number
  message?: string
  error?: string | null
  ahead?: number
  engine?: string
  files?: string[]
  run?: Record<string, unknown>
}

export class RunnerError extends Error {
  readonly status: number
  constructor(message: string, status = 0) {
    super(message)
    this.status = status
  }
}

const token = () => {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}
const store = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k)
    else localStorage.setItem(k, v)
  } catch {
    /* private mode: pair again next time */
  }
}
const base = (port: number) => `http://127.0.0.1:${port}/api/runner`
const headers = (): Record<string, string> => {
  const t = token()
  return t ? { ...H, 'X-Runner-Token': t } : { ...H }
}

async function hello(port: number, ms: number): Promise<RunnerHello | null> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(`${base(port)}/hello`, { headers: headers(), signal: ctl.signal, targetAddressSpace: 'loopback' } as RequestInit)
    if (!r.ok) return null
    const j = (await r.json()) as Omit<RunnerHello, 'port'>
    return j.name === 'Saturday-SWMM Runner' ? { ...j, port } : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** The Runner on this computer, if one is running: the port it was last on first. */
export async function findRunner(ms = 1200): Promise<RunnerHello | null> {
  let last = 0
  try {
    last = Number(localStorage.getItem(PORT_KEY) || 0)
  } catch {
    /* private mode */
  }
  if (last) {
    const h = await hello(last, ms)
    if (h) return h
  }
  const found = (await Promise.all(RUNNER_PORTS.filter((p) => p !== last).map((p) => hello(p, ms)))).find(Boolean) ?? null
  if (found) store(PORT_KEY, String(found.port))
  return found
}

async function call<T>(port: number, method: string, path: string, body?: BodyInit, extra: Record<string, string> = {}): Promise<T> {
  let r: Response
  try {
    r = await fetch(`${base(port)}${path}`, { method, headers: { ...headers(), ...extra }, body, targetAddressSpace: 'loopback' } as RequestInit)
  } catch {
    throw new RunnerError('The Runner on this computer stopped answering. Is its window still open?')
  }
  if (!r.ok) {
    let detail = `${r.status}`
    try {
      detail = ((await r.json()) as { detail?: string }).detail ?? detail
    } catch {
      /* not JSON */
    }
    if (r.status === 401) store(TOKEN_KEY, null)
    throw new RunnerError(detail, r.status)
  }
  return (await r.json()) as T
}

/** Ask to pair: the Runner shows the same code on its page, where the person allows it. */
export async function requestPairing(port: number): Promise<{ id: string; code: string }> {
  return call(port, 'POST', '/pair')
}

/** Wait for the answer; keeps the token when allowed. */
export async function waitForPairing(port: number, id: string, signal?: AbortSignal): Promise<'approved' | 'denied' | 'expired'> {
  for (;;) {
    if (signal?.aborted) return 'expired'
    const s = await call<{ status: string; token?: string }>(port, 'GET', `/pair/${encodeURIComponent(id)}`)
    if (s.status === 'approved' && s.token) {
      store(TOKEN_KEY, s.token)
      store(PORT_KEY, String(port))
      return 'approved'
    }
    if (s.status === 'denied' || s.status === 'expired') return s.status
    await new Promise((res) => setTimeout(res, 1000))
  }
}

export function forgetPairing() {
  store(TOKEN_KEY, null)
}

/** Queue a run of the project folder (a .zip), or with no zip and `like`, of the same folder as an earlier run. */
export async function submitJob(
  port: number,
  zip: Blob | null,
  opts: { scenario: string; storm: string; engine?: string; label?: string; like?: string },
): Promise<RunnerJob> {
  const q = new URLSearchParams({ scenario: opts.scenario, storm: opts.storm, engine: opts.engine ?? 'auto', label: opts.label ?? '' })
  if (opts.like) q.set('like', opts.like)
  return call(port, 'POST', `/jobs?${q}`, zip ?? undefined, zip ? { 'Content-Type': 'application/zip' } : {})
}

export const getJob = (port: number, id: string) => call<RunnerJob>(port, 'GET', `/jobs/${encodeURIComponent(id)}`)
export const cancelJob = (port: number, id: string) => call<RunnerJob>(port, 'POST', `/jobs/${encodeURIComponent(id)}/cancel`)

export async function jobFile(port: number, id: string, name: string): Promise<ArrayBuffer> {
  let r: Response
  try {
    r = await fetch(`${base(port)}/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, { headers: headers(), targetAddressSpace: 'loopback' } as RequestInit)
  } catch {
    throw new RunnerError('The Runner on this computer stopped answering.')
  }
  if (!r.ok) throw new RunnerError(`Couldn’t read ${name} from the Runner (${r.status})`, r.status)
  return r.arrayBuffer()
}

/** Which engine runs there, in words. */
export function runnerEngineLabel(h: RunnerHello | null): string {
  if (!h) return 'Not running'
  const o = h.engines?.openswmm
  return o ? `OpenSWMM ${o}` : h.engines?.pyswmm ? `EPA SWMM ${h.engines.pyswmm}` : 'Ready'
}
