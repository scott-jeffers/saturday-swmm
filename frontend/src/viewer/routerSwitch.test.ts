import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fingerprint } from '../lib/fingerprint'

/** The editor: a worker that notes what it is asked, and answers as the Python backend does. */
const calls: string[] = []
let editorHas = { scenario: 'base', storm: 'model' }
const files = new Map<string, string>()
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null
  terminate() {}
  postMessage(m: { id: number; op: string; method?: string; path?: string; body?: string; files?: { path: string; text?: string; data?: Uint8Array }[] }) {
    let result: unknown = null
    const inp = () => (editorHas.scenario === 'base' ? '/project/m.inp' : '/project/scenarios/a/m.inp')
    if (m.op === 'write') for (const f of m.files!) files.set(f.path, f.text ?? new TextDecoder().decode(f.data))
    if (m.op === 'read') result = files.get(m.path!) ?? null
    if (m.op === 'dump') result = { changed: [], removed: [] }
    if (m.op === 'list') result = [...files.keys()]
    if (m.op === 'call') {
      calls.push(`${m.method} ${m.path}`)
      const id = m.method === 'PUT' ? (JSON.parse(m.body!) as { id: string }).id : ''
      if (m.path === '/api/scenarios/active') editorHas.scenario = id
      if (m.path === '/api/storms/active') editorHas.storm = id
      if (m.path === '/api/edits/undo') files.set(inp(), `${files.get(inp())}; edited in ${editorHas.scenario}\n`)
      const body = m.path === '/api/scenarios' ? INDEX : { inp_path: inp(), scenario_id: editorHas.scenario, scenario_name: 'x', storm_id: editorHas.storm, storm_name: 'x' }
      result = { status: 200, body: JSON.stringify(body), ctype: 'application/json' }
    }
    queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ok: true, result } }))
  }
}

const INDEX = { active: 'base', scenarios: [{ id: 'base', name: 'Now', parent: null, inp: 'm.inp' }, { id: 's-a', name: 'Bigger pipes', parent: 'base', inp: 'scenarios/a/m.inp' }] }
const BASE = '[OPTIONS]\nFLOW_UNITS CFS\n[JUNCTIONS]\nJ1 10 5 0 0 0\n'
const A = BASE.replace('J1 10', 'J1 12')
const enc = (s: string) => new TextEncoder().encode(s)

async function open() {
  vi.resetModules()
  const store = await import('./store')
  const { handle } = await import('./router')
  store.loadForTest('m.inp', BASE, [{ outBuf: new ArrayBuffer(8) }, { outBuf: new ArrayBuffer(8) }])
  const p = store.getProject()!
  Object.assign(p.results[0]!, { scenarioId: 'base', inpPrint: fingerprint(BASE) })
  Object.assign(p.results[1]!, { scenarioId: 's-a', inpPrint: fingerprint(A) })
  p.projectFiles = {
    'scenarios.json': enc(JSON.stringify(INDEX)),
    'scenarios/a/m.inp': enc(A),
    'storms/storms.json': enc(JSON.stringify({ storms: [{ id: '10yr', name: '10-year', file: '10yr.dat' }] })),
  }
  const ask = async (method: string, path: string, body: unknown = null) => (await handle(method, new URL(path, 'http://x'), body)) as { status: number; json: any }
  return { store, p, ask }
}

beforeEach(() => {
  calls.length = 0
  files.clear()
  editorHas = { scenario: 'base', storm: 'model' }
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined })
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { localStorage }))
})

describe('switching scenario or storm in the page', () => {
  it('opens the scenario, its results and back again without starting the editor', async () => {
    const { p, ask } = await open()
    const r = await ask('PUT', '/api/scenarios/active', { id: 's-a' })
    expect(r.status).toBe(200)
    expect(r.json.active).toBe('s-a')
    expect(r.json.scenarios.map((s: any) => [s.has_results, s.results_stale])).toEqual([[true, false], [true, false]])
    expect(p.inpText).toBe(A)
    expect(p.results[0]!.scenarioId).toBe('s-a')
    expect((await ask('GET', '/api/projects/current')).json).toMatchObject({ scenario_id: 's-a', scenario_name: 'Bigger pipes', inp_path: 'scenarios/a/m.inp' })
    await ask('PUT', '/api/scenarios/active', { id: 'base' })
    expect(p.inpText).toBe(BASE)
    expect(p.results[0]!.scenarioId).toBe('base')
    expect(calls).toEqual([])
  })

  it('switches storm, where nothing has run yet', async () => {
    const { p, ask } = await open()
    expect((await ask('PUT', '/api/storms/active', { id: '10yr' })).json.storm_name).toBe('10-year')
    const m = (await ask('GET', '/api/runs/matrix')).json
    expect(m.active).toEqual({ scenario: 'base', storm: '10yr' })
    expect(m.cells.filter((c: any) => c.storm === '10yr').some((c: any) => c.has_results)).toBe(false)
    expect(p.storm?.id).toBe('10yr')
    expect(calls).toEqual([])
  })

  it('shows no results for one that has not run, and brings them back after', async () => {
    const { store, ask } = await open()
    await ask('PUT', '/api/storms/active', { id: '10yr' })
    expect((await ask('GET', '/api/projects/current')).json).toMatchObject({ has_out: false, has_2d_results: false })
    expect((await ask('GET', '/api/out/periods')).status).toBe(404)
    expect((await ask('GET', '/api/rpt')).status).toBe(404)
    // A run picked by hand is shown whatever is open.
    await store.makeCurrent('r0')
    expect((await ask('GET', '/api/projects/current')).json.has_out).toBe(true)
    await ask('PUT', '/api/storms/active', { id: 'model' })
    expect((await ask('GET', '/api/projects/current')).json.has_out).toBe(true)
  })

  it('keeps results loaded from files with the model they came with', async () => {
    const { p, ask } = await open()
    p.results = [{ ...p.results[0]!, scenarioId: undefined, imported: true }]
    await ask('PUT', '/api/scenarios/active', { id: 's-a' })
    expect((await ask('GET', '/api/projects/current')).json.has_out).toBe(false)
    await ask('PUT', '/api/scenarios/active', { id: 'base' })
    expect((await ask('GET', '/api/projects/current')).json.has_out).toBe(true)
  })

  it('has the editor follow before the next edit, which lands in the open scenario', async () => {
    const { p, ask } = await open()
    await ask('POST', '/api/edits/undo')
    expect(p.inpText).toContain('edited in base')
    const base = p.inpText
    calls.length = 0
    await ask('PUT', '/api/scenarios/active', { id: 's-a' })
    expect(calls).toEqual([])
    await ask('POST', '/api/edits/undo')
    // Told once which scenario is open; not opened afresh, which would lose its undo history.
    expect(calls.slice(0, 2)).toEqual(['PUT /api/scenarios/active', 'POST /api/edits/undo'])
    expect(calls).not.toContain('POST /api/projects/open')
    expect(p.inpText).toBe(`${A}; edited in s-a\n`)
    await ask('PUT', '/api/scenarios/active', { id: 'base' })
    expect(p.inpText).toBe(base)
  })

  it('waits for an edit in progress, then switches', async () => {
    const { p, ask } = await open()
    const edit = ask('POST', '/api/edits/undo')
    const sw = ask('PUT', '/api/scenarios/active', { id: 's-a' })
    await Promise.all([edit, sw])
    expect(p.scenario?.id).toBe('s-a')
    expect(p.inpText).toBe(A)
    expect(new TextDecoder().decode(p.projectFiles!['m.inp'])).toContain('edited in base')
  })
})
