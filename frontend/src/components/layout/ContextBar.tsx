/**
 * What you're looking at, and where to change it: one button in the top bar
 * ("drexel · With LID · 100-yr storm") that opens one menu with the project,
 * scenario, storm (online: results) and comparison, top to bottom.
 *
 * A scenario is a version of the model (what you build); a storm is the
 * rainfall it's run under. Every scenario × storm pair has its own results:
 * the Runs page shows them all as a grid.
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight, Check, ChevronDown, CloudRain, FolderOpen, LayoutDashboard, LayoutGrid, Pencil, Plus, Settings2, X, Sparkles } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type ProjectInfo } from '../../api/client'
import { useCompare } from '../../lib/compare'
import { openNewModel } from '../../lib/newModel'
import { cn } from '../../lib/cn'
import { IS_VIEWER } from '../../lib/mode'
import { invalidateProjectQueries } from '../../lib/projectQueries'
import { readRecentProjects } from '../../lib/recentProjects'
import { ScenarioBadges, ScenarioManager, scenarioPath, scenarioTree } from '../ScenarioManager'
import { Button, Dialog, DialogContent, useToast } from '../ui'

// ------------------------------------------------------------------ parts

/**
 * How tight the header is (set by the app shell, which measures it): from 2 the storm
 * name hides on narrower screens, from 3 the names are capped, at 4 they shorten to fit.
 */
export const HeaderFit = createContext(0)

function Heading({ children }: { children: ReactNode }) {
  return <DM.Label className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-muted">{children}</DM.Label>
}

function Item({ children, onSelect, checked, hint, icon, inset }: { children: ReactNode; onSelect: () => void; checked?: boolean; hint?: ReactNode; icon?: ReactNode; inset?: number }) {
  return (
    <DM.Item
      onSelect={onSelect}
      className="flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 outline-none data-[highlighted]:bg-fg/[0.06]"
      style={inset ? { paddingLeft: 8 + inset * 14 } : undefined}
    >
      <span className="grid w-4 shrink-0 place-items-center text-muted">{checked ? <Check className="h-3.5 w-3.5 text-accent-soft" /> : icon}</span>
      <span className={cn('min-w-0 flex-1 truncate', checked ? 'font-medium text-fg' : 'text-fg-soft')}>{children}</span>
      {hint ? <span className="shrink-0 text-[11px] text-muted">{hint}</span> : null}
    </DM.Item>
  )
}

const Sep = () => <DM.Separator className="my-1 h-px bg-border" />


/** Small dot: has results (filled) or not (ring). */
function ResultDot({ has, stale }: { has: boolean; stale?: boolean }) {
  return (
    <span
      className={cn('inline-block h-2 w-2 rounded-full border', has ? (stale ? 'border-warning bg-warning' : 'border-success bg-success') : 'border-muted/70')}
      title={has ? (stale ? 'Results are older than the model' : 'Has results') : 'Not run yet'}
    />
  )
}

// ---------------------------------------------------------------- project

