/**
 * What you're looking at: the project (a menu to switch it) and the scenario
 * ("Green roofs vs Existing roofs"), whose button opens the Scenarios panel.
 *
 * A scenario is a version of the model (what you build); a storm is the
 * rainfall it's run under. Both are picked in the panel.
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, FolderOpen, GitBranch, LayoutDashboard, Pencil, Plus, X, Sparkles } from 'lucide-react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type ProjectInfo } from '../../api/client'
import { useCompare } from '../../lib/compare'
import { openNewModel } from '../../lib/newModel'
import { cn } from '../../lib/cn'
import { IS_VIEWER } from '../../lib/mode'
import { readRecentProjects } from '../../lib/recentProjects'
import { useRunBatch } from '../../lib/runBatch'
import { shortVs, toggleScenarios, useScenariosOpen } from '../../lib/scenariosPanel'

// ------------------------------------------------------------------ parts

/**
 * How tight the header is (set by the app shell, which measures it): from 3 the names
 * are capped, at 4 the project is an icon and the scenario names shorten to fit.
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
        ['bss', 'Bellinge streets and streams (2D)'],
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

// ---------------------------------------------------------------- results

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

/** The project's name, as a menu: switch it, its overview and (online) results loaded from files. */
function ProjectMenu({ project }: { project: ProjectInfo }) {
  const fit = useContext(HeaderFit)
  const qc = useQueryClient()
  const navigate = useNavigate()
  const cmp = useCompare()
  const name = IS_VIEWER ? project.inp_name.replace(/\.inp$/i, '') : project.path.split(/[/\\]/).pop() || project.inp_name
  const store = () => import('../../viewer/store')
  // Online: results loaded from .rpt/.out files, kept apart from the scenario × storm runs.
  const viewerSets = [
    ...(cmp.current?.imported ? [{ id: cmp.current.id, label: cmp.current.label, current: true }] : []),
    ...cmp.targets.filter((t) => t.imported).map((t) => ({ id: t.id, label: t.label, current: false })),
  ]
  return (
    <DM.Root>
      <DM.Trigger
        title={`Project: ${name}`}
        aria-label={`Project: ${name}`}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-[13px] outline-none transition-colors hover:bg-fg/[0.05] focus-visible:ring-2 focus-visible:ring-accent/50 data-[state=open]:bg-fg/[0.06]"
      >
        {fit >= 4 ? <FolderOpen className="h-4 w-4 text-muted" aria-hidden /> : <span className={cn('truncate font-semibold text-fg', fit >= 3 ? 'max-w-[6rem]' : 'max-w-[12rem]')}>{name}</span>}
        {fit < 4 && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="start" sideOffset={6} aria-label="Project" className="z-[70] max-h-[min(640px,calc(100vh-5rem))] w-72 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 text-[13px] shadow-[var(--shadow-panel)]">
          <Heading>{name}</Heading>
          <Item icon={<LayoutDashboard className="h-3.5 w-3.5" />} onSelect={() => navigate('/overview')}>
            Project overview
          </Item>
          <DM.Sub>
            <DM.SubTrigger className="flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 outline-none data-[highlighted]:bg-fg/[0.06] data-[state=open]:bg-fg/[0.06]">
              <span className="grid w-4 shrink-0 place-items-center text-muted">
                <FolderOpen className="h-3.5 w-3.5" />
              </span>
              <span className="min-w-0 flex-1 truncate text-fg-soft">Switch project</span>
              <span className="shrink-0 text-[11px] text-muted">›</span>
            </DM.SubTrigger>
            <DM.Portal>
              <DM.SubContent sideOffset={6} className="z-[71] max-h-[min(560px,calc(100vh-5rem))] w-72 overflow-y-auto rounded-xl border border-border bg-elevated p-1.5 text-[13px] shadow-[var(--shadow-panel)]">
                <ProjectItems project={project} />
              </DM.SubContent>
            </DM.Portal>
          </DM.Sub>
          {IS_VIEWER && (
            <>
              <Sep />
              <Heading>Results from files</Heading>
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
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

/** The open scenario, and what it's compared with: opens the Scenarios panel. */
function ScenarioButton({ project }: { project: ProjectInfo }) {
  const fit = useContext(HeaderFit)
  const cmp = useCompare()
  const open = useScenariosOpen()
  const scen = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, retry: false })
  // Followed from here too, so runs started in the panel finish properly after it's closed.
  useRunBatch()
  const name = scen.data?.scenarios.find((s) => s.id === scen.data.active)?.name ?? project.scenario_name ?? 'Base'
  const storm = project.storm_id && project.storm_id !== 'model' ? project.storm_name : null
  const vs = cmp.target && cmp.current ? shortVs(cmp.target.label, cmp.current.label) : null
  const cap = fit >= 4 ? 'min-w-0' : fit >= 3 ? 'max-w-[7rem]' : 'max-w-[12rem]'
  return (
    <span className={cn('inline-flex h-8 items-stretch overflow-hidden rounded-md border', fit >= 4 ? 'min-w-9 shrink' : 'shrink-0', open ? 'border-accent bg-accent/10' : 'border-border-strong bg-panel')}>
      <button
        type="button"
        onClick={toggleScenarios}
        aria-pressed={open}
        aria-label={`Scenarios. Open: ${name}${storm ? `, ${storm}` : ''}${vs ? `, compared with ${vs}` : ''}`}
        title={`Scenarios\n${name}${storm ? ` · ${storm}` : ''}${vs ? ` vs ${vs}` : ''}`}
        className="inline-flex min-w-0 items-center gap-1.5 px-2 text-[13px] outline-none hover:bg-fg/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50"
      >
        <GitBranch className={cn('h-4 w-4 shrink-0', open ? 'text-accent' : 'text-ic-scen')} aria-hidden />
        <span className={cn('truncate font-medium text-fg', cap)}>{name}</span>
        {storm && !vs && fit < 4 && <span className={cn('truncate text-fg-soft', cap)}>· {storm}</span>}
        {vs && (
          <>
            <span className="shrink-0 text-[12px] text-muted">vs</span>
            <span className={cn('truncate text-fg', cap)}>{vs}</span>
          </>
        )}
      </button>
      {vs && (
        <button type="button" aria-label="Stop comparing" title="Stop comparing" onClick={() => cmp.setTarget(null)} className="grid w-6 shrink-0 place-items-center text-muted hover:bg-fg/[0.08] hover:text-fg">
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  )
}

// ------------------------------------------------------------------ bar

export function ContextBar({ project }: { project: ProjectInfo }) {
  const fit = useContext(HeaderFit)
  return (
    // Full width until the tightest level, so the header can tell that it doesn't fit.
    <nav aria-label="What you're looking at" className={cn('flex items-center gap-1.5', fit >= 4 ? 'min-w-[4.5rem]' : 'shrink-0')}>
      <ProjectMenu project={project} />
      <ScenarioButton project={project} />
    </nav>
  )
}
