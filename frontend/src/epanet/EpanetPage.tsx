/**
 * EPANET viewer: open an EPANET .inp, run it with EPANET 2.3 in this browser
 * (or read an .out from EPANET), and look at the network and its results on a
 * map, in tables and in graphs. Lives apart from the SWMM app: see entry.ts and
 * isolation.test.ts.
 */
import { Fragment, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, FileText, GitBranch, Pencil, Settings2, Share2, FolderOpen, Layers, LineChart as LineChartIcon, Map as MapIcon, Pause, Pin, Play, Spline, Table2, Upload, Waypoints, X, Zap, ChevronDown, ChevronUp, ChevronLeft, ChevronRight } from 'lucide-react'
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { useResolvedTheme } from '../lib/theme'
import { bounds, nodeCounts, parseEpanet, type EpModel, type LinkKind, type XY } from './inp'
import { clock, dayClock, EpanetOut, EpanetOutError, LINK_VARS, NODE_VARS, STATUS_TEXT, type LinkVar, type NodeVar } from './out'
import { runEpanet, runMany } from './engine/run'
import { findCrs, looksLikeLngLat, transformFor, type Placement, type ToLngLat, type Transform } from './geo'
import { EpanetMap, kindColor, type KindStyles, type MapContext, type ExtraLayer, type Basemap, type Focus, type Highlight, type Kind, type MapTool, type Selection } from './EpanetMap'
import { fmt, RAMP, type Coloring } from './colors'
import { KIND_NAME, qualityLabel, TO_CFS, VAR_LABEL } from './labels'
import { download, traceDownstream } from './analysis'
import { routeVia } from './profileData'
import { FindBox, LayersPanel, measureText, ToolsMenu, ToolStrip, type ToolAction } from './mapPanels'
import { AddLayerDialog, ExtraLayersList, MapButtons, PlaceBox, startRecording } from './mapExtras'
import type { Map as MapLibreMap } from 'maplibre-gl'
import type { MapRecording } from '../lib/mapRecorder'
import { gradLegend, gradScale, type Graduated, type GradScale } from '../lib/graduated'
import { GradLegend } from '../components/map/GraduatedEditor'
import { ProblemsView } from './problemsView'
import { GraphsView } from './graphs'
import { ProfileView } from './profile'
import { PrintMapDialog } from '../components/map/PrintMapDialog'
import type { MeasureResult } from '../components/map/MeasureTool'
import { loadExtras, loadSaved, save, saveExtras, type Bookmark } from './store'
import { addLink, addNode, deleteLinks, deleteNodes, ID_PREFIX, metresBetween, moveNode, nextId, setAttr, splitPipe, type EditResult } from './edit'
import { TableView } from './table'
import { DefaultsDialog, EditExtras, ManyPanel, type ExtraTool, type ManyValue } from './multiEdit'
import { bendIndex, copyElements, joinPipes, loadDefaults, reverseLinks, saveDefaults, setMany, setVertices, type NewDefaults } from './bulkEdit'
import { groundSampler } from '../components/map/layers/demSampler'
import { MapMenu, SelectionBar, ShowCard, ShowModeSwitch, type MenuActions } from './mapSelect'
import { contourBands, extent as valueExtent, sameSizePipes, selKey, showLabel, showValues, splitKey, traceFlow, type ShowMode } from './mapShow'
import { AttrEditor, EditBar, namesIn, TOOL_HINT, type EditTool } from './editing'
import { SetupDialog } from './setupDialog'
import { SaveMenu, VersionsDialog, type SaveAction } from './saveMenu'
import { addVersion, baseName, canPickFiles, loadVersions, pickOpen, pickSave, projectText, readProject, restoreProject, writeHandle, type FileHandle } from './saving'
import { layersForLink, MAX_LINK, mergeLayers, readShare, readShareExtras, shareHash, shareHashWith, type ShareExtras, type ShareScenarios, type ShareView } from './share'
import { SharePanel, type ShareOptions } from './sharePanel'
import { differenceRange, differences, inputChanges, newScenarioId, type ScenarioSet } from './scenarios'
import { ComparePanel, CompareManyCard, ScenarioPicker, type ScenarioResult } from './scenarioPanel'
import { storyFor, type StoryShow } from './stories'
import { ReportView } from './reportView'
import { loadKv, loadScenarios, saveKv, saveScenarios } from './store'
import { applyPatch, compareRows, descendants, makeBase, patchOf, scenarioNumbers, updateFromParent, type TreeScenario, withTourScenario } from './scenarioTree'
import { limitsKey, type SavedLimits } from './problems'
import { DEFAULT_LIMITS } from './analysis'
import { elementVerdict } from './verdict'
import { FirePanel, fireScale, type FireRun } from './firePanel'
import { CritPanel, type CritState, type Overlay } from './critPanel'
import { OpsPanel, type OpsTab } from './opsPanel'
import { BuildDialog, type BuildMode } from './buildDialog'
import { CalibPanel } from './calibPanel'
import { ValvePanel } from './valvePanel'
import { PressurePanel } from './pressurePanel'
import { DesignPanel } from './designPanel'
import { QaPanel } from './qaPanel'
import { PumpPanel } from './pumpPanel'
import { SurgePanel } from './surgePanel'
import type { SurgeReport, SurgeResult } from './surge'
import { QualityPanel } from './qualityPanel'
import { AskPanel } from './askPanel'
import { Running } from './eta'
import { DemandDialog } from './demandDialog'
import { readValves, valveMarkers } from './valves'
import type { CalVar } from './calibration'
import type { EditClick } from './EpanetMap'
import { EPANET_EXAMPLES, missionIn, looksLikeEpanet, takeEpanetExample, takeHandedOff } from './entry'
import net1 from './examples/Net1.inp?raw'
import net2 from './examples/Net2.inp?raw'
import net3 from './examples/Net3.inp?raw'
import exton from './examples/Exton.inp?raw'
import philly from './examples/Philly.inp?raw'
import phillyShowcase from './examples/Philly.showcase.json'
import drexel from './examples/Drexel.inp?raw'
import drexelShowcase from './examples/Drexel.showcase.json'
import downingtown from './examples/Downingtown.inp?raw'
import downingtownShowcase from './examples/Downingtown.showcase.json'
import gwinnettShowcase from './examples/Gwinnett.showcase.json'

/**
 * `showcase`: a ready-made tour (scenarios, saved graphs and profiles, the opening view) that comes with the example the first time it opens.
 * `load`: a big example's text, fetched only when it is opened (in place of `text`).
 */
const EXAMPLE_TEXT: Record<string, { name: string; text?: string; load?: () => Promise<string>; showcase?: ShareExtras }> = {
  gwinnett: { name: 'Gwinnett.inp', load: () => import('./examples/Gwinnett.inp?raw').then((m) => m.default), showcase: gwinnettShowcase as unknown as ShareExtras },
  philly: { name: 'Philly.inp', text: philly, showcase: phillyShowcase as unknown as ShareExtras },
  drexel: { name: 'Drexel.inp', text: drexel, showcase: drexelShowcase as unknown as ShareExtras },
  downingtown: { name: 'Downingtown.inp', text: downingtown, showcase: downingtownShowcase as unknown as ShareExtras },
  exton: { name: 'Exton.inp', text: exton },
  net1: { name: 'Net1.inp', text: net1 },
  net2: { name: 'Net2.inp', text: net2 },
  net3: { name: 'Net3.inp', text: net3 },
}
const EXAMPLES = EPANET_EXAMPLES.map((e) => ({ ...e, ...EXAMPLE_TEXT[e.key] }))
const exampleText = async (e: { text?: string; load?: () => Promise<string> }): Promise<string> => e.text ?? (await e.load!())

/** `base`: the bounds when opened (a local plan stays centred there while editing); `example`: the example's key until it's edited. */
type Loaded = { name: string; text: string; model: EpModel; base: [number, number, number, number] | null; example: string | null }
type RunState = { status: 'idle' } | { status: 'running' } | { status: 'done'; seconds: number | null; fromFile: boolean } | { status: 'failed'; error: string }

const COLOUR_NODE: NodeVar[] = ['pressure', 'head', 'demand', 'quality']
const COLOUR_LINK: LinkVar[] = ['flow', 'velocity', 'headloss', 'quality']

/** Units of the input attributes the inspector shows. */
function attrUnit(key: string, us: boolean, flow: string): string {
  if (/Elevation|head|level|Length/i.test(key) && !/pattern/i.test(key)) return us ? 'ft' : 'm'
  if (key === 'Diameter') return us ? 'in' : 'mm'
  if (key === 'Tank diameter') return us ? 'ft' : 'm'
  if (key === 'Minimum volume') return us ? 'ft³' : 'm³'
  if (key === 'Base demand') return flow
  return ''
}
type View = 'map' | 'table' | 'profile' | 'graphs' | 'problems'
const VIEWS: { id: View; label: string; icon: React.ReactNode }[] = [
  { id: 'map', label: 'Map', icon: <MapIcon className="h-4 w-4" /> },
  { id: 'table', label: 'Table', icon: <Table2 className="h-4 w-4" /> },
  { id: 'profile', label: 'Profile', icon: <Spline className="h-4 w-4" /> },
  { id: 'graphs', label: 'Graphs', icon: <LineChartIcon className="h-4 w-4" /> },
  { id: 'problems', label: 'Results', icon: <FileText className="h-4 w-4" /> },
]
const ALL_VISIBLE: Record<Kind, boolean> = { junction: true, tank: true, reservoir: true, pipe: true, pump: true, valve: true }
const SPEEDS = [0.5, 1, 2, 4]
const BASEMAP_CREDIT: Record<Basemap, string> = {
  none: 'No basemap',
  light: 'Basemap © Esri, HERE, Garmin, OpenStreetMap contributors',
  dark: 'Basemap © Esri, HERE, Garmin, OpenStreetMap contributors',
  osm: 'Basemap © OpenStreetMap contributors',
  topo: 'Basemap © OpenFreeMap, OpenMapTiles, OpenStreetMap contributors',
  satellite: 'Imagery © Esri',
  hybrid: 'Imagery © Esri',
}
type Pick = 'from' | 'to' | 'trace' | null

const Game = lazy(() => import('./mission/Game'))

/** The viewer, or a game when the address asks for one (#/epanet?mission=alien). */
export default function EpanetPage() {
  const { search } = useLocation()
  const mission = missionIn(search)
  if (!mission) return <EpanetViewer />
  return (
    <Suspense fallback={<div className="h-full bg-slate-950" />}>
      <Game key={search} mission={mission} search={search} />
    </Suspense>
  )
}

