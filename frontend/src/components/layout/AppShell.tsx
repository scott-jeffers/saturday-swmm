import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { browserRunState, subscribeBrowserRun } from '../../viewer/engine/run'
import { runPlace, runWherever } from '../../viewer/engine/runComputer'
import { neerKey } from '../../lib/neer'
import { RunPlaceMenu, useRunPlace } from '../RunPlaceMenu'
import { Logo } from './Logo'
import { Link, NavLink, useLocation, useMatch, useNavigate } from 'react-router-dom'
import { useIsPhone } from '../../lib/useMedia'
import { Activity, Check, History, FlaskConical, Layers,
  CircleHelp,
  Code2,
  Compass,
  Map as MapIcon,
  ChartColumnIncreasing,
  Table2,
  CloudRain,
  Settings2,
  Radio,
  MessageSquare,
  MessageSquareOff,
  Keyboard,
  ListChecks,
  Moon,
  Sun,
  Cpu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  MonitorDown,
  LayoutDashboard,
  SquareTerminal,
  Loader2,
  Play,
  Sprout,
  ChartSpline,
  BookOpen,
  Workflow, Menu, X as XIcon, FolderOpen, Power, GitBranch, Mountain, ChartLine, ChevronDown } from 'lucide-react'
import { KeyboardShortcuts } from '../KeyboardShortcuts'
import { ModelCheckDialog } from '../ModelCheckDialog'
import { UndoRedoControls } from '../UndoRedo'
import { IS_VIEWER } from '../../lib/mode'
import { fullAppLink, isEmbedded } from '../../lib/embed'
import { PageErrorBoundary } from '../PageErrorBoundary'
import { useFitLevel } from '../../hooks/useFitLevel'
import { DesktopOnly } from '../DesktopOnly'
import { useResolvedTheme } from '../../lib/theme'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '../ui'
import { api, ENGINE_LABELS, type ProjectInfo } from '../../api/client'
import { Tooltip, TooltipProvider } from '../ui/Tooltip'
import { cn } from '../../lib/cn'
import { HeaderRunControls } from '../HeaderRunControls'
import { SaveButton } from '../SaveButton'
import { SETTINGS_SECTIONS, setSettingsSection, useSettingsSection } from '../../lib/settingsSection'
import { ShareButton } from '../ShareButton'
import { fingerprint } from '../../lib/fingerprint'
import { getProject as getViewerProject, subscribe as subscribeViewer } from '../../viewer/store'
import { ContextBar, HeaderFit } from './ContextBar'
import { ScenariosPanel } from '../scenarios/ScenariosPanel'
import { useScenariosOpen } from '../../lib/scenariosPanel'
import { useRunSummary } from '../RunSummaryCard'
import { CommandPalette } from '../CommandPalette'
import { useT } from '../../lib/i18n'
import { useEditorDirty } from '../../lib/editorDirty'
import { QuitNavButton, sideItemClass, UpdateNavButton, useAppInfo, useVersionMismatchNotice } from '../AppLifecycle'
import * as DM from '@radix-ui/react-dropdown-menu'
import { BroadcastControls } from '../BroadcastControls'
import { ProjectCrsControls } from '../ProjectCrsControls'
import { useBroadcastAudio } from '../../hooks/useBroadcastAudio'
import { setPref, usePref } from '../../lib/prefs'
import { MANUAL } from '../../lib/manual'
import { InstallHeaderButton, InstallHelpDialog, startInstall, UpdateHeaderButton, useJustUpdatedNotice, usePwa } from '../AppInstall'
import { onLaunchFiles } from '../../lib/pwa'


type NavDef = { to: string; label: string; icon: typeof MapIcon; tone?: string; badge?: number; badgeTitle?: string }
const NAV_GROUPS: { label: string; items: NavDef[] }[] = [
  {
    label: 'Model',
    items: [
      { to: '/overview', label: 'Overview', icon: LayoutDashboard, tone: 'text-ic-water' },
      { to: '/map', label: 'Map', icon: MapIcon, tone: 'text-ic-land' },
          { to: '/table', label: 'Elements', icon: Table2, tone: 'text-ic-data' },
      { to: '/settings', label: 'Simulation options', icon: Settings2, tone: 'text-ic-tools' },
      { to: '/lid', label: 'LID controls', icon: Sprout, tone: 'text-ic-land' },
      { to: '/quality', label: 'Water quality', icon: FlaskConical, tone: 'text-ic-water' },
      { to: '/controls', label: 'Control rules', icon: Workflow, tone: 'text-ic-scen' },
      { to: '/storm', label: 'Rainfall', icon: CloudRain, tone: 'text-ic-rain' },
      { to: '/groundwater', label: 'Groundwater', icon: Layers, tone: 'text-ic-water' },
      { to: '/transects', label: 'Transects', icon: Activity, tone: 'text-ic-water' },
      { to: '/series', label: 'Series & curves', icon: ChartSpline, tone: 'text-ic-data' },
      { to: '/history', label: 'History', icon: History, tone: 'text-ic-tools' },
      { to: '/data', label: 'INP text', icon: Code2, tone: 'text-ic-code' },
    ],
  },
  {
    label: 'Analysis',
    items: [
      { to: '/runs', label: 'Scenarios and storms', icon: GitBranch, tone: 'text-ic-scen' },
      { to: '/results', label: 'Results', icon: ChartColumnIncreasing, tone: 'text-ic-report' },
      { to: '/console', label: 'Python console', icon: SquareTerminal, tone: 'text-ic-code' },
    ],
  },
]