/** The project list: recent, new, open, examples. Shown in the "Switch project" submenu. */
function ProjectItems({ project }: { project: ProjectInfo }) {
  const navigate = useNavigate()
  const examples = useQuery({ queryKey: ['examples'], queryFn: api.examples, staleTime: Infinity, enabled: !IS_VIEWER })
  const recent = useMemo(() => (IS_VIEWER ? [] : readRecentProjects().slice(0, 6)), [project.path])
  const open = (path: string) => navigate(path === project.path ? '/overview' : `/?open=${encodeURIComponent(path)}`)
  return IS_VIEWER ? (
    <>
      <Item icon={<Plus className="h-3.5 w-3.5" />} onSelect={openNewModel}>
        New model…
      </Item>
      <Item icon={<Sparkles className="h-3.5 w-3.5" />} onSelect={() => navigate('/ai-request')}>
        Have your AI build one…
      </Item>
      <Item icon={<FolderOpen className="h-3.5 w-3.5" />} onSelect={() => navigate('/')}>
        Open files…
      </Item>
      <Sep />
      <Heading>Examples</Heading>
      {[
        ['lid', 'LID example'],
        ['drexel', 'Drexel campus (with and without LID)'],
        ['phl', 'Northeast Philadelphia sewers'],
        ['ext', 'Downtown Exton stormwater'],
        ['ext2d', 'Downtown Exton 2D flood'],
        ['exr', 'Exton streets and creeks (2D)'],
        ['vc', 'Valley Creek 1D-2D flood'],
        ['vcs', 'Valley Creek tanker spill (2D tracer)'],
        ['nfk', 'Norfolk coastal flooding'],
        ['grt', 'Graettinger, Iowa 1D-2D flood'],
        ['phr', 'Philadelphia’s two rivers (2D)'],
        ['phc', 'All of Philadelphia (1D-2D)'],
        ['tpa', 'Piney Point release in Tampa Bay (2D)'],
        ['gw', 'Valley Creek groundwater'],
        ['1d', 'Bellinge'],
        ['2d', 'Bellinge 2D flood'],
        ['nlr', 'Northern Liberties blue/green roofs (2D)'],
        ['bgr', 'Blue-green roofs vs green roofs (2D)'],
        ['tour', 'Tools tour'],
        ['slid', 'Bioretention cell on a storage node'],
        ['gr', 'Green roof: Richards 1D vs layered'],
      ].map(([k, label]) => (
        <Item key={k} onSelect={() => navigate(`/?example=${k}`)}>
          {label}
        </Item>
      ))}
    </>
  ) : (
    <>
      {recent.length ? <Heading>Recent</Heading> : null}
      {recent.map((r) => (
        <Item key={r.path} checked={r.path === project.path} onSelect={() => open(r.path)} hint={r.path === project.path ? 'open' : undefined}>
          <span title={r.path}>{r.path.split(/[/\\]/).pop() || r.name}</span>
        </Item>
      ))}
      {recent.length ? <Sep /> : null}
      <Item icon={<Plus className="h-3.5 w-3.5" />} onSelect={openNewModel}>
        New model…
      </Item>
      <Item icon={<FolderOpen className="h-3.5 w-3.5" />} onSelect={() => navigate('/')}>
        Open a project…
      </Item>
      {examples.data?.length ? (
        <>
          <Sep />
          <Heading>Examples</Heading>
          {examples.data.map((e) => (
            <Item key={e.path} checked={e.path === project.path} onSelect={() => open(e.path)}>
              {e.name}
            </Item>
          ))}
        </>
      ) : null}
    </>
  )
}

// --------------------------------------------------------------- scenario

function NameDialog({ open, title, description, value, busy, onCancel, onSubmit, action }: { open: boolean; title: string; description: string; value: string; busy: boolean; onCancel: () => void; onSubmit: (v: string) => void; action: string }) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onCancel()}>
      <DialogContent title={title} description={description}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) onSubmit(text.trim())
          }}
        >
          <input autoFocus className="field w-full" aria-label="Name" value={text} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setText(e.target.value)} />
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" size="sm" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button type="submit" size="sm" variant="primary" disabled={!text.trim() || busy}>
              {action}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** One result set in the menu: click to show it; right-click, double-click or the pencil to rename; × removes it. */
function ResultRow({ r, onShow, onRename, onRemove }: { r: { id: string; label: string; current: boolean }; onShow: () => void; onRename: (label: string) => void; onRemove: () => void }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(r.label)
  const commit = () => {
    setEditing(false)
    const v = value.trim()
    if (v && v !== r.label) onRename(v)
    else setValue(r.label)
  }
  if (editing)
    return (
      <div className="flex min-h-8 items-center gap-2 px-2 py-1">
        <span className="w-4 shrink-0" />
        <input
          autoFocus
          aria-label="Name for these results"
          className="field h-7 min-w-0 flex-1 text-[13px]"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            // Keep the menu's type-to-find and arrow keys out of the box.
            e.stopPropagation()
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') {
              setValue(r.label)
              setEditing(false)
            }
          }}
        />
      </div>
    )
  return (
    <DM.Item
      onSelect={(e) => {
        if (r.current) e.preventDefault()
        else onShow()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        setEditing(true)
      }}
      onDoubleClick={() => setEditing(true)}
      title="Right-click to rename"
      className="group flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 outline-none data-[highlighted]:bg-fg/[0.06]"
    >
      <span className="grid w-4 shrink-0 place-items-center text-muted">{r.current ? <Check className="h-3.5 w-3.5 text-accent-soft" /> : null}</span>
      <span className={cn('min-w-0 flex-1 truncate', r.current ? 'font-medium text-fg' : 'text-fg-soft')}>{r.label || 'Results'}</span>
      <button
        type="button"
        aria-label={`Rename ${r.label}`}
        className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted opacity-0 hover:bg-fg/[0.08] hover:text-fg group-hover:opacity-100 group-data-[highlighted]:opacity-100"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          setEditing(true)
        }}
      >
        <Pencil className="h-3 w-3" />
      </button>
      {!r.current && (
        <button
          type="button"
          aria-label={`Remove ${r.label} from this list`}
          title="Remove from this list"
          className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted opacity-0 hover:bg-danger/10 hover:text-danger group-hover:opacity-100 group-data-[highlighted]:opacity-100"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault()
            e.stopPropagation()
            onRemove()
          }}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </DM.Item>
  )
}