function EpanetViewer() {
  const theme = useResolvedTheme()
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [out, setOut] = useState<EpanetOut | null>(null)
  const [rpt, setRpt] = useState('')
  const [run, setRun] = useState<RunState>({ status: 'idle' })
  const [notice, setNotice] = useState<string | null>(null)
  const [placement, setPlacement] = useState<Placement>({ kind: 'local' })
  const [xf, setXf] = useState<Transform | null>(null)
  const toLngLat: ToLngLat | null = xf?.to ?? null
  const [basemap, setBasemap] = useState<Basemap>('none')
  const [period, setPeriod] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [nodeVar, setNodeVar] = useState<NodeVar | 'none'>('pressure')
  const [linkVar, setLinkVar] = useState<LinkVar | 'none'>('flow')
  const [selected, setSelected] = useState<Selection>(null)
  const selNode = selected?.kind === 'node' ? selected.id : null
  const [view, setView] = useState<View>('map')
  const [speed, setSpeed] = useState(1)
  const [visible, setVisible] = useState(ALL_VISIBLE)
  const [labels, setLabels] = useState(false)
  const [hillshade, setHillshade] = useState(false)
  const [terrain3d, setTerrain3d] = useState(false)
  const [buildings, setBuildings] = useState(false)
  const [layersOpen, setLayersOpen] = useState(true)
  const [focus, setFocus] = useState<Focus>(null)
  const [tool, setTool] = useState<MapTool>(null)
  const [measure, setMeasure] = useState<MeasureResult | null>(null)
  const [pick, setPick] = useState<Pick>(null)
  const [profFrom, setProfFrom] = useState('')
  const [profTo, setProfTo] = useState('')
  const [profVia, setProfVia] = useState<string[]>([])
  // Pinned, the right panel docks beside the map and stays open with nothing selected.
  // Unpinned, it floats over the map's right edge, so opening it doesn't slide the map (as in Saturday-SWMM).
  const [panelPinned, setPanelPinnedState] = useState(() => localStorage.getItem('epanet-panel-pinned') === '1')
  const setPanelPinned = (v: boolean) => {
    setPanelPinnedState(v)
    localStorage.setItem('epanet-panel-pinned', v ? '1' : '0')
  }
  const [profFollow, setProfFollowState] = useState(() => localStorage.getItem('epanet-profile-follow') !== '0')
  const setProfFollow = (v: boolean) => {
    setProfFollowState(v)
    localStorage.setItem('epanet-profile-follow', v ? '1' : '0')
  }
  const [traceFrom, setTraceFrom] = useState<string | null>(null)
  const [pinned, setPinned] = useState<NonNullable<Selection>[]>([])
  const [printOpen, setPrintOpen] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [over, setOver] = useState(false)
  const [haze, setHaze] = useState(true)
  const [bridges, setBridges] = useState(false)
  const [flowArrows, setFlowArrows] = useState(true)
  const [nodeGrad, setNodeGrad] = useState<Graduated | null>(null)
  const [linkGrad, setLinkGrad] = useState<Graduated | null>(null)
  const [extraLayers, setExtraLayers] = useState<ExtraLayer[]>([])
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [extrasFor, setExtrasFor] = useState<string | null>(null)
  const [mapObj, setMapObj] = useState<MapLibreMap | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [placeOpen, setPlaceOpen] = useState(false)
  const [recording, setRecording] = useState<MapRecording | null>(null)
  const mapBox = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [editTool, setEditTool] = useState<EditTool>('select')
  const [past, setPast] = useState<string[]>([])
  const [future, setFuture] = useState<string[]>([])
  const [draft, setDraft] = useState<{ kind: LinkKind; from: string; pts: [number, number][] } | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const runTimer = useRef(0)
  const [scen, setScen] = useState<ScenarioSet | null>(null)
  const [scenFor, setScenFor] = useState<string | null>(null)
  const [scenOpen, setScenOpen] = useState(false)
  // Saving: the text last written to a file (or opened), a file we may write back to, earlier versions.
  const [savedText, setSavedText] = useState<string | null>(null)
  const fileHandle = useRef<FileHandle | null>(null)
  const lastOutBuf = useRef<ArrayBuffer | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [versionCount, setVersionCount] = useState(0)
  // Sharing: the popover, and what a link asked for (read only, embedded, a view to show once results are in).
  const [shareOpen, setShareOpen] = useState(false)
  const [readOnly, setReadOnly] = useState(false)
  const [embed, setEmbed] = useState(false)
  const pendingView = useRef<ShareView | null>(null)
  // Numbers for the scenario compare table, keyed by .inp text.
  const [scenResults, setScenResults] = useState<Map<string, ScenarioResult>>(() => new Map())
  const [scenChecked, setScenChecked] = useState<string[]>([])
  const [runningAll, setRunningAll] = useState(false)
  const [scenLimits, setScenLimits] = useState<{ low: number; high: number } | null>(null)
  const activeLocked = Boolean((scen?.items.find((i) => i.id === scen.active) as TreeScenario | undefined)?.locked)
  const [fireOpen, setFireOpen] = useState(false)
  const [fire, setFire] = useState<FireRun | null>(null)
  const [crit, setCrit] = useState<CritState | null>(null)
  const [ops, setOps] = useState<OpsTab | null>(null)
  const [building, setBuilding] = useState<BuildMode | null>(null)
  const [calib, setCalib] = useState(false)
  const [valvesOpen, setValvesOpen] = useState(false)
  const [demandsOpen, setDemandsOpen] = useState(false)
  const [pressureOpen, setPressureOpen] = useState(false)
  const [designOpen, setDesignOpen] = useState(false)
  const [qaOpen, setQaOpen] = useState(false)
  const [pumpsOpen, setPumpsOpen] = useState(false)
  const [surgeOpen, setSurgeOpen] = useState(false)
  // The surge run on show: its envelope goes on the Profile and its numbers in the Report.
  const [surge, setSurge] = useState<{ res: SurgeResult; label: string; report: SurgeReport } | null>(null)
  const [qualityOpen, setQualityOpen] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [calSource, setCalSource] = useState<{ name: string; text: string; fallback: CalVar } | null>(null)
  const [overlay, setOverlay] = useState<Overlay>(null)
  // Map: Now / Worst / Range, values as labels, contours, many selected, area select, right-click menu.
  const [showMode, setShowMode] = useState<ShowMode>('now')
  const [valueLabels, setValueLabels] = useState(false)
  const [contoursOn, setContoursOn] = useState(false)
  const [multi, setMulti] = useState<Set<string>>(() => new Set())
  /** The path picked by Shift-clicking a second node (start, via stops, end), while it is what's selected. */
  const [pathSel, setPathSel] = useState<{ start: string; via: string[]; end: string; keys: string[]; links: number } | null>(null)
  /** Each kind's colour, size and opacity, set from the Layers panel; kept per model with the added layers. */
  const [kindStyle, setKindStyle] = useState<KindStyles>({})
  const [lasso, setLasso] = useState(false)
  const [menu, setMenu] = useState<MapContext | null>(null)
  const [extraTool, setExtraTool] = useState<ExtraTool | null>(null)
  const [defaultsOpen, setDefaultsOpen] = useState(false)
  const [newDefaults, setNewDefaults] = useState<NewDefaults>(loadDefaults)
  const [tableKind, setTableKind] = useState<{ kind: string; seq: number } | null>(null)
  const [cmp, setCmp] = useState<{ text: string; model: EpModel; out: EpanetOut | null } | null>(null)
  const lastPipe = useRef<{ Diameter?: number; Roughness?: number }>({})
  const input = useRef<HTMLInputElement>(null)

  const us = loaded ? ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD'].includes((loaded.model.options.UNITS ?? 'GPM').toUpperCase()) : true
  const modelFlow = (loaded?.model.options.UNITS ?? 'GPM').toUpperCase()
  const flowUnit = us ? 'cfs' : modelFlow

  // Only the latest run's results count (edits can start runs faster than they finish).
  const runSeq = useRef(0)
  const runModel = useCallback(async (text: string) => {
    const seq = ++runSeq.current
    setRun({ status: 'running' })
    const r = await runEpanet(text)
    if (seq !== runSeq.current) return
    setRpt(r.run?.rptText ?? '')
    if (!r.ok) {
      setOut(null)
      setRun({ status: 'failed', error: r.error })
      return
    }
    try {
      setOut(new EpanetOut(r.run.outBuf!))
      lastOutBuf.current = r.run.outBuf
      setRun({ status: 'done', seconds: r.run.seconds, fromFile: false })
    } catch (e) {
      setOut(null)
      setRun({ status: 'failed', error: (e as Error).message })
    }
  }, [])

  const openModel = useCallback(
    async (name: string, text: string, outBuf: ArrayBuffer | null, crs: string | null, example: string | null = null) => {
      const model = parseEpanet(text)
      setLoaded({ name, text, model, base: bounds(model), example })
      setSavedText(text)
      fileHandle.current = null
      lastOutBuf.current = outBuf
      setPast([])
      setFuture([])
      setDraft(null)
      setSelected(null)
      setPinned([])
      setProfFrom('')
      setProfTo('')
      setTraceFrom(null)
      setPick(null)
      setTool(null)
      setVisible(ALL_VISIBLE)
      setPeriod(0)
      setPlaying(false)
      setNotice(null)
      setCalib(false)
      setCalSource(null)
      const b = bounds(model)
      const pl: Placement = crs?.startsWith('EPSG:') ? { kind: 'epsg', code: crs } : crs === 'local' ? { kind: 'local' } : looksLikeLngLat(b) ? { kind: 'lnglat' } : { kind: 'local' }
      setPlacement(pl)
      setBasemap(pl.kind === 'local' ? 'none' : 'light')
      void save({ name, inpText: text, crs: pl.kind === 'epsg' ? pl.code : pl.kind, outBuf, example })
      if (outBuf) {
        try {
          const o = new EpanetOut(outBuf)
          if (o.nNodes !== model.nodes.size || o.nLinks !== model.links.size) throw new EpanetOutError('The results file is for a different network.')
          setOut(o)
          setRpt('')
          setRun({ status: 'done', seconds: null, fromFile: true })
          return
        } catch (e) {
          setNotice(`${(e as Error).message} Running the model here instead.`)
        }
      }
      await runModel(text)
    },
    [runModel],
  )

  const openFiles = useCallback(
    async (files: File[], handle: FileHandle | null = null) => {
      const proj = files.find((f) => /\.json$/i.test(f.name))
      if (proj && !files.some((f) => /\.inp$/i.test(f.name))) {
        const p = readProject(await proj.text())
        if ('error' in p) {
          setNotice(p.error)
          return
        }
        await restoreProject(p)
        await openModel(p.name, p.inp, null, p.crs)
        return
      }
      const inp = files.find((f) => /\.inp$/i.test(f.name))
      if (!inp) {
        setNotice('Choose an EPANET .inp file (and, if you have one, the .out from a run in EPANET).')
        return
      }
      const text = await inp.text()
      if (!looksLikeEpanet(text)) {
        setNotice(`${inp.name} isn’t an EPANET model. SWMM models open on the Saturday-SWMM start page.`)
        return
      }
      const outFile = files.find((f) => /\.out$/i.test(f.name))
      await openModel(inp.name, text, outFile ? await outFile.arrayBuffer() : null, null)
      if (handle && handle.name === inp.name) fileHandle.current = handle
    },
    [openModel],
  )

  // First visit: files handed over from the start page, else the model kept from last time.
  useEffect(() => {
    const picked = takeEpanetExample() // take it once: inside find() it was used up on the first card
    const ex = picked ? EXAMPLES.find((e) => e.key === picked) : undefined
    if (ex) {
      void (async () => {
        const text = await exampleText(ex)
        const x = await showcaseFor(ex, {})
        if (x) await restoreShared(ex.name, text, x)
        await openModel(ex.name, text, null, null, ex.key)
        if (x) applyShared(x)
      })()
      return
    }
    if (location.search) {
      const search = location.search
      void readShare(search)
        .then(async (sh) => {
          if (!sh) return
          navigate('/epanet', { replace: true })
          const wanted = new URLSearchParams(search).get('open')
          const e = EXAMPLES.find((x) => x.key === sh.example)
          const lx = await readShareExtras(search)
          const x = (e && (await showcaseFor(e, lx))) || lx
          const text = e ? await exampleText(e) : sh.inp
          if (!text) return setNotice('This share link names an example this version doesn’t have.')
          const name = e ? e.name : nameFrom(text)
          await restoreShared(name, text, x)
          if (e) await openModel(e.name, text, null, sh.crs, e.key)
          else await openModel(name, text, null, sh.crs)
          applyShared(x)
          if (e?.showcase?.scenarios && wanted) setOpenWanted({ model: e.name, slug: wanted, base: text, tour: e.showcase.scenarios })
        })
        .catch(() => setNotice('This share link is damaged: it may have been cut short when it was sent.'))
      return
    }
    const handed = takeHandedOff()
    if (handed) {
      void openFiles(handed)
      return
    }
    void loadSaved().then((s) => {
      if (s) void openModel(s.name, s.inpText, s.outBuf, s.crs, s.example ?? null)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Added layers and bookmarks are kept per model, in this browser.
  const modelName = loaded?.name ?? null
  useEffect(() => {
    setExtrasFor(null)
    setExtraLayers([])
    setBookmarks([])
    setKindStyle({})
    if (!modelName) return
    let live = true
    void loadExtras(modelName).then((x) => {
      if (!live) return
      setExtraLayers(x.layers as ExtraLayer[])
      setBookmarks(x.bookmarks)
      setKindStyle(x.styles ?? {})
      setExtrasFor(modelName)
    })
    return () => {
      live = false
    }
  }, [modelName])
  useEffect(() => {
    if (extrasFor && extrasFor === modelName) void saveExtras(extrasFor, { layers: extraLayers, bookmarks, styles: kindStyle })
  }, [extrasFor, modelName, extraLayers, bookmarks, kindStyle])

  // Scenarios, kept per model file. A saved set is used only if the open text is one of its scenarios.
  useEffect(() => {
    setScenFor(null)
    setScen(null)
    setCmp(null)
    if (!modelName) return
    let live = true
    const text = loadedRef.current?.text ?? ''
    void loadScenarios<ScenarioSet>(modelName).then((x) => {
      if (!live) return
      const hit = x?.items.find((i) => i.text === text)
      setScen(x && hit ? { ...x, active: hit.id, compare: x.compare === hit.id ? null : x.compare } : { items: [{ id: 'base', name: 'Base', text }], active: 'base', compare: null })
      setScenFor(modelName)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelName])
  // Edits change the active scenario.
  useEffect(() => {
    if (!scen || !loaded || scenFor !== loaded.name) return
    const a = scen.items.find((i) => i.id === scen.active)
    if (a && a.text !== loaded.text) setScen({ ...scen, items: scen.items.map((i) => (i.id === scen.active ? { ...i, text: loaded.text } : i)) })
  }, [loaded, scen, scenFor])
  useEffect(() => {
    if (scen && scenFor && scenFor === modelName) void saveScenarios(scenFor, scen.items.length > 1 ? scen : null)
  }, [scen, scenFor, modelName])
  // The scenario compared with: run it (results kept by text).
  const cmpCache = useRef(new Map<string, EpanetOut | null>())
  const cmpText = scen?.compare ? (scen.items.find((i) => i.id === scen.compare)?.text ?? null) : null
  useEffect(() => {
    if (!cmpText) {
      setCmp(null)
      return
    }
    const model = parseEpanet(cmpText)
    const cached = cmpCache.current.get(cmpText)
    if (cached !== undefined) {
      setCmp({ text: cmpText, model, out: cached })
      return
    }
    setCmp({ text: cmpText, model, out: null })
    let live = true
    void runEpanet(cmpText).then((r) => {
      let o: EpanetOut | null = null
      try {
        o = r.ok ? new EpanetOut(r.run.outBuf!) : null
      } catch {
        o = null
      }
      if (cmpCache.current.size > 8) cmpCache.current.clear()
      cmpCache.current.set(cmpText, o)
      if (live) setCmp({ text: cmpText, model, out: o })
      if (live && !o) setNotice(`The scenario compared with doesn’t run in EPANET${r.ok ? '' : `: ${r.error}`}`)
    })
    return () => {
      live = false
    }
  }, [cmpText])
  // The Problems limits (kept per model) set the compare table's low and high pressure.
  useEffect(() => {
    if (!loaded?.name || !scenOpen) return
    let live = true
    void loadKv<SavedLimits>(limitsKey(loaded.name)).then((x) => {
      if (!live) return
      const next = x ? { low: x.limits.lowPressure, high: x.limits.highPressure } : null
      setScenLimits((o) => (o?.low === next?.low && o?.high === next?.high ? o : next))
    })
    return () => {
      live = false
    }
  }, [loaded?.name, scenOpen])
  useEffect(() => setScenResults(new Map()), [scenLimits, loaded?.name])
  const switchScenario = (id: string) => {
    const l = loadedRef.current
    if (!scen || !l || id === scen.active) return
    const it = scen.items.find((i) => i.id === id)
    if (!it) return
    const items = scen.items.map((i) => (i.id === scen.active ? { ...i, text: l.text } : i))
    setScen({ ...scen, items, active: id, compare: scen.compare === id ? scen.active : scen.compare })
    setPast([])
    setFuture([])
    setSelected(null)
    const next = { ...l, text: it.text, model: parseEpanet(it.text), example: id === items[0].id ? l.example : null }
    loadedRef.current = next
    setLoaded(next)
    setOut(null)
    void save({ name: l.name, inpText: it.text, crs: placement.kind === 'epsg' ? placement.code : placement.kind, outBuf: null, example: next.example })
    void runModel(it.text)
  }
  /** A showcase's "Show me": load the scenario, then the colouring, time and place its story points at. */
  const showMe = (id: string, show: StoryShow) => {
    if (!scen) return
    const base = scen.items[0].id
    switchScenario(id)
    setScen((x) => (x ? { ...x, compare: show.vsBase && id !== base ? base : null } : x))
    if (show.n) setNodeVar(show.n)
    if (show.l) setLinkVar(show.l)
    setView('map')
    setPlaying(false)
    // Zoom to the place it happens, close enough to see the street, far enough to see the neighbours.
    const xy = show.at ? loaded?.model.coords.get(show.at) : undefined
    const at: { c?: [number, number]; z?: number } = xy && toLngLat ? { c: toLngLat(xy), z: 15.5 } : {}
    // A new scenario runs first: the time and place wait for its results (see pendingView).
    if (id === scen.active) {
      setPeriod(show.p)
      if (at.c && mapObj) mapObj.easeTo({ center: at.c, zoom: at.z, duration: 600 })
    } else pendingView.current = { p: show.p, ...at }
  }
  // A link that names one of an example's scenarios (&open=<its name in small letters with dashes>):
  // open it as its "Show me" does. Someone who has their own scenarios for the example keeps them, and gets this one added.
  const [openWanted, setOpenWanted] = useState<{ model: string; slug: string; base: string; tour: ShareScenarios } | null>(null)
  useEffect(() => {
    if (!openWanted || !scen || !out || scenFor !== openWanted.model || loaded?.name !== openWanted.model) return
    const r = withTourScenario(scen, openWanted.tour, openWanted.slug, openWanted.base)
    if (!r) {
      setOpenWanted(null)
      return
    }
    if (r.set !== scen) {
      setScen(r.set)
      return
    }
    setOpenWanted(null)
    setScenOpen(true)
    const show = storyFor(openWanted.model, openWanted.tour.items[0].name)?.lines[r.name]?.show
    if (show) showMe(r.id, show)
    else switchScenario(r.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openWanted, scen, scenFor, loaded, out])
  const newScenario = (name: string) => {
    const l = loadedRef.current
    if (!scen || !l) return
    const id = newScenarioId(scen)
    const items = [...scen.items.map((i) => (i.id === scen.active ? { ...i, text: l.text } : i)), { id, name, text: l.text, parent: scen.active, base: l.text } as TreeScenario]
    setScen({ items, active: id, compare: scen.active })
    setPast([])
    setFuture([])
    setLoaded({ ...l, example: null })
    setScenOpen(true)
  }

  // Coordinates → longitude/latitude for the map.
  useEffect(() => {
    if (!loaded) return
    let live = true
    void transformFor(placement, loaded.base).then((f) => live && setXf(f))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded?.name, loaded?.base, placement])

  // Editing: every change is new .inp text. Undo keeps the old text.
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const crsText = placement.kind === 'epsg' ? placement.code : placement.kind
  const setText = (text: string) => {
    const l = loadedRef.current
    if (!l) return
    const model = parseEpanet(text)
    const next = { ...l, text, model, example: null }
    loadedRef.current = next
    setLoaded(next)
    setOut(null)
    setRun({ status: 'running' })
    runSeq.current++
    void save({ name: l.name, inpText: text, crs: crsText, outBuf: null, example: null })
    window.clearTimeout(runTimer.current)
    runTimer.current = window.setTimeout(() => void runModel(text), 250)
  }
  const commit = (r: EditResult): boolean => {
    const l = loadedRef.current
    if (!l) return false
    if ('error' in r) {
      setNotice(r.error)
      return false
    }
    if (r.text === l.text) return false
    if (activeLocked) {
      setNotice('This scenario is locked. Unlock it in Scenarios to change it.')
      return false
    }
    if (readOnly) {
      setNotice('This link opened the model read only.')
      return false
    }
    setPast((p) => [...p.slice(-99), l.text])
    setFuture([])
    setNotice(null)
    void addVersion(l.name, l.text, 'While editing', 10 * 60e3).then((added) => added && setVersionCount((n) => Math.min(15, n + 1)))
    setText(r.text)
    return true
  }
  const undo = () => {
    const l = loadedRef.current
    if (!l || !past.length) return
    setFuture((f) => [l.text, ...f])
    setPast((p) => p.slice(0, -1))
    setText(past[past.length - 1])
  }
  const redo = () => {
    const l = loadedRef.current
    if (!l || !future.length) return
    setPast((p) => [...p, l.text])
    setFuture((f) => f.slice(1))
    setText(future[0])
  }
  const us0 = loaded ? ['CFS', 'GPM', 'MGD', 'IMGD', 'AFD'].includes((loaded.model.options.UNITS ?? 'GPM').toUpperCase()) : true
  /** Ground under a click, in the model's length units, else the nearest node's elevation. */
  const elevationAt = (e: EditClick, xy: XY): number => {
    if (e.ground != null) return Math.round((us0 ? e.ground / 0.3048 : e.ground) * 10) / 10
    let best = Infinity
    let el = 0
    for (const [id, c] of loadedRef.current?.model.coords ?? []) {
      const d = Math.hypot(c[0] - xy[0], c[1] - xy[1])
      const n = loadedRef.current!.model.nodes.get(id)
      if (d < best && n && typeof n.attrs.Elevation === 'number') {
        best = d
        el = n.attrs.Elevation
      }
    }
    return el
  }
  const lengthOf = (pts: [number, number][]): number => {
    if (!xf) return 100
    let len = 0
    for (let i = 1; i < pts.length; i++) {
      if (placement.kind !== 'local') len += metresBetween(pts[i - 1], pts[i]) / (us0 ? 0.3048 : 1)
      else {
        const a = xf.from(pts[i - 1])
        const b = xf.from(pts[i])
        len += Math.hypot(b[0] - a[0], b[1] - a[1])
      }
    }
    return Math.max(1, Math.round(len * 10) / 10)
  }
  const nodeLngLat = (id: string): [number, number] | null => {
    const c = loadedRef.current?.model.coords.get(id)
    return c && xf ? xf.to(c) : null
  }
  const pipeDefaults = () => {
    const hl = (loadedRef.current?.model.options.HEADLOSS ?? 'H-W').toUpperCase()
    return {
      Diameter: newDefaults.pipe.Diameter ?? lastPipe.current.Diameter ?? (us0 ? 8 : 200),
      Roughness: newDefaults.pipe.Roughness ?? lastPipe.current.Roughness ?? (hl === 'D-W' ? (us0 ? 0.5 : 0.15) : hl === 'C-M' ? 0.012 : 130),
    }
  }
  const onEditClick = (e: EditClick) => {
    const l = loadedRef.current
    if (!l || !xf) return
    if (extraTool === 'bends') return onBendClick(e)
    const m = l.model
    const xy = xf.from(e.lngLat)
    const t = editTool
    if (t === 'junction' || t === 'tank' || t === 'reservoir') {
      if (e.node) {
        setSelected({ kind: 'node', id: e.node })
        return
      }
      const id = nextId(m, ID_PREFIX[t])
      const elev = elevationAt(e, xy)
      if (t === 'junction' && e.link && m.links.get(e.link)?.kind === 'pipe') {
        if (commit(splitPipe(l.text, m, e.link, id, xy, fractionAlong(m, e.link, xy), elev))) setSelected({ kind: 'node', id })
        return
      }
      const jd = newDefaults.junction
      const attrs: Record<string, number | string> =
        t === 'reservoir'
          ? { 'Total head': Math.round(elev + (us0 ? 50 : 15)) }
          : t === 'junction'
            ? { Elevation: elev, ...(jd['Base demand'] != null ? { 'Base demand': Number((jd['Base demand'] / (us ? (TO_CFS[modelFlow] ?? 1) : 1)).toPrecision(6)) } : {}), ...(jd['Demand pattern'] ? { 'Demand pattern': jd['Demand pattern'] } : {}) }
            : { Elevation: elev }
      if (commit(addNode(l.text, t, id, xy, attrs))) setSelected({ kind: 'node', id })
      return
    }
    if (t === 'pipe' || t === 'pump' || t === 'valve') {
      if (!draft) {
        if (e.node) {
          setDraft({ kind: t, from: e.node, pts: [nodeLngLat(e.node) ?? e.lngLat] })
          return
        }
        if (t !== 'pipe') {
          setNotice(`Start a ${t} on a node.`)
          return
        }
        // A pipe can start anywhere: a new junction there.
        const id = nextId(m, 'J')
        if (commit(addNode(l.text, 'junction', id, xy, { Elevation: elevationAt(e, xy) }))) setDraft({ kind: t, from: id, pts: [e.lngLat] })
        return
      }
      const end = e.node
      if (!end) {
        if (draft.kind === 'pipe') setDraft({ ...draft, pts: [...draft.pts, e.lngLat] })
        return
      }
      if (end === draft.from) return
      const pts = [...draft.pts, nodeLngLat(end) ?? e.lngLat]
      const id = nextId(m, ID_PREFIX[draft.kind])
      const verts = draft.pts.slice(1).map((p) => xf.from(p))
      const attrs: Record<string, number | string> = draft.kind === 'pipe' ? { Length: lengthOf(pts), ...pipeDefaults() } : draft.kind === 'valve' ? { Diameter: pipeDefaults().Diameter, Type: newDefaults.valve.Type ?? 'PRV', Setting: newDefaults.valve.Setting ?? (us0 ? 50 : 35) } : {}
      if (commit(addLink(l.text, draft.kind, id, draft.from, end, verts, attrs))) setSelected({ kind: 'link', id })
      setDraft(null)
    }
  }
  // Bends: click a pipe to add one where you clicked, click a bend to take it out.
  const onBendClick = (e: EditClick) => {
    const l = loadedRef.current
    if (!l || !xf || !mapObj) return
    const m = l.model
    const click = mapObj.project(e.lngLat)
    // A click on a pipe only takes out that pipe's own bends (bends of other pipes can sit close by).
    const near = e.link ? [[e.link, m.vertices.get(e.link) ?? []] as const] : [...m.vertices]
    for (const [id, vs] of near) {
      const i = vs.findIndex((v) => {
        const q = mapObj.project(xf.to(v))
        return Math.hypot(q.x - click.x, q.y - click.y) < 9
      })
      if (i >= 0) {
        commit(setVertices(l.text, id, vs.filter((_, j) => j !== i)))
        return
      }
    }
    const link = e.link ? m.links.get(e.link) : undefined
    if (!link) return setToast('Click on a pipe to add a bend, or on a bend to take it out.')
    const a = m.coords.get(link.from)
    const b = m.coords.get(link.to)
    if (!a || !b) return
    const vs = m.vertices.get(link.id) ?? []
    const xy = xf.from(e.lngLat)
    const at = bendIndex([a, ...vs, b], xy)
    commit(setVertices(l.text, link.id, [...vs.slice(0, at), xy, ...vs.slice(at)]))
  }
  const bendDots = useMemo(() => (editing && extraTool === 'bends' && loaded && xf ? [...loaded.model.vertices.values()].flat().map((v) => xf.to(v)) : null), [editing, extraTool, loaded, xf])
  // The selection being edited: the many selected, else the one in the panel.
  const editKeys = (): string[] => (multi.size ? [...multi] : selected ? [selKey(selected.kind, selected.id)] : [])
  const manyFlow = us ? (TO_CFS[modelFlow] ?? 1) : 1
  const applyMany = (keys: string[], changes: { attr: string; value: ManyValue }[]) => {
    const l = loadedRef.current
    if (!l) return
    let r: ReturnType<typeof setMany> = { text: l.text }
    for (const c of changes) {
      if ('error' in r) break
      // Base demand is shown in cfs; the model keeps its own flow units.
      const v: ManyValue = c.attr !== 'Base demand' ? c.value : typeof c.value === 'number' ? c.value / manyFlow : typeof c.value === 'function' ? ((f) => (old: number | string | undefined) => Number(f(Number(old) * manyFlow)) / manyFlow)(c.value) : c.value
      r = setMany(r.text, l.model, keys, c.attr, v)
    }
    if (commit(r)) setToast(`Set ${changes.map((c) => c.attr.toLowerCase()).join(', ')} on ${keys.length.toLocaleString()} elements.`)
  }
  const reverseSel = (keys: string[]) => {
    const l = loadedRef.current
    const ids = keys.filter((k) => k.startsWith('link:')).map((k) => k.slice(5))
    if (l && ids.length && commit(reverseLinks(l.text, l.model, ids))) setToast(`Reversed ${ids.length.toLocaleString()} link${ids.length === 1 ? '' : 's'}.`)
  }
  const removeSel = (keys: string[]) => {
    const l = loadedRef.current
    if (!l) return
    const nodes = keys.filter((k) => k.startsWith('node:')).map((k) => k.slice(5))
    const links = keys.filter((k) => k.startsWith('link:')).map((k) => k.slice(5))
    let r: EditResult = links.length ? deleteLinks(l.text, l.model, links) : { text: l.text }
    if (!('error' in r) && nodes.length) r = deleteNodes(r.text, parseEpanet(r.text), nodes)
    if (commit(r)) {
      setMulti(new Set())
      setSelected(null)
    }
  }
  const copySel = () => {
    const l = loadedRef.current
    const keys = editKeys()
    if (!l || !xf || !mapObj || !keys.length) return
    const c = mapObj.getCenter()
    const p0 = mapObj.project(c)
    const a = xf.from([c.lng, c.lat])
    const b = mapObj.unproject([p0.x + 40, p0.y + 40])
    const bb = xf.from([b.lng, b.lat])
    const r = copyElements(l.text, l.model, keys, [bb[0] - a[0], bb[1] - a[1]])
    if (commit(r) && r.keys) {
      setMulti(new Set(r.keys))
      setSelected(null)
      setToast(`Copied ${r.keys.length.toLocaleString()} elements beside the originals.`)
    }
  }
  const joinJunction = (): string | null => {
    const keys = editKeys()
    if (keys.length !== 1 || !keys[0].startsWith('node:') || !loaded) return null
    const id = keys[0].slice(5)
    return loaded.model.nodes.get(id)?.kind === 'junction' ? id : null
  }
  const joinSel = () => {
    const l = loadedRef.current
    const j = joinJunction()
    if (!l || !j) return
    const r = joinPipes(l.text, l.model, j)
    if (commit(r) && r.id) {
      setMulti(new Set())
      setSelected({ kind: 'link', id: r.id })
    }
  }
  const lengthsFromMap = (keys: string[]) => {
    const l = loadedRef.current
    if (!l || !xf) return
    let t = l.text
    let n = 0
    for (const k of keys) {
      const lk = l.model.links.get(k.slice(5))
      const a = lk && l.model.coords.get(lk.from)
      const b = lk && l.model.coords.get(lk.to)
      if (!lk || !a || !b) continue
      const r = setAttr(t, l.model, { kind: 'link', id: lk.id }, 'Length', lengthOf([a, ...(l.model.vertices.get(lk.id) ?? []), b].map((q) => xf.to(q))))
      if ('error' in r) return setNotice(r.error)
      t = r.text
      n++
    }
    if (commit({ text: t })) setToast(`Lengths of ${n.toLocaleString()} pipes now follow the map.`)
  }
  const elevationsFromGround = async (keys: string[]) => {
    const l = loadedRef.current
    if (!l || !xf) return
    if (placement.kind === 'local') return setNotice('Give the model a coordinate system first (Model setup), so the ground can be looked up.')
    const ids = keys.filter((k) => k.startsWith('node:')).map((k) => k.slice(5)).filter((id) => l.model.coords.has(id))
    setToast(`Looking up the ground under ${ids.length.toLocaleString()} nodes…`)
    try {
      const pts = ids.map((id) => xf.to(l.model.coords.get(id)!))
      const at = await groundSampler(pts)
      let t = loadedRef.current!.text
      const m = loadedRef.current!.model
      ids.forEach((id, i) => {
        const g = at(pts[i][0], pts[i][1])
        if (!Number.isFinite(g)) return
        const r = setAttr(t, m, { kind: 'node', id }, 'Elevation', Math.round((us0 ? g / 0.3048 : g) * 10) / 10)
        if (!('error' in r)) t = r.text
      })
      if (commit({ text: t })) setToast(`Elevations of ${ids.length.toLocaleString()} nodes now come from the ground (USGS 3DEP / Terrarium).`)
    } catch {
      setNotice('Couldn’t reach the elevation tiles just now.')
    }
  }
  const onMoveNode = (id: string, ll: [number, number]) => {
    const l = loadedRef.current
    if (!l || !xf) return
    commit(moveNode(l.text, id, xf.from(ll)))
  }
  const deleteSelected = () => {
    const l = loadedRef.current
    if (!l || !selected) return
    if (commit(selected.kind === 'node' ? deleteNodes(l.text, l.model, [selected.id]) : deleteLinks(l.text, l.model, [selected.id]))) setSelected(null)
  }
  const onSetAttr = (sel: NonNullable<Selection>, attr: string, v: number | string) => {
    const l = loadedRef.current
    if (!l) return
    if (commit(setAttr(l.text, l.model, sel, attr, v)) && sel.kind === 'link' && l.model.links.get(sel.id)?.kind === 'pipe' && (attr === 'Diameter' || attr === 'Roughness') && typeof v === 'number') lastPipe.current[attr] = v
  }
  useEffect(() => {
    setMulti(new Set())
    setMenu(null)
    setLasso(false)
  }, [modelName])
  // L: select an area; Esc: stop.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === 'Escape') setLasso(false)
      else if ((e.key === 'l' || e.key === 'L') && !e.ctrlKey && !e.metaKey && !e.altKey && view === 'map' && !editing && loadedRef.current) setLasso((x) => !x)
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [view, editing])
  useEffect(() => {
    if (!editing) setExtraTool(null)
  }, [editing])
  // Fire flow results belong to one version of the model.
  useEffect(() => setFire(null), [loaded?.text])
  useEffect(() => {
    setCrit(null)
    setOps(null)
    setSurgeOpen(false)
    setSurge(null)
    setOverlay(null)
  }, [loaded?.text])
  // Esc cancels a link being drawn; leaving edit mode drops it.
  useEffect(() => {
    if (!draft) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setDraft(null)
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [draft])
  useEffect(() => {
    if (!editing) setDraft(null)
  }, [editing])
  useEffect(() => setDraft(null), [editTool])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 4000)
    return () => window.clearTimeout(t)
  }, [toast])

  const downloadInp = () => {
    const l = loadedRef.current
    if (!l) return
    download(l.name.replace(/\.inp$/i, '') + '.inp', l.text, 'text/plain')
  }

  /**
   * An example's ready-made tour, the first time it opens in this browser (no
   * scenarios kept for it yet): its scenarios, graphs and view, with anything a
   * share link carries on top. Null when there's nothing to add.
   */
  const showcaseFor = async (e: { name: string; showcase?: ShareExtras }, link: ShareExtras): Promise<ShareExtras | null> => {
    if (!e.showcase) return null
    if (link.scenarios || (await loadScenarios<ScenarioSet>(e.name))) return null
    return { ...e.showcase, ...Object.fromEntries(Object.entries(link).filter(([, v]) => v !== undefined && v !== false)) }
  }

  // Share links: what they carry beyond the model.
  const restoreShared = async (name: string, text: string, x: ShareExtras) => {
    if (x.scenarios && x.scenarios.items.length > 1) {
      const texts = x.scenarios.items.map((it) => applyPatch(text, it.patch))
      const ids = texts.map((_, i) => (i === 0 ? 'base' : `s${i}`))
      const items: TreeScenario[] = x.scenarios.items.map((it, i) => ({
        id: ids[i],
        name: it.name,
        text: texts[i],
        ...(i > 0 ? { parent: ids[it.parent ?? 0] ?? 'base', base: texts[it.parent ?? 0] ?? texts[0] } : {}),
        ...(it.notes ? { notes: it.notes } : {}),
      }))
      // The link's model is the one that opens, so it is the active scenario.
      const at = Math.max(0, texts.findIndex((t) => t === text))
      const cmp = x.scenarios.compare != null ? ids[x.scenarios.compare] : undefined
      await saveScenarios(name, { items, active: ids[at], compare: cmp && cmp !== ids[at] ? cmp : null })
    }
    for (const [k, v] of Object.entries(x.kv ?? {})) if (['graphs', 'profiles', 'problem-limits'].includes(k)) await saveKv(`${k}:${name}`, v)
    if (x.layers) {
      const have = await loadExtras(name)
      await saveExtras(name, { ...have, layers: mergeLayers(have.layers as Record<string, unknown>[], x.layers.layers), styles: { ...(have.styles ?? {}), ...((x.layers.styles ?? {}) as typeof have.styles) } })
    }
  }
  const applyShared = (x: ShareExtras) => {
    setReadOnly(Boolean(x.readOnly))
    setEmbed(Boolean(x.embed))
    if (x.scenarios && x.scenarios.items.length > 1 && !x.embed) setScenOpen(true)
    const v = x.view
    if (!v) return
    if (v.t && VIEWS.some((w) => w.id === v.t)) setView(v.t as View)
    if (v.n && (v.n === 'none' || (NODE_VARS as string[]).includes(v.n))) setNodeVar(v.n as NodeVar | 'none')
    if (v.l && (v.l === 'none' || (LINK_VARS as string[]).includes(v.l))) setLinkVar(v.l as LinkVar | 'none')
    if (v.pf) setProfFrom(v.pf)
    if (v.b && v.b in BASEMAP_CREDIT) setBasemap(v.b as Basemap)
    if (v.pt) setProfTo(v.pt)
    if (v.s) {
      const k = splitKey(v.s)
      setSelected({ kind: k.kind, id: k.id })
    }
    pendingView.current = v
  }
  // The time and map position wait for the results and the map.
  useEffect(() => {
    const v = pendingView.current
    if (!v || !out || !mapObj) return
    pendingView.current = null
    if (typeof v.p === 'number') setPeriod(Math.max(0, Math.min(out.periods - 1, v.p)))
    if (v.c && typeof v.z === 'number') window.setTimeout(() => mapObj.jumpTo({ center: v.c!, zoom: v.z! }), 300)
  }, [out, mapObj])
  const buildLink = async (o: ShareOptions, asEmbed: boolean): Promise<string> => {
    const l = loadedRef.current
    if (!l) return ''
    const crs = placement.kind === 'epsg' ? placement.code : null
    const x: ShareExtras = { readOnly: o.readOnly, embed: asEmbed }
    if (o.view) {
      const v: ShareView = { t: view, p: period, n: nodeVar, l: linkVar }
      if (selected) v.s = selKey(selected.kind, selected.id)
      if (basemap !== 'none') v.b = basemap
      if (view === 'profile' && profFrom && profTo) [v.pf, v.pt] = [profFrom, profTo]
      if (mapObj) {
        const c = mapObj.getCenter()
        v.c = [Number(c.lng.toFixed(6)), Number(c.lat.toFixed(6))]
        v.z = Number(mapObj.getZoom().toFixed(2))
      }
      x.view = v
    }
    if (o.scenarios && scen && scen.items.length > 1) {
      const items = scen.items as TreeScenario[]
      const textOf = (it: TreeScenario) => (it.id === scen.active ? l.text : it.text)
      const sc: ShareScenarios = {
        active: items.findIndex((i) => i.id === scen.active),
        ...(scen.compare && items.some((i) => i.id === scen.compare) ? { compare: items.findIndex((i) => i.id === scen.compare) } : {}),
        items: items.map((it) => ({
          name: it.name,
          ...(it.parent ? { parent: Math.max(0, items.findIndex((p) => p.id === it.parent)) } : {}),
          ...(it.notes ? { notes: it.notes } : {}),
          patch: patchOf(l.text, textOf(it)),
        })),
      }
      x.scenarios = sc
    }
    if (o.saved) {
      const kv: Record<string, unknown> = {}
      for (const k of ['graphs', 'profiles', 'problem-limits']) {
        const v = await loadKv<unknown>(`${k}:${l.name}`)
        if (v != null) kv[k] = v
      }
      x.kv = kv
    }
    if (o.layers) {
      const { layers } = layersForLink(extraLayers as unknown as Record<string, unknown>[])
      x.layers = { layers, ...(Object.keys(kindStyle).length ? { styles: kindStyle as Record<string, unknown> } : {}) }
    }
    const hash = await shareHashWith(l.example ? { example: l.example, crs } : { inp: l.text, crs }, x)
    return `${window.location.origin}${window.location.pathname}${hash}`
  }

  // Save menu.
  const chooseFiles = async () => {
    if (!canPickFiles()) return input.current?.click()
    const hs = await pickOpen()
    if (!hs?.length) return
    const files = await Promise.all(hs.map((h) => h.getFile()))
    await openFiles(files, hs.find((h) => /\.inp$/i.test(h.name)) ?? null)
  }
  const markSaved = (text: string, how: string) => {
    const l = loadedRef.current
    if (!l) return
    setSavedText(text)
    void addVersion(l.name, text, how).then((added) => added && setVersionCount((n) => Math.min(15, n + 1)))
  }
  const saveAs = async () => {
    const l = loadedRef.current
    if (!l) return
    if (!canPickFiles()) {
      download(l.name.replace(/\.inp$/i, '') + '.inp', l.text, 'text/plain')
      markSaved(l.text, 'Saved')
      return
    }
    const h = await pickSave(l.name)
    if (!h) return
    if (await writeHandle(h, l.text)) {
      fileHandle.current = h
      markSaved(l.text, `Saved to ${h.name}`)
      setToast(`Saved to ${h.name}.`)
    } else setNotice('The browser wouldn’t write that file. Try Save as again, or use the downloaded copy.')
  }
  const saveNow = async () => {
    const l = loadedRef.current
    if (!l) return
    if (fileHandle.current) {
      if (await writeHandle(fileHandle.current, l.text)) {
        markSaved(l.text, `Saved to ${fileHandle.current.name}`)
        setToast(`Saved to ${fileHandle.current.name}.`)
        return
      }
      fileHandle.current = null
    }
    if (canPickFiles()) return saveAs()
    downloadInp()
    markSaved(l.text, 'Saved')
  }
  const onSave = async (a: SaveAction) => {
    const l = loadedRef.current
    if (!l) return
    if (a === 'save') return saveNow()
    if (a === 'saveAs') return saveAs()
    if (a === 'versions') return setVersionsOpen(true)
    if (a === 'project') {
      download(`${baseName(l.name)}.epanet.json`, await projectText(l.name, l.text, placement.kind === 'epsg' ? placement.code : placement.kind), 'application/json')
      setToast('Project saved. Open it with Open to get everything back.')
      return
    }
    if (a === 'scenario' && scen) {
      const it = scen.items.find((i) => i.id === scen.active)
      download(`${baseName(l.name)}-${(it?.name ?? 'scenario').replace(/[^\w-]+/g, '_')}.inp`, l.text, 'text/plain')
      return
    }
    if (a === 'results') {
      if (rpt) download(`${baseName(l.name)}.rpt`, rpt, 'text/plain')
      const buf = lastOutBuf.current
      if (buf) {
        const url = URL.createObjectURL(new Blob([buf], { type: 'application/octet-stream' }))
        const el = document.createElement('a')
        el.href = url
        el.download = `${baseName(l.name)}.out`
        document.body.appendChild(el)
        el.click()
        el.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    }
  }
  const dirtyCount = useMemo(() => {
    if (!loaded || savedText == null || savedText === loaded.text) return 0
    return Math.max(1, inputChanges(parseEpanet(savedText), loaded.model).count)
  }, [loaded, savedText])
  useEffect(() => {
    if (!loaded?.name) return
    let live = true
    void loadVersions(loaded.name).then((v) => live && setVersionCount(v.length))
    return () => {
      live = false
    }
  }, [loaded?.name])
  useEffect(() => {
    if (!dirtyCount) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirtyCount])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.key !== 's' && e.key !== 'S') || !loadedRef.current) return
      e.preventDefault()
      void (e.shiftKey ? saveAs() : saveNow())
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  // Scenario tree actions.
  const scenText = (id: string) => (scen && id === scen.active ? (loadedRef.current?.text ?? '') : (scen?.items.find((i) => i.id === id)?.text ?? ''))
  const scenLim = scenLimits ?? { low: DEFAULT_LIMITS(us).lowPressure, high: DEFAULT_LIMITS(us).highPressure }
  const reportScenarios = (() => {
    if (!scen || scen.items.length < 2) return null
    const have = scen.items.map((i) => ({ name: i.name, r: scenResults.get(scenText(i.id)) })).filter((x) => x.r && x.r !== 'running' && x.r !== 'error')
    if (have.length < 2) return null
    const nums = have.map((x) => x.r as Exclude<ScenarioResult, 'running' | 'error'>)
    return { names: have.map((x) => x.name), rows: compareRows(nums, { p: out?.pressureUnit ?? 'psi', v: us ? 'ft/s' : 'm/s', l: us ? 'ft' : 'm', q: out?.flowUnit ?? 'cfs' }, scenLim.low, scenLim.high) }
  })()
  const runAll = () => {
    const l = loadedRef.current
    if (!scen || !l) return
    const todo = [...new Set(scen.items.map((i) => scenText(i.id)))].filter((t) => {
      const r = scenResults.get(t)
      return !r || r === 'error'
    })
    if (!todo.length) {
      setToast('Every scenario already has results.')
      return
    }
    setRunningAll(true)
    setScenResults((m) => {
      const n = new Map(m)
      todo.forEach((t) => n.set(t, 'running'))
      return n
    })
    const lim = scenLim
    void runMany(
      todo.length,
      (i) => todo[i],
      (i, r) => {
        let v: ScenarioResult = 'error'
        try {
          if (r.ok) v = scenarioNumbers(parseEpanet(todo[i]), new EpanetOut(r.run.outBuf!), lim.low, lim.high)
        } catch {
          v = 'error'
        }
        setScenResults((m) => new Map(m).set(todo[i], v))
      },
    ).finally(() => setRunningAll(false))
  }
  const updateScenario = (id: string) => {
    const l = loadedRef.current
    if (!scen || !l) return
    const next = updateFromParent(scen, id, l.text)
    if (next === scen) return
    const it = next.items.find((i) => i.id === id)!
    if (id === scen.active) {
      // Keep the active text in step through an edit, so Undo takes it back.
      setScen({ ...next, items: next.items.map((i) => (i.id === id ? { ...i, text: l.text } : i)) })
      commit({ text: it.text })
    } else setScen(next)
    setToast(`${it.name} now has its parent’s latest changes, and keeps its own.`)
  }
  const shareScenario = async (id: string) => {
    const text = scenText(id)
    const hash = await shareHash({ inp: text, crs: placement.kind === 'epsg' ? placement.code : null })
    const url = `${window.location.origin}${window.location.pathname}${hash}`
    if (url.length > MAX_LINK) {
      setNotice(`This scenario is too big for a link (${Math.round(url.length / 1000)} KB). Use .inp and send the file instead.`)
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      setToast('Link copied. It opens this scenario as its own model.')
    } catch {
      window.prompt('Copy this link', url)
    }
  }

  // Playback.
  useEffect(() => {
    if (!playing || !out) return
    const t = window.setInterval(() => setPeriod((p) => (p + 1 >= out.periods ? 0 : p + 1)), 400 / speed)
    return () => window.clearInterval(t)
  }, [playing, out, speed])

  const nodeOrder = useMemo(() => (out ? out.nodeIds : loaded ? [...loaded.model.nodes.keys()] : []), [out, loaded])
  const linkOrder = useMemo(() => (out ? out.linkIds : loaded ? [...loaded.model.links.keys()] : []), [out, loaded])
  const hasQuality = Boolean(out && out.qualityKind !== 'none')
  const nv = nodeVar === 'quality' && !hasQuality ? 'none' : nodeVar
  const lv = linkVar === 'quality' && !hasQuality ? 'none' : linkVar

  // Comparing: the map shows this scenario minus the other, matched by ID.
  const cmpOut = scen?.compare && cmp?.out ? cmp.out : null
  // Runs already done count for the compare table.
  const hasScen = Boolean(scen)
  useEffect(() => {
    if (!hasScen) return
    const lim = scenLimits ?? { low: DEFAULT_LIMITS(us).lowPressure, high: DEFAULT_LIMITS(us).highPressure }
    const add: [string, EpModel, EpanetOut][] = []
    if (out && loaded) add.push([loaded.text, loaded.model, out])
    if (cmpOut && cmp) add.push([cmp.text, cmp.model, cmpOut])
    if (!add.length) return
    setScenResults((m) => {
      const todo = add.filter(([t]) => {
        const r = m.get(t)
        return !r || r === 'running'
      })
      if (!todo.length) return m
      const n = new Map(m)
      for (const [t, mo, o] of todo) n.set(t, scenarioNumbers(mo, o, lim.low, lim.high))
      return n
    })
  }, [out, loaded, cmpOut, cmp, hasScen, scenLimits, us])
  const nodeScale = useMemo(() => (out && nv !== 'none' && nodeGrad ? scaleOver(out, 'node', nv, false, nodeGrad) : null), [out, nv, nodeGrad])
  const linkScale = useMemo(() => (out && lv !== 'none' && linkGrad ? scaleOver(out, 'link', lv, lv === 'flow', linkGrad) : null), [out, lv, linkGrad])
  const cmpName = scen?.items.find((x) => x.id === scen.compare)?.name ?? ''
  const showFire = Boolean(fireOpen && fire && out)
  const valves = useMemo(() => (loaded ? readValves(loaded.text) : new Map<string, Set<string>>()), [loaded])
  const valveDots = useMemo(() => (loaded && toLngLat && valves.size ? valveMarkers(loaded.model, valves, toLngLat) : undefined), [loaded, toLngLat, valves])
  // Worst and Range need the map's own results colours (not a comparison, fire flow or a tool's).
  const showBusy = overlay ? 'A tool is colouring the map just now.' : showFire ? 'Fire flow is colouring the map just now.' : cmpOut ? 'Comparing scenarios: the map shows the change at each time.' : null
  const mode: ShowMode = showBusy || !out ? 'now' : showMode
  const nodeShow = useMemo(() => (out && nv !== 'none' && mode !== 'now' ? showValues(out, 'node', nv, mode) : null), [out, nv, mode])
  const linkShow = useMemo(() => (out && lv !== 'none' && mode !== 'now' ? showValues(out, 'link', lv, mode) : null), [out, lv, mode])
  const nodeColoring = useMemo<Coloring | null>(() => {
    if (overlay?.nodes) return overlay.nodes.coloring
    if (showFire && fire) return { range: [0, fire.cap], abs: false, unit: flowUnit, label: `fire flow available at ${fmt(fire.residual)} ${us ? 'psi' : 'm'}`, scale: fireScale(fire.required, fire.cap) }
    if (!out || nv === 'none') return null
    const label = nv === 'quality' ? qualityLabel(out) : VAR_LABEL[nv]
    if (cmpOut) {
      const r = differenceRange(out, cmpOut, 'node', nv)
      return { range: r, abs: false, unit: out.unit('node', nv), label: `change in ${label.toLowerCase()} vs ${cmpName}`, scale: divergingScale(r, nv === 'pressure' ? (us ? 1 : 0.7) : 0) }
    }
    if (nodeShow) {
      const [lo, hi] = valueExtent(nodeShow)
      return { range: mode === 'range' ? [0, hi] : [lo, hi], abs: false, unit: out.unit('node', nv), label: showLabel(out, 'node', nv, mode, label), scale: mode === 'range' ? null : nodeScale }
    }
    return { range: out.range('node', nv), abs: false, unit: out.unit('node', nv), label, scale: nodeScale }
  }, [out, nv, nodeScale, cmpOut, cmpName, us, showFire, fire, flowUnit, overlay, nodeShow, mode])
  const linkColoring = useMemo<Coloring | null>(() => {
    if (overlay?.links) return overlay.links.coloring
    if (!out || lv === 'none') return null
    const label = lv === 'quality' ? qualityLabel(out) : VAR_LABEL[lv]
    if (cmpOut) {
      const r = differenceRange(out, cmpOut, 'link', lv, lv === 'flow')
      return { range: r, abs: false, unit: out.unit('link', lv), label: `change in ${label.toLowerCase()}${lv === 'flow' ? ' (either direction)' : ''} vs ${cmpName}`, scale: divergingScale(r, 0) }
    }
    if (linkShow) {
      const [lo, hi] = valueExtent(linkShow)
      return { range: mode === 'range' ? [0, hi] : [lo, hi], abs: false, unit: out.unit('link', lv), label: showLabel(out, 'link', lv, mode, label), scale: mode === 'range' ? null : linkScale }
    }
    return { range: out.range('link', lv, lv === 'flow'), abs: lv === 'flow', unit: out.unit('link', lv), label, scale: linkScale }
  }, [out, lv, linkScale, cmpOut, cmpName, overlay, linkShow, mode])
  const p = out ? Math.min(period, out.periods - 1) : 0
  const nodeValues = useMemo(() => (overlay?.nodes && out ? Float32Array.from(out.nodeIds, (id) => overlay.nodes!.values.get(id) ?? NaN) : showFire && fire && out ? Float32Array.from(out.nodeIds, (id) => fire.results.get(id)?.available ?? NaN) : nodeShow ? nodeShow : out && nv !== 'none' ? (cmpOut ? differences(out, cmpOut, 'node', nv, p) : out.values('node', nv, p)) : null), [out, nv, p, cmpOut, showFire, fire, overlay, nodeShow])
  const linkValues = useMemo(() => (overlay?.links && out ? Float32Array.from(out.linkIds, (id) => overlay.links!.values.get(id) ?? NaN) : linkShow ? linkShow : out && lv !== 'none' ? (cmpOut ? differences(out, cmpOut, 'link', lv, p, lv === 'flow') : out.values('link', lv, p)) : null), [out, lv, p, cmpOut, overlay, linkShow])
  // Values as labels, in the colouring's units.
  const valueText = useMemo(() => {
    if (!valueLabels) return null
    const one = (vals: Float32Array | null, c: Coloring | null, order: string[]) => {
      if (!vals || !c) return undefined
      const idx = new Map(order.map((id, i) => [id, i]))
      const u = c.unit ? ` ${c.unit}` : ''
      return (id: string) => {
        const v = vals[idx.get(id) ?? -1]
        return v == null || !Number.isFinite(v) ? '' : c.names ? (c.names[Math.round(v)] ?? fmt(v)) : `${fmt(v)}${u}`
      }
    }
    return { node: one(nodeValues, nodeColoring, nodeOrder), link: one(linkValues, linkColoring, linkOrder) }
  }, [valueLabels, nodeValues, linkValues, nodeColoring, linkColoring, nodeOrder, linkOrder])
  // Contour bands of the node colouring (plain ramps only), over junctions.
  const contourWhat = nodeColoring && !nodeColoring.scale && !nodeColoring.names ? nodeColoring.label.replace(/ over the run.*$/, '') : null
  const contours = useMemo(() => {
    if (!contoursOn || !contourWhat || !nodeValues || !nodeColoring || !toLngLat || !loaded || placement.kind === 'local') return null
    const pts = nodeOrder.flatMap((id, i) => {
      const xy = loaded.model.coords.get(id)
      if (!xy || loaded.model.nodes.get(id)?.kind !== 'junction') return []
      const [x, y] = toLngLat(xy)
      return [{ x, y, v: nodeValues[i] }]
    })
    // Over the junctions' own spread: a reservoir's 0 psi would wash every band out.
    const [lo, hi] = valueExtent(pts.map((q) => q.v))
    return contourBands(pts, lo, hi)
  }, [contoursOn, contourWhat, nodeValues, nodeColoring, toLngLat, loaded, nodeOrder, placement])
  const linkFlows = useMemo(() => (out && flowArrows ? out.values('link', 'flow', p) : null), [out, flowArrows, p])
  // The network's extent in longitude/latitude (for Add a layer and the whole-network button).
  const extent = useMemo<[number, number, number, number] | null>(() => {
    const b = loaded && toLngLat && placement.kind !== 'local' ? bounds(loaded.model) : null
    if (!b || !toLngLat) return null
    const c = [toLngLat([b[0], b[1]]), toLngLat([b[2], b[3]]), toLngLat([b[0], b[3]]), toLngLat([b[2], b[1]])]
    return [Math.min(...c.map((x) => x[0])), Math.min(...c.map((x) => x[1])), Math.max(...c.map((x) => x[0])), Math.max(...c.map((x) => x[1]))]
  }, [loaded, toLngLat, placement])
  const fitAll = () => {
    if (!mapObj || !loaded || !toLngLat) return
    const b = bounds(loaded.model)
    if (!b) return
    const c = [toLngLat([b[0], b[1]]), toLngLat([b[2], b[3]])]
    mapObj.fitBounds(
      [
        [Math.min(c[0][0], c[1][0]), Math.min(c[0][1], c[1][1])],
        [Math.max(c[0][0], c[1][0]), Math.max(c[0][1], c[1][1])],
      ],
      { padding: 50, maxZoom: 18, duration: 600, pitch: mapObj.getPitch(), bearing: 0 },
    )
  }
  const toggleRecording = async () => {
    if (recording) {
      const r = recording
      setRecording(null)
      const blob = await r.stop()
      if (blob) {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${(loaded?.name ?? 'map').replace(/\.inp$/i, '')}-map.webm`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      } else setNotice('The recording came out empty.')
      return
    }
    const r = startRecording(mapBox.current)
    if (!r) setNotice('This browser can’t record the map. Try Chrome, Edge or Firefox.')
    else setRecording(r)
  }

  const nodeOpts: [NodeVar | 'none', string][] = [['none', 'Type'], ...COLOUR_NODE.filter((v) => v !== 'quality' || hasQuality).map((v) => [v, v === 'quality' ? qualityLabel(out) : VAR_LABEL[v]] as [NodeVar, string])]
  const linkOpts: [LinkVar | 'none', string][] = [['none', 'Type'], ...COLOUR_LINK.filter((v) => v !== 'quality' || hasQuality).map((v) => [v, v === 'quality' ? qualityLabel(out) : VAR_LABEL[v]] as [LinkVar, string])]

  // Tools: the profile path and a downstream trace are drawn over the network.
  const profilePath = useMemo(
    () => (loaded && profFrom && profTo ? (routeVia(loaded.model, [profFrom, ...profVia, profTo], out ? { out, period: p } : null, profFollow)?.path ?? null) : null),
    [loaded, profFrom, profTo, profVia, out, p, profFollow],
  )
  const trace = useMemo(() => (loaded && out && traceFrom ? traceDownstream(loaded.model, out, p, traceFrom) : null), [loaded, out, p, traceFrom])
  const highlight = useMemo<Highlight>(() => {
    if (overlay?.outline) return overlay.outline
    if (trace) return trace
    if (profilePath) return { nodes: new Set(profilePath.map((s) => s.node)), links: new Set(profilePath.flatMap((s) => (s.link ? [s.link] : []))) }
    return null
  }, [trace, profilePath, overlay])

  const onMapSelect = (s: Selection) => {
    setSelected(s)
    // A plain click starts a new selection (as on the SWMM map); Shift or Ctrl adds to it.
    if (!pick && multi.size) setMulti(new Set())
    if (!pick || s?.kind !== 'node') return
    if (pick === 'trace') {
      setTraceFrom(s.id)
      setPick(null)
    } else if (pick === 'from') {
      setProfFrom(s.id)
      if (profTo && profTo !== s.id) {
        setPick(null)
        setView('profile')
      } else setPick('to')
    } else {
      setProfTo(s.id)
      if (profFrom && profFrom !== s.id) {
        setPick(null)
        setView('profile')
      } else setPick('from')
    }
  }
  const goTo = (s: NonNullable<Selection>) => {
    setSelected(s)
    setFocus({ ...s, seq: Date.now() })
    setView('map')
  }
  // The Shift-click path, while it is still exactly what's selected.
  const activePath = pathSel && selected?.kind === 'node' && selected.id === pathSel.end && multi.size === pathSel.keys.length && pathSel.keys.every((k) => multi.has(k)) ? pathSel : null
  /** Shift-click a node with one node selected: select the path between them (as Profile finds it). Shift-click on to extend it. */
  const selectPathTo = (target: string): boolean => {
    if (!loaded) return false
    const extending = activePath && activePath.end !== target && !activePath.keys.includes(selKey('node', target))
    const one = multi.size === 0 || (multi.size === 1 && selected != null && multi.has(selKey(selected.kind, selected.id)))
    const start = extending ? activePath.start : selected?.kind === 'node' && one ? selected.id : null
    if (!start || start === target) return false
    const via = extending ? [...activePath.via, activePath.end] : []
    const route = routeVia(loaded.model, [start, ...via, target], out ? { out, period: p } : null, profFollow)?.path ?? null
    if (!route) {
      setToast(`No pipe route from ${start} to ${target}.`)
      return true
    }
    const keys = [...new Set([...route.map((r) => selKey('node', r.node)), ...route.flatMap((r) => (r.link ? [selKey('link', r.link)] : []))])]
    const links = route.filter((r) => r.link).length
    setPathSel({ start, via, end: target, keys, links })
    setMulti(new Set(keys))
    setSelected({ kind: 'node', id: target })
    setToast(extending ? `Path ${start} → ${target}: ${links} links.` : `Path ${start} → ${target}: ${links} link${links === 1 ? '' : 's'}. Right-click it for its profile. Shift-click on to extend it.`)
    return true
  }
  const pathProfile = (pth: { start: string; via: string[]; end: string }) => {
    setTraceFrom(null)
    setPick(null)
    setProfFrom(pth.start)
    setProfVia(pth.via)
    setProfTo(pth.end)
    setView('profile')
  }
  const onMapToggle = (s: NonNullable<Selection>, how: 'shift' | 'ctrl') => {
    if (how === 'shift' && s.kind === 'node' && !pick && selectPathTo(s.id)) return
    if (how === 'shift' && pick && s.kind === 'node') return onMapSelect(s)
    toggleMulti(s)
  }
  const toggleMulti = (s: NonNullable<Selection>) =>
    setMulti((m) => {
      const n = new Set(m)
      if (!n.size && selected && !(selected.kind === s.kind && selected.id === s.id)) n.add(selKey(selected.kind, selected.id))
      const k = selKey(s.kind, s.id)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  const copyText = (t: string) => {
    void navigator.clipboard?.writeText(t).then(
      () => setToast('Copied.'),
      () => setToast('This browser didn’t allow copying.'),
    )
  }
  const menuHeadline = (s: Selection) => {
    if (!s || !loaded) return 'Map'
    const kind = (s.kind === 'node' ? loaded.model.nodes.get(s.id)?.kind : loaded.model.links.get(s.id)?.kind) ?? s.kind
    const bits = [`${kind} ${s.id}`]
    const d = s.kind === 'link' ? loaded.model.links.get(s.id)?.attrs.Diameter : undefined
    if (typeof d === 'number' && kind === 'pipe') bits.push(`${fmt(d)} ${us ? 'in' : 'mm'}`)
    const vals = s.kind === 'node' ? nodeValues : linkValues
    const c = s.kind === 'node' ? nodeColoring : linkColoring
    const i = (s.kind === 'node' ? nodeOrder : linkOrder).indexOf(s.id)
    const v = vals && i >= 0 ? vals[i] : NaN
    if (c && Number.isFinite(v) && !c.names) bits.push(`${fmt(v)} ${c.unit}${mode === 'worst' ? ' worst' : mode === 'range' ? ' swing' : ''}`.trim())
    return bits.join(' · ')
  }
  const menuActs: MenuActions = {
    open: (s) => setSelected(s),
    graph: (s) => {
      pin(s)
      setToast(`${s.id} added to Graphs.`)
    },
    profile: (id, end) => {
      setTraceFrom(null)
      setPick(null)
      if (end === 'from') {
        setProfFrom(id)
        if (profTo && profTo !== id) setView('profile')
        else {
          setProfTo('')
          setPick('to')
        }
      } else {
        setProfTo(id)
        if (profFrom && profFrom !== id) setView('profile')
        else setPick('from')
      }
    },
    table: (s) => {
      if (!loaded) return
      setMulti(new Set([selKey(s.kind, s.id)]))
      const k = s.kind === 'node' ? loaded.model.nodes.get(s.id)?.kind : loaded.model.links.get(s.id)?.kind
      if (k) setTableKind({ kind: k, seq: Date.now() })
      setView('table')
    },
    connected: (s, how) => {
      if (!loaded) return
      if (how === 'size') {
        setMulti(new Set(sameSizePipes(loaded.model, s.id).map((id) => selKey('link', id))))
        return
      }
      if (!out) return
      let start = s.id
      if (s.kind === 'link') {
        const l = loaded.model.links.get(s.id)
        const q = out.values('link', 'flow', p)[out.linkIds.indexOf(s.id)] ?? 0
        if (!l) return
        start = q >= 0 === (how === 'down') ? l.to : l.from
      }
      const t = traceFlow(loaded.model, out, p, start, how)
      const keys = [...[...t.nodes].map((id) => selKey('node', id)), ...[...t.links].map((id) => selKey('link', id))]
      if (s.kind === 'link') keys.push(selKey('link', s.id))
      setMulti(new Set(keys))
      setToast(`${keys.length.toLocaleString()} elements ${how === 'down' ? 'downstream' : 'upstream'}, following the flow at ${clock(out.time(p))} h.`)
    },
    area: () => setLasso(true),
    edit: (s) => {
      setSelected(s)
      setEditing(true)
      setEditTool('select')
    },
    scenario: (s) => {
      if (!scen) return setScenOpen(true)
      newScenario(`Change at ${s.id}`)
      setSelected(s)
      setEditing(true)
      setEditTool('select')
    },
    copy: copyText,
    clear: () => {
      setMulti(new Set())
      setSelected(null)
    },
  }
  const onTool = (t: ToolAction) => {
    setPick(null)
    if (t === 'select') {
      setTool(null)
      setLasso(true)
      return
    }
    if (t === 'distance' || t === 'area') {
      setTool(t)
      return
    }
    setTool(null)
    const closePanels = () => {
      setFireOpen(false)
      setCrit(null)
      setOps(null)
      setCalib(false)
      setValvesOpen(false)
      setPressureOpen(false)
      setDesignOpen(false)
      setQaOpen(false)
      setPumpsOpen(false)
      setQualityOpen(false)
      setAskOpen(false)
      setSurgeOpen(false)
    }
    if (t === 'surge') {
      closePanels()
      setCrit(null)
      setOps(null)
      setCalib(false)
      setSurgeOpen(true)
      setSelected(null)
    } else if (t === 'fire') {
      closePanels()
      setCrit(null)
      setOps(null)
      setFireOpen(true)
      setSelected(null)
    } else if (t === 'critical') {
      closePanels()
      setOps(null)
      setCalib(false)
      setCrit({ mode: 'all' })
      setSelected(null)
    } else if (t === 'import' || t === 'streets') {
      if (placement.kind === 'local') setNotice('Give the model a coordinate system first (Model setup), so new pipes land in the right place.')
      else setBuilding(t === 'import' ? 'file' : 'streets')
    } else if (t === 'demands') {
      if (placement.kind === 'local' || !toLngLat) setNotice('Give the model a coordinate system first (Model setup), so customer points line up with it.')
      else setDemandsOpen(true)
    } else if (t === 'ask') {
      closePanels()
      setAskOpen(true)
    } else if (t === 'quality') {
      closePanels()
      setQualityOpen(true)
    } else if (t === 'pumps') {
      closePanels()
      setPumpsOpen(true)
    } else if (t === 'qa') {
      closePanels()
      setQaOpen(true)
    } else if (t === 'design') {
      closePanels()
      setDesignOpen(true)
    } else if (t === 'pressure') {
      closePanels()
      setPressureOpen(true)
      setSelected(null)
    } else if (t === 'valves') {
      closePanels()
      setValvesOpen(true)
      setSelected(null)
    } else if (t === 'calibrate') {
      closePanels()
      setCrit(null)
      setOps(null)
      setCalib(true)
      setSelected(null)
    } else if (t === 'ops') {
      closePanels()
      setFireOpen(false)
      setCrit(null)
      setOps('tanks')
      setSelected(null)
    } else if (t === 'place') setPlaceOpen(true)
    else if (t === 'record') void toggleRecording()
    else if (t === 'print') setPrintOpen(true)
    else if (t === 'trace') {
      if (selected?.kind === 'node') setTraceFrom(selected.id)
      else setPick('trace')
    } else if (t === 'profile') {
      setTraceFrom(null)
      if (selected?.kind === 'node') {
        setProfFrom(selected.id)
        setProfTo('')
        setPick('to')
      } else {
        setProfFrom('')
        setProfTo('')
        setPick('from')
      }
    }
  }
  const pin = (s: NonNullable<Selection>) => setPinned((ps) => (ps.some((x) => x.kind === s.kind && x.id === s.id) ? ps : [...ps, s]))

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void openFiles([...e.dataTransfer.files])
  }

  const setCrs = async (code: string) => {
    if (!loaded) return
    const v = code.trim()
    if (!v || /^local$/i.test(v)) {
      setPlacement({ kind: 'local' })
      setBasemap('none')
    } else if (/^(4326|EPSG:4326|lon|lng)/i.test(v)) {
      setPlacement({ kind: 'lnglat' })
      setBasemap((b) => (b === 'none' ? 'light' : b))
    } else {
      const c = await findCrs(v)
      if (!c) {
        setNotice(`Unknown coordinate system: ${v}. Use an EPSG code such as 2272.`)
        return
      }
      setNotice(null)
      setPlacement({ kind: 'epsg', code: c.code })
      setBasemap((b) => (b === 'none' ? 'light' : b))
    }
    const crs = !v || /^local$/i.test(v) ? 'local' : /^(4326|EPSG:4326)/i.test(v) ? 'lnglat' : `EPSG:${v.replace(/^EPSG:/i, '')}`
    void save({ name: loaded.name, inpText: loaded.text, crs, outBuf: null, example: loaded.example })
  }

  const close = () => {
    setLoaded(null)
    setOut(null)
    setRun({ status: 'idle' })
    setSelected(null)
    void save(null)
  }

  // With results and nothing selected or open, the right panel would only repeat the model's counts
  // (they are in the Report), so it steps aside and the map or table gets the width, as in Saturday-SWMM.
  const hideAside =
    Boolean(out) &&
    run.status === 'done' &&
    !(editing && multi.size > 1) &&
    !selected &&
    !askOpen &&
    !surgeOpen &&
    !qualityOpen &&
    !pumpsOpen &&
    !qaOpen &&
    !(designOpen && out) &&
    !pressureOpen &&
    !valvesOpen &&
    !(calib && out) &&
    !(ops && out) &&
    !(crit && out) &&
    !(fireOpen && out) &&
    !(scen && scenOpen) &&
    !panelPinned
  // The panel comes and goes with the selection once there are results; before that it is always there.
  const panelFloats = !panelPinned && view === 'map' && Boolean(out) && run.status === 'done'
  const panelInset = panelFloats && !hideAside ? PANEL_W : 0
  const pinButton = <PanelPin pinned={panelPinned} onToggle={() => setPanelPinned(!panelPinned)} />
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-surface text-fg"
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setOver(false)
      }}
      onDrop={onDrop}
    >
      {/* One bar like Saturday-SWMM's: view tabs on the left, the things you do on the right. */}
      <header className="flex min-h-12 flex-wrap items-center gap-x-1 border-b border-border bg-elevated px-3">
        <Link to="/" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-fg-soft hover:bg-fg/[0.06] hover:text-fg" title="Back to Saturday-SWMM" aria-label="Back to Saturday-SWMM">
          <ArrowLeft className="h-4 w-4" aria-hidden />
        </Link>
        <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-accent" title="EPANET viewer (beta)">
          EPANET
        </span>
        {loaded ? (
          <span className="mx-1 inline-flex max-w-[180px] items-center gap-1 truncate text-[13px] font-medium" title={loaded.model.title}>
            <span className="truncate">{loaded.name}</span>
            <button type="button" onClick={close} className="shrink-0 rounded p-0.5 text-muted hover:text-fg" aria-label="Close model">
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ) : (
          <span className="mx-1 text-[13px] font-semibold">EPANET viewer</span>
        )}
        {loaded && (
          <span className="flex h-12 items-stretch" role="tablist">
            {VIEWS.map((v) => (
              <Fragment key={v.id}>
              <button
                type="button"
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={cn(
                  'inline-flex items-center gap-2 border-b-2 px-3 text-[13px] font-medium outline-none max-xl:px-2.5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50',
                  view === v.id ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg',
                )}
              >
                <span className={view === v.id ? 'text-accent' : ''}>{v.icon}</span>
                {v.label}
                {v.id === 'graphs' && pinned.length > 0 && <span className="rounded-full bg-fg/10 px-1.5 text-[10.5px]">{pinned.length}</span>}
              </button>
                {v.id === 'map' && !readOnly && !embed && (
                  <button
                    type="button"
                    onClick={() => setSetupOpen(true)}
                    className="inline-flex items-center gap-2 border-b-2 border-transparent px-3 text-[13px] font-medium text-muted outline-none hover:text-fg max-xl:px-2.5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50"
                  >
                    <Settings2 className="h-4 w-4" /> Model setup
                  </button>
                )}
              </Fragment>
            ))}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5 py-1.5">
          {loaded && embed && (
            <a href={window.location.href.split('#')[0] + '#/epanet'} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-md px-2 text-[13px] text-accent hover:underline">
              Open in Saturday-SWMM
            </a>
          )}
          {loaded && !embed && (
            <>
              <span className="inline-flex items-center gap-1 rounded-lg border border-border px-1 py-0.5" data-testid="epanet-picker">
                <button
                  type="button"
                  onClick={() => setScenOpen((o) => !o)}
                  aria-pressed={scenOpen}
                  title="Scenarios and compare"
                  aria-label="Scenarios"
                  className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] font-medium', scenOpen ? 'bg-accent-fill text-white' : 'text-fg-soft hover:bg-fg/5')}
                >
                  <GitBranch className="h-4 w-4" />
                  {!(scen && scen.items.length > 1) && <span>{scen?.items.find((i) => i.id === scen.active)?.name ?? 'Base'}</span>}
                </button>
                {scen && scen.items.length > 1 && (
                  <ScenarioPicker
                    set={scen}
                    onActive={switchScenario}
                    onCompare={(c) => {
                      setScen({ ...scen, compare: c })
                      if (c) setScenOpen(true)
                    }}
                  />
                )}
                {out && (
                  <span className="whitespace-nowrap px-1 text-[12px] tabular-nums text-fg-muted" title="The time on the slider">
                    · {dayClock(out.time(p))}
                  </span>
                )}
              </span>
              {readOnly && (
                <Button variant="outline" size="sm" onClick={() => setReadOnly(false)} title="The link opened this read only. Edit your own copy here.">
                  <Pencil className="h-4 w-4" /> Edit a copy
                </Button>
              )}
              <span className="mx-1 h-5 w-px bg-border" />
              <div className="relative">
                <Button variant={shareOpen ? 'primary' : 'outline'} size="sm" onClick={() => setShareOpen((x) => !x)} aria-expanded={shareOpen} title="A link that opens this model" aria-label="Share">
                  <Share2 className="h-4 w-4" />
                </Button>
                {shareOpen && (
                  <SharePanel
                    build={buildLink}
                    canModel={{ edited: !loaded.example, example: Boolean(loaded.example) }}
                    view={`${VIEWS.find((w) => w.id === view)?.label ?? 'Map'}${out ? ` at ${clock(out.time(period))} h` : ''}${selected ? `, ${selected.id} selected` : ''}, colours and map position`}
                    scenarios={scen && scen.items.length > 1 ? `${scen.items.length} scenarios, each as its changes${scen.compare ? ', and the comparison' : ''}` : null}
                    saved="saved graphs and profiles, and the Problems limits"
                    layers={extraLayers.length || Object.keys(kindStyle).length ? layersNote(extraLayers as unknown as Record<string, unknown>[], Object.keys(kindStyle).length) : null}
                    onCopied={(w) => setToast(w)}
                    onClose={() => setShareOpen(false)}
                  />
                )}
              </div>
              <SaveMenu
                name={loaded.name}
                dirty={dirtyCount}
                canWriteBack={Boolean(fileHandle.current)}
                hasScenario={scen && scen.items.length > 1 ? (scen.items.find((i) => i.id === scen.active)?.name ?? null) : null}
                hasResults={Boolean(out && (rpt || lastOutBuf.current))}
                versions={versionCount}
                onAction={(a) => void onSave(a)}
              />
            </>
          )}
          {!embed && (
            <Button variant={loaded ? 'ghost' : 'outline'} size={loaded ? 'icon' : 'sm'} onClick={() => void chooseFiles()} title="Open an EPANET .inp, .out or saved project" aria-label="Open">
              <FolderOpen className="h-4 w-4" />
              {!loaded && ' Open'}
            </Button>
          )}
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept=".inp,.out,.json"
          className="hidden"
          onChange={(e) => {
            void openFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </header>

      {notice && (
        <div className="flex items-start gap-2 border-b border-border bg-danger-bg/60 px-4 py-2 text-[12.5px] text-fg" role="alert">
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-muted hover:text-fg" aria-label="Dismiss">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {!loaded ? (
        <StartPanel over={over} onChoose={() => void chooseFiles()} onExample={(e) => void exampleText(e).then((t) => openModel(e.name, t, null, null, e.key))} onBuild={setBuilding} />
      ) : (
        <main className="relative flex min-h-0 flex-1" style={{ '--inspector-inset': `${panelInset}px` } as React.CSSProperties}>
          {view === 'map' && layersOpen && (
            <LayersPanel
              model={loaded.model}
              visible={visible}
              setVisible={(k, v) => setVisible((x) => ({ ...x, [k]: v }))}
              labels={labels}
              setLabels={setLabels}
              hasResults={Boolean(out)}
              nodeVar={nv}
              linkVar={lv}
              setNodeVar={setNodeVar}
              setLinkVar={setLinkVar}
              nodeOpts={nodeOpts}
              linkOpts={linkOpts}
              placement={placement}
              setCrs={(c) => void setCrs(c)}
              basemap={basemap}
              setBasemap={setBasemap}
              hillshade={hillshade}
              setHillshade={setHillshade}
              terrain3d={terrain3d}
              setTerrain3d={setTerrain3d}
              buildings={buildings}
              setBuildings={setBuildings}
              haze={haze}
              setHaze={setHaze}
              bridges={bridges}
              setBridges={setBridges}
              flowArrows={flowArrows}
              setFlowArrows={setFlowArrows}
              nodeGrad={nodeGrad}
              setNodeGrad={setNodeGrad}
              linkGrad={linkGrad}
              setLinkGrad={setLinkGrad}
              added={
                <ExtraLayersList
                  layers={extraLayers}
                  setLayers={setExtraLayers}
                  onAdd={() => setAddOpen(true)}
                  onZoom={(l) => l.bounds && mapObj?.fitBounds([[l.bounds.west, l.bounds.south], [l.bounds.east, l.bounds.north]], { padding: 40, maxZoom: 18 })}
                />
              }
              kindStyle={kindStyle}
              setKindStyle={(k, st) =>
                setKindStyle((x) => {
                  const n = { ...x }
                  if (st && (st.color || st.size != null || st.opacity != null)) n[k] = st
                  else delete n[k]
                  return n
                })
              }
              onSelectKind={(k) => {
                const isNode = (['junction', 'tank', 'reservoir'] as string[]).includes(k)
                const ids = isNode ? [...loaded.model.nodes.values()].filter((n) => n.kind === k).map((n) => selKey('node', n.id)) : [...loaded.model.links.values()].filter((l) => l.kind === k).map((l) => selKey('link', l.id))
                setMulti(new Set(ids))
                setToast(`${ids.length.toLocaleString()} ${k}${ids.length === 1 ? '' : 's'} selected.`)
              }}
              onTableKind={(k) => {
                setTableKind({ kind: k, seq: Date.now() })
                setView('table')
              }}
              onClose={() => setLayersOpen(false)}
            />
          )}
          <div className="relative min-w-0 flex-1">
            <div ref={mapBox} className={cn('absolute inset-0', view !== 'map' && 'invisible opacity-0')} aria-hidden={view !== 'map'}>
              {toLngLat && (
                <EpanetMap
                  model={loaded.model}
                  toLngLat={toLngLat}
                  basemap={basemap}
                  placed={placement.kind !== 'local'}
                  us={us}
                  theme={theme}
                  nodeColoring={nodeColoring}
                  linkColoring={linkColoring}
                  nodeValues={nodeValues}
                  linkValues={linkValues}
                  selected={selected}
                  onSelect={onMapSelect}
                  nodeOrder={nodeOrder}
                  linkOrder={linkOrder}
                  visible={visible}
                  labels={labels}
                  hillshade={hillshade}
                  terrain3d={terrain3d}
                  buildings={buildings}
                  highlight={highlight}
                  focus={focus}
                  rightInset={panelInset}
                  tool={tool}
                  onMeasure={setMeasure}
                  picking={pick != null}
                  haze={haze}
                  bridges={bridges}
                  flowArrows={flowArrows}
                  linkFlows={linkFlows}
                  extraLayers={extraLayers}
                  onMap={setMapObj}
                  fitKey={`${loaded.name}|${placement.kind === 'epsg' ? placement.code : placement.kind}`}
                  editTool={editing && view === 'map' ? (extraTool === 'bends' ? 'bend' : editTool) : null}
                  bendDots={bendDots}
                  onEditClick={onEditClick}
                  onMoveNode={onMoveNode}
                  draft={draft?.pts ?? null}
                  isoValves={valveDots}
                  multi={multi}
                  onToggle={onMapToggle}
                  kindStyle={kindStyle}
                  valueText={valueText}
                  contours={contours}
                  onContext={(c) => setMenu(c)}
                  lasso={lasso}
                  onLasso={(keys, add) => {
                    setMulti((m) => (add ? new Set([...m, ...keys]) : new Set(keys)))
                    setLasso(false)
                    if (!add && !keys.length) setToast('Nothing inside that area.')
                  }}
                />
              )}
              <div className="pointer-events-none absolute left-3 right-inset-3 top-3 z-10 flex flex-col gap-2">
                <div className="flex items-start gap-2">
                  {!layersOpen && (
                    <button
                      type="button"
                      onClick={() => setLayersOpen(true)}
                      className="pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-elevated/95 px-3 text-[12.5px] font-medium shadow-md backdrop-blur"
                    >
                      <Layers className="h-4 w-4" /> Layers
                    </button>
                  )}
                  <div className="pointer-events-auto">
                    <FindBox model={loaded.model} onFind={goTo} active={view === 'map'} />
                  </div>
                  <div className="pointer-events-auto ml-auto flex items-center gap-0.5 rounded-lg border border-border bg-elevated/95 p-0.5 shadow-md backdrop-blur" data-testid="epanet-map-card">
                    {!readOnly && (
                      <Button variant={editing ? 'primary' : 'ghost'} size="sm" onClick={() => setEditing((e) => !e)} aria-pressed={editing} disabled={activeLocked && !editing} title={activeLocked ? 'This scenario is locked' : 'Edit the model on the map'}>
                        <Pencil className="h-4 w-4" /> Edit
                      </Button>
                    )}
                    {out && (
                      <Button variant="ghost" size="sm" onClick={() => setView('problems')} title="Problems and the run report (Results tab)">
                        <AlertTriangle className="h-4 w-4" /> Problems
                      </Button>
                    )}
                    <ToolsMenu onTool={onTool} hasResults={Boolean(out)} placed={placement.kind !== 'local'} />
                  </div>
                </div>
                <div className="flex items-start gap-2">
                  <MapButtons map={mapObj} onFit={fitAll} bookmarks={bookmarks} setBookmarks={setBookmarks} />
                  <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
                    {editing && (
                      <div className="flex flex-col items-start gap-2">
                        <EditBar
                          tool={editTool}
                          setTool={setEditTool}
                          canUndo={past.length > 0}
                          canRedo={future.length > 0}
                          onUndo={undo}
                          onRedo={redo}
                          canDelete={Boolean(selected) || multi.size > 0}
                          onDelete={() => (multi.size ? removeSel([...multi]) : deleteSelected())}
                          onDone={() => setEditing(false)}
                        />
                        <EditExtras
                          tool={lasso ? 'area' : extraTool}
                          setTool={(t) => {
                            setLasso(t === 'area')
                            setExtraTool(t === 'bends' ? 'bends' : null)
                            if (t === 'bends') setEditTool('select')
                          }}
                          canReverse={editKeys().some((k) => k.startsWith('link:'))}
                          onReverse={() => reverseSel(editKeys())}
                          canCopy={editKeys().length > 0}
                          onCopy={copySel}
                          canJoin={Boolean(joinJunction())}
                          onJoin={joinSel}
                          onDefaults={() => setDefaultsOpen(true)}
                        />
                        <div className="pointer-events-auto rounded-md bg-elevated/90 px-2 py-1 text-[12px] text-fg-soft shadow-sm" role="status">
                          {draft ? `${draft.kind === 'pipe' ? 'Pipe' : draft.kind === 'pump' ? 'Pump' : 'Valve'} from ${draft.from}: ${draft.kind === 'pipe' ? 'click to add bends, then click the end node.' : 'click the end node.'} Esc cancels.` : extraTool === 'bends' ? TOOL_HINT.bend : TOOL_HINT[editTool]}
                        </div>
                      </div>
                    )}
                    <div className="pointer-events-auto flex max-w-xl flex-col gap-2">
                      {lasso && (
                        <div className="pointer-events-auto self-start rounded-lg bg-elevated/95 px-3 py-1.5 text-[12.5px] shadow-md" role="status">
                          <span className="font-medium">Select an area:</span> drag a loop around what you want. Shift adds to the selection. Esc stops.
                        </div>
                      )}
                      {multi.size > 0 && (
                        <SelectionBar
                          model={loaded.model}
                          keys={multi}
                          hasResults={Boolean(out)}
                          onTable={() => {
                            const first = splitKey([...multi][0])
                            const k = first.kind === 'node' ? loaded.model.nodes.get(first.id)?.kind : loaded.model.links.get(first.id)?.kind
                            if (k) setTableKind({ kind: k, seq: Date.now() })
                            setView('table')
                          }}
                          onGraph={() => {
                            for (const k of [...multi].slice(0, 8)) pin(splitKey(k))
                            setView('graphs')
                          }}
                          onCopy={() => copyText([...multi].map((k) => splitKey(k).id).join('\n'))}
                          onClear={() => setMulti(new Set())}
                          onEdit={
                            editing
                              ? undefined
                              : () => {
                                  setEditing(true)
                                  setEditTool('select')
                                }
                          }
                        />
                      )}
                      {placeOpen && <PlaceBox map={mapObj} onClose={() => setPlaceOpen(false)} />}
                      {recording && (
                        <ToolStrip onClose={() => void toggleRecording()}>
                          <span className="mr-1.5 inline-block h-2 w-2 animate-pulse rounded-full bg-red-500 align-middle" />
                          Recording the map. Move it, play the results, then{' '}
                          <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => void toggleRecording()}>
                            stop and save the video
                          </button>
                          .
                        </ToolStrip>
                      )}
                      {tool && (
                        <ToolStrip onClose={() => setTool(null)}>
                          <span className="font-medium">{tool === 'area' ? 'Measure area' : 'Measure distance'}:</span> {measureText(tool, measure, us)}
                        </ToolStrip>
                      )}
                      {pick && (
                        <ToolStrip onClose={() => setPick(null)}>
                          {pick === 'trace' ? 'Click a node to trace the water downstream of it.' : pick === 'from' ? 'Profile: click the node to start from.' : `Profile from ${profFrom}: click the node to end at.`}
                        </ToolStrip>
                      )}
                      {trace && traceFrom && (
                        <ToolStrip onClose={() => setTraceFrom(null)}>
                          <span className="font-medium">Downstream of {traceFrom}</span> at {clock(out!.time(p))} h:{' '}
                          {trace.links.size === 0 ? 'no water flows away from it at this time.' : `${trace.links.size} links and ${trace.nodes.size - 1} nodes, following the flow at this time.`}
                        </ToolStrip>
                      )}
                      {!trace && profilePath && !pick && (
                        <ToolStrip
                          onClose={() => {
                            setProfFrom('')
                            setProfTo('')
                          }}
                        >
                          <span className="font-medium">
                            Profile {profFrom} → {profTo}
                          </span>{' '}
                          along {profilePath.length - 1} links.{' '}
                          <button type="button" className="text-accent underline-offset-2 hover:underline" onClick={() => setView('profile')}>
                            See the profile
                          </button>
                        </ToolStrip>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <Legend nodeColoring={nodeColoring} linkColoring={linkColoring} kindStyle={kindStyle} at={out ? (mode === 'now' || showBusy ? `At ${dayClock(out.time(p))}` : mode === 'worst' ? 'Peak of the run' : 'Range over the run') : null} />
              <DefaultsDialog
                open={defaultsOpen}
                onClose={() => setDefaultsOpen(false)}
                value={newDefaults}
                onSave={(d) => {
                  setNewDefaults(d)
                  saveDefaults(d)
                }}
                us={us}
                patterns={namesIn(loaded.text, 'PATTERNS')}
              />
              {scen && scenChecked.length >= 2 && (
                <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20">
                  <CompareManyCard
                    set={scen}
                    text={loaded.text}
                    checked={scenChecked}
                    results={scenResults}
                    us={us}
                    flowUnit={flowUnit}
                    pressureUnit={us ? 'psi' : 'm'}
                    low={scenLim.low}
                    high={scenLim.high}
                    onDifference={(a, b) => {
                      if (scen.active !== b) switchScenario(b)
                      setScen((x) => (x ? { ...x, compare: a } : x))
                      setScenChecked([])
                    }}
                    onClose={() => setScenChecked([])}
                  />
                </div>
              )}
              {out && (
                <div className="pointer-events-none absolute bottom-16 left-3 z-10">
                  <ShowCard valueLabels={valueLabels} setValueLabels={setValueLabels} contours={contoursOn} setContours={setContoursOn} contourWhat={placement.kind === 'local' ? null : contourWhat} />
                </div>
              )}
              {menu && view === 'map' && (
                <MapMenu
                  at={{ x: menu.x, y: menu.y }}
                  hit={menu.hit}
                  lngLat={menu.lngLat}
                  model={loaded.model}
                  headline={menuHeadline(menu.hit)}
                  hasResults={Boolean(out)}
                  hasSelection={multi.size > 0 || Boolean(selected)}
                  path={activePath ? { label: `${activePath.start} → ${activePath.end}`, links: activePath.links, profile: () => pathProfile(activePath) } : null}
                  onClose={() => setMenu(null)}
                  act={menuActs}
                />
              )}
              <AddLayerDialog
                open={addOpen}
                onClose={() => setAddOpen(false)}
                onAdd={(l, note) => {
                  setExtraLayers((ls) => [...ls, l])
                  if (note) setNotice(note)
                }}
                extent={extent}
                crs={placement.kind === 'epsg' ? placement.code : placement.kind === 'lnglat' ? 'EPSG:4326' : null}
                count={extraLayers.length}
              />
            </div>
            {view === 'table' && <TableView model={loaded.model} text={loaded.text} out={out} period={p} flowFactor={us ? (TO_CFS[modelFlow] ?? 1) : 1} flowUnit={flowUnit} name={loaded.name} onPick={goTo} onEdit={commit} undo={editing ? undefined : { canUndo: past.length > 0, canRedo: future.length > 0, onUndo: undo, onRedo: redo }} selected={multi} onSelect={(k, ids) => setMulti(new Set(ids.map((id) => selKey(k, id))))} showKind={tableKind} />}
            {view === 'profile' && (
              <ProfileView
                model={loaded.model}
                out={out}
                period={p}
                us={us}
                name={loaded.name}
                from={profFrom}
                to={profTo}
                setFrom={setProfFrom}
                setTo={setProfTo}
                via={profVia}
                setVia={setProfVia}
                follow={profFollow}
                setFollow={setProfFollow}
                surge={surge}
                picking={pick === 'from' || pick === 'to' ? pick : null}
                onPick={(w) => {
                  setTraceFrom(null)
                  setTool(null)
                  setPick(w)
                  setView('map')
                }}
              />
            )}
            {view === 'graphs' && (
              <GraphsView
                model={loaded.model}
                text={loaded.text}
                other={cmpOut ? { name: cmpName, out: cmpOut } : null}
                out={out}
                period={p}
                pinned={pinned}
                selected={selected}
                onPin={pin}
                onUnpin={(s) => setPinned((ps) => ps.filter((x) => !(x.kind === s.kind && x.id === s.id)))}
                onClear={() => setPinned([])}
                name={loaded.name}
              />
            )}
            {view === 'problems' && (
              <ProblemsView
                model={loaded.model}
                out={out}
                us={us}
                name={loaded.name}
                rpt={rpt}
                fire={fire}
                onPick={(s, at) => {
                  setPeriod(at)
                  setPlaying(false)
                  goTo(s)
                }}
                onShowAll={(keys, label) => {
                  setView('map')
                  setSelected(null)
                  setMulti(new Set(keys))
                  setToast(`${keys.length.toLocaleString()} elements with ${label} selected on the map.`)
                }}
                onFireFlow={() => {
                  setView('map')
                  onTool('fire')
                }}
                onReport={() => setShowReport(true)}
              />
            )}
          </div>
          <aside
            aria-label="Inspector"
            className={cn(
              'flex shrink-0 flex-col overflow-y-auto border-l border-border bg-elevated',
              // Floating: over the map's right edge, so the map keeps its size and nothing shifts.
              panelFloats && 'absolute inset-y-0 right-0 z-30 shadow-[-8px_0_24px_rgba(0,0,0,0.18)]',
              hideAside && 'hidden',
            )}
            style={{ width: PANEL_W }}
          >
            {editing && multi.size > 1 ? (
              <ManyPanel
                model={loaded.model}
                keys={multi}
                unitOf={(k, a) => (a === 'Base demand' ? flowUnit : k === 'tank' && a === 'Diameter' ? (us ? 'ft' : 'm') : attrUnit(a, us, flowUnit))}
                show={(a, v) => (a === 'Base demand' ? v * manyFlow : v)}
                onApply={applyMany}
                actions={{ lengths: lengthsFromMap, elevations: placement.kind === 'local' ? undefined : (k) => void elevationsFromGround(k), reverse: reverseSel, remove: removeSel }}
                onClose={() => setMulti(new Set())}
              />
            ) : surgeOpen && out ? (
              <SurgePanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                period={p}
                selected={selected}
                setOverlay={setOverlay}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setSurgeOpen(false)
                  setOverlay(null)
                }}
                modelName={loaded.name}
                onResult={setSurge}
              />
            ) : selected ? (
              <Inspector
                model={loaded.model}
                out={out}
                sel={selected}
                period={p}
                us={us}
                modelFlow={modelFlow}
                flowUnit={flowUnit}
                onClose={() => {
                  setPanelPinned(false)
                  setSelected(null)
                }}
                pin={pinButton}
                limits={{ low: scenLim.low, high: scenLim.high, fast: DEFAULT_LIMITS(us).highVelocity }}
                editing={editing}
                onSet={(a, v) => onSetAttr(selected, a, v)}
                patterns={namesIn(loaded.text, 'PATTERNS')}
                curves={namesIn(loaded.text, 'CURVES')}
                pinned={pinned.some((x) => x.kind === selected.kind && x.id === selected.id)}
                onPin={() => pin(selected)}
                onTrace={
                  selected.kind === 'node' && out
                    ? () => {
                        setTraceFrom(selected.id)
                        setView('map')
                      }
                    : undefined
                }
                onBreak={
                  selected.kind === 'link' && out && loaded.model.links.get(selected.id)?.kind === 'pipe'
                    ? () => {
                        setFireOpen(false)
                        setOps(null)
                        setCalib(false)
                        setCrit({ mode: 'break', pipe: selected.id })
                        setSelected(null)
                        setView('map')
                      }
                    : undefined
                }
                onProfile={
                  selected.kind === 'node'
                    ? () => {
                        setTraceFrom(null)
                        setProfFrom(selected.id)
                        setProfTo('')
                        setPick('to')
                        setView('map')
                      }
                    : undefined
                }
              />
            ) : askOpen ? (
              <AskPanel
                model={loaded.model}
                out={out}
                period={period}
                us={us}
                setOverlay={setOverlay}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setAskOpen(false)
                  setOverlay(null)
                }}
              />
            ) : qualityOpen ? (
              <QualityPanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                modelName={loaded.name}
                setOverlay={setOverlay}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setQualityOpen(false)
                  setOverlay(null)
                }}
              />
            ) : pumpsOpen ? (
              <PumpPanel
                model={loaded.model}
                text={loaded.text}
                us={us}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onClose={() => setPumpsOpen(false)}
              />
            ) : qaOpen ? (
              <QaPanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                modelName={loaded.name}
                lnglat={placement.kind === 'lnglat'}
                toLngLat={placement.kind !== 'local' ? toLngLat : null}
                setOverlay={setOverlay}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setQaOpen(false)
                  setOverlay(null)
                }}
              />
            ) : designOpen && out ? (
              <DesignPanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                modelName={loaded.name}
                selectedNode={selNode}
                setOverlay={setOverlay}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setDesignOpen(false)
                  setOverlay(null)
                }}
              />
            ) : pressureOpen ? (
              <PressurePanel
                model={loaded.model}
                text={loaded.text}
                rpt={rpt}
                us={us}
                flowUnit={flowUnit}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onClose={() => setPressureOpen(false)}
              />
            ) : valvesOpen ? (
              <ValvePanel
                model={loaded.model}
                text={loaded.text}
                valves={valves}
                us={us}
                crs={placement.kind === 'epsg' ? placement.code : placement.kind === 'lnglat' ? 'EPSG:4326' : null}
                toLngLat={placement.kind !== 'local' ? toLngLat : null}
                onChange={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onCriticality={() => {
                  setValvesOpen(false)
                  if (out) setCrit({ mode: 'all' })
                }}
                onClose={() => setValvesOpen(false)}
              />
            ) : calib && out ? (
              <CalibPanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                flowUnit={flowUnit}
                source={calSource}
                setSource={setCalSource}
                setOverlay={setOverlay}
                onApply={(t, note) => {
                  if (commit({ text: t })) setNotice(note)
                }}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setCalib(false)
                  setOverlay(null)
                }}
              />
            ) : ops && out ? (
              <OpsPanel
                tab={ops}
                setTab={setOps}
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                setOverlay={setOverlay}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setOps(null)
                  setOverlay(null)
                }}
              />
            ) : crit && out ? (
              <CritPanel
                state={crit}
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                flowUnit={flowUnit}
                lowLimit={DEFAULT_LIMITS(us).lowPressure}
                setOverlay={setOverlay}
                valves={valves}
                modelName={loaded.name}
                onBreak={(pipe) => setCrit({ mode: 'break', pipe })}
                onAll={() => setCrit({ mode: 'all' })}
                onPick={(s) => goTo(s)}
                onClose={() => {
                  setCrit(null)
                  setOverlay(null)
                }}
              />
            ) : fireOpen && out ? (
              <FirePanel
                model={loaded.model}
                text={loaded.text}
                out={out}
                us={us}
                flowUnit={flowUnit}
                modelFlow={modelFlow}
                run={fire}
                setRun={setFire}
                onPick={(id) => goTo({ kind: 'node', id })}
                onClose={() => setFireOpen(false)}
              />
            ) : scen && scenOpen ? (
              <ComparePanel
                set={scen}
                model={loaded.model}
                out={out}
                baseModel={cmp?.model ?? null}
                baseOut={cmpOut}
                text={loaded.text}
                us={us}
                flowUnit={flowUnit}
                lowLimit={scenLim.low}
                results={scenResults}
                checked={scenChecked}
                runningAll={runningAll}
                onCheck={setScenChecked}
                onRunAll={runAll}
                onActive={switchScenario}
                onCompare={(c) => setScen({ ...scen, compare: c })}
                onNew={newScenario}
                onRename={(id, name) => setScen({ ...scen, items: scen.items.map((i) => (i.id === id ? { ...i, name } : i)) })}
                onDelete={(id) => {
                  const gone = descendants(scen, id)
                  if (gone.has(scen.active)) switchScenario(scen.items[0].id)
                  setScenChecked((c) => c.filter((x) => !gone.has(x)))
                  setScen((x) => (x ? { ...x, items: x.items.filter((i) => !gone.has(i.id)), compare: x.compare && gone.has(x.compare) ? null : x.compare, active: gone.has(x.active) ? x.items[0].id : x.active } : x))
                }}
                onUpdate={updateScenario}
                onNotes={(id, notes) => setScen({ ...scen, items: scen.items.map((i) => (i.id === id ? { ...i, notes: notes || undefined } : i)) })}
                onLock={(id, locked) => {
                  setScen({ ...scen, items: scen.items.map((i) => (i.id === id ? { ...i, locked: locked || undefined } : i)) })
                  if (locked && id === scen.active) setEditing(false)
                }}
                onMakeBase={(id) => {
                  const l = loadedRef.current
                  setScen(makeBase({ ...scen, items: scen.items.map((i) => (i.id === scen.active && l ? { ...i, text: l.text } : i)) }, id))
                }}
                onClose={() => setScenOpen(false)}
                pin={out && run.status === 'done' ? pinButton : null}
                story={storyFor(loaded.name, scen.items[0]?.name)}
                onShow={showMe}
                onSaveInp={(id) => download(`${loaded.name.replace(/\.inp$/i, '')}-${(scen.items.find((i) => i.id === id)?.name ?? id).replace(/[^\w-]+/g, '_')}.inp`, scenText(id), 'text/plain')}
                onLink={(id) => void shareScenario(id)}
              />
            ) : (
              <Summary loaded={loaded} out={out} run={run} us={us} flowUnit={flowUnit} onRun={() => void runModel(loaded.text)} pin={out && run.status === 'done' ? pinButton : null} />
            )}
          </aside>
        </main>
      )}

      {loaded && out ? (
        <footer className="flex items-center gap-3 border-t border-border bg-elevated px-3 py-2">
          <Button variant="ghost" size="icon" onClick={() => setPlaying((x) => !x)} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setPeriod(Math.max(0, p - 1))} disabled={p <= 0} aria-label="Back one step" title="Back one step">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setPeriod(Math.min(out.periods - 1, p + 1))} disabled={p >= out.periods - 1} aria-label="Forward one step" title="Forward one step">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <input
            type="range"
            min={0}
            max={out.periods - 1}
            value={p}
            onChange={(e) => setPeriod(Number(e.target.value))}
            className="flex-1 accent-[var(--color-accent)]"
            aria-label="Time"
          />
          {view === 'map' && <ShowModeSwitch mode={mode} setMode={setShowMode} busy={showBusy} />}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="h-7 rounded-md border border-border-strong bg-elevated px-1 text-[12px]" aria-label="Play speed" title="Play speed">
            {SPEEDS.map((x) => (
              <option key={x} value={x}>
                {x}×
              </option>
            ))}
          </select>
          <span className="text-right text-[12.5px] tabular-nums text-fg" title={`${clock(out.time(p))} h from the start`}>
            {dayClock(out.time(p))}
          </span>
          <span className="w-28 text-[12px] tabular-nums text-muted">
            +{clock(out.time(p))} &nbsp;{p + 1}/{out.periods}
          </span>
        </footer>
      ) : loaded && (past.length > 0 || future.length > 0) ? (
        // While an edit re-runs (or can't run), the bar stays so the map doesn't jump.
        <footer className="flex h-[49px] items-center gap-3 border-t border-border bg-elevated px-4 text-[12.5px]" role="status">
          {run.status === 'failed' ? (
            <>
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
              <span className="min-w-0 flex-1 truncate">EPANET can’t run this version yet: {run.error}</span>
              {rpt && (
                <button type="button" className="shrink-0 text-accent underline-offset-2 hover:underline" onClick={() => setShowReport(true)}>
                  See the report
                </button>
              )}
            </>
          ) : (
            <Running />
          )}
        </footer>
      ) : null}

      {toast && (
        <div className="fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-fg px-4 py-2 text-[13px] text-surface shadow-lg" role="status">
          {toast}
        </div>
      )}

      {loaded && (
        <VersionsDialog
          open={versionsOpen}
          onClose={() => setVersionsOpen(false)}
          name={loaded.name}
          text={loaded.text}
          onRestore={(v) => {
            if (commit({ text: v.text })) setToast('Restored. Undo takes it back.')
            setVersionsOpen(false)
          }}
          onDownload={(v) => download(`${baseName(loaded.name)}-${new Date(v.at).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.inp`, v.text, 'text/plain')}
        />
      )}
      {loaded && (
        <SetupDialog
          open={setupOpen}
          onClose={() => setSetupOpen(false)}
          model={loaded.model}
          text={loaded.text}
          name={loaded.name}
          onApply={(t) => commit({ text: t })}
          onOpenDefaults={() => {
            setSetupOpen(false)
            setView('map')
            setDefaultsOpen(true)
          }}
        />
      )}
      {loaded && (
        <PrintMapDialog
          open={printOpen}
          onOpenChange={setPrintOpen}
          defaultTitle={loaded.model.title || loaded.name}
          defaultSubtitle={out ? `EPANET results at ${clock(out.time(p))} h` : 'EPANET network'}
          us={us}
          credit={`${placement.kind === 'local' ? '' : `${BASEMAP_CREDIT[basemap]}. `}Model results: EPANET 2.3 (OWA).`}
        />
      )}

      {demandsOpen && loaded && toLngLat && (
        <DemandDialog
          model={loaded.model}
          text={loaded.text}
          us={us}
          crs={placement.kind === 'epsg' ? placement.code : placement.kind === 'lnglat' ? 'EPSG:4326' : null}
          toLngLat={toLngLat}
          patterns={namesIn(loaded.text, 'PATTERNS')}
          onClose={() => setDemandsOpen(false)}
          onDone={(t, note) => {
            setDemandsOpen(false)
            if (commit({ text: t })) setNotice(note)
          }}
        />
      )}
      {building && (
        <BuildDialog
          mode={building}
          current={loaded && xf && placement.kind !== 'local' ? { text: loaded.text, model: loaded.model, us, xf, crs: placement.kind === 'epsg' ? placement.code : 'EPSG:4326' } : null}
          view={(() => {
            const b = mapObj?.getBounds()
            return b ? { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() } : null
          })()}
          onClose={() => setBuilding(null)}
          onDone={(r) => {
            setBuilding(null)
            if (loaded) {
              commit({ text: r.text })
              setNotice(r.note)
            } else {
              void openModel(r.name, r.text, null, r.crs).then(() => setNotice(r.note))
            }
          }}
        />
      )}
      {showReport && loaded && out && (
        <ReportView
          model={loaded.model}
          text={loaded.text}
          out={out}
          rpt={rpt}
          name={loaded.name}
          seconds={run.status === 'done' ? run.seconds : null}
          scenarios={reportScenarios}
          surge={surge?.report ?? null}
          onPick={(s, p) => {
            setShowReport(false)
            setPeriod(p)
            setView('map')
            goTo(s)
          }}
          onClose={() => setShowReport(false)}
        />
      )}
    </div>
  )
}

function StartPanel({ over, onChoose, onExample, onBuild }: { over: boolean; onChoose: () => void; onExample: (e: (typeof EXAMPLES)[number]) => void; onBuild: (m: BuildMode) => void }) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-6 py-12">
        <h1 className="m-0 text-2xl font-semibold tracking-[-0.01em]">Look at an EPANET model</h1>
        <p className="mb-7 mt-2 max-w-2xl text-[13.5px] leading-relaxed text-fg-soft">
          Open a water distribution model from EPANET. It runs with EPANET 2.3 right here in your browser, and you can step through pressure,
          head, demand, flow, velocity and water quality on the map. Flows are shown in cfs. Your files stay on this computer.
        </p>
        <div
          className={cn(
            'flex flex-col items-start gap-3 rounded-2xl border-2 border-dashed p-6 transition-colors',
            over ? 'border-accent bg-accent/10' : 'border-border-strong bg-elevated/40',
          )}
        >
          <span className="text-[15px] font-semibold">Open your files</span>
          <span className="text-[12.5px] leading-relaxed text-fg-soft">
            Drop an EPANET <code>.inp</code> anywhere on this page. Add the <code>.out</code> from a run in EPANET to see those results instead of running here.
          </span>
          <Button variant="outline" onClick={onChoose}>
            <FolderOpen className="h-4 w-4" /> Choose files
          </Button>
        </div>
        <div className="mt-3 flex flex-col items-start gap-3 rounded-2xl border border-border bg-elevated/40 p-6">
          <span className="text-[15px] font-semibold">Start a new model</span>
          <span className="text-[12.5px] leading-relaxed text-fg-soft">Build the pipes from your GIS layer of mains, or lay them under the streets of a town from OpenStreetMap. Then add a source and edit it here.</span>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => onBuild('file')}>
              <Upload className="h-4 w-4" /> From a GIS file
            </Button>
            <Button variant="outline" onClick={() => onBuild('streets')}>
              <MapIcon className="h-4 w-4" /> Along streets
            </Button>
          </div>
        </div>
        <h2 className="mb-3 mt-9 text-[13px] font-semibold uppercase tracking-wide text-muted">Examples from EPANET</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {EXAMPLES.map((e) => (
            <button
              key={e.name}
              type="button"
              onClick={() => onExample(e)}
              className="flex flex-col items-start gap-1 rounded-xl border border-border bg-elevated p-4 text-left transition-colors hover:border-accent"
            >
              <span className="text-[14px] font-semibold">{e.title}</span>
              <span className="text-[12.5px] leading-relaxed text-fg-soft">{e.about}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function Legend({ nodeColoring, linkColoring, kindStyle, at }: { nodeColoring: Coloring | null; linkColoring: Coloring | null; kindStyle: KindStyles; at: string | null }) {
  const ramp = `linear-gradient(to right, ${RAMP.join(', ')})`
  const row = (c: Coloring, what: string) => (
    <div key={what} className="flex flex-col gap-1">
      <span className="text-[11.5px] text-fg-soft">
        {what}: {c.label}
        {c.unit ? ` (${c.unit})` : ''}
      </span>
      {c.names && c.scale?.mode === 'classes' ? (
        <span className="flex flex-col gap-0.5">
          {c.names.map((n, i) => (
            <span key={n} className="inline-flex items-center gap-1.5 text-[11px] text-fg-soft">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c.scale!.mode === 'classes' ? c.scale!.colors[i] : undefined }} />
              {n}
            </span>
          ))}
        </span>
      ) : c.scale ? (
        <GradLegend rows={gradLegend(c.scale)} />
      ) : (
        <Ramp ramp={ramp} c={c} />
      )}
    </div>
  )
  const [open, setOpen] = useState(() => localStorage.getItem('epanet-legend') !== 'closed')
  const toggle = () => {
    localStorage.setItem('epanet-legend', open ? 'closed' : 'open')
    setOpen(!open)
  }
  if (!open)
    return (
      <button
        type="button"
        onClick={toggle}
        className="map-overlay absolute bottom-8 right-inset-3 z-10 inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated/95 px-2.5 py-1.5 text-[12px] text-fg-soft shadow-md backdrop-blur hover:text-fg"
        aria-label="Show legend"
        aria-expanded={false}
        data-testid="epanet-legend"
      >
        Legend <ChevronUp className="h-3.5 w-3.5" />
      </button>
    )
  return (
    <div className="map-overlay absolute bottom-8 right-inset-3 z-10 flex w-56 flex-col gap-2 rounded-xl border border-border bg-elevated/95 p-3 pt-2 shadow-md backdrop-blur" data-testid="epanet-legend">
      <button type="button" onClick={toggle} className="-mb-1 flex items-center text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-fg" aria-label="Hide legend" aria-expanded>
        {at ?? 'Legend'} <ChevronDown className="ml-auto h-3.5 w-3.5" />
      </button>
      {nodeColoring && row(nodeColoring, 'Nodes')}
      {linkColoring && row(linkColoring, linkColoring.abs ? 'Links, either direction' : 'Links')}
      <KindKey kindStyle={kindStyle} />
    </div>
  )
}

function Ramp({ ramp, c }: { ramp: string; c: Coloring }) {
  return (
    <>
      <span className="h-2 w-full rounded" style={{ background: ramp }} />
      <span className="flex justify-between font-mono text-[10.5px] tabular-nums text-muted">
        <span>{fmt(c.range[0])}</span>
        <span>{fmt(c.range[1])}</span>
      </span>
    </>
  )
}

function KindKey({ kindStyle }: { kindStyle: KindStyles }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {(['junction', 'tank', 'reservoir', 'pump', 'valve'] as const).map((k) => (
        <span key={k} className="inline-flex items-center gap-1 text-[11px] text-fg-soft">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: kindColor(k, kindStyle) }} />
          {KIND_NAME[k]}
        </span>
      ))}
    </div>
  )
}

/** A colour scale over the whole run (sampled to at most ~60 report times), so colours mean the same at every time. */
function scaleOver(out: EpanetOut, what: 'node' | 'link', v: NodeVar | LinkVar, abs: boolean, g: Graduated): GradScale | null {
  const vals: number[] = []
  const step = Math.max(1, Math.ceil(out.periods / 60))
  for (let t = 0; t < out.periods; t += step) {
    const a = out.values(what, v, t)
    for (let i = 0; i < a.length; i++) vals.push(abs ? Math.abs(a[i]) : a[i])
  }
  return gradScale(vals, g)
}

const PANEL_W = 340

/** Pin the right panel open: it docks beside the map and stays with nothing selected. */
function PanelPin({ pinned, onToggle }: { pinned: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={pinned}
      aria-label={pinned ? 'Unpin the inspector' : 'Pin the inspector open'}
      title={pinned ? 'Pinned: stays open with nothing selected' : 'Pin: keep open with nothing selected'}
      onClick={onToggle}
      className={cn('rounded p-1 hover:bg-fg/5', pinned ? 'text-accent' : 'text-muted hover:text-fg')}
    >
      <Pin className={cn('h-4 w-4', pinned && 'fill-current')} />
    </button>
  )
}

function Summary({ loaded, out, run, us, flowUnit, onRun, pin }: { loaded: Loaded; out: EpanetOut | null; run: RunState; us: boolean; flowUnit: string; onRun: () => void; pin?: React.ReactNode }) {
  const c = nodeCounts(loaded.model)
  const m = loaded.model
  const rows: [string, string][] = [
    ['Junctions', String(c.junction)],
    ['Tanks', String(c.tank)],
    ['Reservoirs', String(c.reservoir)],
    ['Pipes', String(c.pipe)],
    ['Pumps', String(c.pump)],
    ['Valves', String(c.valve)],
    ['Flow units', us ? `cfs (model in ${(m.options.UNITS ?? 'GPM').toUpperCase()})` : flowUnit],
    ['Head loss', m.options.HEADLOSS ?? 'H-W'],
    ['Quality', out ? (out.qualityKind === 'none' ? 'None' : out.qualityKind === 'chemical' ? `${out.chemName || 'Chemical'} (${out.chemUnits || 'mg/L'})` : out.qualityKind === 'age' ? 'Water age' : `Trace from ${(m.options.QUALITY ?? '').split(/\s+/)[1] ?? 'source'}`) : (m.options.QUALITY ?? 'None')],
    ['Duration', m.times.DURATION ?? '0'],
  ]
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[15px] font-semibold">{m.title || loaded.name}</h2>
          <p className="m-0 mt-1 text-[12px] text-muted">Click a node or link on the map to inspect it.</p>
        </div>
        {pin}
      </div>
      <div className="rounded-lg border border-border p-3 text-[12.5px]">
        {run.status === 'running' && <Running />}
        {run.status === 'done' && (
          <span className="text-fg-soft">
            {run.fromFile ? 'Results from the .out file.' : `Ran with EPANET 2.3 in ${run.seconds != null && run.seconds < 1 ? `${Math.max(1, Math.round(run.seconds * 1000))} ms` : `${run.seconds?.toFixed(1)} s`}.`}
            {out && ` ${out.periods} report times, every ${clock(out.reportStep)} h.`}
            {out?.warnings && ' EPANET gave warnings: see the Report.'}
          </span>
        )}
        {run.status === 'failed' && (
          <div className="flex flex-col gap-2">
            <span className="font-medium text-danger">The run failed</span>
            <pre className="m-0 whitespace-pre-wrap font-mono text-[11.5px] text-fg-soft">{run.error}</pre>
            <Button variant="outline" size="sm" onClick={onRun}>
              Run again
            </Button>
          </div>
        )}
      </div>
      <table className="w-full text-[12.5px]">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-b border-border last:border-0">
              <td className="py-1 pr-2 text-muted">{k}</td>
              <td className="py-1 text-right tabular-nums">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Inspector(props: {
  model: EpModel
  out: EpanetOut | null
  sel: NonNullable<Selection>
  period: number
  us: boolean
  modelFlow: string
  flowUnit: string
  onClose: () => void
  editing: boolean
  onSet: (attr: string, v: number | string) => void
  patterns: string[]
  curves: string[]
  pinned: boolean
  onPin: () => void
  /** The pin that keeps the panel open with nothing selected. */
  pin?: React.ReactNode
  onTrace?: () => void
  onProfile?: () => void
  onBreak?: () => void
  limits: { low: number; high: number; fast: number }
}) {
  const { model, out, sel, period, us, modelFlow, flowUnit } = props
  const el = sel.kind === 'node' ? model.nodes.get(sel.id) : model.links.get(sel.id)
  const vars = (sel.kind === 'node' ? NODE_VARS : LINK_VARS).filter((v) => v !== 'quality' || (out && out.qualityKind !== 'none'))
  const [chartVar, setChartVar] = useState<string>(sel.kind === 'node' ? 'pressure' : 'flow')
  useEffect(() => setChartVar(sel.kind === 'node' ? 'pressure' : 'flow'), [sel.kind])
  const index = out ? (sel.kind === 'node' ? out.nodeIds : out.linkIds).indexOf(sel.id) : -1
  const series = useMemo(() => (out && index >= 0 ? out.series(sel.kind, chartVar as NodeVar & LinkVar, index) : []), [out, index, sel.kind, chartVar])
  const verdict = useMemo(() => {
    if (!out || index < 0 || !el) return null
    return elementVerdict({
      elKind: el.kind,
      times: Array.from({ length: out.periods }, (_, p) => out.time(p)),
      series: (v) => out.series(sel.kind, v as NodeVar & LinkVar, index),
      unit: (v) => out.unit(sel.kind, v as NodeVar & LinkVar),
      elevation: typeof el.attrs.Elevation === 'number' ? el.attrs.Elevation : undefined,
      limits: props.limits,
      len: us ? 'ft' : 'm',
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out, index, el, sel.kind, us, props.limits.low, props.limits.high, props.limits.fast])
  if (!el) return null
  const flowFactor = us ? (TO_CFS[modelFlow] ?? 1) : 1
  const attrs = Object.entries(el.attrs).map(([k, v]) => {
    const key = el.kind === 'tank' && k === 'Diameter' ? 'Tank diameter' : k
    const val = k === 'Base demand' && typeof v === 'number' ? v * flowFactor : v
    const unit = attrUnit(key, us, flowUnit)
    return [k, typeof val === 'number' ? fmt(val) : val || '—', unit] as const
  })
  const data = series.map((v, i) => ({ t: out!.time(i) / 3600, v }))
  const label = (v: string) => (v === 'quality' ? qualityLabel(out) : VAR_LABEL[v])
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-2">
        <span className="mt-1 h-3 w-3 shrink-0 rounded-full" style={{ background: kindColor(el.kind) }} />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[15px] font-semibold">
            {KIND_NAME[el.kind]} {el.id}
          </h2>
          {'from' in el && (
            <p className="m-0 mt-0.5 text-[12px] text-muted">
              From {el.from} to {el.to}
            </p>
          )}
        </div>
        {props.pin}
        <button type="button" onClick={props.onClose} className="rounded p-1 text-muted hover:bg-fg/5 hover:text-fg" aria-label="Close inspector" title="Close and clear the selection">
          <X className="h-4 w-4" />
        </button>
      </div>
      {verdict && (
        <section
          className={cn(
            'rounded-lg border px-3 py-2.5',
            verdict.tone === 'bad' ? 'border-danger/40 bg-danger/[0.06]' : verdict.tone === 'warn' ? 'border-warning/40 bg-warning/[0.07]' : 'border-success/30 bg-success/[0.05]',
          )}
        >
          <p className={cn('m-0 text-[13px] font-medium', verdict.tone === 'bad' ? 'text-danger' : verdict.tone === 'warn' ? 'text-warning' : 'text-success')}>{verdict.text}</p>
          <dl className="m-0 mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5">
            {verdict.stats.map((st) => (
              <div key={st.label} className="min-w-0">
                <dt className="text-[11px] text-muted">{st.label}</dt>
                <dd className="m-0 text-[13px] tabular-nums text-fg">
                  {st.value}
                  {st.unit && <span className="ml-1 text-muted">{st.unit}</span>}
                  {st.note && <span className="block truncate text-[11px] text-muted">{st.note}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <div className="flex flex-wrap gap-1.5">
        {out && (
          <Button variant="outline" size="sm" onClick={props.onPin} disabled={props.pinned}>
            <LineChartIcon className="h-3.5 w-3.5" /> {props.pinned ? 'In Graphs' : 'Add to Graphs'}
          </Button>
        )}
        {props.onProfile && (
          <Button variant="outline" size="sm" onClick={props.onProfile}>
            <Spline className="h-3.5 w-3.5" /> Profile from here
          </Button>
        )}
        {props.onTrace && (
          <Button variant="outline" size="sm" onClick={props.onTrace}>
            <Waypoints className="h-3.5 w-3.5" /> Trace downstream
          </Button>
        )}
        {props.onBreak && (
          <Button variant="outline" size="sm" onClick={props.onBreak}>
            <Zap className="h-3.5 w-3.5" /> Main break here
          </Button>
        )}
      </div>

      {out && index >= 0 && (
        <section>
          <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">At {dayClock(out.time(period))}</h3>
          <table className="w-full text-[12.5px]">
            <tbody>
              {vars.map((v) => {
                const x = out.values(sel.kind, v, period)[index]
                const text = v === 'status' ? (STATUS_TEXT[Math.round(x)] ?? fmt(x)) : fmt(x)
                // Pumps and valves report the head they add or take away, not a loss per length.
                const u = v === 'headloss' && el.kind !== 'pipe' ? (us ? 'ft' : 'm') : out.unit(sel.kind, v)
                return (
                  <tr
                    key={v}
                    onClick={() => v !== 'status' && setChartVar(v)}
                    className={cn('cursor-pointer border-b border-border last:border-0 hover:bg-fg/[0.04]', chartVar === v && 'bg-accent/10')}
                  >
                    <td className="py-1 pr-2 text-muted">{label(v)}</td>
                    <td className="py-1 text-right tabular-nums">
                      {text}
                      {u && v !== 'status' ? <span className="ml-1 text-muted">{u}</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </section>
      )}

      {out && index >= 0 && chartVar !== 'status' && (
        <section>
          <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">
            {label(chartVar)} ({chartVar === 'headloss' && el.kind !== 'pipe' ? (us ? 'ft' : 'm') : out.unit(sel.kind, chartVar as NodeVar)})
          </h3>
          <div className="h-44">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="var(--color-border)" strokeDasharray="3 3" />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} tickFormatter={(h: number) => `${h}`} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--color-muted)' }} tickFormatter={(v: number) => (Math.abs(v) < 1e-4 ? '0' : String(Number(v.toPrecision(3))))} width={52} />
                <Tooltip formatter={(v) => fmt(Number(v))} labelFormatter={(h) => `${clock(Number(h) * 3600)} h`} contentStyle={{ fontSize: 12 }} />
                <ReferenceLine x={out.time(period) / 3600} stroke="var(--color-accent)" />
                <Line type="linear" dataKey="v" dot={false} stroke="var(--color-accent)" strokeWidth={2} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <p className="m-0 mt-1 text-center text-[11px] text-muted">Hours</p>
        </section>
      )}

      <section>
        <h3 className="m-0 mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-muted">Input</h3>
        {props.editing ? (
          <AttrEditor
            kind={el.kind}
            attrs={el.attrs}
            unit={(a) => attrUnit(el.kind === 'tank' && a === 'Diameter' ? 'Tank diameter' : a, us, flowUnit)}
            show={(a, v) => (typeof v === 'number' ? String(Number((a === 'Base demand' ? v * flowFactor : v).toPrecision(7))) : v)}
            toModel={(a, v) => (a === 'Base demand' ? v / flowFactor : v)}
            onSet={props.onSet}
            patterns={props.patterns}
            curves={props.curves}
          />
        ) : (
        <table className="w-full text-[12.5px]">
          <tbody>
            {attrs.map(([k, v, u]) => (
              <tr key={k} className="border-b border-border last:border-0">
                <td className="py-1 pr-2 text-muted">{k}</td>
                <td className="py-1 text-right tabular-nums">
                  {v}
                  {u && v !== '—' ? <span className="ml-1 text-muted">{u}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
      </section>
    </div>
  )
}

/** A name for a model opened from a share link: its title, else "Shared model". */
function nameFrom(text: string): string {
  const t = parseEpanet(text).title.split(/\s{2,}|\.\s/)[0]?.trim().slice(0, 40).replace(/[^\w\- ]+/g, '')
  return `${t || 'Shared model'}.inp`
}

/** How far along a pipe (0..1, by length on the map) a point lies, for splitting it there. */
function fractionAlong(m: EpModel, linkId: string, p: XY): number {
  const l = m.links.get(linkId)
  const a = l && m.coords.get(l.from)
  const b = l && m.coords.get(l.to)
  if (!l || !a || !b) return 0.5
  const pts = [a, ...(m.vertices.get(linkId) ?? []), b]
  let total = 0
  let best = { d: Infinity, at: 0 }
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1]
    const [x1, y1] = pts[i]
    const len = Math.hypot(x1 - x0, y1 - y0)
    const t = len ? Math.max(0, Math.min(1, ((p[0] - x0) * (x1 - x0) + (p[1] - y0) * (y1 - y0)) / (len * len))) : 0
    const d = Math.hypot(x0 + t * (x1 - x0) - p[0], y0 + t * (y1 - y0) - p[1])
    if (d < best.d) best = { d, at: total + t * len }
    total += len
  }
  return total ? Math.max(0.01, Math.min(0.99, best.at / total)) : 0.5
}

/**
 * A diverging colour scale for a change, centred on zero: reds where it went
 * down, blues where it went up, grey within `still` either way.
 */
function divergingScale([lo, hi]: [number, number], still: number) {
  const m = Math.max(Math.abs(lo), Math.abs(hi), 1e-9)
  const t = Math.max(still, m * 0.02)
  if (t >= m) return { mode: 'classes' as const, edges: [-m, m], colors: ['#c8c8c8'] }
  const a = Math.max(t * 1.0001, m * 0.25)
  const b = Math.max(a * 1.0001, m * 0.6)
  return { mode: 'classes' as const, edges: [-m, -b, -a, -t, t, a, b, m], colors: ['#b2182b', '#ef8a62', '#fddbc7', '#c8c8c8', '#d1e5f0', '#67a9cf', '#2166ac'] }
}

/** What "Added layers and styles" puts in a share link, in words. */
function layersNote(layers: Record<string, unknown>[], styled: number): string {
  const { layers: kept, left } = layersForLink(layers)
  const parts = [kept.length ? `${kept.length} layer${kept.length === 1 ? '' : 's'} with their styles` : '', styled ? 'element styles' : ''].filter(Boolean)
  return `${parts.join(' and ') || 'nothing yet'}${left.length ? `; ${left.join(', ')} too big for a link` : ''}`
}
