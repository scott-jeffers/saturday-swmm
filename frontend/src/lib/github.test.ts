import { beforeEach, describe, expect, it, vi } from 'vitest'
import { blobSha, forGitHub, GitHubConflict, listProjects, loadFolder, managed, README_MARK, saveFolder } from './github'

/** A tiny in-memory GitHub: refs, commits, trees and blobs, enough for the Git Data API calls. */
function fakeGitHub(opts: { empty?: boolean } = {}) {
  const blobs = new Map<string, string>() // sha -> base64
  const trees = new Map<string, Map<string, string>>() // sha -> path -> blob sha
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>()
  const refs = new Map<string, string>()
  let n = 0
  const id = (p: string) => `${p}${(++n).toString(16).padStart(39, '0')}`
  if (!opts.empty) {
    const t = id('t')
    trees.set(t, new Map())
    const c = id('c')
    commits.set(c, { tree: t, parents: [], message: 'init' })
    refs.set('main', c)
  }
  const calls: string[] = []
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body as string) : null
    calls.push(`${method} ${u.pathname}`)
    let m: RegExpExecArray | null
    if ((m = /\/git\/ref\/heads\/(.+)$/.exec(u.pathname))) {
      const sha = refs.get(decodeURIComponent(m[1]!))
      return sha ? json({ object: { sha } }) : json({ message: opts.empty && !refs.size ? 'Git Repository is empty.' : 'Not Found' }, opts.empty && !refs.size ? 409 : 404)
    }
    if ((m = /\/git\/refs\/heads\/(.+)$/.exec(u.pathname)) && method === 'PATCH') {
      const name = decodeURIComponent(m[1]!)
      const cur = refs.get(name)!
      if (!commits.get(body.sha)!.parents.includes(cur)) return json({ message: 'Update is not a fast forward' }, 422)
      refs.set(name, body.sha)
      return json({})
    }
    if (/\/git\/refs$/.test(u.pathname) && method === 'POST') {
      refs.set(body.ref.replace('refs/heads/', ''), body.sha)
      return json({}, 201)
    }
    if ((m = /\/git\/commits\/(\w+)$/.exec(u.pathname))) return json({ tree: { sha: commits.get(m[1]!)!.tree } })
    if ((m = /\/git\/trees\/(\w+)$/.exec(u.pathname)) && method === 'GET') {
      const t = trees.get(m[1]!)!
      return json({ truncated: false, tree: [...t].map(([path, sha]) => ({ path, sha, type: 'blob', mode: '100644' })) })
    }
    if (/\/git\/blobs$/.test(u.pathname)) {
      const data = Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0))
      const sha = await blobSha(data)
      blobs.set(sha, body.content)
      return json({ sha }, 201)
    }
    if ((m = /\/git\/blobs\/(\w+)$/.exec(u.pathname))) return json({ content: blobs.get(m[1]!), encoding: 'base64' })
    if (/\/git\/trees$/.test(u.pathname)) {
      const t = new Map(trees.get(body.base_tree)!)
      for (const e of body.tree) if (e.sha === null) t.delete(e.path)
      else t.set(e.path, e.sha)
      const sha = id('t')
      trees.set(sha, t)
      return json({ sha }, 201)
    }
    if (/\/git\/commits$/.test(u.pathname)) {
      const sha = id('c')
      commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message })
      return json({ sha }, 201)
    }
    if (/\/contents\//.test(u.pathname) && method === 'PUT') {
      const data = Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0))
      const b = await blobSha(data)
      blobs.set(b, body.content)
      const t = id('t')
      trees.set(t, new Map([[u.pathname.split('/contents/')[1]!, b]]))
      const c = id('c')
      commits.set(c, { tree: t, parents: [], message: body.message })
      refs.set(body.branch, c)
      return json({}, 201)
    }
    if (/^\/repos\/[^/]+\/[^/]+$/.test(u.pathname)) return json({ full_name: 'me/r', default_branch: 'main', private: true })
    return json({ message: `unhandled ${method} ${u.pathname}` }, 500)
  })
  const files = (branch = 'main') => {
    const t = trees.get(commits.get(refs.get(branch)!)!.tree)!
    return Object.fromEntries([...t].map(([p, s]) => [p, atob(blobs.get(s)!)]))
  }
  const commit = (path: string, text: string, branch = 'main') => {
    const b = [...text].map((c) => c.charCodeAt(0))
    return blobSha(new Uint8Array(b)).then((sha) => {
      blobs.set(sha, btoa(text))
      const head = refs.get(branch)!
      const t = new Map(trees.get(commits.get(head)!.tree)!)
      t.set(path, sha)
      const tid = id('t')
      trees.set(tid, t)
      const c = id('c')
      commits.set(c, { tree: tid, parents: [head], message: 'theirs' })
      refs.set(branch, c)
    })
  }
  return { fetchMock, calls, files, refs, commit }
}