/** The dashed line other runs are drawn with on the map, Graphs and Profile. */
const Dashed = () => (
  <svg width="16" height="4" className="shrink-0 text-ic-scen" aria-hidden>
    <line x1="0" y1="2" x2="16" y2="2" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3" />
  </svg>
)

/** "No LID · Model rainfall" vs "With LID · Model rainfall": only what differs. */
function shortVs(label: string, other: string) {
  const a = label.split(' · ')
  const b = other.split(' · ')
  while (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1]) {
    a.pop()
    b.pop()
  }
  return a.join(' · ')
}

/**
 * What you're looking at, as one button ("drexel · With LID · 100-yr storm") that
 * opens one menu: project, scenario, storm (or results, online) and comparison,
 * top to bottom.
 */
function ContextMenu({ project }: { project: ProjectInfo }) {
  const fit = useContext(HeaderFit)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const cmp = useCompare()
  const scen = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, retry: false })
  const storms = useQuery({ queryKey: ['storms'], queryFn: api.listStorms, retry: false })
  const matrix = useQuery({ queryKey: ['run-matrix'], queryFn: api.runMatrix, retry: false })
  const [manage, setManage] = useState(false)
  const [naming, setNaming] = useState<string | null>(null)
  const sid = project.scenario_id ?? 'base'
  const stormId = project.storm_id ?? 'model'
  const cell = (sc: string, st: string) => matrix.data?.cells.find((c) => c.scenario === sc && c.storm === st)

  const activate = useMutation({
    mutationFn: (id: string) => api.setActiveScenario(id),
    onSuccess: (d) => {
      qc.setQueryData(['scenarios'], d)
      invalidateProjectQueries(qc)
    },
    onError: (e: Error) => toast({ title: 'Couldn’t switch scenario', description: e.message, tone: 'danger' }),
  })
  const create = useMutation({
    mutationFn: (name: string) => api.createScenario(name, sid),
    onSuccess: (d) => {
      qc.setQueryData(['scenarios'], d)
      setNaming(null)
      invalidateProjectQueries(qc)
      toast({ title: `Created “${d.scenarios.find((x) => x.id === d.active)?.name}” and switched to it`, description: 'Change the model here; its parent stays as it was.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t create the scenario', description: e.message, tone: 'danger' }),
  })
  const activateStorm = useMutation({
    mutationFn: (id: string) => api.setActiveStorm(id),
    onSuccess: () => invalidateProjectQueries(qc),
    onError: (e: Error) => toast({ title: 'Couldn’t switch storm', description: e.message, tone: 'danger' }),
  })

  const name = IS_VIEWER ? project.inp_name.replace(/\.inp$/i, '') : project.path.split(/[/\\]/).pop() || project.inp_name
  const scenName = (() => {
    const path = scenarioPath(scen.data?.scenarios ?? [], scen.data?.active ?? '')
    return path.length ? path[path.length - 1]!.name : project.scenario_name ?? 'Base'
  })()
  const parts = [scenName, project.storm_name ?? 'Model rainfall']
  const stormList = storms.data?.storms ?? []
  const ready = cmp.targets.filter((t) => t.has_results)
  const pick = (id: string | null) => {
    cmp.setTarget(id)
    if (id) window.dispatchEvent(new Event('saturday-swmm-compare-started'))
  }
  const store = () => import('../../viewer/store')
  // Online: results loaded from .rpt/.out files, kept apart from the scenario × storm runs.
  const viewerSets = [
    ...(cmp.current?.imported ? [{ id: cmp.current.id, label: cmp.current.label, current: true }] : []),
    ...cmp.targets.filter((t) => t.imported).map((t) => ({ id: t.id, label: t.label, current: false })),
  ]

  return (
    <>
      <span className="inline-flex h-8 min-w-0 shrink items-stretch overflow-hidden rounded-md border border-border-strong bg-panel shadow-[0_1px_2px_rgba(22,32,42,0.05)]">
      <DM.Root>
        <DM.Trigger
          title="Project, scenario, storm and comparison"
          className={cn(
            'group inline-flex h-full min-w-[7.5rem] items-center gap-1.5 rounded-[5px] px-2 text-[13px] outline-none transition-colors hover:bg-fg/[0.04] focus-visible:ring-2 focus-visible:ring-accent/50 data-[state=open]:bg-fg/[0.06]',
            'shrink',
          )}
        >
          <span className={cn('truncate font-semibold text-fg', fit >= 3 ? 'max-w-[8rem]' : 'max-w-[14rem]')}>{name}</span>
          {parts.map((p, i) => (
            <span key={i} className={cn('inline-flex min-w-0 items-center gap-1.5', i > 0 && fit >= 2 && 'max-xl:hidden')}>
              <span className="text-muted" aria-hidden>
                ·
              </span>
              <span className={cn('truncate', i === 0 ? 'text-fg' : 'text-fg-soft', fit >= 3 ? 'max-w-[7rem]' : 'max-w-[12rem]')}>{p}</span>
            </span>
          ))}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
        </DM.Trigger>
        <DM.Portal>
          <DM.Content
            align="start"
            sideOffset={6}
            aria-label="Project, scenario and storm"
            className="z-[70] max-h-[min(640px,calc(100vh-5rem))] w-80 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 text-[13px] shadow-[var(--shadow-panel)]"
          >
            <Heading>Project</Heading>
            <DM.Sub>
              <DM.SubTrigger className="flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 outline-none data-[highlighted]:bg-fg/[0.06] data-[state=open]:bg-fg/[0.06]">
                <span className="grid w-4 shrink-0 place-items-center text-muted">
                  <FolderOpen className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-fg">{name}</span>
                <span className="shrink-0 text-[11px] text-muted">Switch ›</span>
              </DM.SubTrigger>
              <DM.Portal>
                <DM.SubContent sideOffset={6} className="z-[71] max-h-[min(560px,calc(100vh-5rem))] w-72 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 text-[13px] shadow-[var(--shadow-panel)]">
                  <ProjectItems project={project} />
                </DM.SubContent>
              </DM.Portal>
            </DM.Sub>
            <Item icon={<LayoutDashboard className="h-3.5 w-3.5" />} onSelect={() => navigate('/overview')}>
              Project overview
            </Item>

            <>
                <Sep />
                <Heading>Scenario</Heading>
                {scenarioTree(scen.data?.scenarios ?? []).map(({ s: sc, depth }) => {
                  const c = cell(sc.id, stormId)
                  return (
                    <Item key={sc.id} checked={sc.id === scen.data?.active} inset={depth} onSelect={() => sc.id !== scen.data?.active && activate.mutate(sc.id)} hint={<ResultDot has={Boolean(c?.has_results)} stale={c?.stale} />}>
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{sc.name}</span>
                        <ScenarioBadges s={sc} dot={false} />
                      </span>
                    </Item>
                  )
                })}
                {!scen.data && <p className="m-0 px-2 py-1.5 text-[12.5px] text-muted">{scen.isError ? 'Couldn’t load the scenarios.' : 'Loading the scenarios…'}</p>}
                <Item icon={<Plus className="h-3.5 w-3.5" />} onSelect={() => setNaming(`${project.scenario_name ?? 'Base'} copy`)}>
                  New scenario from “{project.scenario_name ?? 'Base'}”…
                </Item>

                <Sep />
                <Heading>Storm</Heading>
                {stormList.map((st) => {
                  const c = cell(sid, st.id)
                  return (
                    <Item
                      key={st.id}
                      checked={st.id === stormId}
                      onSelect={() => st.id !== project.storm_id && activateStorm.mutate(st.id)}
                      hint={
                        <span className="inline-flex items-center gap-2">
                          {st.total != null ? `${st.total.toFixed(2)} ${st.units === 'MM' ? 'mm' : 'in'}` : null}
                          <ResultDot has={Boolean(c?.has_results)} stale={c?.stale} />
                        </span>
                      }
                    >
                      {st.name}
                    </Item>
                  )
                })}
                <Item icon={<CloudRain className="h-3.5 w-3.5" />} onSelect={() => navigate('/storm?tab=design')}>
                  New design storm or rain record…
                </Item>
            </>

            {IS_VIEWER && (
              <>
                <Sep />
                <Heading>Imported results</Heading>
                {viewerSets.map((r) => (
                  <ResultRow
                    key={r.id}
                    r={r}
                    onShow={async () => {
                      await (await store()).makeCurrent(r.id)
                      await qc.invalidateQueries()
                    }}
                    onRename={async (label) => {
                      await (await store()).updateResult(r.id, { label })
                      await qc.invalidateQueries()
                    }}
                    onRemove={async () => {
                      await (await store()).removeResult(r.id)
                      await qc.invalidateQueries()
                    }}
                  />
                ))}
                <Item icon={<Plus className="h-3.5 w-3.5" />} onSelect={() => navigate('/')}>
                  Add results (.rpt, .out)…
                </Item>
              </>
            )}

            {cmp.current && ready.length > 0 && (
              <>
                <Sep />
                <Heading>Compare with</Heading>
                <Item checked={!cmp.target} onSelect={() => pick(null)}>
                  None
                </Item>
                {cmp.targets.slice(0, 14).map((tg) => (
                  <Item key={tg.id} checked={tg.id === cmp.target?.id} onSelect={() => tg.has_results && pick(tg.id)} hint={tg.has_results ? (tg.id === cmp.target?.id ? <Dashed /> : tg.imported ? 'from a file' : undefined) : 'not run yet'}>
                    {tg.label}
                  </Item>
                ))}
                {cmp.target && (IS_VIEWER || cmp.target.kind === 'scenario') && (
                  <Item icon={<ArrowLeftRight className="h-3.5 w-3.5" />} onSelect={() => void cmp.swap()}>
                    Make {shortVs(cmp.target.label, cmp.current.label)} the current one
                  </Item>
                )}
              </>
            )}

            <Sep />
            {!IS_VIEWER && (
              <Item icon={<Settings2 className="h-3.5 w-3.5" />} onSelect={() => setManage(true)}>
                Manage scenarios…
              </Item>
            )}
            <Item icon={<LayoutGrid className="h-3.5 w-3.5" />} onSelect={() => navigate('/runs')}>
              All runs (scenario × storm)
            </Item>
          </DM.Content>
        </DM.Portal>
      </DM.Root>

      {cmp.target && cmp.current && (
        <span
          className="inline-flex min-w-0 max-w-[11rem] shrink items-center gap-1.5 border-l border-border pl-2 pr-1 text-[12.5px] text-fg"
          title={`Compared with ${cmp.target.label}: dashed on the map, in Graphs and in the Profile`}
        >
          <span className="text-[11.5px] text-muted">vs</span>
          <Dashed />
          <span className="truncate">{shortVs(cmp.target.label, cmp.current.label)}</span>
          <button type="button" aria-label="Stop comparing" title="Stop comparing" onClick={() => pick(null)} className="grid h-5 w-5 shrink-0 place-items-center rounded text-muted hover:bg-fg/[0.08] hover:text-fg">
            <X className="h-3 w-3" />
          </button>
        </span>
      )}
      </span>

      {manage ? <ScenarioManager open={manage} onOpenChange={setManage} /> : null}
      <NameDialog
        open={naming !== null}
        title="New scenario"
        description={`A copy of “${project.scenario_name ?? 'Base'}” to change. It keeps its own results under every storm.`}
        value={naming ?? ''}
        busy={create.isPending}
        onCancel={() => setNaming(null)}
        onSubmit={(v) => create.mutate(v)}
        action="Create"
      />
    </>
  )
}

// ------------------------------------------------------------------ bar

export function ContextBar({ project }: { project: ProjectInfo }) {
  return (
    <nav aria-label="What you're looking at" className="flex min-w-0 items-center gap-1.5">
      <ContextMenu project={project} />
    </nav>
  )
}
