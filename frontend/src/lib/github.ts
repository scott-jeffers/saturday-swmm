/**
 * Save to GitHub: a project folder kept in a GitHub repository, one commit per save.
 *
 * Everything goes from this page straight to api.github.com (which allows calls from web
 * pages) with a fine-grained personal access token the user makes and pastes once. The
 * token is kept in this browser's storage only; it is never put in a project or a link.
 * The same code runs in Saturday-SWMM Online and in the desktop app's window.
 *
 * A save writes the whole folder as one commit through the Git Data API: blobs for the
 * files that changed, one tree, one commit, then the branch is moved forward. If someone
 * else saved to the branch since, the move is refused and nothing is overwritten.
 */

const API = 'https://api.github.com'
const TOKEN_KEY = 'saturday-swmm.github-token'
const LINK_KEY = (model: string) => `saturday-swmm.github-link:${model}`

export class GitHubError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** The branch moved since this project was last saved or opened from it. */
export class GitHubConflict extends GitHubError {
  readonly head: string
  constructor(head: string) {
    super('Someone else saved to this branch since your last save.', 409)
    this.head = head
  }
}

// ------------------------------------------------------------ token and link

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token.trim())
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* private mode */
  }
}

/** Where a project is kept on GitHub, and the commit this browser last saved or opened. */
export type GitHubLink = { repo: string; branch: string; dir: string; head?: string; saved?: string; url?: string }

export function getLink(model: string): GitHubLink | null {
  try {
    const v = JSON.parse(localStorage.getItem(LINK_KEY(model)) ?? 'null') as GitHubLink | null
    return v && typeof v.repo === 'string' && typeof v.branch === 'string' && typeof v.dir === 'string' ? v : null
  } catch {
    return null
  }
}

export function setLink(model: string, link: GitHubLink | null) {
  try {
    if (link) localStorage.setItem(LINK_KEY(model), JSON.stringify(link))
    else localStorage.removeItem(LINK_KEY(model))
  } catch {
    /* private mode */
  }
  window.dispatchEvent(new Event('saturday-swmm-github'))
}

// ------------------------------------------------------------ requests

const enc = new TextEncoder()

