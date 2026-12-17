/**
 * NEER (neer.ai): runs SWMM models on NEER's servers with the person's own Platform API
 * key (https://api.neer.ai, `Authorization: Bearer <key>`). The key is kept in this
 * browser only (this tab, or this device when asked) and sent only to NEER, directly or
 * through the Saturday-SWMM Runner on this computer when NEER doesn't take requests from
 * this website. Saturday-SWMM has no server: nothing of the key reaches us.
 *
 * A run: POST /uploads (signed part addresses) → PUT each part → POST /simulations →
 * GET /simulations/{id} until done → GET /simulations/{id}/files → download.
 */
import { findRunner } from './runner'

export const NEER_API = 'https://api.neer.ai/v1'
export const NEER_APP = 'https://app.neer.ai'
const KEY = 'saturday-swmm-neer-key'

// ---------------------------------------------------------------- the key

/** The key, if this tab (or this device, when remembered) has one. */
export function neerKey(): string | null {
  try {
    return sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY)
  } catch {
    return null
  }
}
export const neerKeyRemembered = () => {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}
const subs = new Set<() => void>()
export function subscribeNeerKey(f: () => void) {
  subs.add(f)
  return () => {
    subs.delete(f)
  }
}
/** Keep the key for this tab, or on this device too (`remember`). */
export function setNeerKey(key: string, remember: boolean) {
  try {
    sessionStorage.setItem(KEY, key.trim())
    if (remember) localStorage.setItem(KEY, key.trim())
    else localStorage.removeItem(KEY)
  } catch {
    /* private mode: the key lasts as long as this page */
  }
  subs.forEach((f) => f())
}
export function forgetNeerKey() {
  try {
    sessionStorage.removeItem(KEY)
    localStorage.removeItem(KEY)
  } catch {
    /* nothing kept */
  }
  subs.forEach((f) => f())
}

// ---------------------------------------------------------------- talking to NEER

export class NeerError extends Error {
  readonly status: number
  constructor(message: string, status = 0) {
    super(message)
    this.status = status
  }
}

/** How requests reach NEER: straight from the page, or through the Runner on this computer. */
type Route = { kind: 'direct' } | { kind: 'runner'; port: number }
let route: Route | null = null

async function send(path: string, init: { method?: string; body?: string } = {}, key = neerKey()): Promise<Response> {
  if (!key) throw new NeerError('Add your NEER API key first.', 401)
  const r = route ?? (await pickRoute(key))
  const headers: Record<string, string> = init.body ? { 'Content-Type': 'application/json' } : {}
  if (r.kind === 'direct') return fetch(`${NEER_API}${path}`, { method: init.method ?? 'GET', body: init.body, headers: { ...headers, Authorization: `Bearer ${key}` } })
  return fetch(`http://127.0.0.1:${r.port}/api/runner/neer${path}`, {
    method: init.method ?? 'GET',
    body: init.body,
    headers: { ...headers, ...runnerHeaders(), 'X-NEER-Key': key },
    targetAddressSpace: 'loopback',
  } as RequestInit)
}

function runnerHeaders(): Record<string, string> {
  let t: string | null = null
  try {
    t = localStorage.getItem('saturday-swmm-runner-token')
  } catch {
    /* none */
  }
  return t ? { 'X-Saturday-SWMM': '1', 'X-Runner-Token': t } : { 'X-Saturday-SWMM': '1' }
}

/**
 * Straight to NEER when its API answers this website (CORS); otherwise through a paired
 * Runner, which passes each request on and keeps nothing.
 */
async function pickRoute(key: string): Promise<Route> {
  try {
    await fetch(`${NEER_API}/health`, { headers: { Authorization: `Bearer ${key}` } })
    route = { kind: 'direct' }
    return route
  } catch {
    /* the browser refused: NEER doesn't allow this website yet */
  }
  const h = await findRunner()
  if (h?.paired) {
    route = { kind: 'runner', port: h.port }
    return route
  }
  throw new NeerError(
    h
      ? 'NEER doesn’t accept requests from this website yet. Pair the Saturday-SWMM Runner (the arrow next to Run → This computer) and runs go to NEER through it.'
      : 'NEER doesn’t accept requests from this website yet. Start the Saturday-SWMM Runner on this computer and pair it, and runs go to NEER through it.',
  )
}
/** Forget how NEER was reached (after the Runner stops, say). */
export const resetNeerRoute = () => {
  route = null
}
export const neerRoute = () => route?.kind ?? null

