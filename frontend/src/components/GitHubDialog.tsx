/**
 * Save to GitHub and Open from GitHub, with a fine-grained personal access token the user
 * makes once (the how-to is in the dialog). Works the same online and in the desktop app.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, FolderOpen, GitBranch, KeyRound, Loader2, LogOut, Upload } from 'lucide-react'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { useViewerOpen } from '../hooks/useViewerOpen'
import {
  createBranch,
  createRepo,
  getLink,
  getToken,
  GitHubConflict,
  listProjects,
  listRepos,
  loadFolder,
  saveFolder,
  setLink,
  setToken,
  whoAmI,
  type GitHubLink,
  type SaveResult,
} from '../lib/github'
import { folderZip, getGitHubDialog, openGitHubDialog, projectForGitHub, projectKey, subscribeGitHubDialog } from '../lib/githubProject'
import { applyDesktopView } from '../lib/desktopProjectView'
import { IS_VIEWER } from '../lib/mode'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { rememberProject } from '../lib/recentProjects'
import { getProject } from '../viewer/store'
import { Button, Dialog, DialogContent, useToast } from './ui'

const NEW_TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new'
const NEW_REPO = '__new__'
const field = 'field mt-1 w-full'
const label = 'block text-[12px] font-medium text-fg-soft'

export function GitHubDialog({ onOpen }: { onOpen: (path: string | null) => void }) {
  const mode = useSyncExternalStore(subscribeGitHubDialog, getGitHubDialog)
  const [token, setTok] = useState<string | null>(() => getToken())
  useEffect(() => {
    if (mode) setTok(getToken())
  }, [mode])
  const user = useQuery({ queryKey: ['github-user', token], queryFn: () => whoAmI(token!), enabled: Boolean(token && mode), retry: false, staleTime: 5 * 60_000 })
  const close = () => openGitHubDialog(null)
  const forget = () => {
    setToken(null)
    setTok(null)
  }
  return (
    <Dialog open={mode != null} onOpenChange={(o) => !o && close()}>
      <DialogContent
        className="w-[min(560px,calc(100vw-2rem))] max-h-[calc(100vh-4rem)] overflow-auto"
        title={mode === 'open' ? 'Open a project from GitHub' : 'Save to GitHub'}
        description={
          mode === 'open'
            ? 'Projects saved to GitHub from Saturday-SWMM, online or on the desktop.'
            : 'Keep the project in a GitHub repository: each save is one commit, so you get its history and can share it.'
        }
      >
        {!token || user.isError ? (
          <TokenSetup
            error={user.isError ? (user.error as Error).message : null}
            onToken={(t) => {
              setToken(t)
              setTok(t)
            }}
          />
        ) : !user.data ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking the token…
          </p>
        ) : (
          <>
            <div className="mb-3 flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-[12.5px] text-fg-soft">
              <img src={user.data.avatar_url} alt="" className="h-5 w-5 rounded-full" />
              Connected as <span className="font-medium text-fg">{user.data.login}</span>
              <button type="button" onClick={forget} className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg" title="Remove the token from this browser">
                <LogOut className="h-3.5 w-3.5" /> Forget token
              </button>
            </div>
            {mode === 'open' ? <OpenPane token={token} onOpen={onOpen} onDone={close} /> : <SavePane token={token} login={user.data.login} onDone={close} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ------------------------------------------------------------ token how-to

function TokenSetup({ onToken, error }: { onToken: (t: string) => void; error: string | null }) {
  const [value, setValue] = useState('')
  const [checking, setChecking] = useState(false)
  const [err, setErr] = useState<string | null>(error)
  const connect = async () => {
    const t = value.trim()
    if (!t) return
    setChecking(true)
    setErr(null)
    try {
      await whoAmI(t)
      onToken(t)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setChecking(false)
    }
  }
  return (
    <div className="text-[13px] text-fg-soft">
      <div className="mb-3 rounded-lg border border-border bg-fg/[0.02] p-3">
        <p className="m-0 mb-2 flex items-center gap-1.5 font-medium text-fg">
          <KeyRound className="h-4 w-4 text-muted" /> Connect GitHub with a token (once, about 2 minutes)
        </p>
        <ol className="m-0 list-decimal space-y-1.5 pl-5 leading-snug">
          <li>
            Open{' '}
            <a href={NEW_TOKEN_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent-soft hover:underline">
              GitHub → New fine-grained token <ExternalLink className="h-3 w-3" />
            </a>{' '}
            (Settings → Developer settings → Personal access tokens → Fine-grained tokens). Sign in if asked.
          </li>
          <li>
            <b>Token name:</b> <code>Saturday-SWMM</code>. <b>Expiration:</b> 90 days, or longer if you like. You’ll make a new one when it runs out.
          </li>
          <li>
            <b>Repository access:</b> <i>Only select repositories</i>, then pick the repositories you’ll keep projects in. If you don’t have one yet, make it first at{' '}
            <a href="https://github.com/new" target="_blank" rel="noreferrer" className="text-accent-soft hover:underline">
              github.com/new
            </a>{' '}
            (Private is fine), or choose <i>All repositories</i>.
          </li>
          <li>
            <b>Permissions → Repository permissions → Contents:</b> <i>Read and write</i>. (Metadata: Read-only is added by itself.) To let Saturday-SWMM create new repositories for you, also set <b>Administration</b> to <i>Read and write</i>. That’s optional.
          </li>
          <li>
            Click <b>Generate token</b>, copy it (it starts with <code>github_pat_</code>) and paste it below.
          </li>
        </ol>
        <p className="m-0 mt-2 text-[11.5px] leading-snug text-muted">
          The token is kept in this {IS_VIEWER ? 'browser' : 'app'} only. It goes to GitHub and nowhere else, and it’s never put in a project or a link. Anyone who uses this computer’s{IS_VIEWER ? ' browser profile' : ' account'} could use it, so use Forget token on a shared computer. You can delete it on GitHub at any time.
        </p>
      </div>
      <label className={label}>
        Token
        <input
          className={field}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="github_pat_…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void connect()}
        />
      </label>
      {err && <p className="m-0 mt-2 text-[12px] text-danger">{err}</p>}
      <div className="mt-3 flex justify-end">
        <Button variant="primary" disabled={!value.trim() || checking} onClick={() => void connect()}>
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Connect
        </Button>
      </div>
    </div>
  )
}

// ------------------------------------------------------------ repository picker

function useRepos(token: string) {
  return useQuery({ queryKey: ['github-repos', token], queryFn: () => listRepos(token), retry: false, staleTime: 60_000 })
}

function RepoPicker({ token, repo, setRepo, allowNew, newName, setNewName }: { token: string; repo: string; setRepo: (r: string, branch?: string) => void; allowNew?: boolean; newName?: string; setNewName?: (n: string) => void }) {
  const repos = useRepos(token)
  return (
    <>
      <label className={label}>
        Repository
        <select className={field} value={repo} onChange={(e) => setRepo(e.target.value, repos.data?.find((r) => r.full_name === e.target.value)?.default_branch)}>
          {!repo && <option value="">{repos.isLoading ? 'Loading your repositories…' : 'Choose a repository'}</option>}
          {repo && repo !== NEW_REPO && !repos.data?.some((r) => r.full_name === repo) && <option value={repo}>{repo}</option>}
          {repos.data?.map((r) => (
            <option key={r.full_name} value={r.full_name}>
              {r.full_name}
              {r.private ? ' (private)' : ''}
            </option>
          ))}
          {allowNew && <option value={NEW_REPO}>New private repository…</option>}
        </select>
      </label>
      {repos.isError && <p className="m-0 mt-1 text-[12px] text-danger">{(repos.error as Error).message}</p>}
      {repos.data && !repos.data.length && (
        <p className="m-0 mt-1 text-[12px] text-muted">The token can’t see any repositories. Edit it on GitHub and add one under Repository access.</p>
      )}
      {repo === NEW_REPO && setNewName && (
        <label className={`${label} mt-2`}>
          New repository name
          <input className={field} value={newName} onChange={(e) => setNewName(e.target.value.replace(/[^A-Za-z0-9_.-]+/g, '-'))} />
        </label>
      )}
    </>
  )
}

// ------------------------------------------------------------ saving

function SavePane({ token, login, onDone }: { token: string; login: string; onDone: () => void }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const prep = useQuery({ queryKey: ['github-prepare'], queryFn: async () => ({ key: await projectKey(), project: await projectForGitHub() }), retry: false, gcTime: 0 })
  const key = prep.data?.key ?? null
  const proj = prep.data?.project ?? null
  const link = useMemo(() => (key ? getLink(key) : null), [key])
  const [repo, setRepo] = useState('')
  const [newName, setNewName] = useState('swmm-projects')
  const [branch, setBranch] = useState('main')
  const [dir, setDir] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [conflict, setConflict] = useState<{ head: string } | null>(null)
  const [done, setDone] = useState<SaveResult | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!proj) return
    setRepo(link?.repo ?? '')
    setBranch(link?.branch ?? 'main')
    setDir(link?.dir ?? proj.name.replace(/[^A-Za-z0-9_. -]+/g, '-'))
    setMessage(link ? `Update ${proj.name}` : `Save ${proj.name} from Saturday-SWMM`)
  }, [proj, link])

  const remember = (l: GitHubLink) => {
    if (key) setLink(key, l)
  }

  const run = async (how: 'normal' | 'overwrite' | 'branch') => {
    if (!proj || !key) return
    setErr(null)
    setConflict(null)
    try {
      let target = repo
      if (repo === NEW_REPO) {
        setBusy('Creating the repository…')
        const r = await createRepo(token, newName || 'swmm-projects')
        target = r.full_name
        setRepo(target)
        setBranch(r.default_branch)
        void qc.invalidateQueries({ queryKey: ['github-repos', token] })
      }
      if (!target) return setErr('Choose a repository.')
      let toBranch = branch.trim() || 'main'
      const sameTarget = link && link.repo === target && link.branch === toBranch && link.dir === dir
      let expectHead = how === 'normal' && sameTarget ? link?.head : null
      if (how === 'branch') {
        const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
        const nb = `${login}-${stamp}`
        setBusy(`Making branch ${nb}…`)
        await createBranch(token, target, nb, pendingHead!)
        toBranch = nb
        expectHead = null
      }
      setBusy('Saving…')
      const r = await saveFolder({
        token,
        repo: target,
        branch: toBranch,
        dir: dir.trim(),
        files: proj.files,
        message: message.trim() || `Update ${proj.name}`,
        expectHead,
        onProgress: (n, total) => setBusy(total ? `Uploading changed files: ${n} of ${total}…` : 'Saving…'),
      })
      remember({ repo: target, branch: toBranch, dir: dir.trim(), head: r.commit, saved: new Date().toISOString(), url: r.url })
      setDone(r)
      toast({
        title: r.changed || r.removed ? `Saved to GitHub: ${target}` : 'Already up to date on GitHub',
        description: r.changed || r.removed ? `${r.changed} file${r.changed === 1 ? '' : 's'} changed${r.removed ? `, ${r.removed} removed` : ''} on ${toBranch}.` : `Nothing changed since the last save to ${toBranch}.`,
        tone: 'success',
        key: 'github',
      })
    } catch (e) {
      if (e instanceof GitHubConflict) {
        pendingHead = e.head
        setConflict({ head: e.head })
      } else setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  if (prep.isLoading) return <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Gathering the project…</p>
  if (prep.isError || !proj) return <p className="text-sm text-danger">{prep.isError ? (prep.error as Error).message : 'Open a model first.'}</p>

  if (done) {
    return (
      <div className="text-[13px] text-fg-soft">
        <p className="m-0 mb-3">
          {done.changed || done.removed ? (
            <>
              Saved {done.changed} changed file{done.changed === 1 ? '' : 's'}
              {done.removed ? ` and removed ${done.removed}` : ''} to <b>{repo}</b> on <b>{done.branch}</b>.
            </>
          ) : (
            <>
              Nothing had changed since the last save to <b>{repo}</b>.
            </>
          )}
        </p>
        {done.branch !== branch && (
          <p className="m-0 mb-3 text-[12.5px]">
            It went to a new branch, so nothing of theirs was overwritten.{' '}
            <a className="text-accent-soft hover:underline" href={`https://github.com/${repo}/compare/${encodeURIComponent(branch)}...${encodeURIComponent(done.branch)}?expand=1`} target="_blank" rel="noreferrer">
              Open a pull request
            </a>{' '}
            to merge it.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <a href={done.url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-[13px] text-fg-soft hover:bg-fg/[0.05]">
            <ExternalLink className="h-3.5 w-3.5" /> See it on GitHub
          </a>
          <Button variant="primary" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    )
  }

  const size = proj.files.reduce((n, f) => n + (typeof f.data === 'string' ? f.data.length : f.data.length), 0)
  return (
    <div className="space-y-2.5 text-[13px]">
      <RepoPicker token={token} repo={repo} setRepo={(r, b) => (setRepo(r), b && setBranch(b))} allowNew newName={newName} setNewName={setNewName} />
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          Branch
          <input className={field} value={branch} onChange={(e) => setBranch(e.target.value)} />
        </label>
        <label className={label}>
          Folder in the repository
          <input className={field} value={dir} onChange={(e) => setDir(e.target.value)} placeholder="(top of the repository)" />
        </label>
      </div>
      <label className={label}>
        What changed
        <input className={field} value={message} onChange={(e) => setMessage(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !busy && void run('normal')} />
      </label>
      <p className="m-0 text-[11.5px] leading-snug text-muted">
        Saves {proj.files.length} files ({Math.max(1, Math.round(size / 1024)).toLocaleString()} KB): the model, scenarios, storms, rain files, saved graphs and profiles, background layers, site data tables, the map view and a README. Results, restore points (GitHub keeps every save instead) and elevation rasters stay out. Only files that changed are sent.
        {link?.saved && (
          <>
            {' '}
            Last saved here {new Date(link.saved).toLocaleString()}.
          </>
        )}
      </p>
      {conflict && (
        <div className="rounded-md border border-warning/50 bg-warning/10 p-2.5 text-[12.5px] text-fg-soft">
          <p className="m-0 mb-2">
            <b>Someone else saved to {branch} since your last save.</b> Nothing was written. Save yours to a new branch and merge on GitHub (keeps both), or save over the folder (their version stays in the history).
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy != null} onClick={() => void run('branch')}>
              <GitBranch className="h-4 w-4" /> Save to a new branch
            </Button>
            <Button variant="outline" disabled={busy != null} onClick={() => void run('overwrite')}>
              Save over it
            </Button>
          </div>
        </div>
      )}
      {err && <p className="m-0 text-[12px] text-danger">{err}</p>}
      <div className="flex items-center justify-end gap-2 pt-1">
        {busy && (
          <span className="mr-auto flex items-center gap-1.5 text-[12px] text-muted">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
          </span>
        )}
        <Button variant="primary" disabled={busy != null || !repo || conflict != null} onClick={() => void run('normal')}>
          <Upload className="h-4 w-4" /> Save to GitHub
        </Button>
      </div>
    </div>
  )
}

/** The branch head that refused a save, for "Save to a new branch". */
let pendingHead: string | null = null