async function gh<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(path.startsWith('http') ? path : `${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    })
  } catch {
    throw new GitHubError('Couldn’t reach GitHub. Check the internet connection and try again.', 0)
  }
  if (!res.ok) {
    let msg = ''
    try {
      msg = ((await res.json()) as { message?: string }).message ?? ''
    } catch {
      /* no body */
    }
    if (res.status === 401) throw new GitHubError('GitHub didn’t accept the token. It may have expired or been deleted: make a new one and paste it here.', 401)
    if (res.status === 403 && /rate limit/i.test(msg)) throw new GitHubError('GitHub’s rate limit was reached. Try again in a few minutes.', 403)
    if (res.status === 403 || (res.status === 404 && init.method && init.method !== 'GET'))
      throw new GitHubError(`The token can’t write here. Give it “Contents: Read and write” on this repository. (${msg || res.status})`, res.status)
    throw new GitHubError(msg || `GitHub answered ${res.status}`, res.status)
  }
  return (res.status === 204 ? null : await res.json()) as T
}

export type GitHubUser = { login: string; name: string | null; avatar_url: string }
export const whoAmI = (token: string) => gh<GitHubUser>(token, '/user')

export type GitHubRepo = { full_name: string; private: boolean; default_branch: string; permissions?: { push?: boolean }; pushed_at?: string }

/** Repositories the token can write to, most recently changed first. */
export async function listRepos(token: string): Promise<GitHubRepo[]> {
  const out: GitHubRepo[] = []
  for (let page = 1; page <= 5; page++) {
    const batch = await gh<GitHubRepo[]>(token, `/user/repos?per_page=100&page=${page}&sort=pushed`)
    out.push(...batch)
    if (batch.length < 100) break
  }
  return out.filter((r) => r.permissions?.push !== false)
}

/** A new private repository in the user's account (needs the token's Administration permission). */
export async function createRepo(token: string, name: string): Promise<GitHubRepo> {
  return gh<GitHubRepo>(token, '/user/repos', {
    method: 'POST',
    body: JSON.stringify({ name, private: true, auto_init: true, description: 'SWMM projects saved from Saturday-SWMM' }),
  })
}

// ------------------------------------------------------------ git objects

/** Git's own id for file contents ("blob <size>\0" + bytes, SHA-1), to skip files that haven't changed. */
export async function blobSha(data: Uint8Array): Promise<string> {
  const head = enc.encode(`blob ${data.length}\0`)
  const all = new Uint8Array(head.length + data.length)
  all.set(head)
  all.set(data, head.length)
  const h = new Uint8Array(await crypto.subtle.digest('SHA-1', all))
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function toBase64(data: Uint8Array): string {
  let s = ''
  for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode(...data.subarray(i, i + 0x8000))
  return btoa(s)
}

function fromBase64(b64: string): Uint8Array {
  const s = atob(b64.replace(/\s/g, ''))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

type TreeEntry = { path: string; mode: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number }

const enc_ = (s: string) => s.split('/').map(encodeURIComponent).join('/')

async function branchHead(token: string, repo: string, branch: string): Promise<string | null> {
  try {
    return (await gh<{ object: { sha: string } }>(token, `/repos/${repo}/git/ref/heads/${enc_(branch)}`)).object.sha
  } catch (e) {
    // 404: no such branch; 409: the repository is empty.
    if (e instanceof GitHubError && (e.status === 404 || e.status === 409)) return null
    throw e
  }
}

async function treeOf(token: string, repo: string, commit: string): Promise<{ tree: string; entries: TreeEntry[] }> {
  const c = await gh<{ tree: { sha: string } }>(token, `/repos/${repo}/git/commits/${commit}`)
  const t = await gh<{ tree: TreeEntry[]; truncated: boolean }>(token, `/repos/${repo}/git/trees/${c.tree.sha}?recursive=1`)
  if (t.truncated) throw new GitHubError('This repository is too big to list in one go. Save the project to a smaller repository.', 413)
  return { tree: c.tree.sha, entries: t.tree }
}

/** The biggest file GitHub's API takes. */
export const MAX_FILE_BYTES = 95 * 1024 * 1024

export type SaveResult = { commit: string; url: string; branch: string; changed: number; removed: number }

/**
 * Write a project folder into `dir` of the repository as one commit. Files that are the
 * same as on GitHub aren't sent again; files under `dir` that the project no longer has
 * are removed. `expectHead` is the commit the user last saw: if the branch has moved
 * since, nothing is written and a {@link GitHubConflict} is thrown.
 */
export async function saveFolder(opts: {
  token: string
  repo: string
  branch: string
  dir: string
  files: { path: string; data: Uint8Array | string }[]
  message: string
  expectHead?: string | null
  onProgress?: (done: number, total: number) => void
}): Promise<SaveResult> {
  const { token, repo, branch, message } = opts
  const dir = opts.dir.replace(/^\/+|\/+$/g, '')
  const prefix = dir ? `${dir}/` : ''
  let head = await branchHead(token, repo, branch)
  if (head && opts.expectHead && head !== opts.expectHead) throw new GitHubConflict(head)
  if (!head) {
    // An empty repository has no branch to build on: start it with one small file.
    const repoInfo = await gh<GitHubRepo>(token, `/repos/${repo}`)
    const isDefault = repoInfo.default_branch === branch
    const base = isDefault ? null : await branchHead(token, repo, repoInfo.default_branch)
    if (base) {
      await gh(token, `/repos/${repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: base }) })
    } else {
      await gh(token, `/repos/${repo}/contents/.gitattributes`, {
        method: 'PUT',
        body: JSON.stringify({ message: 'Start the repository', content: toBase64(enc.encode('*.inp text eol=crlf\n')), branch }),
      })
    }
    head = await branchHead(token, repo, branch)
    if (!head) throw new GitHubError(`Couldn’t start branch ${branch}`, 500)
  }
  const { tree: baseTree, entries } = await treeOf(token, repo, head)
  const existing = new Map(entries.filter((e) => e.type === 'blob' && e.path.startsWith(prefix)).map((e) => [e.path, e.sha]))
  const tree: { path: string; mode: string; type: 'blob'; sha: string | null }[] = []
  const keep = new Set<string>()
  const todo: { path: string; data: Uint8Array }[] = []
  for (const f of opts.files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data
    // A README someone wrote by hand stays theirs; only ours is rewritten.
    if (/(^|\/)README\.md$/i.test(f.path) && existing.has(prefix + f.path)) {
      const cur = await gh<{ content: string }>(token, `/repos/${repo}/git/blobs/${existing.get(prefix + f.path)}`)
      if (!new TextDecoder().decode(fromBase64(cur.content)).includes(README_MARK)) {
        keep.add(prefix + f.path)
        continue
      }
    }
    if (data.length > MAX_FILE_BYTES) throw new GitHubError(`${f.path} is ${Math.round(data.length / 1048576)} MB, more than GitHub takes in one file (100 MB).`, 413)
    const path = prefix + f.path
    keep.add(path)
    if (existing.get(path) === (await blobSha(data))) continue
    todo.push({ path, data })
  }
  let done = 0
  opts.onProgress?.(0, todo.length)
  for (const f of todo) {
    const b = await gh<{ sha: string }>(token, `/repos/${repo}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: toBase64(f.data), encoding: 'base64' }) })
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: b.sha })
    opts.onProgress?.(++done, todo.length)
  }
  // Only files the app writes are removed when the project no longer has them; anything
  // else in the folder (notes, documents, a hand-written README) is left alone.
  const removed = [...existing.keys()].filter((p) => !keep.has(p) && managed(p.slice(prefix.length)))
  for (const p of removed) tree.push({ path: p, mode: '100644', type: 'blob', sha: null })
  const url = (sha: string) => `https://github.com/${repo}/commit/${sha}`
  if (!tree.length) return { commit: head, url: url(head), branch, changed: 0, removed: 0 }
  const t = await gh<{ sha: string }>(token, `/repos/${repo}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree }) })
  const c = await gh<{ sha: string }>(token, `/repos/${repo}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: t.sha, parents: [head] }) })
  try {
    await gh(token, `/repos/${repo}/git/refs/heads/${enc_(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) })
  } catch (e) {
    // Not a fast-forward: someone saved in between.
    if (e instanceof GitHubError && e.status === 422) throw new GitHubConflict((await branchHead(token, repo, branch)) ?? head)
    throw e
  }
  return { commit: c.sha, url: url(c.sha), branch, changed: todo.length, removed: removed.length }
}

/** A new branch at the given commit (to save there instead when the branch moved). */
export async function createBranch(token: string, repo: string, name: string, from: string): Promise<void> {
  await gh(token, `/repos/${repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${name}`, sha: from }) })
}

// ------------------------------------------------------------ opening

export type GitHubProject = { dir: string; name: string; model?: string }

/** Project folders on a branch: folders holding a Saturday-SWMM settings file or manifest. */
export async function listProjects(token: string, repo: string, branch: string): Promise<{ head: string | null; projects: GitHubProject[] }> {
  const head = await branchHead(token, repo, branch)
  if (!head) return { head: null, projects: [] }
  const { entries } = await treeOf(token, repo, head)
  const dirs = new Map<string, GitHubProject>()
  for (const e of entries) {
    const m = /^(?:(.*)\/)?(\.saturday-swmm\.json|saturday-swmm-project\.json)$/.exec(e.path)
    if (!m || e.type !== 'blob') continue
    const dir = m[1] ?? ''
    if (dir.split('/').some((p) => p === 'snapshots' || p === 'scenarios')) continue
    const model = entries.find((x) => x.type === 'blob' && x.path.startsWith(dir ? `${dir}/` : '') && !x.path.slice(dir ? dir.length + 1 : 0).includes('/') && /\.inp$/i.test(x.path))
    dirs.set(dir, { dir, name: dir.split('/').pop() || repo.split('/')[1]!, model: model?.path.split('/').pop() })
  }
  return { head, projects: [...dirs.values()].sort((a, b) => a.dir.localeCompare(b.dir)) }
}

/** Every file of a project folder at the branch's head, by path inside the folder. */
export async function loadFolder(opts: { token: string; repo: string; branch: string; dir: string; onProgress?: (done: number, total: number) => void }): Promise<{ head: string; files: { name: string; data: Uint8Array }[] }> {
  const { token, repo, branch } = opts
  const head = await branchHead(token, repo, branch)
  if (!head) throw new GitHubError(`Branch ${branch} not found in ${repo}`, 404)
  const prefix = opts.dir ? `${opts.dir.replace(/\/+$/, '')}/` : ''
  const blobs = (await treeOf(token, repo, head)).entries.filter((e) => e.type === 'blob' && e.path.startsWith(prefix))
  const files: { name: string; data: Uint8Array }[] = []
  opts.onProgress?.(0, blobs.length)
  for (const b of blobs) {
    const r = await gh<{ content: string; encoding: string }>(token, `/repos/${repo}/git/blobs/${b.sha}`)
    files.push({ name: b.path.slice(prefix.length), data: r.encoding === 'base64' ? fromBase64(r.content) : enc.encode(r.content) })
    opts.onProgress?.(files.length, blobs.length)
  }
  return { head, files }
}

// ------------------------------------------------------------ what goes to GitHub

/** What a GitHub save leaves out: restore points (Git keeps the history), results, rasters. */
export function forGitHub(path: string): boolean {
  const p = path.toLowerCase()
  if (p.startsWith('snapshots/') || p.startsWith('runs/') || p.split('/').some((d) => d === '.storms' || d === 'storm-runs')) return false
  if (p.startsWith('gis/source/')) return false
  return !/\.(out|rpt|ss2d|ss2d\.gz|2d\.h5|tif|tiff|lidnodes\.json)$/.test(p)
}

/** Files a project folder is made of, which a save may remove when the project drops them. */
export function managed(path: string): boolean {
  if (/^(scenarios|storms|gis|site-data)\//i.test(path)) return true
  if (path.includes('/')) return false
  return /\.(inp|dat|txt|rain|prn|tsf|csv)$/i.test(path) || /^(\.saturday-swmm\.json|saturday-swmm-project\.json|view\.json|graphs\.json|profiles\.json|scenarios\.json|notes\.md|README\.md)$/i.test(path)
}

export const README_MARK = '<!-- Saturday-SWMM: this file is rewritten on each save -->'

/** A short README for the project folder, so the repository reads well on github.com. */
export function projectReadme(o: { name: string; model: string; title?: string; counts?: { nodes: number; links: number; subcatchments: number }; scenarios?: string[]; storms?: string[] }): string {
  const lines = [README_MARK, `# ${o.name}`, '']
  if (o.title) lines.push(o.title, '')
  lines.push(`SWMM model \`${o.model}\`, saved from [Saturday-SWMM](https://saturday-swmm.com).`, '')
  if (o.counts) lines.push(`- ${o.counts.nodes.toLocaleString()} nodes, ${o.counts.links.toLocaleString()} links, ${o.counts.subcatchments.toLocaleString()} subcatchments`)
  if (o.scenarios?.length) lines.push(`- Scenarios: ${o.scenarios.join(', ')}`)
  if (o.storms?.length) lines.push(`- Storms: ${o.storms.join(', ')}`)
  lines.push('', 'Open it at [saturday-swmm.com/app](https://saturday-swmm.com/app) → Open from GitHub, or in the desktop app. Results aren’t kept here: run the model to make them.', '')
  return lines.join('\n')
}