async function json<T>(path: string, init: { method?: string; body?: unknown } = {}, key?: string): Promise<T> {
  let r: Response
  try {
    r = await send(path, { method: init.method, body: init.body === undefined ? undefined : JSON.stringify(init.body) }, key)
  } catch (e) {
    if (e instanceof NeerError) throw e
    route = null
    throw new NeerError('Couldn’t reach NEER. Check the connection and try again.')
  }
  if (!r.ok) {
    let detail = ''
    try {
      const p = (await r.json()) as { title?: string; detail?: string }
      detail = p.detail || p.title || ''
    } catch {
      /* not JSON */
    }
    if (r.status === 401) throw new NeerError('NEER didn’t accept the API key. Check it in NEER (Workspace settings › API keys), or make a new one.', 401)
    if (r.status === 402) throw new NeerError(detail || 'Your NEER account is out of simulation time this month.', 402)
    if (r.status === 429) throw new NeerError('NEER is busy (too many requests). Try again in a minute.', 429)
    throw new NeerError(detail || `NEER answered ${r.status}`, r.status)
  }
  return (await r.json()) as T
}

export type NeerMe = { id?: string; email?: string; name?: string; [k: string]: unknown }
/** Check a key: who it belongs to. */
export const neerMe = (key?: string) => json<NeerMe>('/me', {}, key)

export type NeerEngine = { type: string; defaultVersion: string; versions: { version: string; stage: 'stable' | 'preview' }[] }
export const neerEngines = () => json<NeerEngine[]>('/engines')

type RunUpload = { upload: string; name: string; partSize: number; parts: { number: number; url: string }[] }

/** Send a file to NEER's storage, part by part. */
async function upload(name: string, data: Blob, onProgress?: (fraction: number) => void): Promise<{ upload: string; parts: { number: number; etag: string }[] }> {
  const up = await json<RunUpload>('/uploads', { method: 'POST', body: { name, size: data.size } })
  const parts: { number: number; etag: string }[] = []
  for (const p of up.parts) {
    const chunk = data.slice((p.number - 1) * up.partSize, p.number * up.partSize)
    parts.push({ number: p.number, etag: await putPart(p.url, chunk) })
    onProgress?.(Math.min(1, (p.number * up.partSize) / data.size))
  }
  return { upload: up.upload, parts }
}

async function putPart(url: string, chunk: Blob): Promise<string> {
  const r = route
  if (r?.kind === 'runner') {
    const res = await fetch(`http://127.0.0.1:${r.port}/api/runner/neer-part?url=${encodeURIComponent(url)}`, { method: 'PUT', body: chunk, headers: runnerHeaders(), targetAddressSpace: 'loopback' } as RequestInit)
    if (!res.ok) throw new NeerError(`Sending the model to NEER failed (${res.status})`, res.status)
    return ((await res.json()) as { etag: string }).etag
  }
  // Signed address: no Content-Type and no Authorization.
  const res = await fetch(url, { method: 'PUT', body: chunk })
  if (!res.ok) throw new NeerError(`Sending the model to NEER failed (${res.status})`, res.status)
  const etag = res.headers.get('ETag')
  if (!etag) throw new NeerError('NEER’s storage didn’t say it got the model (no ETag readable from this website). Use the Runner route: pair the Runner on this computer.')
  return etag
}

export type NeerSimulation = {
  id: string
  state: 'queued' | 'starting' | 'running' | 'finishing' | 'done' | 'failed' | 'stuck'
  label?: string
  engine?: string
  engineVersion?: string
  failure?: string
  cost?: number
  createdAt?: string
  startedAt?: string
  endedAt?: string
}
export type NeerFile = { id: string; type: string; name: string; bytes: number; url: string | null }

/** Start a SWMM run of a model package (.zip holding one .inp and the files it names). */
export async function startNeerRun(pkg: Blob, opts: { name: string; engineVersion?: string; onUpload?: (f: number) => void }): Promise<string> {
  const input = await upload('model.zip', pkg, opts.onUpload)
  const r = await json<{ created?: { id: string } }>('/simulations', {
    method: 'POST',
    body: { type: 'swmm', name: opts.name.slice(0, 120), input, ...(opts.engineVersion ? { engineVersion: opts.engineVersion } : {}) },
  })
  if (!r.created?.id) throw new NeerError('NEER didn’t start the run.')
  return r.created.id
}

export const neerSimulation = (id: string) => json<NeerSimulation>(`/simulations/${encodeURIComponent(id)}`)
export const neerFiles = (id: string) => json<NeerFile[]>(`/simulations/${encodeURIComponent(id)}/files`)
export const cancelNeerRun = (id: string) => json<unknown>(`/simulations/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} })

/** A run's file (NEER redirects to its storage; the key is not sent there). */
export async function neerFile(simId: string, fileId: string): Promise<ArrayBuffer> {
  let r: Response
  try {
    r = await send(`/simulations/${encodeURIComponent(simId)}/files/${encodeURIComponent(fileId)}`)
  } catch (e) {
    if (e instanceof NeerError) throw e
    throw new NeerError('Couldn’t download the results from NEER.')
  }
  if (!r.ok) throw new NeerError(`Couldn’t download the results from NEER (${r.status})`, r.status)
  return r.arrayBuffer()
}

/** Where to see a run in NEER's own app. */
export const neerAppLink = () => NEER_APP