// ------------------------------------------------------------ opening

function OpenPane({ token, onOpen, onDone }: { token: string; onOpen: (path: string | null) => void; onDone: () => void }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const openFiles = useViewerOpen(onOpen)
  const [repo, setRepo] = useState('')
  const [branch, setBranch] = useState('main')
  const [busy, setBusy] = useState<string | null>(null)
  const list = useQuery({ queryKey: ['github-projects', token, repo, branch], queryFn: () => listProjects(token, repo, branch), enabled: Boolean(repo && branch), retry: false })

  const open = async (dir: string, name: string) => {
    setBusy(`Opening ${name}…`)
    try {
      const { head, files } = await loadFolder({ token, repo, branch, dir, onProgress: (n, t) => setBusy(`Downloading ${n} of ${t} files…`) })
      const zip = folderZip(name, files)
      const link: GitHubLink = { repo, branch, dir, head, saved: undefined }
      if (IS_VIEWER) {
        const ok = await openFiles([zip], undefined, () => {})
        if (!ok) return
        const p = getProject()
        if (p) setLink(p.inpName, link)
      } else {
        const info = await api.importProject(zip, name)
        setLink(info.path, link)
        onOpen(info.path)
        rememberProject(info.path, info.inp_name)
        invalidateProjectQueries(qc)
        await applyDesktopView()
        toast({ title: `Opened ${name} from GitHub`, description: `A copy is in ${info.path}. Save to GitHub sends your changes back.`, tone: 'success' })
        navigate('/map')
      }
      onDone()
    } catch (e) {
      toast({ title: 'Couldn’t open the project', description: (e as Error).message, tone: 'danger' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-2.5 text-[13px]">
      <RepoPicker token={token} repo={repo} setRepo={(r, b) => (setRepo(r), b && setBranch(b))} />
      <label className={label}>
        Branch
        <input className={field} value={branch} onChange={(e) => setBranch(e.target.value)} />
      </label>
      {repo && (
        <div className="rounded-md border border-border">
          {list.isLoading ? (
            <p className="m-0 flex items-center gap-2 p-3 text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Looking for projects…
            </p>
          ) : list.isError ? (
            <p className="m-0 p-3 text-danger">{(list.error as Error).message}</p>
          ) : !list.data?.projects.length ? (
            <p className="m-0 p-3 text-muted">No Saturday-SWMM projects on this branch yet. Save one here with Save to GitHub.</p>
          ) : (
            <ul className="m-0 list-none divide-y divide-border p-0">
              {list.data.projects.map((p) => (
                <li key={p.dir} className="flex items-center gap-2 px-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-fg">{p.name}</span>
                    <span className="block truncate text-[11.5px] text-muted">
                      {p.dir || '(top of the repository)'}
                      {p.model ? ` · ${p.model}` : ''}
                    </span>
                  </span>
                  <Button variant="outline" disabled={busy != null} onClick={() => void open(p.dir, p.name)}>
                    <FolderOpen className="h-4 w-4" /> Open
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {busy && (
        <p className="m-0 flex items-center gap-1.5 text-[12px] text-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {busy}
        </p>
      )}
      {!IS_VIEWER && <p className="m-0 text-[11.5px] text-muted">The project is copied into Documents/Saturday-SWMM on this computer and opened from there.</p>}
    </div>
  )
}