const base = { token: 't', repo: 'me/r', branch: 'main', dir: 'Mill Creek', message: 'Save' }

describe('GitHub saving', () => {
  let gh: ReturnType<typeof fakeGitHub>
  beforeEach(() => {
    gh = fakeGitHub()
    vi.stubGlobal('fetch', gh.fetchMock)
  })

  it('computes the same blob id as git', async () => {
    expect(await blobSha(new TextEncoder().encode('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  })

  it('writes a folder as one commit, sends only what changed, and removes dropped project files only', async () => {
    const r1 = await saveFolder({ ...base, files: [{ path: 'm.inp', data: '[TITLE]\n' }, { path: 'scenarios/a/m.inp', data: 'A' }, { path: 'README.md', data: `${README_MARK}\nhi` }] })
    expect(r1.changed).toBe(3)
    expect(gh.files()['Mill Creek/m.inp']).toBe('[TITLE]\n')
    await gh.commit('Mill Creek/docs/notes.pdf', 'theirs')
    gh.calls.length = 0
    const r2 = await saveFolder({ ...base, files: [{ path: 'm.inp', data: '[TITLE]\nv2\n' }, { path: 'README.md', data: `${README_MARK}\nhi` }] })
    expect(r2).toMatchObject({ changed: 1, removed: 1 })
    expect(gh.calls.filter((c) => c.endsWith('/git/blobs'))).toHaveLength(1)
    const f = gh.files()
    expect(f['Mill Creek/scenarios/a/m.inp']).toBeUndefined()
    expect(f['Mill Creek/docs/notes.pdf']).toBe('theirs') // not a project file: left alone
    const r3 = await saveFolder({ ...base, files: [{ path: 'm.inp', data: '[TITLE]\nv2\n' }, { path: 'README.md', data: `${README_MARK}\nhi` }] })
    expect(r3.changed).toBe(0)
  })

  it('never overwrites a README someone wrote by hand', async () => {
    await gh.commit('Mill Creek/README.md', 'Our own notes')
    await saveFolder({ ...base, files: [{ path: 'README.md', data: `${README_MARK}\ngenerated` }] })
    expect(gh.files()['Mill Creek/README.md']).toBe('Our own notes')
  })

  it('refuses to save over a branch that moved since the last save', async () => {
    const r1 = await saveFolder({ ...base, files: [{ path: 'm.inp', data: 'one' }] })
    await gh.commit('Mill Creek/m.inp', 'theirs')
    await expect(saveFolder({ ...base, files: [{ path: 'm.inp', data: 'mine' }], expectHead: r1.commit })).rejects.toBeInstanceOf(GitHubConflict)
    expect(gh.files()['Mill Creek/m.inp']).toBe('theirs')
  })

  it('starts an empty repository', async () => {
    gh = fakeGitHub({ empty: true })
    vi.stubGlobal('fetch', gh.fetchMock)
    await saveFolder({ ...base, dir: '', files: [{ path: 'm.inp', data: 'x' }] })
    expect(gh.files()['m.inp']).toBe('x')
  })

  it('finds project folders and reads one back', async () => {
    await saveFolder({ ...base, files: [{ path: 'm.inp', data: 'model' }, { path: '.saturday-swmm.json', data: '{}' }, { path: 'scenarios/a/m.inp', data: 'A' }] })
    const { projects } = await listProjects('t', 'me/r', 'main')
    expect(projects).toEqual([{ dir: 'Mill Creek', name: 'Mill Creek', model: 'm.inp' }])
    const { files } = await loadFolder({ token: 't', repo: 'me/r', branch: 'main', dir: 'Mill Creek' })
    expect(Object.fromEntries(files.map((f) => [f.name, new TextDecoder().decode(f.data)]))).toEqual({ 'm.inp': 'model', '.saturday-swmm.json': '{}', 'scenarios/a/m.inp': 'A' })
  })
})

describe('what goes to GitHub', () => {
  it('leaves results, restore points and rasters out', () => {
    expect(['m.inp', 'scenarios/a/m.inp', 'storms/storms.json', 'gis/layers.json', 'site-data/ssurgo_soils.geojson', 'view.json'].every(forGitHub)).toBe(true)
    expect(['m.out', 'm.rpt', 'runs/x/run.json', 'snapshots/a.inp.z', 'site-data/nlcd.tif', 'gis/source/dem.tif', 'm.ss2d.gz', 'scenarios/a/.storms/s/m.inp', 'scenarios/a/storm-runs/s/m.inp'].some(forGitHub)).toBe(false)
  })
  it('only removes files the app writes', () => {
    expect(managed('m.inp') && managed('scenarios/a/m.inp') && managed('graphs.json')).toBe(true)
    expect(managed('docs/report.pdf') || managed('photo.jpg')).toBe(false)
  })
})