/**
 * Desktop navigation: a few workspace tabs across the top instead of a long sidebar.
 * Model setup holds several existing pages (Rainfall and the runs grid too), listed in a sub-nav
 * on the left of the page. Every page keeps its URL.
 */
type Section = { label: string; items: (NavDef & { group?: string })[] }
const SETUP: Section = {
  label: 'Model setup',
  items: [
    { to: '/settings', label: 'Options', icon: Settings2, group: 'Simulation' },
    { to: '/storm', label: 'Rainfall', icon: CloudRain, group: 'Simulation' },
    { to: '/groundwater', label: 'Groundwater', icon: Layers, group: 'Simulation' },
    { to: '/quality', label: 'Water quality', icon: FlaskConical, group: 'Simulation' },
    { to: '/lid', label: 'LID controls', icon: Sprout, group: 'Model data' },
    { to: '/transects', label: 'Transects', icon: Activity, group: 'Model data' },
    { to: '/controls', label: 'Control rules', icon: Workflow, group: 'Model data' },
    { to: '/series', label: 'Series and curves', icon: ChartSpline, group: 'Model data' },
    { to: '/data', label: 'INP text', icon: Code2, group: 'Model data' },
    { to: '/runs', label: 'Scenarios and storms', icon: GitBranch, group: 'Runs' },
  ],
}
type TabDef = { to: string; label: string; icon: typeof MapIcon; tone: string; section?: Section; match?: string[] }
const TABS: TabDef[] = [
  { to: '/map', label: 'Map', icon: MapIcon, tone: 'text-ic-land' },
  { to: '/settings', label: 'Model setup', icon: Settings2, tone: 'text-ic-tools', section: SETUP },
  { to: '/table', label: 'Table', icon: Table2, tone: 'text-ic-data' },
  // Profile and Graphs are the map page's own views, full page.
  { to: '/map?panel=profile', label: 'Profile', icon: Mountain, tone: 'text-ic-results' },
  { to: '/map?panel=charts', label: 'Graphs', icon: ChartLine, tone: 'text-ic-water' },
  { to: '/results', label: 'Results', icon: ChartColumnIncreasing, tone: 'text-ic-report' },
]
const tabPaths = (tab: TabDef) => tab.section ? tab.section.items.map((i) => i.to) : [tab.to]
const onPath = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`)
/** Map, Profile and Graphs share /map: the panel in the query tells them apart. */
function tabActive(tab: TabDef, pathname: string, search: string): boolean {
  const [path, query] = tab.to.split('?')
  if (path === '/map') return pathname === '/map' && (new URLSearchParams(search).get('panel') ?? '') === (new URLSearchParams(query ?? '').get('panel') ?? '')
  return tabPaths(tab).some((p) => onPath(pathname, p))
}
export function sectionFor(pathname: string): Section | null {
  return TABS.find((tab) => tab.section && tabPaths(tab).some((p) => onPath(pathname, p)))?.section ?? null
}

function TopTab({ tab, active, badge, badgeTitle }: { tab: TabDef; active: boolean; badge?: number; badgeTitle?: string }) {
  const t = useT()
  const Icon = tab.icon
  return (
    <Link
      to={tab.to}
      aria-current={active ? 'page' : undefined}
      title={badge ? `${t(tab.label)}: ${badgeTitle}` : t(tab.label)}
      className={cn(
        'relative inline-flex h-full shrink-0 items-center gap-2 border-b-2 px-3 text-[13px] max-xl:px-2.5 font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50',
        active ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
      )}
    >
      <Icon aria-hidden className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')} strokeWidth={active ? 2.2 : 1.9} />
      <span className="max-xl:sr-only">{t(tab.label)}</span>
      {badge ? (
        <span className="rounded-full bg-warning/20 px-1.5 text-[11px] font-semibold tabular-nums text-warning" aria-label={badgeTitle}>
          {badge}
        </span>
      ) : null}
    </Link>
  )
}

/** The pages under one tab, as a short list down the left of the page, in groups. Options opens to its parts. */
function SectionNav({ section, pathname }: { section: Section; pathname: string }) {
  const t = useT()
  const settingsPart = useSettingsSection()
  const groups = [...new Set(section.items.map((i) => i.group ?? ''))]
  const parts = SETTINGS_SECTIONS.filter((x) => !(IS_VIEWER && x.desktop))
  return (
    <nav aria-label={t(section.label)} className="print-hidden flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3">
      {groups.map((g, gi) => (
        <div key={g} className="flex flex-col gap-0.5">
          {g && <div className={cn('px-2.5 pb-1 text-[12px] font-semibold text-muted', gi > 0 && 'pt-3')}>{t(g)}</div>}
          {section.items
            .filter((i) => (i.group ?? '') === g)
            .map((item) => {
              const Icon = item.icon
              const active = onPath(pathname, item.to)
              const open = item.to === '/settings' && active
              return (
                <div key={item.to} className="flex flex-col gap-0.5">
                  <Link to={item.to} aria-current={active && !open ? 'page' : undefined} className={sideItemClass(true, active && !open)}>
                    {active && !open && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
                    <Icon aria-hidden className={cn('h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')} strokeWidth={active ? 2.2 : 1.9} />
                    <span className="truncate">{t(item.label)}</span>
                    {item.to === '/settings' && <ChevronDown aria-hidden className={cn('ml-auto h-3.5 w-3.5 shrink-0 text-muted transition-transform', !open && '-rotate-90')} />}
                  </Link>
                  {open &&
                    parts.map((x) => {
                      const on = (settingsPart || 's-general') === x.id
                      return (
                        <button
                          key={x.id}
                          type="button"
                          aria-current={on ? 'page' : undefined}
                          onClick={() => setSettingsSection(x.id)}
                          className={cn(sideItemClass(true, on), 'h-7 pl-9 text-[12.5px]')}
                        >
                          {on && <span className="absolute left-0 top-1 bottom-1 w-[3px] rounded-r bg-accent" aria-hidden />}
                          <span className="truncate">{t(x.label)}</span>
                        </button>
                      )
                    })}
                </div>
              )
            })}
        </div>
      ))}
    </nav>
  )
}

const helpItem = 'flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-fg-soft outline-none data-[highlighted]:bg-fg/[0.06] data-[highlighted]:text-fg'

function NavItem({ to, label: raw, icon: Icon, end, expanded, badge, badgeTitle, tipSide = 'right' }: NavDef & { end?: boolean; expanded: boolean; tipSide?: 'right' | 'top' | 'bottom' }) {
  const t = useT()
  const label = t(raw)
  // A plain className string: the tooltip wrapper cannot merge NavLink's function form.
  const isActive = Boolean(useMatch({ path: to, end: end ?? false }))
  return (
    <Tooltip content={badge ? `${label}: ${badgeTitle}` : label} side={tipSide} disabled={expanded}>
      <NavLink to={to} end={end} aria-label={expanded ? undefined : label} title={expanded && badge ? badgeTitle : undefined} className={sideItemClass(expanded, isActive)}>
        {isActive && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <Icon aria-hidden className={cn('h-4 w-4 shrink-0', isActive ? 'text-accent' : 'text-muted')} strokeWidth={isActive ? 2.2 : 1.9} />
        {expanded && <span className="truncate">{label}</span>}
        {badge ? (
          <span
            className={cn(
              'rounded-full bg-warning/20 text-[10px] font-semibold tabular-nums text-warning',
              expanded ? 'ml-auto px-1.5' : 'absolute right-0.5 top-0.5 h-3.5 min-w-3.5 px-1 leading-[14px]',
            )}
            aria-label={badgeTitle}
          >
            {badge}
          </span>
        ) : null}
      </NavLink>
    </Tooltip>
  )
}

function SideButton({ label: raw, onClick, icon, expanded, active, kbd, tipSide = 'right' }: { label: string; onClick: () => void; icon: ReactNode; expanded: boolean; active?: boolean; kbd?: string; tipSide?: 'right' | 'top' | 'bottom' }) {
  const label = useT()(raw)
  return (
    <Tooltip content={label} side={tipSide} disabled={expanded}>
      <button type="button" onClick={onClick} aria-label={label} aria-pressed={active} className={sideItemClass(expanded, active)}>
        {icon}
        {expanded && <span className="truncate">{label}</span>}
        {expanded && kbd && <kbd className="ml-auto rounded border border-border px-1 text-[10px] text-muted">{kbd}</kbd>}
      </button>
    </Tooltip>
  )
}

function BrowserRunButton() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const run = useSyncExternalStore(subscribeBrowserRun, browserRunState)
  const busy = run.status === 'running'
  // Are the results shown from this exact model? (Fingerprint taken when they were made.)
  const inpText = useSyncExternalStore(subscribeViewer, () => getViewerProject()?.inpText ?? '')
  const resultPrint = useSyncExternalStore(subscribeViewer, () => getViewerProject()?.results[0]?.inpPrint ?? null)
  const hasResults = useSyncExternalStore(subscribeViewer, () => Boolean(getViewerProject()?.results[0]?.out))
  // The results shown must be for the scenario and storm open now: after switching to a storm
  // (or scenario) not run yet, the last run's results say nothing about it.
  const pair = useSyncExternalStore(subscribeViewer, () => {
    const p = getViewerProject()
    const r = p?.results[0]
    const same = !r || ((r.scenarioId ?? 'base') === (p?.scenario?.id ?? 'base') && (r.stormId ?? 'model') === (p?.storm?.id ?? 'model'))
    return same ? '' : (p?.storm && p.storm.id !== 'model' ? p.storm.name : p?.scenario?.name ?? '')
  })
  const print = useMemo(() => fingerprint(inpText), [inpText])
  const notRunHere = Boolean(pair)
  const upToDate = hasResults && !notRunHere && resultPrint === print
  const stale = hasResults && !notRunHere && resultPrint != null && resultPrint !== print
  const place = useRunPlace()
  const go = async () => {
    if (runPlace() === 'neer' && !neerKey()) {
      window.dispatchEvent(new Event('saturday-swmm-neer-key'))
      return
    }
    await runWherever()
    const st = browserRunState()
    void qc.invalidateQueries()
    if (st.status === 'completed')
      toast({
        title: `Run finished in ${st.seconds < 1 ? 'under a second' : `${st.seconds.toFixed(1)} s`}`,
        description:
          st.where === 'computer'
            ? 'Run on this computer by the Saturday-SWMM Runner. Results are here, 2D included.'
            : st.where === 'neer'
              ? `Run on NEER with your API key. ${st.note ?? ''}`.trim()
              : 'EPA SWMM 5.2, run in this browser. Nothing was uploaded.',
        tone: 'success',
      })
    if (st.status === 'failed')
      toast({
        title: 'Run failed',
        description: st.error,
        tone: 'danger',
        goTo: st.rptText ? { label: 'Open the report', onClick: () => navigate('/data?view=report') } : undefined,
      })
  }
  // Same shortcuts and commands as the desktop's Run button (Ctrl+Enter, the command palette, Overview).
  const goRef = useRef(go)
  goRef.current = go
  useEffect(() => {
    const start = () => {
      if (browserRunState().status !== 'running') void goRef.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        start()
      }
    }
    window.addEventListener('saturday-swmm-run', start)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('saturday-swmm-run', start)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    <div className="flex items-center gap-1">
    <Tooltip
      side="bottom"
      content={
        busy
          ? (run.status === 'running' && run.message) || 'EPA SWMM 5.2 is running in this browser'
          : upToDate
            ? 'Nothing has changed since the last run, so the results shown are current.'
            : notRunHere
              ? `Not run under ${pair} yet: the results shown are from another run. Run to get its results.`
              : stale
              ? 'You changed the model after the last run: the results shown are from before. Run to update them.'
              : place === 'computer'
                ? 'Run the model on this computer with the Saturday-SWMM Runner (OpenSWMM 6, 2D included). Nothing is uploaded.'
                : place === 'neer'
                  ? 'Run the model on NEER’s servers with your NEER API key. The model is uploaded to your NEER account.'
                  : 'Run the model with EPA SWMM 5.2 in this browser. Nothing is uploaded.'
      }
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (upToDate) {
            toast({
              title: 'Results are up to date',
              description: 'Nothing has changed in the model since the last run, so running again gives the same results.',
              action: { label: 'Run anyway', onClick: () => void go() },
              key: 'run-same',
            })
            return
          }
          void go()
        }}
        aria-label={upToDate && !busy ? 'Up to date' : undefined}
        className={cn(
          'relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-70',
          upToDate ? 'border border-border text-fg-soft hover:bg-fg/5' : 'bg-accent-fill text-white hover:bg-accent-fill-hover',
        )}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : upToDate ? <Check className="h-3.5 w-3.5 text-success" /> : <Play className="h-3.5 w-3.5" />}
        {busy ? `Running ${Math.round(run.percent)} %` : upToDate ? <span className="max-2xl:hidden">Up to date</span> : stale ? 'Run again' : 'Run'}
        {stale && !busy && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-surface bg-warning" aria-label="results out of date" />}
      </button>
    </Tooltip>
    <RunPlaceMenu busy={busy} />
    </div>
  )
}

function ViewerHeaderControls({ compact = false }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false)
  const check = useQuery({ queryKey: ['model-check'], queryFn: api.checkModel, enabled: open })
  useEffect(() => {
    const show = () => setOpen(true)
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show()
      }
    }
    window.addEventListener('saturday-swmm-check', show)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('saturday-swmm-check', show)
      window.removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    <div className="flex items-center gap-2">
      {!compact && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-fg-soft hover:bg-fg/5"
          title="Check the model for errors"
        >
          <ListChecks className="h-3.5 w-3.5" /> <span className="max-lg:hidden">Check model</span>
        </button>
      )}
      <ModelCheckDialog open={open} onOpenChange={setOpen} check={check.data} />
      <ShareButton compact={compact} />
      <SaveButton />
      <BrowserRunButton />
    </div>
  )
}




const menuItem = helpItem

/** Everything that isn't modelling work, in one menu at the right of the top bar. */
function AppMenu({ hasProject, theme, radio, audioOpen, onRadio, project, onCrs }: { hasProject: boolean; theme: string; radio: boolean; audioOpen: boolean; onRadio: () => void; project?: ProjectInfo; onCrs?: () => void }) {
  const t = useT()
  const navigate = useNavigate()
  const info = useAppInfo()
  const hoverInfo = usePref('map-hover-info', '1') !== '0'
  const cursorReadout = usePref('map-cursor-readout', '1') !== '0'
  const pwa = usePwa()
  const { toast } = useToast()
  const Sep = () => <DM.Separator className="my-1 h-px bg-border" />
  return (
    <DM.Root>
      <Tooltip content={t('Menu')} side="bottom">
        <DM.Trigger aria-label={t('Menu')} className={sideItemClass(false)}>
          <Menu className="h-4 w-4 shrink-0" />
        </DM.Trigger>
      </Tooltip>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className="z-50 w-60 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
          <DM.Item className={menuItem} onSelect={() => navigate('/')}>
            <FolderOpen className="h-4 w-4 shrink-0" aria-hidden />
            {t('Projects')}
          </DM.Item>
          {hasProject && (
            <>
              <DM.Item className={menuItem} onSelect={() => window.dispatchEvent(new Event('saturday-swmm-check'))}>
                <ListChecks className="h-4 w-4 shrink-0" aria-hidden />
                {t('Check model')}
                <kbd className="ml-auto rounded border border-border px-1 text-[11px] text-muted">Ctrl ⇧ K</kbd>
              </DM.Item>
              {project && onCrs && (
                <DM.Item className={cn(menuItem, project.crs_confirmed === false && 'text-warning')} onSelect={onCrs}>
                  <Compass className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{project.crs_confirmed === false ? t('No coordinate system') : `${t('Coordinate system')}: ${project.crs ?? 'not set'}`}</span>
                </DM.Item>
              )}
              {project && (
                <DM.Item className={menuItem} onSelect={() => navigate('/settings')}>
                  <Cpu className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{t('Engine')}: {ENGINE_LABELS[project.simulation_engine ?? 'pyswmm']}</span>
                </DM.Item>
              )}
              <Sep />
              <DM.Item className={menuItem} onSelect={() => navigate('/history')}>
                <History className="h-4 w-4 shrink-0" aria-hidden />
                {t('History')}
              </DM.Item>
              <DM.Item className={menuItem} onSelect={() => navigate('/console')}>
                <SquareTerminal className="h-4 w-4 shrink-0" aria-hidden />
                {t('Python console')}
              </DM.Item>
            </>
          )}
          <Sep />
          <DM.Item className={menuItem} onSelect={() => setPref('theme', theme === 'light' ? 'dark' : 'light')}>
            {theme === 'light' ? <Moon className="h-4 w-4 shrink-0" aria-hidden /> : <Sun className="h-4 w-4 shrink-0" aria-hidden />}
            {t(theme === 'light' ? 'Dark theme' : 'Light theme')}
          </DM.Item>
          <DM.Item className={menuItem} onSelect={() => setPref('map-hover-info', hoverInfo ? '0' : '1')}>
            {hoverInfo ? <MessageSquareOff className="h-4 w-4 shrink-0" aria-hidden /> : <MessageSquare className="h-4 w-4 shrink-0" aria-hidden />}
            {t(hoverInfo ? 'Hide map hover info' : 'Show map hover info')}
          </DM.Item>
          <DM.Item className={menuItem} onSelect={() => setPref('map-cursor-readout', cursorReadout ? '0' : '1')}>
            <Mountain className="h-4 w-4 shrink-0" aria-hidden />
            {t(cursorReadout ? 'Hide elevation under pointer' : 'Show elevation under pointer')}
          </DM.Item>
          {radio && (
            <DM.Item className={menuItem} onSelect={onRadio}>
              <Radio className="h-4 w-4 shrink-0" aria-hidden />
              {t(audioOpen ? 'Turn the radio off' : 'Radio')}
            </DM.Item>
          )}
          <Sep />
          <DM.Item className={menuItem} onSelect={() => window.dispatchEvent(new Event('saturday-swmm-shortcuts'))}>
            <Keyboard className="h-4 w-4 shrink-0" aria-hidden />
            {t('Keyboard shortcuts')}
            <kbd className="ml-auto rounded border border-border px-1 text-[11px] text-muted">?</kbd>
          </DM.Item>
          <DM.Item className={menuItem} onSelect={() => window.open(MANUAL.home, '_blank', 'noopener')}>
            <BookOpen className="h-4 w-4 shrink-0" aria-hidden />
            {t('SWMM manual')}
          </DM.Item>
          <DM.Item className={menuItem} onSelect={() => navigate('/about')}>
            <CircleHelp className="h-4 w-4 shrink-0" aria-hidden />
            {t('About and updates')}
          </DM.Item>
          {IS_VIEWER && !pwa.installed && (
            <DM.Item className={menuItem} onSelect={() => void startInstall(toast)}>
              <MonitorDown className="h-4 w-4 shrink-0" aria-hidden />
              {t('Install as an app')}
            </DM.Item>
          )}
          {!IS_VIEWER && info.data?.can_quit && (
            <>
              <Sep />
              <DM.Item className={cn(menuItem, 'data-[highlighted]:text-danger')} onSelect={() => window.dispatchEvent(new Event('saturday-swmm-quit'))}>
                <Power className="h-4 w-4 shrink-0" aria-hidden />
                {t('Quit Saturday-SWMM')}
              </DM.Item>
            </>
          )}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

export function AppShell({
  projectPath,
  children,
}: {
  projectPath: string | null
  children: ReactNode
}) {
  const project = useQuery({
    queryKey: ['project'],
    queryFn: api.currentProject,
    enabled: Boolean(projectPath),
    retry: false,
  })

  useVersionMismatchNotice()
  useJustUpdatedNotice()
  // The installed app was asked to open a file (double-click an .inp): the start page opens it.
  const navigateToStart = useNavigate()
  useEffect(() => onLaunchFiles(() => navigateToStart('/')), [navigateToStart])
  const audio = useBroadcastAudio()
  const [audioOpen, setAudioOpen] = useState(false)
  const [crsOpen, setCrsOpen] = useState(false)
  const sidePref = usePref('sidebar', '')
  const showRadio = usePref('show-radio', '') === '1'
  const phone = useIsPhone()
  // Phones: the navigation slides in from the left instead of taking a column.
  const [menuOpen, setMenuOpen] = useState(false)
  const location = useLocation()
  // The header tightens step by step on narrow screens (see HeaderFit) rather than cutting off.
  const [headerFit, headerLeftRef] = useFitLevel(4, `${location.pathname}|${project.data?.inp_name}|${project.data?.scenario_id}|${project.data?.storm_id}`)
  useEffect(() => setMenuOpen(false), [location.pathname, phone])
  const scenariosOpen = useScenariosOpen()
  const expanded = phone || (sidePref ? sidePref === 'open' : typeof window !== 'undefined' && window.innerWidth >= 1360)
  const theme = useResolvedTheme()
  const t = useT()
  const editorDirty = useEditorDirty()
  const runSummary = useRunSummary(project.data?.has_out ? project.data.path : null)
  const flooded = project.data?.has_out ? runSummary.data?.flooded_nodes ?? 0 : 0

  useEffect(() => {
    const onTheme = () => setPref('theme', theme === 'light' ? 'dark' : 'light')
    const onSide = () => setPref('sidebar', expanded ? 'closed' : 'open')
    window.addEventListener('saturday-swmm-toggle-theme', onTheme)
    window.addEventListener('saturday-swmm-toggle-sidebar', onSide)
    return () => {
      window.removeEventListener('saturday-swmm-toggle-theme', onTheme)
      window.removeEventListener('saturday-swmm-toggle-sidebar', onSide)
    }
  }, [theme, expanded])

  // Only the app's own right-click menus: the browser's menu stays off, except in text
  // fields and the code editor, where copy and paste need it.
  useEffect(() => {
    const block = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (t?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor')) return
      e.preventDefault()
    }
    document.addEventListener('contextmenu', block)
    return () => document.removeEventListener('contextmenu', block)
  }, [])

  // Radio stays reachable from the command palette even when it's not in the sidebar.
  useEffect(() => {
    const on = () => toggleAudio()
    window.addEventListener('saturday-swmm-radio', on)
    return () => window.removeEventListener('saturday-swmm-radio', on)
  })

  const toggleAudio = () => {
    setAudioOpen((open) => {
      const next = !open
      if (!next) audio.stop()
      return next
    })
  }

  return (
    <TooltipProvider>
      <div className="flex h-full min-h-0 bg-surface text-fg">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[200] focus:rounded-md focus:bg-accent-fill focus:px-3 focus:py-2 focus:text-[13px] focus:font-medium focus:text-white"
        >
          {t('Skip to content')}
        </a>
        {phone && menuOpen && (
          <div className="fixed inset-0 z-40 bg-black/40" onClick={() => setMenuOpen(false)} aria-hidden />
        )}
        <aside
          className={cn(
            'print-hidden flex h-full shrink-0 flex-col border-r border-border bg-elevated transition-[width] duration-150',
            expanded ? 'w-52 px-2.5' : 'w-14 items-center px-2',
            phone && 'fixed inset-y-0 left-0 z-50 w-64 shadow-2xl',
            phone && !menuOpen && 'hidden',
            !phone && 'hidden',
            isEmbedded() && 'hidden',
          )}
          aria-label={phone ? 'Menu' : undefined}
        >
          <div className={cn('flex h-12 shrink-0 items-center gap-2.5', expanded ? 'px-1' : 'justify-center')}>
            <Logo size={28} className="shrink-0" />
            {expanded && (
              <span className="truncate text-[14px] font-semibold tracking-[-0.01em]">
                Saturday-SWMM
              </span>
            )}
            {phone && (
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu" className="ml-auto rounded-md p-1.5 text-muted hover:bg-fg/[0.06]">
                <XIcon className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className={cn('pb-1', !expanded && 'flex justify-center')}>
            <SideButton
              label="Search"
              kbd="Ctrl K"
              onClick={() => window.dispatchEvent(new Event('saturday-swmm-palette'))}
              expanded={expanded}
              icon={<Search className="h-4 w-4 shrink-0" />}
            />
          </div>
          <nav className={cn('flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pt-1', !expanded && 'items-center')} aria-label="Main">
            <NavItem to="/" label="Projects" icon={FolderOpen} end expanded={expanded} />
            {projectPath &&
              NAV_GROUPS.map((g) => (
                <div key={g.label} className={cn('flex flex-col gap-0.5', !expanded && 'items-center')}>
                  {expanded ? (
                    <div className="px-2.5 pb-1 pt-4 text-[11px] font-medium text-muted [@media(max-height:900px)]:pb-0.5 [@media(max-height:900px)]:pt-2.5">{t(g.label)}</div>
                  ) : (
                    <div className="my-2 h-px w-6 bg-border [@media(max-height:900px)]:my-1" />
                  )}
                  {g.items
                    .map((item) => (
                      <NavItem
                        key={item.to}
                        {...item}
                        label={item.label}
                        expanded={expanded}
                        badge={item.to === '/results' && flooded ? flooded : undefined}
                        badgeTitle={`${flooded} flooded node${flooded === 1 ? '' : 's'} in the last run`}
                      />
                    ))}
                </div>
              ))}
          </nav>

          <div className={cn('flex shrink-0 flex-col gap-0.5 border-t border-border py-2 [@media(max-height:900px)]:py-1.5', !expanded && 'items-center')}>
            {!IS_VIEWER && <UpdateNavButton expanded={expanded} />}
            {/* Expanded: the utilities sit in one row of icons (names on hover), so the
                menu above has room without scrolling. Collapsed: one column, as before. */}
            <div className={cn(expanded ? 'flex items-center justify-between [&_a]:!w-[30px] [&_button]:!w-[30px]' : 'flex flex-col items-center gap-0.5')}>
              <SideButton
                label="Keyboard shortcuts"
                onClick={() => window.dispatchEvent(new Event('saturday-swmm-shortcuts'))}
                expanded={false}
                tipSide={expanded ? 'top' : 'right'}
                icon={<Keyboard className="h-4 w-4 shrink-0" />}
              />
              <SideButton
                label={theme === 'light' ? 'Dark theme' : 'Light theme'}
                onClick={() => setPref('theme', theme === 'light' ? 'dark' : 'light')}
                expanded={false}
                tipSide={expanded ? 'top' : 'right'}
                icon={theme === 'light' ? <Moon className="h-4 w-4 shrink-0" /> : <Sun className="h-4 w-4 shrink-0" />}
              />
              {(showRadio || audioOpen) && (
                <SideButton label="Radio" onClick={toggleAudio} active={audioOpen} expanded={false} tipSide={expanded ? 'top' : 'right'} icon={<Radio className="h-4 w-4 shrink-0" />} />
              )}
              <SideButton
                label="SWMM manual"
                onClick={() => window.open(MANUAL.home, '_blank', 'noopener')}
                expanded={false}
                tipSide={expanded ? 'top' : 'right'}
                icon={<BookOpen className="h-4 w-4 shrink-0" />}
              />
              <NavItem to="/about" label="About" icon={CircleHelp} expanded={false} tipSide={expanded ? 'top' : 'right'} />
              {IS_VIEWER ? (
                <DesktopOnly what="Quit">
                  <SideButton label="Quit" onClick={() => undefined} expanded={false} tipSide={expanded ? 'top' : 'right'} icon={<Power className="h-4 w-4 shrink-0" />} />
                </DesktopOnly>
              ) : (
                <QuitNavButton expanded={false} />
              )}
              {!phone && (
                <SideButton
                  label={expanded ? 'Collapse sidebar' : 'Expand sidebar'}
                  onClick={() => setPref('sidebar', expanded ? 'closed' : 'open')}
                  expanded={false}
                  tipSide={expanded ? 'top' : 'right'}
                  icon={expanded ? <PanelLeftClose className="h-4 w-4 shrink-0" /> : <PanelLeftOpen className="h-4 w-4 shrink-0" />}
                />
              )}
            </div>
          </div>
        </aside>
        <KeyboardShortcuts enabled={Boolean(projectPath)} />
        <CommandPalette enabled={Boolean(projectPath)} />
        {IS_VIEWER && <InstallHelpDialog />}

        {projectPath && crsOpen && (
          <aside className="flex h-full w-[22rem] shrink-0 flex-col gap-2 overflow-y-auto border-r border-border bg-elevated p-3 scrollbar-none max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:top-12 max-md:z-40 max-md:h-auto max-md:w-full">
            <ProjectCrsControls projectPath={projectPath} className="border-0 bg-transparent p-0 shadow-none" />
          </aside>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          {!phone && !isEmbedded() && (
            <HeaderFit.Provider value={Math.max(2, headerFit)}>
            <div className="print-hidden relative flex h-12 shrink-0 items-stretch gap-1 border-b border-border bg-elevated pl-3 pr-2">
              <Link to="/" className="mr-1 flex shrink-0 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent/50" aria-label="Saturday-SWMM: projects" title="Projects">
                <Logo size={24} className="shrink-0" />
              </Link>
              {projectPath && (
                // Which app this is, as the EPANET viewer shows "EPANET" in the same place.
                <span className="mr-1 self-center rounded bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-accent" title="Storm and sewer model (SWMM)" data-testid="app-badge">
                  SWMM
                </span>
              )}
              <nav aria-label="Main" className="flex shrink-0 items-stretch">
                {projectPath ? (
                  TABS.map((tab) => (
                    <TopTab
                      key={tab.to}
                      tab={tab}
                      active={tabActive(tab, location.pathname, location.search)}
                      badge={tab.to === '/results' && flooded ? flooded : undefined}
                      badgeTitle={`${flooded} flooded node${flooded === 1 ? '' : 's'} in the last run`}
                    />
                  ))
                ) : (
                  <TopTab tab={{ to: '/', label: 'Projects', icon: FolderOpen, tone: 'text-fg-soft' }} active={location.pathname === '/'} />
                )}
              </nav>
              <div ref={headerLeftRef} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden pl-2">
                {project.data ? (
                  <>
                    <span className="mr-1 h-5 w-px shrink-0 bg-border" aria-hidden />
                    <PageErrorBoundary compact resetKey={location.pathname}>
                      <ContextBar project={project.data} />
                    </PageErrorBoundary>
                  </>
                ) : (
                  IS_VIEWER && <span className="text-[13px] text-muted">Saturday-SWMM Online</span>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {audioOpen && <BroadcastControls audio={audio} />}
                {projectPath && (
                  <>
                    {project.data?.crs_confirmed === false && (
                      <button type="button" onClick={() => setCrsOpen((o) => !o)} aria-pressed={crsOpen} className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-warning hover:bg-fg/[0.06]" title="This model has no coordinate system yet (click to set one)">
                        <Compass className="h-3.5 w-3.5" aria-hidden />
                        <span className="max-xl:hidden">{t('No coordinate system')}</span>
                      </button>
                    )}
                    {editorDirty && (
                      <Link to="/data?view=text" className="inline-flex h-7 shrink-0 items-center rounded-md px-2 text-[12px] text-warning hover:bg-fg/[0.06]" title="The INP text has changes that are not saved yet">
                        {t('Unsaved edits')}
                      </Link>
                    )}
                    <UndoRedoControls />
                    <span className="mx-1 h-5 w-px bg-border" aria-hidden />
                    {IS_VIEWER ? (
                      <ViewerHeaderControls compact />
                    ) : (
                      <div className="flex items-center gap-2">
                        <SaveButton />
                        <HeaderRunControls showCheck={false} />
                      </div>
                    )}
                    <span className="mx-1 h-5 w-px bg-border" aria-hidden />
                  </>
                )}
                {IS_VIEWER && <UpdateHeaderButton />}
                {IS_VIEWER && !projectPath && <InstallHeaderButton />}
                <SideButton label="Search" kbd="Ctrl K" onClick={() => window.dispatchEvent(new Event('saturday-swmm-palette'))} expanded={false} tipSide="bottom" icon={<Search className="h-4 w-4 shrink-0" />} />
                {!IS_VIEWER && <UpdateNavButton />}
                <AppMenu hasProject={Boolean(projectPath)} theme={theme} radio={showRadio || audioOpen} audioOpen={audioOpen} onRadio={toggleAudio} project={project.data} onCrs={() => setCrsOpen((o) => !o)} />
                {!IS_VIEWER && <QuitNavButton menu />}
              </div>
            </div>
            </HeaderFit.Provider>
          )}
          {phone && !isEmbedded() && (
          <HeaderFit.Provider value={headerFit}>
          <header className="print-hidden relative flex h-12 shrink-0 items-center gap-3 border-b border-border bg-elevated px-4 max-md:gap-1.5 max-md:px-2">
            {phone && (
              <button type="button" onClick={() => setMenuOpen(true)} aria-label="Menu" className="-ml-0.5 shrink-0 rounded-md p-2 text-fg-soft hover:bg-fg/[0.06]">
                <Menu className="h-5 w-5" />
              </button>
            )}
            <div ref={headerLeftRef} className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
              {project.data ? (
                <>
                  <PageErrorBoundary compact resetKey={location.pathname}>
                    <ContextBar project={project.data} />
                  </PageErrorBoundary>
                  {editorDirty && (
                    <Link to="/data?view=text" className="shrink-0 rounded px-1.5 text-[11px] text-warning hover:bg-fg/[0.06]" title="The INP text has changes that are not saved yet">
                      {t('Unsaved edits')}
                    </Link>
                  )}
                  <span className="mx-1 h-4 w-px shrink-0 bg-border max-md:hidden" aria-hidden />
                  <button
                    type="button"
                    onClick={() => setCrsOpen((o) => !o)}
                    aria-pressed={crsOpen}
                    className={cn(
                      'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] hover:bg-fg/[0.06] max-md:hidden',
                      crsOpen ? 'text-fg' : 'text-muted',
                    )}
                    title={`Coordinate system: ${project.data.crs ?? 'not set'}`}
                  >
                    <Compass className="h-3.5 w-3.5" />
                    {headerFit === 0 && <span className="max-lg:hidden">{project.data.crs_confirmed === false ? 'No coordinate system' : (project.data.crs ?? 'CRS')}</span>}
                  </button>
                  {(
                    <Link
                      to="/settings"
                      className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-fg/[0.06] hover:text-fg max-md:hidden"
                      title={`Simulation engine: ${ENGINE_LABELS[project.data.simulation_engine ?? 'pyswmm']} (change in Simulation options)`}
                    >
                      <Cpu className="h-3.5 w-3.5" />
                      {headerFit === 0 && <span className="max-lg:hidden">{ENGINE_LABELS[project.data.simulation_engine ?? 'pyswmm']}</span>}
                    </Link>
                  )}
                </>
              ) : (
                <span className="text-[13px] text-muted">{IS_VIEWER ? 'Saturday-SWMM Online' : t('No project open')}</span>
              )}
            </div>
            {audioOpen && !projectPath && (
              <div className="flex shrink-0 items-center gap-1.5">
                <BroadcastControls audio={audio} />
              </div>
            )}
            {projectPath && (
              <div className="flex shrink-0 items-center gap-1.5">
                {audioOpen && <BroadcastControls audio={audio} />}
                {IS_VIEWER && <UpdateHeaderButton />}
                <UndoRedoControls />
                <span className="mx-1 h-5 w-px bg-border max-md:hidden" aria-hidden />
                {IS_VIEWER ? (
                  <ViewerHeaderControls />
                ) : (
                  <div className="flex items-center gap-2">
                    <SaveButton />
                    <HeaderRunControls />
                  </div>
                )}
              </div>
            )}
          </header>
          </HeaderFit.Provider>
          )}
          <main id="main-content" tabIndex={-1} className="relative min-h-0 flex-1 overflow-hidden outline-none">
            {isEmbedded() && (
              <a
                href={fullAppLink()}
                target="_blank"
                rel="noopener"
                className="absolute bottom-[6.5rem] right-3 z-[60] inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated/95 px-2.5 py-1.5 text-[12px] font-medium text-fg shadow-[var(--shadow-panel)] hover:bg-elevated"
              >
                <Logo size={16} className="shrink-0" /> Open in Saturday-SWMM
              </a>
            )}
            {/* One wrapper on every page: a different one per page would remount the map. */}
            <div className="flex h-full min-h-0">
              {!phone && projectPath && sectionFor(location.pathname) && (
                <SectionNav section={sectionFor(location.pathname)!} pathname={location.pathname} />
              )}
              <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
              {projectPath && scenariosOpen && !isEmbedded() && (
                <PageErrorBoundary compact resetKey={projectPath}>
                  <ScenariosPanel />
                </PageErrorBoundary>
              )}
            </div>
          </main>
        </div>
      </div>
    </TooltipProvider>
  )
}
