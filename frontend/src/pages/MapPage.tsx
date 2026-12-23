import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import {
  Box,
  Pin as PinIcon,
  X as XIcon,
  ExternalLink,
  ChartLine,
  Map as MapIcon,
  Mountain,
  Activity,
  Play,
  Pencil,
  ListChecks,
  Waves,
  ArrowDownToLine,
  ArrowUpFromLine,
  Circle,
  Copy,
  Hexagon,
  Pentagon,
  LassoSelect,
  Info,
  Maximize2,
  Spline,
  Trash2,
  Triangle,
  Undo2,
  ZoomIn,
  ArrowLeftRight,
  Merge,
  Ruler,
  Scissors,
  TrendingDown,
  Globe,
  MapPin,
  ListFilter,
  Printer,
  GitBranch,
  Move,
  Unplug,
  Waypoints,
  Droplets,
  GitMerge,
  GitFork,
} from 'lucide-react'
import { SpillPanel, type SpillSettings } from '../components/map/SpillPanel'
import { FlowSharePanel, type FlowShareColour } from '../components/map/FlowSharePanel'
import { CrossSectionCard } from '../components/map/CrossSectionCard'
import { RegionWaterCard } from '../components/map/RegionWaterCard'
import { flowShare } from '../lib/flowShare'
import { decodeSpillFrames, isSpillRamp, projectSpillPipes, releaseFrames, spillAgeRamp, spillFeatures, spillTailFrames, spillTrailOpacity, type SpillFrames, type SpillGroup, type SpillRampId } from '../lib/spill'
import type { SavedSpill, SpillTraceSummary } from '../api/client'
import {
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import {
  ApiError,
  api,
  type ConflictDetail,
  type ModelNetwork,
  type ModelObjectResponse,
  type TwoDBoundaryItem,
  type GisLayer,
  type Delineation,
} from '../api/client'
import {
  NetworkMap,
  type BasemapMode,
  type Selection,
  type ThematicStyle,
} from '../components/map/NetworkMap'
import { takeEditNext } from '../lib/newModel'
import { PlaceSearch } from '../components/map/PlaceSearch'
import { AiBuildPanel } from '../components/map/AiBuildPanel'
import { BUILD_FILE } from '../lib/aiRequest/build'
import { getProject as getViewerProject, subscribe as subscribeViewer } from '../viewer/store'
import { drawsLine, MapToolbar, SHORTCUT as DRAW_SHORTCUT, type DrawMode, type LinkDrawKind } from '../components/map/MapToolbar'
import { MapLegend } from '../components/map/MapLegend'
import { RunSummaryCard } from '../components/RunSummaryCard'
import { subscribeMapFocus, takeMapFocus } from '../lib/mapFocus'
import { publishMapSelection, subscribeMapSelectionRequest, takeMapSelectionRequest } from '../lib/mapSelection'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { FindObject } from '../components/map/FindObject'
import { ReviewPanel, SelectByAttribute } from '../components/map/ReviewPanel'
import { PrintMapDialog } from '../components/map/PrintMapDialog'
import { ElementChart } from '../components/results/PinnedChart'
import { FloatingWindow } from '../components/FloatingWindow'
import { getPref, setPref, usePref } from '../lib/prefs'
import { DEFAULT_RELIEF_RAMP, isReliefFit, isReliefRamp, rampCssGradient, type ReliefFit, type ReliefRampId } from '../components/map/layers/colorRelief'
import { getSavedCamera, setSharedView } from '../lib/mapViewStore'
import { labelPrefKey } from '../lib/labelText'
import { getPendingMapShare, registerMapShare, setPendingMapShare, subscribePendingMapShare, type ShareMapState } from '../lib/shareLink'
import { parseBuildingStyle, type BuildingStyle } from '../components/map/layers/buildings'
import { effectiveBridgeStyle, parseBridgeStyle, type BridgeStyle } from '../components/map/layers/bridges'
import { DEFAULT_TERRAIN_EXAGGERATION } from '../components/map/layers/terrain'
import { showCurrentGraph } from '../lib/graphs'
import { useT } from '../lib/i18n'
import { recordMap, recordSvg, type MapRecording } from '../lib/mapRecorder'
import { holdSharp, setResultsPlaying } from '../components/map/layers/motionResolution'
import { refreshAfterEdit, useEditHistory } from '../components/UndoRedo'
import { MultiInspector } from '../components/inspector/MultiInspector'
import { QuickGraphCard, QuickProfileCard, QUICK_GRAPH_MAX, quickGraphKeys } from '../components/map/QuickPopups'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import type { GeomEditCommit, GeomEditSession } from '../components/map/GeometryEditor'
import { ChangeLegend } from '../components/CompareBar'
import { changeSnapshot, useCompare, useCompareSnapshot } from '../lib/compare'
import { useMapSymbologyExtents } from '../components/map/NetworkMap'
import { isPhoneNow, useIsPhone } from '../lib/useMedia'
import { buildGraph, profileRoute, routeToOutfall, topOfBranch, trace } from '../lib/networkTrace'
import { IS_VIEWER } from '../lib/mode'
import { useInheritance } from '../hooks/useInheritance'
import { LayersButton, LayersDock, LayersRail, type FlowWhere, type LayersButtonProps } from '../components/map/LayersButton'
import type { TabKind } from './TablePage'
import { ToolbarFit } from '../components/ui/fit'
import { useFitLevel } from '../hooks/useFitLevel'
import { subscribeGraphRequests } from '../lib/graphRequest'
import { FillFromMapMenu } from '../components/map/FillFromMapMenu'
import type { MeasureMode, MeasureResult } from '../components/map/MeasureTool'
import { DemTransectCard, type ConduitLine } from '../components/transects/DemTransectCard'
import { STYLE_KEYS, styleColor, useMapStyle, type StyleKey } from '../lib/mapStyle'
import { buildAttributes } from '../lib/elementAttributes'
import { gradColor, gradLegend, gradPosition, gradScale, type LegendRow } from '../lib/graduated'
import { ProjectCrsControls } from '../components/ProjectCrsControls'
import { GisPanel } from '../components/map/GisPanel'
import { MapMoreMenu } from '../components/map/MapMoreMenu'
import { BackgroundLayersPanel } from '../components/map/BackgroundLayersPanel'
import { ObjectInspector } from '../components/inspector/ObjectInspector'
import { BoundaryInspector } from '../components/inspector/BoundaryInspector'
import { TriangleInspector } from '../components/inspector/TriangleInspector'
import { TimeSlider, formatSimTime } from '../components/results/TimeSlider'
import { TimeSeriesChart } from '../components/TimeSeriesChart'
import { ProfileViewer } from '../components/profile/ProfileViewer'
import { GraphsView } from '../components/results/GraphsView'

type WorkspaceView = 'map' | 'profile' | 'charts'
// Curves and time series moved to their own page (Series & curves).
const WORKSPACE_VIEWS: WorkspaceView[] = ['map', 'profile', 'charts']
const WORKSPACE_LABEL: Record<WorkspaceView, string> = {
  map: 'Map',
  profile: 'Profile',
  charts: 'Graphs',
}
const WORKSPACE_TONE: Record<WorkspaceView, string> = {
  map: 'text-ic-land',
  profile: 'text-ic-results',
  charts: 'text-ic-water',
}
const WORKSPACE_ICON: Record<WorkspaceView, typeof MapIcon> = {
  map: MapIcon,
  profile: Mountain,
  charts: ChartLine,
}
import { useRunStatus } from '../hooks/useRunStatus'
import { useTriangleSeries } from '../hooks/useTriangleSeries'
import { useResultsPlayback } from '../hooks/useResultsPlayback'
import { AlertDialog, Button, Dialog, DialogContent, Tooltip, useToast } from '../components/ui'
import { wgs84ToProject, ensureCrs, DEFAULT_CRS, projectToWgs84, metresPerUnit } from '../lib/projection'
import { meshResponseToCompactWgs, meshResponseToWgsGeoJson } from '../lib/meshGeoJson'
import { contourLevels, meshContours, velocityArrows } from '../lib/meshOverlays'
import {
  clearMeshAoi,
  getMeshSettings,
  patchMeshSettings,
  subscribeMeshSettings,
  finishChannelLine,
  finishRoadLine,
} from '../lib/meshSettingsStore'
import { channelOutlines } from '../lib/riverChannels'
import { roadOutlines, roadUnits } from '../lib/roads'
import {
  applyGeometryEdit,
  removeNetworkObject,
  updateNodeCoordsInNetwork,
  upsertNetworkObject,
} from '../lib/networkCache'
import {
  snapshotForRecreate,
  type UndoAction,
} from '../lib/editUndo'
import type { FeatureCollection, Position } from 'geojson'
import { cn } from '../lib/cn'
import { sig3, showUnit } from '../lib/units'
import { MapToolsMenu, type MapTool } from '../components/map/MapToolsMenu'
import { SURFACE_VARIABLES, formatPowerOfTen, surfaceCssGradient, surfaceVariableInfo, type SurfaceVariable } from '../lib/surfaceVariables'
import { profileWindowGeo } from '../lib/profileWindow'
import {
  defaultVisibleLinkKinds,
  type LinkKind,
} from '../lib/linkKinds'
import {
  getLiveRendering,
  subscribeLiveRendering,
} from '../lib/liveRenderingStore'


interface MapPageProps {
  projectPath: string
  visible?: boolean
}

const INSPECTOR_DEFAULT_W = 320
const PANEL_MIN_W = 180
const PANEL_MAX_W = 640
const BOTTOM_DEFAULT_H = 320
const BOTTOM_MIN_H = 140
const BOTTOM_MAX_H = 900

function drawHint(
  mode: DrawMode,
  pendingFrom: string | null,
  draftLen: number,
  linkKind: LinkDrawKind = 'conduit',
  /** Which of a channel's two banks (a road's two curb lines) is being drawn; null for a centerline. */
  bank: 'first' | 'second' | null = null,
) {
  switch (mode) {
    case 'add-junction':
      return 'Click map to place a junction'
    case 'add-outfall':
      return 'Click map to place an outfall'
    case 'add-storage':
      return 'Click map to place a storage node'
    case 'add-conduit':
      return pendingFrom
        ? `From ${pendingFrom} — click destination node (${linkKind})`
        : `Click from-node, then to-node (${linkKind})`
    case 'add-subcatchment':
      return draftLen
        ? `${draftLen} vertices · double-click / Enter to finish · Esc cancel`
        : 'Click to add polygon vertices'
    case 'draw-channel':
      return bank === 'second'
        ? `Now the other bank, in the same direction · ${draftLen} points · double-click / Enter to finish`
        : draftLen
          ? `${draftLen} points · double-click / Enter to finish · Esc cancel`
          : bank === 'first'
            ? 'River channel: draw one bank, upstream to downstream (then the other)'
            : 'River channel: draw its centerline, upstream to downstream'
    case 'draw-road':
      return bank === 'second'
        ? `Now the other curb line, in the same direction · ${draftLen} points · double-click / Enter to finish`
        : draftLen
          ? `${draftLen} points · double-click / Enter to finish · Esc cancel`
          : bank === 'first'
            ? 'Road: draw one curb line (then the other)'
            : 'Road: draw its centerline'
    case 'draw-mesh-aoi':
      return draftLen
        ? `${draftLen} vertices · double-click / Enter to finish · Esc cancel`
        : 'Click to add mesh AOI polygon vertices'
    case 'delete':
      return 'Click an object to delete'
    default:
      return undefined
  }
}

function nearestNodeId(
  network: ModelNetwork,
  x: number,
  y: number,
): string | null {
  let best: string | null = null
  let bestDist = Infinity
  for (const f of network.geojson.features) {
    if (f.properties?.object_type !== 'node' || f.geometry?.type !== 'Point') continue
    const coords = f.geometry.coordinates
    if (!coords || coords.length < 2) continue
    const d = Math.hypot(Number(coords[0]) - x, Number(coords[1]) - y)
    if (d < bestDist) {
      bestDist = d
      best = String(f.properties.id)
    }
  }
  return best
}

/** Straight-line conduit length from map node coordinates (project CRS). */
function gisConduitLength(
  network: ModelNetwork,
  fromId: string,
  toId: string,
): number | undefined {
  let from: [number, number] | null = null
  let to: [number, number] | null = null
  for (const f of network.geojson.features) {
    if (f.properties?.object_type !== 'node' || f.geometry?.type !== 'Point') continue
    const id = String(f.properties.id)
    const c = f.geometry.coordinates
    if (!c || c.length < 2) continue
    if (id === fromId) from = [Number(c[0]), Number(c[1])]
    if (id === toId) to = [Number(c[0]), Number(c[1])]
  }
  if (!from || !to) return undefined
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  return Number.isFinite(len) && len > 0 ? len : undefined
}

/** Layers panel row → its attribute table tab. */
const TABLE_KIND: Record<StyleKey, TabKind> = {
  junction: 'junctions',
  outfall: 'outfalls',
  storage: 'storage',
  conduit: 'conduits',
  pump: 'pumps',
  orifice: 'orifices',
  weir: 'weirs',
  outlet: 'outlets',
  subcatchment: 'subcatchments',
}

/** Map settings a share link carries, kept as preferences: short name in the link, preference key. */
const SHARE_PREFS: [string, string][] = [
  ['lb', 'map-labels2'],
  ['bs', 'map-building-style'],
  ['bb', 'map-bridge-style'],
  ['te', 'terrain-exaggeration'],
  ['tc', 'terrain-ramp'],
  ['tf', 'terrain-ramp-fit'],
  ['mo', 'mesh-opacity'],
  ['wl', 'mesh-water-look'],
  ['ws', 'mesh-water-strength'],
  ['fw', 'flow-lines-where'],
]
const BASEMAPS = new Set<BasemapMode>(['projected', 'osm', 'topo', 'light', 'dark', 'satellite', 'hybrid', 'custom'])

export function MapPage({ projectPath, visible = true }: MapPageProps) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const t = useT()
  // Background and 3D buildings are remembered per model (keyed below, once the project is known).
  const [basemap, setBasemapState] = useState<BasemapMode>('projected')
  const viewKeyRef = useRef('')
  const setBasemap = useCallback((b: BasemapMode) => {
    setBasemapState(b)
    if (viewKeyRef.current) setPref(`basemap:${viewKeyRef.current}`, b)
  }, [])
  const showLabels = usePref('map-labels2', '0') === '1'
  const meshOpacity = Number(usePref('mesh-opacity', '1')) || 1
  /** Flood depths drawn as water (ripples, foam, caustics); off = the colour ramp. */
  const waterLook = usePref('mesh-water-look', '1') === '1'
  const waterStrength = Math.min(1, Math.max(0, Number(usePref('mesh-water-strength', '0')) || 0))
  const buildingStyleRaw = usePref('map-building-style', '')
  const buildingStyle = useMemo(() => parseBuildingStyle(buildingStyleRaw), [buildingStyleRaw])
  const bridgeStyleRaw = usePref('map-bridge-style', '')
  const bridgeStyle = useMemo(() => parseBridgeStyle(bridgeStyleRaw), [bridgeStyleRaw])
  const bridgeLook = useMemo(() => effectiveBridgeStyle(bridgeStyle, buildingStyle), [bridgeStyle, buildingStyle])
  const [measureMode, setMeasureMode] = useState<MeasureMode | null>(null)
  const [measure, setMeasure] = useState<MeasureResult | null>(null)
  /** Drawing a transect across a channel (the measure tool's line), for a conduit and to replace a transect. */
  const [transectDraw, setTransectDraw] = useState<{ link: string | null; replace: string | null } | null>(null)
  const startTransect = (link: string | null, replace: string | null) => {
    setTransectDraw({ link, replace })
    setMeasure(null)
    setMeasureMode('transect')
  }
  const customTilesUrl = usePref('custom-tiles-url')
  const [showSubcatchments, setShowSubcatchments] = useState(true)
  const [showLinks, setShowLinks] = useState(true)
  const [visibleLinkKinds, setVisibleLinkKinds] = useState(defaultVisibleLinkKinds)
  const [showJunctions, setShowJunctions] = useState(true)
  const [showOutfalls, setShowOutfalls] = useState(true)
  const [showStorage, setShowStorage] = useState(true)
  const [show2dMesh, setShow2dMesh] = useState(true)
  // A locked (shared) model opens on its flood results: the mesh outline starts off.
  const lockedOpen = useRef(false)
  useEffect(() => {
    if (!IS_VIEWER || lockedOpen.current) return
    void import('../viewer/store').then(({ getProject }) => {
      if (getProject()?.locked && !lockedOpen.current) {
        lockedOpen.current = true
        setShow2dMesh(false)
      }
    })
  })
  const [show2dDepth, setShow2dDepth] = useState(true)
  // What the 2D colours show: flood depth, or groundwater when the run has an aquifer under the mesh.
  const [twodVariablePick, setTwodVariablePick] = useState<SurfaceVariable>('depth')
  const [show2dBoundaries, setShow2dBoundaries] = useState(false)
  const [showFlowAccum, setShowFlowAccum] = useState(true)
  const [selectedBoundaryId, setSelectedBoundaryId] = useState<string | null>(null)
  const [selectedTriangleIndex, setSelectedTriangleIndex] = useState<number | null>(null)
  const [legendOverrides, setLegendOverrides] = useState<{
    depthMax?: number
    flowMax?: number
    runoffMax?: number
    twodDepthMax?: number
  }>({})
  const [bcDraftType, setBcDraftType] = useState('WALL')
  const [bcDraftParam1, setBcDraftParam1] = useState('')
  const mesh = useSyncExternalStore(subscribeMeshSettings, getMeshSettings, getMeshSettings)
  const liveRenderingPref = useSyncExternalStore(
    subscribeLiveRendering,
    getLiveRendering,
    getLiveRendering,
  )
  const meshAoiDraft = mesh.aoiDraft as Position[]
  // River channels and roads for the 2D mesh, outlined on the map until a preview shows their quads.
  const channelOutlineGeoJson = useMemo<FeatureCollection | null>(() => {
    const rings = [...channelOutlines(mesh.channels), ...roadOutlines(mesh.roads)]
    if (!rings.length && !mesh.pendingBank) return null
    return {
      type: 'FeatureCollection',
      features: [
        ...rings.map((r) => ({ type: 'Feature' as const, properties: { name: r.name }, geometry: { type: 'Polygon' as const, coordinates: [[...r.ring, r.ring[0]!]] } })),
        ...(mesh.pendingBank ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: mesh.pendingBank } }] : []),
      ],
    }
  }, [mesh.channels, mesh.roads, mesh.pendingBank])
  const finishLine = (line: number[][]) => {
    const r = drawMode === 'draw-road' ? finishRoadLine(line, mesh.roadWidth ?? roadUnits(metresPerUnit(project.data?.crs_proj4)).width) : finishChannelLine(line)
    if (r === 'added') setDrawMode('select')
  }
  const meshPreview = mesh.preview
  // Map first: on smaller screens the layers panel starts hidden.
  const inspectorPinned = usePref('inspector-pinned') === '1'
  type MapWindow = { key: string; kind: 'profile' | 'chart'; target?: NonNullable<Selection> }
  const [windows, setWindows] = useState<MapWindow[]>([])
  const [topWindow, setTopWindow] = useState<string | null>(null)
  const openWindow = (w: MapWindow) =>
    setWindows((l) => (l.some((x) => x.key === w.key) ? l : [...l, w].slice(-4)))
  const closeWindow = (key: string) => setWindows((l) => l.filter((x) => x.key !== key))
  const [inspectorWidth, setInspectorWidth] = useState(INSPECTOR_DEFAULT_W)
  // The inspector opens when something is selected (see effect below).
  const [inspectorCollapsed, setInspectorCollapsed] = useState(true)
  const phone = useIsPhone()
  const [bottomHeight, setBottomHeight] = useState(BOTTOM_DEFAULT_H)
  const [bottomCollapsed, setBottomCollapsed] = useState(false)
  // Workspace views as document tabs along the top, like desktop modelling tools:
  // the map stays mounted underneath, so switching back is instant.
  // Profile and Graphs are full-page tabs in the top bar: /map?panel=profile.
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const viewPref = (searchParams.get('panel') ?? 'map') as WorkspaceView
  // /map?tool=transect&link=C1&transect=XS1: draw a transect across a channel (from the Transects page).
  useEffect(() => {
    if (searchParams.get('tool') !== 'transect') return
    const link = searchParams.get('link')
    startTransect(link, searchParams.get('transect'))
    transectZoom.current = link
    navigate('/map', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])
  // /map?tool=checks&fix=cap: open Design checks (from Runs → Problems), with a rule's Fix open.
  const [checksFix, setChecksFix] = useState<string | null>(null)
  useEffect(() => {
    if (searchParams.get('tool') !== 'checks') return
    setChecksFix(searchParams.get('fix'))
    setChecksOpen(true)
    navigate('/map', { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])
  // Zoom to that conduit once the network is there.
  const transectZoom = useRef<string | null>(null)
  // 'series' was its own tab until 0.16; it now lives inside Graphs.
  const view: WorkspaceView = (viewPref as string) === 'series' ? 'charts' : WORKSPACE_VIEWS.includes(viewPref) ? viewPref : 'map'
  const [graphChecked, setGraphChecked] = useState<string[]>([])
  const setView = (v: WorkspaceView) => navigate(v === 'map' ? '/map' : `/map?panel=${v}`)
  const [viewHeight, setViewHeight] = useState(600)
  const [, setViewWidth] = useState(1200)
  // Split view: Profile and Graphs sit beside or below the map
  // instead of covering it, so a selection shows in all of them at once.
  // Desktop: Table, Profile and Graphs share one panel under the map; it can
  // fill the window. Phones show them full screen.
  // Full page now; the panel under the map is gone.
  const split = '' as '' | 'below'
  const paneSizePref = Number(usePref('workspace-split-below', '')) || 0
  const paneOpen = Boolean(split) && !phone && view !== 'map'
  // Default: a fair share of the space; never so big the map disappears.
  const paneSize = Math.min(
    paneSizePref || Math.round(viewHeight * 0.45),
    Math.max(180, viewHeight - 160),
  )
  /** Drag the pane's edge; the size is kept per layout. */
  const startPaneResize = (e: React.PointerEvent) => {
    e.preventDefault()
    const box = mainRef.current?.getBoundingClientRect()
    if (!box) return
    const move = (ev: PointerEvent) => {
      const raw = box.bottom - ev.clientY
      const max = box.height - 160
      setPref('workspace-split-below', String(Math.round(Math.max(180, Math.min(max, raw)))))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const mainRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const el = mainRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      setViewHeight(el.clientHeight - 36)
      setViewWidth(el.clientWidth)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const panelResizeRef = useRef<{
    side: 'inspector' | 'bottom'
    startX: number
    startY: number
    startSize: number
  } | null>(null)
  /** Types = icons / link-kind colors; Results = depth/flow/runoff symbology */
  const [resultsSymbology, setResultsSymbology] = useState(false)
  // No modes to pick: results show whenever there are results, and Edit is a
  // toggle. 'view' is the model without results or edit tools.
  type MapMode = 'edit' | 'results' | 'view'
  const [mapMode, setMapModeState] = useState<MapMode>(() =>
    takeEditNext() ? 'edit' : IS_VIEWER ? 'results' : getPref('map-mode') === 'edit' ? 'edit' : 'results',
  )
  // Design checks and cost (Review until 0.30), opened from the ⋯ menu.
  const [checksOpen, setChecksOpen] = useState(() => !IS_VIEWER && getPref('map-mode') === 'review')
  const canShowResultsRef = useRef(false)
  const [thematic, setThematic] = useState<(ThematicStyle & { legend: { label: string; color: string }[]; title: string }) | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  /** Everything selected (Shift/Ctrl-click, box select); includes `selection`. */
  const [multiSel, setMultiSel] = useState<NonNullable<Selection>[]>([])
  const [geomEdit, setGeomEdit] = useState<GeomEditSession | null>(null)
  // Quick-look cards over the map, and the path picked by Shift-clicking a second node.
  const [quickGraph, setQuickGraph] = useState<{ x: number; y: number; keys: string[] } | null>(null)
  const [quickProfile, setQuickProfile] = useState<{ x: number; y: number; start: string; end: string; via: string[] } | null>(null)
  const [pathSel, setPathSel] = useState<{ start: string; via: string[]; end: string; nodes: string[]; links: string[] } | null>(null)
  // Spill tracking: where it's released (model and map coordinates) and when.
  const [spill, setSpill] = useState<{
    xy: [number, number]
    lngLat: [number, number]
    startSec: number
    startLabel: string
    /** Released into this manhole or inlet instead of onto the surface. */
    node?: string
  } | null>(null)
  const [spillSummary, setSpillSummary] = useState<SpillTraceSummary | null>(null)
  const [spillFrames, setSpillFrames] = useState<SpillFrames | null>(null)
  const [spillRunning, setSpillRunning] = useState(false)
  const [spillError, setSpillError] = useState<string | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{ target: Selection; lngLat: [number, number]; xy: [number, number]; point: { x: number; y: number } } | null>(null)
  const [bulkDeleteItems, setBulkDeleteItems] = useState<NonNullable<Selection>[] | null>(null)
  const [summaryOpen, setSummaryOpen] = useState(false)
  const [selectByOpen, setSelectByOpen] = useState(false)
  const [printOpen, setPrintOpen] = useState(false)
  const changeDrawMode = (m: DrawMode) => {
    setDrawMode(m)
    setPendingLinkFromId(null)
    setPolygonDraft([])
    if (m === 'draw-mesh-aoi') clearMeshAoi()
    if (drawsLine(m)) patchMeshSettings({ channelDraft: [], pendingBank: null })
    if (m !== 'select') setPickMode(null)
  }
  // Edit tools by key: V select, J junction, O outfall, S storage, L link,
  // A subcatchment, M 2D area, D delete (shown in the dock's tooltips).
  const changeDrawModeRef = useRef(changeDrawMode)
  changeDrawModeRef.current = changeDrawMode
  useEffect(() => {
    if (mapMode !== 'edit' || !visible) return
    const byKey = Object.fromEntries(Object.entries(DRAW_SHORTCUT).map(([m, k]) => [k.toLowerCase(), m as DrawMode]))
    const on = (ev: KeyboardEvent) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return
      const t = ev.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      const m = byKey[ev.key.toLowerCase()]
      if (!m) return
      ev.preventDefault()
      changeDrawModeRef.current(m)
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [mapMode, visible])
  // Comparing started from the header's "vs …": the map shows results only in Results mode.
  useEffect(() => {
    const on = () => setMapMode('results')
    window.addEventListener('saturday-swmm-compare-started', on)
    return () => window.removeEventListener('saturday-swmm-compare-started', on)
  })
  // Delineation from the DEM: right-click → "Delineate the area draining here".
  const [delin, setDelin] = useState<(Delineation & { id: string; outletNode: string }) | null>(null)
  const [delinBusy, setDelinBusy] = useState(false)
  // Search (Ctrl K) → "Select by property" opens it here.
  useEffect(() => {
    const on = () => setSelectByOpen(true)
    window.addEventListener('saturday-swmm-select-by', on)
    return () => window.removeEventListener('saturday-swmm-select-by', on)
  }, [])
  // Select and zoom to an element from elsewhere (the scenario changes list…).
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<NonNullable<Selection>>).detail
      if (!d) return
      setSelection(d)
      setZoomNonce((n) => n + 1)
    }
    window.addEventListener('saturday-swmm-select', on)
    return () => window.removeEventListener('saturday-swmm-select', on)
  }, [])
  const [pinned] = useState<NonNullable<Selection>[]>([])
  const [crsPromptDismissed, setCrsPromptDismissed] = useState(false)
  const [crsDialogOpen, setCrsDialogOpen] = useState(false)
  const [profileStart, setProfileStart] = useState('')
  const [profileVia, setProfileVia] = useState<string[]>([])
  const [profileEnd, setProfileEnd] = useState('')
  const [pickMode, setPickMode] = useState<'start' | 'end' | null>(null)
  // The node under the pointer while picking a profile's end.
  const [pickHover, setPickHover] = useState<string | null>(null)
  const [profileZoom, setProfileZoom] = useState<[number, number] | null>(null)
  const [showProfile, setShowProfile] = useState(false)
  const [showFlowAnim, setShowFlowAnim] = useState(false)
  // The next drag on the map draws a selection lasso.
  const [lassoOn, setLassoOn] = useState(false)
  // The Tools menu's entries, also run from Ctrl+K (CommandPalette sends saturday-swmm-map-tool).
  const mapToolsRef = useRef<MapTool[]>([])
  const mapActionsRef = useRef<Partial<Record<'profile' | 'trace', (node: string) => void>>>({})
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail
      // "profile:<node>" and "trace:<node>" come from the inspector's buttons.
      const [verb, target] = id.split(/:(.*)/s)
      if (target && (verb === 'profile' || verb === 'trace')) return mapActionsRef.current[verb]?.(target)
      // "draw:<tool>" opens an edit tool (Settings → 2D meshing's "Draw on the map").
      if (target && verb === 'draw') {
        setMapModeRef.current('edit')
        return changeDrawModeRef.current(target as DrawMode)
      }
      mapToolsRef.current.find((t) => t.id === id && !t.disabled)?.onSelect()
    }
    window.addEventListener('saturday-swmm-map-tool', on)
    return () => window.removeEventListener('saturday-swmm-map-tool', on)
  }, [])

  useEffect(() => {
    if (!lassoOn) return
    const on = (e: KeyboardEvent) => e.key === 'Escape' && setLassoOn(false)
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [lassoOn])
  // Where flow lines run on a 2D model: pipes, the surface, or both (remembered).
  const flowWhereRaw = usePref('flow-lines-where', 'both')
  const flowWhere: FlowWhere = flowWhereRaw === '1d' || flowWhereRaw === '2d' ? flowWhereRaw : 'both'
  const [showNetwork3D, setShowNetwork3D] = useState(false)
  // Terrain shading and 3D terrain start off every time; only the height setting is remembered.
  const [showHillshade, setShowHillshade] = useState(false)
  const [show3DTerrain, setShow3DTerrain] = useState(false)
  const [showHaze, setShowHaze] = useState(false)
  const hillshadeRampPref = usePref('terrain-ramp', DEFAULT_RELIEF_RAMP)
  const hillshadeRamp: ReliefRampId = isReliefRamp(hillshadeRampPref) ? hillshadeRampPref : DEFAULT_RELIEF_RAMP
  const hillshadeFitPref = usePref('terrain-ramp-fit', 'model')
  const hillshadeFit: ReliefFit = isReliefFit(hillshadeFitPref) ? hillshadeFitPref : 'model'
  /** Heights (m) the terrain colours run over, as the map reports them. */
  const [reliefRange, setReliefRange] = useState<[number, number] | null>(null)
  const terrainExaggeration = Number(usePref('terrain-exaggeration', String(DEFAULT_TERRAIN_EXAGGERATION))) || DEFAULT_TERRAIN_EXAGGERATION
  // The map toolbar drops tool names (kept as tooltips) when it runs out of room.
  const [toolFit, toolsRef] = useFitLevel(3, mapMode)
  const [ve3d, setVe3d] = useState<number | null>(null)
  const [drawMode, setDrawMode] = useState<DrawMode>('select')
  const [linkDrawKind, setLinkDrawKind] = useState<LinkDrawKind>('conduit')
  const [pendingLinkFromId, setPendingLinkFromId] = useState<string | null>(null)
  const [polygonDraft, setPolygonDraft] = useState<Position[]>([])
  const [deleteTarget, setDeleteTarget] = useState<NonNullable<Selection> | null>(null)
  const [cascadeLinks, setCascadeLinks] = useState<string[]>([])
  const [forceCascade, setForceCascade] = useState(false)
  const [fitExtentNonce, setFitExtentNonce] = useState(0)
  const [placeSearchDone, setPlaceSearchDone] = useState(false)
  // A project the person's own AI built (Online): its layers are checked before there is a model.
  const aiBuild = useSyncExternalStore(subscribeViewer, () => (IS_VIEWER ? getViewerProject()?.projectFiles?.[BUILD_FILE] : undefined))
  useEffect(() => setPlaceSearchDone(false), [projectPath])
  /** Fit on open or after a CRS change: goes to the saved start view if there is one. */
  const [autoFitNonce, setAutoFitNonce] = useState(0)
  const [fitWgsBoundsRequest, setFitWgsBoundsRequest] = useState<{
    nonce: number
    west: number
    south: number
    east: number
    north: number
  } | null>(null)
  const editHistory = useEditHistory()
  const sameSel = (a: Selection, b: Selection) => Boolean(a && b && a.object_type === b.object_type && a.id === b.id)
  // Single selections made anywhere (search, tables, check) reset the multi-selection.
  useEffect(() => {
    setMultiSel((m) => (!selection ? (m.length > 1 ? m : []) : m.some((x) => sameSel(x, selection)) ? m : [selection]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection])
  const setMapMode = (m: MapMode | 'review') => {
    // 'review' (older links and commands) opens the checks panel.
    if (m === 'review') {
      setChecksOpen(true)
      return
    }
    setMapModeState(m)
    if (!IS_VIEWER) setPref('map-mode', m)
    if (m !== 'edit') {
      setDrawMode('select')
      setGeomEdit(null)
    }
    setResultsSymbology(m === 'results' && canShowResultsRef.current)
    wantResultsColoursRef.current = false
    if (m === 'results') setBottomCollapsed(false)
  }
  /** The Edit toggle: off goes back to results when there are any. */
  const toggleEdit = () => setMapMode(mapMode === 'edit' ? (canShowResultsRef.current ? 'results' : 'view') : 'edit')
  const closeChecks = () => {
    setChecksOpen(false)
    setChecksFix(null)
    setThematic(null)
    if (getPref('map-mode') === 'review') setPref('map-mode', 'view')
  }
  const recordingRef = useRef<MapRecording | null>(null)
  const recordingWhatRef = useRef<'results' | 'profile'>('results')
  const [recording, setRecording] = useState(false)
  const startRecording = () => {
    // With the profile showing, the animation recorded is the profile's.
    const profileSvg = view === 'profile' ? document.querySelector<SVGSVGElement>('svg[aria-label^="Profile from"]') : null
    recordingWhatRef.current = profileSvg ? 'profile' : 'results'
    const r = profileSvg ? recordSvg(profileSvg) : recordMap()
    if (!r) {
      toast({ title: 'This browser can’t record the map', description: 'Try a current Chrome, Edge or Firefox.', tone: 'danger' })
      return
    }
    recordingRef.current = r
    setRecording(true)
    setShowAllPeaks(false)
    setPeriod(0)
    window.setTimeout(() => setPlaying(true), 400)
  }
  const stopRecording = async () => {
    const r = recordingRef.current
    recordingRef.current = null
    setRecording(false)
    setPlaying(false)
    const blob = r ? await r.stop() : null
    if (!blob) return
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${(project.data?.inp_name ?? 'model').replace(/\.inp$/i, '')}-${recordingWhatRef.current}.webm`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    toast({ title: 'Saved the animation', description: `${a.download} (WebM video)`, tone: 'success' })
  }
  const recordPlayedRef = useRef(false)
  const stopRecordingRef = useRef(stopRecording)
  stopRecordingRef.current = stopRecording
  const setMapModeRef = useRef(setMapMode)
  setMapModeRef.current = setMapMode
  useEffect(() => {
    const on = (e: Event) => {
      takeEditNext()
      setMapModeRef.current((e as CustomEvent).detail as MapMode | 'review')
    }
    window.addEventListener('saturday-swmm-map-mode', on)
    return () => window.removeEventListener('saturday-swmm-map-mode', on)
  }, [])
  const selectItems = (items: NonNullable<Selection>[]) => {
    setMultiSel(items)
    setSelection(items.length ? items[items.length - 1] : null)
  }
  const { data: runStatus } = useRunStatus()
  const prevRunStatus = useRef<string | undefined>(undefined)
  const jumpToPeakRef = useRef(false)
  // Set when new results arrive; applied once their periods have loaded.
  const wantResultsColoursRef = useRef(false)
  useEffect(() => {
    const now = runStatus?.status
    if (prevRunStatus.current === 'running' && now === 'completed') {
      // Results are what you want to see the moment a run ends.
      wantResultsColoursRef.current = true
      // Phones: keep the map in view; the summary is one tap away (Run summary).
      setSummaryOpen(!isPhoneNow())
      jumpToPeakRef.current = true
    }
    prevRunStatus.current = now
  }, [runStatus?.status])
  // Viewer: newly loaded results get the same treatment as a finished run.
  const prevOut = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!IS_VIEWER) return
    const out = runStatus?.status === 'completed' ? runStatus.out_path ?? null : null
    if (out && out !== prevOut.current) {
      wantResultsColoursRef.current = true
      // Results loaded from files: keep the map clear; the summary is one click away (Run summary).
      // A run that just finished in this browser opens it (above).
      jumpToPeakRef.current = true
    }
    prevOut.current = out
  }, [runStatus?.status, runStatus?.out_path])
  const liveActive =
    liveRenderingPref &&
    runStatus?.status === 'running' &&
    Boolean(runStatus?.live_rendering)

  // "Show in Graphs": open Graphs on the current graph with just these on it;
  // "Add to the graph" keeps what is there.
  const graphPathRef = useRef('')
  const showInGraphs = (keys: string[], add = false) => {
    setGraphChecked((cur) => (add ? [...new Set([...cur, ...keys])] : [...new Set(keys)]))
    showCurrentGraph(graphPathRef.current)
    setView('charts')
  }
  const showInGraphsRef = useRef(showInGraphs)
  showInGraphsRef.current = showInGraphs
  // From the element panel (inflows, DWF profile…).
  useEffect(
    () => subscribeGraphRequests((keys) => showInGraphsRef.current(keys)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const toggleLinkKind = useCallback((kind: LinkKind) => {
    setVisibleLinkKinds((prev) => ({ ...prev, [kind]: !prev[kind] }))
  }, [])

  const project = useQuery({
    queryKey: ['project'],
    queryFn: api.currentProject,
  })
  graphPathRef.current = project.data?.path ?? ''

  const projectCrs = project.data?.crs ?? DEFAULT_CRS
  const inheritance = useInheritance(mapMode === 'edit' ? project.data?.scenario_id : null)
  const [showScenarioChanges, setShowScenarioChanges] = useState(false)
  const ghostQ = useQuery({
    queryKey: ['inheritance', 'ghosts', inheritance?.sid],
    queryFn: () => api.scenarioRemovedGeojson(inheritance!.sid),
    enabled: showScenarioChanges && !!inheritance && inheritance.removed.size > 0,
  })
  const scenarioChanges = useMemo(() => {
    if (!showScenarioChanges || !inheritance) return null
    const modified = [...inheritance.byObject.keys()].filter((k) => !inheritance.added.has(k) && !inheritance.removed.has(k))
    return { added: [...inheritance.added], modified, ghosts: inheritance.removed.size ? ghostQ.data ?? null : null }
  }, [showScenarioChanges, inheritance, ghostQ.data])
  const crsUnconfirmed = project.data?.crs_confirmed === false

  // Per-model map view. A model with a coordinate system opens as a GIS view (streets, 3D buildings when
  // tilted); a brand-new model, or one with no coordinate system, opens on the plain grid. A choice made in
  // Layers is remembered for that model.
  const viewKey = project.data ? `${project.data.path || projectPath || ''}|${project.data.inp_name ?? ''}` : ''
  viewKeyRef.current = viewKey
  const crsOk = Boolean(project.data && !crsUnconfirmed && project.data.crs)
  const show3DBuildings = usePref(`map-buildings:${viewKey}`, crsOk ? '1' : '0') === '1'
  const show3DBridges = usePref(`map-bridges:${viewKey}`, '0') === '1'
  const openBasemap = usePref('map-open-basemap', '')
  useEffect(() => {
    if (!viewKey) return
    if (getPref('map-fresh-model') === '1') {
      // Just made with New model: start flat and empty, for drawing.
      setPref('map-fresh-model', '')
      setPref(`basemap:${viewKey}`, 'projected')
      setPref(`map-buildings:${viewKey}`, '0')
    }
    // A locked model's package can name the basemap it opens on (Topo for a presentation).
    const asked = openBasemap as BasemapMode
    if (asked && crsOk && BASEMAPS.has(asked)) {
      setPref('map-open-basemap', '')
      setPref(`basemap:${viewKey}`, asked)
    }
    // A model with no chosen coordinate system would land somewhere random on a world basemap.
    if (crsUnconfirmed) return setBasemapState('projected')
    const saved = getPref(`basemap:${viewKey}`) as BasemapMode
    setBasemapState(saved || (crsOk ? 'osm' : 'projected'))
  }, [viewKey, crsUnconfirmed, crsOk, openBasemap])

  useEffect(() => {
    setCrsPromptDismissed(false)
    setSummaryOpen(false)
  }, [projectPath])

  const [zoomNonce, setZoomNonce] = useState(0)
  // Selections requested from other pages (e.g. a results table row).
  useEffect(() => {
    const apply = () => {
      const t = takeMapFocus()
      if (t) {
        setMultiSel([t])
        setSelection(t)
        setView('map')
        setZoomNonce((n) => n + 1)
      }
    }
    apply()
    return subscribeMapFocus(apply)
  }, [])

  // Share the selection with the Elements table, and take the rows it sends ("Show on map").
  useEffect(() => {
    publishMapSelection(multiSel.length ? multiSel : selection ? [selection] : [])
  }, [multiSel, selection])
  useEffect(() => {
    const apply = () => {
      // Only the map on screen takes it (the page may remount on the way there).
      if (!visible) return
      const items = takeMapSelectionRequest()
      if (items) selectItems(items)
    }
    apply()
    return subscribeMapSelectionRequest(apply)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  // The inspector opens on selection and gets out of the way otherwise.
  const hasSelection = Boolean(selection) || multiSel.length > 1 || selectedTriangleIndex != null || Boolean(selectedBoundaryId)
  useEffect(() => {
    setInspectorCollapsed(!hasSelection && !inspectorPinned)
  }, [hasSelection, selection, inspectorPinned])
  // Unpinned, the inspector floats over the map instead of taking width from it,
  // so opening it doesn't slide the map. Pinned, it docks beside the map as before.
  const inspectorFloats = !inspectorPinned && !phone
  // How much of the map's right edge it covers. Counted as soon as something is
  // selected (it opens a render later) so a zoom-to-selection already allows for it.
  const inspectorInset = inspectorFloats && (!inspectorCollapsed || hasSelection) ? inspectorWidth : 0

  useEffect(() => {
    if (!project.data?.crs) return
    ensureCrs(project.data.crs, project.data.crs_proj4)
  }, [project.data?.crs, project.data?.crs_proj4])

  const network = useQuery({
    queryKey: ['network', projectPath, projectCrs],
    queryFn: () => api.getNetwork(projectCrs),
    enabled: Boolean(project.data),
  })
  const mapStyle = useMapStyle(projectPath)
  const usUnits = ['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase())
  useEffect(() => {
    const link = transectZoom.current
    if (!link || !network.data) return
    transectZoom.current = null
    setSelection({ object_type: 'link', id: link })
    // After the map's own first fit to the model's extent.
    const t = window.setTimeout(() => setZoomNonce((n) => n + 1), 900)
    return () => window.clearTimeout(t)
  }, [network.data, transectDraw]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Conduits as lines in the project CRS, for finding the one a drawn transect crosses. */
  const conduitLines = useMemo<ConduitLine[]>(
    () =>
      transectDraw
        ? (network.data?.geojson?.features ?? [])
            .filter((f) => f.properties?.object_type === 'link' && (f.properties?.link_kind ?? 'conduit') === 'conduit' && f.geometry?.type === 'LineString')
            .map((f) => ({ id: String(f.properties!.id), coords: (f.geometry as GeoJSON.LineString).coordinates.map((c) => [c[0]!, c[1]!] as [number, number]) }))
        : [],
    [network.data, transectDraw],
  )
  const layerCounts = useMemo(() => {
    const c: Partial<Record<StyleKey, number>> = {}
    for (const f of network.data?.geojson?.features ?? []) {
      const pr = f.properties ?? {}
      const k = (pr.object_type === 'node' ? pr.node_kind ?? 'junction' : pr.object_type === 'link' ? pr.link_kind ?? 'conduit' : pr.object_type === 'subcatchment' ? 'subcatchment' : null) as StyleKey | null
      if (k) c[k] = (c[k] ?? 0) + 1
    }
    return c
  }, [network.data])
  // Each layer's element IDs, for the list under its row in the Layers panel.
  const layerElements = useMemo(() => {
    const out: Partial<Record<StyleKey, string[]>> = {}
    for (const f of network.data?.geojson?.features ?? []) {
      const pr = f.properties ?? {}
      const k = (pr.object_type === 'node' ? pr.node_kind ?? 'junction' : pr.object_type === 'link' ? pr.link_kind ?? 'conduit' : pr.object_type === 'subcatchment' ? 'subcatchment' : null) as StyleKey | null
      if (k && pr.id != null) (out[k] ??= []).push(String(pr.id))
    }
    const coll = new Intl.Collator(undefined, { numeric: true })
    for (const k of Object.keys(out) as StyleKey[]) out[k]!.sort(coll.compare)
    return out
  }, [network.data])
  const kindObject = (k: StyleKey): 'node' | 'link' | 'subcatchment' =>
    k === 'junction' || k === 'outfall' || k === 'storage' ? 'node' : k === 'subcatchment' ? 'subcatchment' : 'link'

  // Graduated colours set on a layer in the Layers panel (colour by an attribute).
  const rptForStyle = useQuery({ queryKey: ['rpt-summary', 'review', project.data?.has_out], queryFn: api.getRptSummary, retry: false, enabled: Boolean(project.data?.has_out) })
  const styleAttrs = useMemo(
    () => (network.data ? buildAttributes(network.data.geojson.features as GeoJSON.Feature[], rptForStyle.data?.available ? rptForStyle.data.tables : undefined, usUnits) : []),
    [network.data, rptForStyle.data, usUnits],
  )
  const attrOptions = useMemo(() => {
    const out: Record<'node' | 'link' | 'subcatchment', { key: string; label: string; group: string; unit?: string }[]> = { node: [], link: [], subcatchment: [] }
    for (const a of styleAttrs) if (a.values.size) out[a.target].push({ key: a.key, label: a.label, group: a.group, unit: a.unit })
    return out
  }, [styleAttrs])
  const resultsShowing = mapMode === 'results' && resultsSymbology
  const layerGrad = useMemo(() => {
    const legends: Partial<Record<StyleKey, LegendRow[]>> = {}
    const byTarget: Partial<Record<'node' | 'link' | 'subcatchment', { colorById: Record<string, string>; widthById: Record<string, number> }>> = {}
    for (const k of STYLE_KEYS) {
      if (k === 'outfall' || k === 'storage') continue
      const g = mapStyle.style[k]?.graduated
      // A single colour normally needs no override; while results colour the
      // map, it keeps that layer in its own colour.
      if (!g && resultsShowing && mapStyle.style[k]?.colourBy === 'single') {
        const t = (byTarget[kindObject(k)] ??= { colorById: {}, widthById: {} })
        for (const id of layerElements[k] ?? []) t.colorById[id] = styleColor(mapStyle.style, k)
        continue
      }
      if (!g) continue
      const target = kindObject(k)
      const a = styleAttrs.find((x) => x.key === g.attr && x.target === target)
      const ids = layerElements[k] ?? []
      if (!a || !ids.length) continue
      const scale = gradScale(ids.map((id) => a.values.get(id)).filter((v): v is number => v != null), g)
      if (!scale) continue
      legends[k] = gradLegend(scale)
      const t = (byTarget[target] ??= { colorById: {}, widthById: {} })
      for (const id of ids) {
        const v = a.values.get(id)
        if (v == null) continue
        t.colorById[id] = gradColor(v, scale)
        if (g.widths && target === 'link') t.widthById[id] = 1.5 + 5 * gradPosition(v, scale)
      }
    }
    const thematics: ThematicStyle[] = []
    for (const [target, t] of Object.entries(byTarget) as ['node' | 'link' | 'subcatchment', { colorById: Record<string, string>; widthById: Record<string, number> }][]) {
      // Kinds of the same target without graduated colours keep their own colour.
      for (const k of STYLE_KEYS)
        if (kindObject(k) === target && !(k in legends)) for (const id of layerElements[k] ?? []) t.colorById[id] ??= styleColor(mapStyle.style, k)
      thematics.push({ target, colorById: t.colorById, fallback: '#94a3b8', ...(target === 'link' && Object.keys(t.widthById).length ? { widthById: Object.fromEntries(Object.keys(t.colorById).map((id) => [id, t.widthById[id] ?? 2])) } : {}) })
    }
    return { thematics, legends }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapStyle.style, styleAttrs, layerElements, resultsShowing])
  const layerVisible: Record<StyleKey, boolean> = {
    junction: showJunctions,
    outfall: showOutfalls,
    storage: showStorage,
    conduit: showLinks && visibleLinkKinds.conduit,
    pump: showLinks && visibleLinkKinds.pump,
    orifice: showLinks && visibleLinkKinds.orifice,
    weir: showLinks && visibleLinkKinds.weir,
    outlet: showLinks && visibleLinkKinds.outlet,
    subcatchment: showSubcatchments,
  }
  const toggleLayer = (k: StyleKey) => {
    if (k === 'junction') setShowJunctions((v) => !v)
    else if (k === 'outfall') setShowOutfalls((v) => !v)
    else if (k === 'storage') setShowStorage((v) => !v)
    else if (k === 'subcatchment') setShowSubcatchments((v) => !v)
    else if (!showLinks) {
      setShowLinks(true)
      setVisibleLinkKinds((prev) => ({ ...prev, [k]: true }))
    } else toggleLinkKind(k)
  }


  const networkKey = ['network', projectPath, projectCrs] as const

  // Fit extent once when this project's network first arrives (or after CRS change)
  const fittedPathRef = useRef<string | null>(null)
  const fittedCrsRef = useRef<string | null>(null)
  useEffect(() => {
    fittedPathRef.current = null
    fittedCrsRef.current = null
  }, [projectPath])
  useEffect(() => {
    if (!visible || !network.data) return
    const already =
      fittedPathRef.current === projectPath && fittedCrsRef.current === projectCrs
    if (already) return
    const has =
      (network.data.geojson?.features?.length ?? 0) > 0 || Boolean(network.data.bounds)
    if (!has) return
    fittedPathRef.current = projectPath
    fittedCrsRef.current = projectCrs
    setAutoFitNonce((n) => n + 1)
  }, [projectPath, projectCrs, network.data, visible])

  const twodInfo = useQuery({
    queryKey: ['2d-info', projectPath, project.data?.inp_path, runStatus?.status],
    queryFn: api.getTwoDInfo,
    enabled: Boolean(project.data),
    retry: false,
  })

  const twodMesh = useQuery({
    queryKey: ['2d-mesh', projectPath, project.data?.inp_path, projectCrs],
    queryFn: () => api.getTwoDMesh(projectCrs),
    enabled: Boolean(twodInfo.data?.has_mesh),
    retry: false,
    staleTime: 60_000,
  })

  const activeMesh = twodMesh.data
  const hasTwoDResults = Boolean(twodInfo.data?.has_results)

  const triangleCount = activeMesh?.counts?.triangles ?? twodInfo.data?.triangle_count ?? 0

  // The surface variables this run wrote: groundwater ones only under a [2D_AQUIFER].
  const twodVariables = useQuery({
    queryKey: ['2d-variables', runStatus?.status],
    queryFn: async () => (await api.getTwoDMetadata()).variables ?? [],
    enabled: hasTwoDResults,
    retry: false,
    staleTime: 60_000,
  })
  const surfaceChoices = useMemo(() => {
    const have = new Map((twodVariables.data ?? []).map((v) => [v.id, v]))
    // Water quality goes by the pollutant's own name (e.g. Piney_Point), not a generic one.
    return SURFACE_VARIABLES.filter((v) => v.id === 'depth' || have.has(v.id)).map((v) => ({
      ...v,
      label: v.id === 'wq' ? have.get(v.id)?.label || v.label : v.label,
      unit: have.get(v.id)?.unit ?? '',
    }))
  }, [twodVariables.data])
  const twodVariable: SurfaceVariable = surfaceChoices.some((v) => v.id === twodVariablePick) ? twodVariablePick : 'depth'
  const twodVariableInfo = surfaceChoices.find((v) => v.id === twodVariable) ?? surfaceVariableInfo(twodVariable)
  const twodVariableUnit = surfaceChoices.find((v) => v.id === twodVariable)?.unit ?? ''

  const {
    period,
    setPeriod,
    queryPeriod,
    playing,
    setPlaying,
    showAllPeaks,
    setShowAllPeaks,
    largeMesh,
    liveSnapshot,
    periods,
    twodPeriods,
    snapshot,
    displaySnapshot,
    displayTwodSnapshot,
    displayTwodBinary,
    symbologyExtents: autoSymbology,
    timeLabel,
    hasResultPeriods,
    canShowResults,
    scrubberPeriodCount,
  } = useResultsPlayback({
    projectPath,
    inpPath: project.data?.inp_path,
    hasOut: project.data?.has_out,
    runStatus: runStatus?.status,
    liveActive,
    resultsSymbology,
    show2dDepth,
    hasTwoDResults,
    triangleCount,
    meshSource: 'openswmm',
    twodVariable,
    // The water look is drawn by the compact mesh layer, at any mesh size.
    preferCompactMesh: waterLook,
  })
  // Peak: on a model with 2D results, the moment the most ground is flooded; otherwise the
  // moment of the deepest 1D node.
  const peak = useMemo(() => {
    const flood = hasTwoDResults ? twodPeriods.data?.peak_period : null
    if (flood != null && (scrubberPeriodCount < 1 || flood < scrubberPeriodCount)) {
      return {
        period: flood,
        time: periods.data?.times?.[flood] ?? twodPeriods.data?.peak_time ?? null,
        kind: 'flood' as const,
      }
    }
    return {
      period: periods.data?.peak_depth_period ?? null,
      time: periods.data?.peak_time ?? null,
      kind: 'depth' as const,
    }
  }, [hasTwoDResults, twodPeriods.data, periods.data, scrubberPeriodCount])

  // Comparing with another scenario / result set (shared with Graphs and Profile).
  const cmp = useCompare(`${runStatus?.status ?? ''}-${runStatus?.out_path ?? ''}`)
  const comparing = Boolean(cmp.target) && !liveActive
  const cmpSnap = useCompareSnapshot(comparing ? cmp.target!.id : null, displaySnapshot?.period ?? null, showAllPeaks)
  const cmpPeaks = useCompareSnapshot(comparing ? cmp.target!.id : null, null, true)
  const cmpMapMode = comparing ? cmp.mapMode : 'current'
  const changeSnap = useMemo(() => (cmpMapMode === 'change' ? changeSnapshot(displaySnapshot, cmpSnap.data) : null), [cmpMapMode, displaySnapshot, cmpSnap.data])
  const mapSnapshot = cmpMapMode === 'change' ? (changeSnap ?? displaySnapshot) : displaySnapshot
  const changeExtents = useMapSymbologyExtents(changeSnap)

  // ------------------------------------------------------------ share links
  // The Share button asks the map for its state; a share link hands it one to put back.
  const shareRef = useRef<() => ShareMapState>(() => ({}))
  shareRef.current = () => {
    const p: Record<string, string> = { bm: basemap }
    if (basemap === 'custom' && customTilesUrl) p.ct = customTilesUrl
    p.b3 = show3DBuildings ? '1' : '0'
    p.br = show3DBridges ? '1' : '0'
    for (const [short, key] of SHARE_PREFS) {
      const v = getPref(key)
      if (v) p[short] = v
    }
    for (const k of STYLE_KEYS) {
      const v = getPref(labelPrefKey(k))
      if (v && v !== 'id') p[`l:${k}`] = v
    }
    const cam = getSavedCamera(projectPath)
    const r = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d
    const out: ShareMapState = {
      p,
      h: (Object.keys(layerVisible) as StyleKey[]).filter((k) => !layerVisible[k]),
      f: { hs: showHillshade, tr: show3DTerrain, hz: showHaze, fl: showFlowAnim, p3: showNetwork3D, mm: show2dMesh, md: show2dDepth, mb: show2dBoundaries },
    }
    if (Object.keys(mapStyle.style).length) out.s = mapStyle.style
    if (cam) out.c = [r(cam.longitude, 5), r(cam.latitude, 5), r(cam.zoom, 2), r(cam.bearing ?? 0, 1), r(cam.pitch ?? 0, 1)]
    if (twodVariable !== 'depth') out.sv = twodVariable
    if (showAllPeaks) out.t = -1
    else if (hasResultPeriods) out.t = period
    return out
  }
  useEffect(() => {
    registerMapShare(() => shareRef.current())
    return () => registerMapShare(null)
  }, [])

  const pendingShare = useSyncExternalStore(subscribePendingMapShare, getPendingMapShare)
  const pendingPeriodRef = useRef<number | null>(null)
  useEffect(() => {
    if (!pendingShare || !project.data || !network.data || !viewKey) return
    setPendingMapShare(null)
    const s = pendingShare
    const p = s.p ?? {}
    if (p.bm && BASEMAPS.has(p.bm as BasemapMode)) {
      if (p.bm === 'custom' && p.ct && /^https:\/\//i.test(p.ct)) setPref('custom-tiles-url', p.ct)
      if (p.bm !== 'custom' || p.ct) setBasemap(p.bm as BasemapMode)
    }
    if (p.b3 === '0' || p.b3 === '1') setPref(`map-buildings:${viewKey}`, p.b3)
    if (p.br === '0' || p.br === '1') setPref(`map-bridges:${viewKey}`, p.br)
    for (const [short, key] of SHARE_PREFS) if (p[short] != null) setPref(key, p[short])
    for (const k of STYLE_KEYS) setPref(labelPrefKey(k), p[`l:${k}`] ?? 'id')
    // The sender's styles replace this browser's: the map should look as it did for them.
    setPref(`map-style:${projectPath || '_'}`, JSON.stringify(s.s ?? {}))
    const hidden = new Set(s.h ?? [])
    setShowJunctions(!hidden.has('junction'))
    setShowOutfalls(!hidden.has('outfall'))
    setShowStorage(!hidden.has('storage'))
    setShowSubcatchments(!hidden.has('subcatchment'))
    setShowLinks(true)
    setVisibleLinkKinds((prev) => {
      const next = { ...prev }
      for (const k of Object.keys(next) as (keyof typeof next)[]) next[k] = !hidden.has(k)
      return next
    })
    const f = s.f ?? {}
    if (f.hs != null) setShowHillshade(f.hs)
    if (f.tr != null) setShow3DTerrain(f.tr)
    if (f.hz != null) setShowHaze(f.hz)
    if (f.fl != null) setShowFlowAnim(f.fl)
    if (f.p3 != null) setShowNetwork3D(f.p3)
    if (f.mm != null) setShow2dMesh(f.mm)
    if (f.md != null) setShow2dDepth(f.md)
    if (f.mb != null) setShow2dBoundaries(f.mb)
    if (s.sv && SURFACE_VARIABLES.some((v) => v.id === s.sv)) setTwodVariablePick(s.sv as SurfaceVariable)
    if (s.c) {
      const [longitude, latitude, zoom, bearing, pitch] = s.c
      setSharedView({ longitude, latitude, zoom, bearing, pitch })
      setAutoFitNonce((n) => n + 1)
    }
    pendingPeriodRef.current = s.t ?? null
    setPlaying(false)
    setView('map')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingShare, project.data, network.data, viewKey])
  // The time step waits for the run's time steps to load.
  useEffect(() => {
    const t = pendingPeriodRef.current
    if (t == null || scrubberPeriodCount <= 0) return
    pendingPeriodRef.current = null
    if (t < 0) setShowAllPeaks(true)
    else {
      setShowAllPeaks(false)
      setPeriod(Math.min(t, scrubberPeriodCount - 1))
    }
  }, [scrubberPeriodCount, pendingShare, setPeriod, setShowAllPeaks])

  // Lower sharpness while results play (high-DPI screens), but never in a recording.
  useEffect(() => {
    setResultsPlaying(playing)
  }, [playing])
  useEffect(() => () => setResultsPlaying(false), [])
  useEffect(() => (recording ? holdSharp() : undefined), [recording])

  // A recording ends when playback reaches the last time step.
  useEffect(() => {
    if (!recording) {
      recordPlayedRef.current = false
      return
    }
    if (playing) recordPlayedRef.current = true
    else if (recordPlayedRef.current) void stopRecordingRef.current()
  }, [playing, recording])

  const symbology = useMemo(
    () => ({
      depthMax: legendOverrides.depthMax ?? autoSymbology.depthMax,
      flowMax: legendOverrides.flowMax ?? autoSymbology.flowMax,
      runoffMax: legendOverrides.runoffMax ?? autoSymbology.runoffMax,
      twodDepthMax: legendOverrides.twodDepthMax ?? autoSymbology.twodDepthMax,
    }),
    [autoSymbology, legendOverrides],
  )

  /** Small meshes: full WGS84 GeoJSON for MapLibre fill. Large: skip (custom layer). */
  const meshGeoJson = useMemo(
    () => (largeMesh ? null : meshResponseToWgsGeoJson(activeMesh, projectCrs)),
    [activeMesh, projectCrs, largeMesh],
  )

  const compactMeshWgs = useMemo(
    () => (largeMesh ? meshResponseToCompactWgs(activeMesh, projectCrs) : null),
    [activeMesh, projectCrs, largeMesh],
  )

  // The spill sits on the mesh by triangle and barycentric weights, so it needs the mesh in WGS84.
  const spillMesh = useMemo(
    () => (spill ? (compactMeshWgs ?? meshResponseToCompactWgs(activeMesh, projectCrs)) : null),
    [spill, compactMeshWgs, activeMesh, projectCrs],
  )
  const twodFrameCount = twodPeriods.data?.period_count ?? 0
  const spillFrame = twodFrameCount > 0 ? Math.min(period, twodFrameCount - 1) : 0
  // Shown or put away (the time bar's Spill button), which groups the card hides, and how particles are coloured.
  const [spillHidden, setSpillHidden] = useState(false)
  const [spillGroupsHidden, setSpillGroupsHidden] = useState<ReadonlySet<SpillGroup>>(() => new Set())
  const [spillColor, setSpillColor] = useState<'where' | 'age'>(() => (getPref('spill-color') === 'age' ? 'age' : 'where'))
  // Trails: the whole way, or only the recent part while it plays (a comet tail; the whole way at the end).
  const [spillTrail, setSpillTrail] = useState<'full' | 'recent'>(() => (getPref('spill-trail') === 'recent' ? 'recent' : 'full'))
  const [spillRamp, setSpillRamp] = useState<SpillRampId>(() => {
    const v = getPref('spill-ramp')
    return isSpillRamp(v) ? v : 'amber'
  })
  const spillReleased = useMemo(() => (spillFrames ? releaseFrames(spillFrames) : null), [spillFrames])
  const spillDisplay = useMemo(() => {
    if (!spill || spillHidden) return null
    const empty = { type: 'FeatureCollection' as const, features: [] }
    const base = { particles: empty, paths: empty, release: [spill.lngLat], color: spillColor, ramp: spillAgeRamp(spillRamp) }
    if (!spillFrames || !spillMesh || spillMesh.triangles.length !== spillSummary?.triangle_count) return base
    const tail = spillTrail === 'recent' && spillFrame < spillFrames.frames - 1 ? spillTailFrames(spillFrames.frames) : 0
    return {
      ...spillFeatures(spillFrames, spillMesh, spillFrame, tail, { times: spillSummary.times_sec, released: spillReleased ?? undefined, hidden: spillGroupsHidden }),
      release: [spill.lngLat],
      color: spillColor,
      ramp: spillAgeRamp(spillRamp),
      pathOpacity: spillTrailOpacity(spillFrames.particles),
    }
  }, [spill, spillHidden, spillFrames, spillMesh, spillFrame, spillSummary, spillReleased, spillGroupsHidden, spillColor, spillTrail, spillRamp])
  // A new run replaces the results the spill was tracked on.
  useEffect(() => {
    setSpillFrames(null)
    setSpillSummary(null)
  }, [runStatus?.status, project.data?.inp_path])
  // The web viewer can't track a spill, but plays one tracked on the desktop and shipped with the example.
  const [spillSaved, setSpillSaved] = useState<{ title: string; note?: string } | null>(null)
  const spillDismissed = useRef<string | null>(null)
  const savedSpill = useQuery({
    queryKey: ['saved-spill', twodInfo.data?.output_file, project.data?.inp_path, runStatus?.status],
    queryFn: api.savedSpill,
    enabled: IS_VIEWER && hasTwoDResults,
    retry: false,
    staleTime: Infinity,
  })
  const loadSpillFrames = async (summary: SpillTraceSummary) => {
    const buf = await api.fetchSpillFrames()
    const frames = decodeSpillFrames(buf, summary.frame_count, summary.particle_count)
    setSpillFrames(
      summary.tracks_pipes
        ? projectSpillPipes(frames, summary.pipe_origin ?? [0, 0], (x, y) => projectToWgs84(x, y, projectCrs) as [number, number])
        : frames,
    )
    setSpillSummary(summary)
  }
  const showSavedSpill = async (s: SavedSpill) => {
    const xy = s.release.xy
    setSpill({ xy, lngLat: projectToWgs84(xy[0], xy[1], projectCrs) as [number, number], startSec: s.release.start_sec, startLabel: s.release.start_label, node: s.release.node ?? undefined })
    setSpillSaved({ title: s.title, note: s.note })
    setSpillHidden(false)
    setSpillFrames(null)
    setSpillSummary(null)
    setSpillError(null)
    try {
      await loadSpillFrames(s.summary)
    } catch (e) {
      setSpillError(e instanceof Error ? e.message : String(e))
    }
  }
  useEffect(() => {
    const s = savedSpill.data
    if (!IS_VIEWER) return
    if (!s) {
      // Another run, without one: put the old one away.
      if (spillSaved) {
        setSpill(null)
        setSpillSaved(null)
        setSpillFrames(null)
        setSpillSummary(null)
      }
      return
    }
    if (spillDismissed.current === s.title) return
    // Already showing this one, with its frames: leave it as the user left it.
    if (spillSaved?.title === s.title && spillFrames && !spillError) return
    void showSavedSpill(s)
    // Keyed on the fetch time too: a share link reopened over the last session's copy of the same
    // example fetches the frames while the example is still loading, so they fail once; the refetch
    // when it has loaded returns the same summary, and this tries the frames again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSpill.data, savedSpill.dataUpdatedAt])
  const runSpill = async (o: SpillSettings) => {
    if (!spill) return
    setSpillRunning(true)
    setSpillError(null)
    try {
      const summary = await api.runSpill({
        points: spill.node ? [] : [spill.xy],
        node: spill.node,
        start_sec: spill.startSec,
        duration_sec: o.durationSec,
        particles: o.particles,
        dispersion: o.spread ? 'elder' : 'none',
      })
      await loadSpillFrames(summary)
      setShowAllPeaks(false)
    } catch (e) {
      setSpillError(e instanceof Error ? e.message : String(e))
    } finally {
      setSpillRunning(false)
    }
  }
  // The time bar's Spill button: put the spill away and bring it back; online, load the example's.
  const spillButton =
    spill || (IS_VIEWER && savedSpill.data)
      ? {
          on: Boolean(spill) && !spillHidden,
          onToggle: () => {
            if (!spill && savedSpill.data) void showSavedSpill(savedSpill.data)
            else setSpillHidden((h) => !h)
          },
        }
      : undefined
  const closeSpill = () => {
    if (spillSaved) {
      // Online the card's × puts the example's spill away; the Spill button brings it back.
      spillDismissed.current = spillSaved.title
      setSpillHidden(true)
      return
    }
    setSpillSaved(null)
    setSpill(null)
    setSpillFrames(null)
    setSpillSummary(null)
    setSpillError(null)
    void api.clearSpill().catch(() => {})
  }
  const fmtClock = (label: unknown) => (label ? String(label).replace('T', ' ').replace(/:\d\d(\.\d+)?$/, '') : '')

  const twodBoundaries = useQuery({
    queryKey: ['2d-boundaries', projectPath, project.data?.inp_path, projectCrs],
    queryFn: () => api.getTwoDBoundaries(projectCrs),
    enabled: Boolean(twodInfo.data?.has_mesh && show2dBoundaries),
    retry: false,
    staleTime: 30_000,
  })

  const saveBoundaries = useMutation({
    mutationFn: (items: TwoDBoundaryItem[]) =>
      api.writeTwoDBoundaries({ items, write_defaults: false }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['2d-boundaries'] })
      void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      toast({ title: 'Boundary conditions saved', tone: 'success' })
    },
    onError: (err) =>
      toast({
        title: 'Could not save boundaries',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const boundaryGeoJson = (twodBoundaries.data?.geojson ?? null) as FeatureCollection | null

  const selectedBoundaryFeature = useMemo(() => {
    if (!selectedBoundaryId || !boundaryGeoJson) return null
    return (
      boundaryGeoJson.features.find(
        (f) => String(f.properties?.id ?? '') === selectedBoundaryId,
      ) ?? null
    )
  }, [selectedBoundaryId, boundaryGeoJson])

  useEffect(() => {
    if (!selectedBoundaryFeature?.properties) {
      setBcDraftType('WALL')
      setBcDraftParam1('')
      return
    }
    const p = selectedBoundaryFeature.properties
    setBcDraftType(String(p.bc_type ?? 'WALL'))
    setBcDraftParam1(p.param1 != null && p.param1 !== '' ? String(p.param1) : '')
  }, [selectedBoundaryFeature])

  const triangleSeries = useTriangleSeries(selectedTriangleIndex)

  const faceInfoQ = useQuery({
    queryKey: ['2d-face', selectedTriangleIndex, projectPath],
    queryFn: () => api.getTwoDFaceInfo(selectedTriangleIndex!),
    enabled: selectedTriangleIndex != null && selectedTriangleIndex >= 0,
    retry: false,
    staleTime: 60_000,
  })

  const triangleCurrentDepth = useMemo(() => {
    if (selectedTriangleIndex == null) return null
    if (displayTwodBinary?.values && selectedTriangleIndex < displayTwodBinary.values.length) {
      return displayTwodBinary.values[selectedTriangleIndex]
    }
    if (displayTwodSnapshot?.values && selectedTriangleIndex < displayTwodSnapshot.values.length) {
      return displayTwodSnapshot.values[selectedTriangleIndex]
    }
    return null
  }, [selectedTriangleIndex, displayTwodBinary, displayTwodSnapshot])

  const show2dDepthActive = Boolean(
    show2dDepth &&
      resultsSymbology &&
      canShowResults &&
      (liveActive
        ? Boolean(displayTwodSnapshot || displayTwodBinary)
        : hasTwoDResults),
  )

  // 2D velocities for the surface-flow animation (current period only).
  const velPeriod = displayTwodBinary && displayTwodBinary.period >= 0 && !showAllPeaks ? displayTwodBinary.period : null
  const surfaceFlowWanted = Boolean(showFlowAnim && flowWhere !== '1d' && show2dDepthActive && twodVariable === 'depth' && velPeriod != null && compactMeshWgs)
  // Flow lines start off for every model (they are heavy on large meshes); the
  // toolbar toggle turns them on.
  const hasVelocity = Boolean(twodVariables.data?.some((v) => v.id === 'vx'))
  // The water look foams where the water runs fast, so it reads the velocities too.
  const waterVelWanted = Boolean(waterLook && hasVelocity && show2dDepthActive && twodVariable === 'depth' && velPeriod != null && compactMeshWgs)
  const velocity = useQuery({
    queryKey: ['2d-velocity', projectPath, project.data?.inp_path, runStatus?.status, velPeriod],
    queryFn: async () => {
      const [x, y] = await Promise.all([api.fetchTwoDSnapshotBinary(velPeriod!, 'vx'), api.fetchTwoDSnapshotBinary(velPeriod!, 'vy')])
      return { vx: x.values, vy: y.values }
    },
    enabled: surfaceFlowWanted || waterVelWanted,
    staleTime: Infinity,
    retry: false,
    placeholderData: (prev) => prev,
  })
  const surfaceFlow = useMemo(
    () =>
      surfaceFlowWanted && velocity.data && displayTwodBinary?.values && velocity.data.vx.length === displayTwodBinary.values.length
        ? { vx: velocity.data.vx, vy: velocity.data.vy, depth: displayTwodBinary.values }
        : null,
    [surfaceFlowWanted, velocity.data, displayTwodBinary],
  )

  // Depth contours and velocity arrows over the 2D surface, for the shown time (contours
  // also for the peaks view).
  const showContours = usePref('mesh-contours', '0') === '1'
  const showArrows = usePref('mesh-arrows', '0') === '1'
  const overlayPeriod = showAllPeaks ? -1 : (displayTwodBinary?.period ?? displayTwodSnapshot?.period ?? null)
  const overlayWanted = Boolean((showContours || (showArrows && hasVelocity)) && show2dDepthActive && !liveActive && overlayPeriod != null)
  const overlayMesh = useMemo(
    () => (overlayWanted ? (compactMeshWgs ?? meshResponseToCompactWgs(activeMesh, projectCrs)) : null),
    [overlayWanted, compactMeshWgs, activeMesh, projectCrs],
  )
  const depthPeak = useQuery({
    queryKey: ['2d-depth-peak', projectPath, project.data?.inp_path, runStatus?.status],
    queryFn: async () => (await api.fetchTwoDEnvelopeBinary('depth')).value_max,
    enabled: overlayWanted && showContours,
    staleTime: Infinity,
    retry: false,
  })
  const wantVel = showArrows && hasVelocity && overlayPeriod != null && overlayPeriod >= 0
  const overlayData = useQuery({
    queryKey: ['2d-overlay', projectPath, project.data?.inp_path, runStatus?.status, overlayPeriod, wantVel],
    queryFn: async () => {
      const p = overlayPeriod!
      const [depth, vel] = await Promise.all([
        p < 0 ? api.fetchTwoDEnvelopeBinary('depth') : api.fetchTwoDSnapshotBinary(p, 'depth'),
        wantVel ? Promise.all([api.fetchTwoDSnapshotBinary(p, 'vx'), api.fetchTwoDSnapshotBinary(p, 'vy')]) : Promise.resolve(null),
      ])
      return { depth: depth.values, vx: vel?.[0].values ?? null, vy: vel?.[1].values ?? null }
    },
    enabled: overlayWanted,
    staleTime: Infinity,
    retry: false,
    placeholderData: (prev) => prev,
  })
  const twodContours = useMemo(() => {
    if (!overlayWanted || !showContours || !overlayMesh || !overlayData.data || depthPeak.data == null) return null
    const k = usUnits ? 1 / 0.3048 : 1
    const levels = contourLevels(depthPeak.data * k, usUnits)
    return { lines: meshContours(overlayMesh, overlayData.data.depth, levels, k), unit: usUnits ? 'ft' : 'm' }
  }, [overlayWanted, showContours, overlayMesh, overlayData.data, depthPeak.data, usUnits])
  const twodArrows = useMemo(() => {
    const d = overlayData.data
    if (!overlayWanted || !showArrows || !overlayMesh || !d?.vx || !d.vy) return null
    const points = velocityArrows(overlayMesh, d.vx, d.vy, d.depth, { scale: usUnits ? 1 / 0.3048 : 1 })
    const speeds = points.features.map((f) => f.properties.speed).sort((a, b) => a - b)
    return { points, max: speeds[Math.floor(speeds.length * 0.95)] ?? 1 }
  }, [overlayWanted, showArrows, overlayMesh, overlayData.data, usUnits])

  const profile = useQuery({
    queryKey: ['profile', profileStart, profileEnd, profileVia.join(','), queryPeriod, snapshot.data?.period],
    queryFn: () =>
      api.getProfile(
        profileStart,
        profileEnd,
        periods.data && periods.data.period_count > 0 ? queryPeriod : undefined,
        profileVia,
      ),
    enabled: Boolean(profileStart && profileEnd),
    retry: false,
    // Keep drawing the last time step while the next one loads: without this
    // the profile blanks on every frame during playback (flicker).
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[1] === profileStart && prevQuery.queryKey[2] === profileEnd && prevQuery.queryKey[3] === profileVia.join(',')
        ? prev
        : undefined,
  })


  // The stretch the profile is zoomed to, drawn on the map.
  const linkFeatureById = useMemo(() => {
    const m = new Map<string, GeoJSON.Feature>()
    for (const f of network.data?.geojson?.features ?? []) if (f.properties?.object_type === 'link') m.set(String(f.properties.id), f as GeoJSON.Feature)
    return m
  }, [network.data])
  const profileWindow = useMemo(() => {
    const first = linkFeatureById.values().next().value as GeoJSON.Feature | undefined
    const c = first?.geometry?.type === 'LineString' ? (first.geometry as GeoJSON.LineString).coordinates[0] : null
    const geographic = !c || (Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)
    return profileWindowGeo(showProfile ? profile.data : undefined, profileZoom, linkFeatureById as never, geographic)
    // Keyed on the route, not the data: water levels change every frame in playback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.data?.path_link_ids.join(','), profile.data?.total_length, profileZoom, linkFeatureById, showProfile])

  // Flow share and travel time (right-click a node): run-averaged, so one fetch per run.
  const [flowShareReq, setFlowShareReq] = useState<{ node: string; dir: 'up' | 'down' } | null>(null)
  const [flowShareColour, setFlowShareColour] = useState<FlowShareColour>(() => (getPref('flow-share-colour') === 'share' ? 'share' : 'time'))
  const outAverages = useQuery({
    queryKey: ['out-averages', project.data?.inp_path, runStatus?.status],
    queryFn: api.getOutAverages,
    enabled: Boolean(flowShareReq && project.data?.has_out),
    staleTime: Infinity,
    retry: false,
  })
  const flowShareResult = useMemo(() => {
    if (!flowShareReq || !outAverages.data || !network.data) return null
    const linkEnds = new Map<string, [string, string]>()
    const lengths = new Map<string, number>()
    const nodeKind = new Map<string, string>()
    for (const f of network.data.geojson.features) {
      const p = f.properties ?? {}
      if (p.object_type === 'node') nodeKind.set(String(p.id), String(p.node_kind ?? 'junction'))
      else if (p.object_type === 'link' && p.from_node != null && p.to_node != null) {
        linkEnds.set(String(p.id), [String(p.from_node), String(p.to_node)])
        const L = Number(p.length)
        if ((p.link_kind === 'conduit' || !p.link_kind) && Number.isFinite(L) && L > 0) lengths.set(String(p.id), L)
      }
    }
    return flowShare({ linkEnds, lengths, nodeKind, averages: outAverages.data }, flowShareReq.node, flowShareReq.dir)
  }, [flowShareReq, outAverages.data, network.data])
  const flowShareDisplay = useMemo(() => {
    if (!flowShareResult) return null
    return {
      links: flowShareResult.links,
      node: flowShareResult.node,
      colour: flowShareColour,
      maxMinutes: flowShareResult.scaleMinutes,
    }
  }, [flowShareResult, flowShareColour])

  // The compared run's water levels along the profile: invert + its depth.
  const profileCompare = useMemo(() => {
    if (!comparing || !profile.data || !cmp.target) return null
    const depthOf = (snap: typeof cmpSnap.data) => {
      const m = new Map<string, number>()
      snap?.node_ids.forEach((id, i) => m.set(id, snap.node_depths[i]))
      return m
    }
    const now = depthOf(showAllPeaks ? undefined : cmpSnap.data)
    const peak = depthOf(cmpPeaks.data)
    const levels = new Map<string, { hgl: number | null; max: number | null }>()
    for (const n of profile.data.nodes) {
      const d = now.get(n.id)
      const p = peak.get(n.id)
      levels.set(n.id, { hgl: d != null ? n.elevation + d : null, max: p != null ? n.elevation + p : null })
    }
    // Runs of different storms (or imported runs) aren't like for like: say so.
    const storm = (l?: string | null) => (l ?? '').split(' · ').slice(1).join(' · ')
    const note =
      cmp.current?.storm_id && cmp.target.storm_id && cmp.current.storm_id !== cmp.target.storm_id
        ? `Different rainfall: ${storm(cmp.current.label) || cmp.current.storm_id} vs ${storm(cmp.target.label) || cmp.target.storm_id}`
        : null
    return { label: cmp.target.label, currentLabel: cmp.current?.label, note, levels }
  }, [comparing, profile.data, cmp.target, cmp.current, cmpSnap.data, cmpPeaks.data, showAllPeaks])

  const invalidateNetwork = () => {
    void queryClient.invalidateQueries({ queryKey: ['network'] })
    void queryClient.invalidateQueries({ queryKey: ['object'] })
    void queryClient.invalidateQueries({ queryKey: ['inp'] })
    void queryClient.invalidateQueries({ queryKey: ['2d-info'] })
    void queryClient.invalidateQueries({ queryKey: ['2d-mesh'] })
    void queryClient.invalidateQueries({ queryKey: ['2d-boundaries'] })
    void queryClient.invalidateQueries({ queryKey: ['2d-snapshot'] })
  }

  const applyObjectToCache = (obj: Parameters<typeof upsertNetworkObject>[1]) => {
    queryClient.setQueryData<ModelNetwork>(networkKey, (prev) =>
      prev ? upsertNetworkObject(prev, obj) : prev,
    )
  }


  const softRefreshNetwork = () => {
    window.setTimeout(() => {
      void queryClient.invalidateQueries({ queryKey: ['network'] })
    }, 750)
  }

  const moveNode = useMutation({
    mutationFn: ({ id, x, y }: { id: string; x: number; y: number }) =>
      api.patchObject('node', id, { x, y }),
    onMutate: async ({ id }) => {
      const net = queryClient.getQueryData<ModelNetwork>(networkKey)
      const feat = net?.geojson.features.find(
        (f) => f.properties?.object_type === 'node' && String(f.properties?.id) === id,
      )
      if (feat?.geometry?.type === 'Point') {
        const [px, py] = feat.geometry.coordinates
        return { prevX: px, prevY: py }
      }
      return undefined
    },
    onSuccess: (obj, vars) => {
      queryClient.setQueryData<ModelNetwork>(networkKey, (prev) =>
        prev ? updateNodeCoordsInNetwork(prev, vars.id, vars.x, vars.y) : prev,
      )
      if (obj.geometry) applyObjectToCache(obj)
      void queryClient.invalidateQueries({ queryKey: ['object'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
    },
  })

  const createNode = useMutation({
    mutationFn: api.createNode,
    onSuccess: (obj) => {
      applyObjectToCache(obj)
      setSelection({ object_type: 'node', id: obj.id })
      toast({ title: 'Node created', description: obj.id, tone: 'success' })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      softRefreshNetwork()
    },
    onError: (err) =>
      toast({ title: 'Create failed', description: (err as Error).message, tone: 'danger' }),
  })

  const createLink = useMutation({
    mutationFn: api.createLink,
    onSuccess: (obj) => {
      applyObjectToCache(obj)
      setSelection({ object_type: 'link', id: obj.id })
      setPendingLinkFromId(null)
      const len = obj.attributes?.length
      toast({
        title: 'Conduit created',
        description:
          typeof len === 'number'
            ? `${obj.id} · length ${len.toFixed(2)} (from map)`
            : obj.id,
        tone: 'success',
      })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      softRefreshNetwork()
    },
    onError: (err) =>
      toast({ title: 'Create failed', description: (err as Error).message, tone: 'danger' }),
  })

  const createSub = useMutation({
    mutationFn: api.createSubcatchment,
    onSuccess: (obj) => {
      applyObjectToCache(obj)
      setSelection({ object_type: 'subcatchment', id: obj.id })
      setPolygonDraft([])
      toast({ title: 'Subcatchment created', description: obj.id, tone: 'success' })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      softRefreshNetwork()
    },
    onError: (err) =>
      toast({ title: 'Create failed', description: (err as Error).message, tone: 'danger' }),
  })

  const deleteObject = useMutation({
    mutationFn: ({
      sel,
      cascade,
    }: {
      sel: NonNullable<Selection>
      cascade: boolean
      undoSnapshot?: UndoAction | null
    }) => api.deleteObject(sel.object_type, sel.id, cascade),
    onSuccess: (res) => {
      queryClient.setQueryData<ModelNetwork>(networkKey, (prev) =>
        prev
          ? removeNetworkObject(prev, res.object_type, res.id, res.cascaded_link_ids)
          : prev,
      )
      setSelection(null)
      setDeleteTarget(null)
      setCascadeLinks([])
      setForceCascade(false)
      const summary =
        res.cascaded_link_ids.length > 0
          ? `${res.id} (+ ${res.cascaded_link_ids.length} links)`
          : res.id
      const warnings = res.warnings ?? []
      toast({
        title: warnings.length ? 'Deleted — please review' : 'Deleted',
        description: warnings.length ? `${summary}. ${warnings.join(' ')}` : summary,
        tone: warnings.length ? 'default' : 'success',
      })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      void queryClient.invalidateQueries({ queryKey: ['object'] })
      softRefreshNetwork()
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 409) {
        const detail = err.detail as ConflictDetail
        if (detail.subcatchment_ids?.length) {
          setDeleteTarget(null)
          toast({ title: 'Cannot delete yet', description: detail.message, tone: 'danger' })
          return
        }
        setCascadeLinks(detail.connected_link_ids ?? [])
        setForceCascade(true)
        return
      }
      toast({ title: 'Delete failed', description: (err as Error).message, tone: 'danger' })
    },
  })


  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      // The map stays mounted behind other pages; only react while it is shown.
      if (!visible) return
      if (ev.key === 'Escape') {
        setDrawMode('select')
        setPendingLinkFromId(null)
        setPolygonDraft([])
        patchMeshSettings({ aoiDraft: [], channelDraft: [], pendingBank: null })
        setPickMode(null)
      }
      if (ev.key === 'Enter' && drawsLine(drawMode) && mesh.channelDraft.length >= 2 && network.data) {
        ev.preventDefault()
        finishLine(mesh.channelDraft.map(([lng, lat]) => wgs84ToProject(lng!, lat!, network.data!.crs)))
      }
      if (
        ev.key === 'Enter' &&
        drawMode === 'draw-mesh-aoi' &&
        meshAoiDraft.length >= 3 &&
        network.data
      ) {
        ev.preventDefault()
        const ring = meshAoiDraft.map(([lng, lat]) =>
          wgs84ToProject(lng, lat, network.data!.crs),
        )
        patchMeshSettings({
          aoiPolygon: ring,
          aoiDraft: [],
          preview: null,
        })
        setDrawMode('select')
      }
      const typingInField =
        ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement || ev.target instanceof HTMLSelectElement
      if (!typingInField && ev.key === 'Home' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault()
        setFitExtentNonce((n) => n + 1)
        return
      }
      if (!typingInField && (ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'a' && network.data) {
        ev.preventDefault()
        // Ctrl+A: every node and link; Ctrl+Shift+A: everything of the selected kind.
        const kind = ev.shiftKey ? selection?.object_type : null
        selectItems(
          network.data.geojson.features
            .map((f) => f.properties ?? {})
            .filter((p) => (kind ? p.object_type === kind : p.object_type === 'node' || p.object_type === 'link'))
            .map((p) => ({ object_type: p.object_type, id: String(p.id) }) as NonNullable<Selection>),
        )
        return
      }
      if (!typingInField && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'c' && (multiSel.length || selection) && !window.getSelection()?.toString()) {
        const items = multiSel.length ? multiSel : [selection!]
        void navigator.clipboard?.writeText(items.map((i) => i.id).join('\n'))
        toast({ title: items.length > 1 ? `Copied ${items.length} IDs` : `Copied ${items[0].id}`, tone: 'success' })
        return
      }
      if (ev.key === 'Escape' && drawMode === 'select' && !typingInField && (multiSel.length || selection)) {
        selectItems([])
      }
      if (
        (ev.key === 'Delete' || ev.key === 'Backspace') &&
        multiSel.length > 1 &&
        drawMode === 'select' &&
        !typingInField
      ) {
        ev.preventDefault()
        setBulkDeleteItems(multiSel)
        return
      }
      if (
        (ev.key === 'Delete' || ev.key === 'Backspace') &&
        selection &&
        drawMode === 'select' &&
        !(ev.target instanceof HTMLInputElement) &&
        !(ev.target instanceof HTMLTextAreaElement)
      ) {
        ev.preventDefault()
        setDeleteTarget(selection)
        setCascadeLinks([])
        setForceCascade(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, selection, multiSel, drawMode, meshAoiDraft, mesh.channelDraft, network.data])

  // The model's extent in lon/lat, padded, for loading web features around it.
  const modelExtentWgs = useMemo((): [number, number, number, number] | null => {
    const b = network.data?.bounds
    if (!b || !projectCrs || !Number.isFinite(b.minx) || !Number.isFinite(b.maxx)) return null
    try {
      const padX = (b.maxx - b.minx) * 0.25
      const padY = (b.maxy - b.miny) * 0.25
      const [w, s] = projectToWgs84(b.minx - padX, b.miny - padY, projectCrs)
      const [e, n] = projectToWgs84(b.maxx + padX, b.maxy + padY, projectCrs)
      return [w, s, e, n].every(Number.isFinite) ? [w, s, e, n] : null
    } catch {
      return null
    }
  }, [network.data?.bounds, projectCrs])
  const gisLayerPanelProps = {
    projectPath: projectPath ?? '',
    projectCrs,
    modelExtent: modelExtentWgs,
    onProjectCrsApplied: () => setFitExtentNonce((n) => n + 1),
    onZoomToLayer: (layer: GisLayer) => {
      const b = layer.bounds
      if (!b) {
        toast({ title: 'No bounds', description: `${layer.name} has no extent to zoom to`, tone: 'danger' })
        return
      }
      setFitWgsBoundsRequest({ nonce: Date.now(), west: b.west, south: b.south, east: b.east, north: b.north })
    },
  }
  const gisOpen = usePref('gis-panel') === '1'

  const gisLayers = useQuery({
    queryKey: ['gis-layers', projectPath],
    queryFn: api.listGisLayers,
    enabled: Boolean(projectPath),
  })

  // Layers from the person's AI and no model yet: the map opens on them.
  const layerBounds = useMemo((): [[number, number], [number, number]] | null => {
    if (!aiBuild) return null
    const bs = (gisLayers.data?.layers ?? []).flatMap((l) => (l.bounds ? [l.bounds] : []))
    if (!bs.length) return null
    return [
      [Math.min(...bs.map((b) => b.west)), Math.min(...bs.map((b) => b.south))],
      [Math.max(...bs.map((b) => b.east)), Math.max(...bs.map((b) => b.north))],
    ]
  }, [aiBuild, gisLayers.data])
  const fittedBuild = useRef<Uint8Array | undefined>(undefined)
  useEffect(() => {
    if (!aiBuild || !layerBounds || fittedBuild.current === aiBuild || !network.data || crsUnconfirmed) return
    fittedBuild.current = aiBuild
    if (network.data.geojson?.features?.length) return
    const [[west, south], [east, north]] = layerBounds
    setFitWgsBoundsRequest({ nonce: Date.now(), west, south, east, north })
  }, [aiBuild, layerBounds, network.data, crsUnconfirmed])

  const flowAccum = useQuery({
    queryKey: ['flow-accum', projectPath],
    queryFn: api.getFlowAccumInfo,
    enabled: Boolean(projectPath),
  })

  useEffect(() => {
    if (!mesh.demId && (gisLayers.data?.layers ?? []).some((l) => l.type === 'dem')) {
      const first = (gisLayers.data?.layers ?? []).find((l) => l.type === 'dem')
      if (first) patchMeshSettings({ demId: first.id })
    }
  }, [gisLayers.data?.layers, mesh.demId])

  canShowResultsRef.current = canShowResults
  // Only leave Results mode when results are truly gone (not while a period
  // snapshot is refetching — that briefly clears snapshot.data otherwise).
  useEffect(() => {
    if (canShowResults && wantResultsColoursRef.current) {
      wantResultsColoursRef.current = false
      setResultsSymbology(true)
      setMapModeState('results')
      setThematic(null)
      return
    }
    if (!canShowResults && resultsSymbology) {
      setResultsSymbology(false)
      // Results reloading (e.g. switching scenario): colour again once they're back.
      if (mapMode === 'results') wantResultsColoursRef.current = true
    }
  }, [canShowResults, resultsSymbology, mapMode])
  // No results to show: the plain model, until a run brings some.
  useEffect(() => {
    if (mapMode === 'results' && project.data && !project.data.has_out && !liveActive) {
      setMapModeState('view')
      wantResultsColoursRef.current = true
    }
  }, [mapMode, project.data, liveActive])

  // Auto-enable Results colors while live rendering is painting.
  useEffect(() => {
    if (liveActive && liveSnapshot.data?.available) {
      setResultsSymbology(true)
    }
  }, [liveActive, liveSnapshot.data?.available])

  // Remap MapLibre when side / bottom panel size changes
  useEffect(() => {
    const t = window.setTimeout(() => {
      window.dispatchEvent(new Event('resize'))
    }, 80)
    return () => window.clearTimeout(t)
  }, [
    bottomHeight,
    bottomCollapsed,
    mapMode,
    showProfile,
    pinned.length,
    inspectorWidth,
    inspectorCollapsed,
    inspectorFloats,
  ])

  const clampPanelWidth = (w: number) =>
    Math.min(PANEL_MAX_W, Math.max(PANEL_MIN_W, Math.round(w)))

  const clampBottomHeight = (h: number) => {
    const max = Math.min(BOTTOM_MAX_H, Math.max(BOTTOM_MIN_H, Math.floor(window.innerHeight * 0.75)))
    return Math.min(max, Math.max(BOTTOM_MIN_H, Math.round(h)))
  }

  const onPanelResizePointerDown = (
    side: 'inspector' | 'bottom',
    e: ReactPointerEvent<HTMLDivElement>,
  ) => {
    e.preventDefault()
    e.stopPropagation()
    const startSize =
      side === 'inspector' ? inspectorWidth : bottomHeight
    panelResizeRef.current = {
      side,
      startX: e.clientX,
      startY: e.clientY,
      startSize,
    }
    const target = e.currentTarget
    target.setPointerCapture(e.pointerId)
    document.body.style.cursor = side === 'bottom' ? 'row-resize' : 'col-resize'
    document.body.style.userSelect = 'none'

    const onMove = (ev: PointerEvent) => {
      const drag = panelResizeRef.current
      if (!drag) return
      if (drag.side === 'inspector') {
        setInspectorWidth(clampPanelWidth(drag.startSize - (ev.clientX - drag.startX)))
      } else {
        setBottomHeight(clampBottomHeight(drag.startSize - (ev.clientY - drag.startY)))
      }
    }
    const onUp = (ev: PointerEvent) => {
      panelResizeRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      try {
        target.releasePointerCapture(ev.pointerId)
      } catch {
        /* already released */
      }
      target.removeEventListener('pointermove', onMove)
      target.removeEventListener('pointerup', onUp)
      target.removeEventListener('pointercancel', onUp)
      window.dispatchEvent(new Event('resize'))
    }
    target.addEventListener('pointermove', onMove)
    target.addEventListener('pointerup', onUp)
    target.addEventListener('pointercancel', onUp)
  }

  const requestDelete = (sel: NonNullable<Selection>) => {
    setDeleteTarget(sel)
    setCascadeLinks([])
    setForceCascade(false)
  }

  // After a run, show the moment of peak depth rather than the first time step.
  useEffect(() => {
    const peak = periods.data?.peak_depth_period
    if (jumpToPeakRef.current && peak != null && peak >= 0) {
      jumpToPeakRef.current = false
      setPeriod(peak)
    }
  }, [periods.data?.peak_depth_period, setPeriod])

  const bulkDelete = useMutation({
    mutationFn: (items: NonNullable<Selection>[]) => api.bulkDelete(items, true),
    onSuccess: (r) => {
      setBulkDeleteItems(null)
      selectItems([])
      refreshAfterEdit(queryClient)
      const extra = r.cascaded_link_ids.length ? ` and ${r.cascaded_link_ids.length} connected links` : ''
      toast({
        title: `Deleted ${r.deleted.length} objects${extra}`,
        description: r.errors.length ? `${r.errors.length} couldn’t be deleted: ${r.errors[0].detail}` : 'Ctrl+Z to undo.',
        tone: r.errors.length ? 'default' : 'success',
      })
    },
    onError: (e: Error) => toast({ title: 'Delete failed', description: e.message, tone: 'danger' }),
  })

  // First visit to Graphs: start from what is selected on the map (and any
  // charts pinned before 0.16), so the tab isn't empty.
  useEffect(() => {
    if (view !== 'charts' || graphChecked.length) return
    const seed = [...(multiSel.length ? multiSel : selection ? [selection] : []), ...pinned]
      .filter((x) => x.object_type === 'node' || x.object_type === 'link' || x.object_type === 'subcatchment')
      .map((x) => `${x.object_type}:${x.id}`)
    if (seed.length) setGraphChecked((cur) => (cur.length ? cur : [...new Set(seed)]))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view])
  // Opening the Profile tab (also after a reload) turns the profile on.
  useEffect(() => {
    if (view === 'profile') setShowProfile(true)
  }, [view])
  // ...and never opens empty: with nothing picked, show the network's longest
  // run to an outfall (the main line), until something is selected.
  useEffect(() => {
    if (view !== 'profile' || profileStart || !network.data) return
    const g = buildGraph(network.data)
    const heads = [...g.nodeKind.keys()].filter((n) => !(g.up.get(n)?.length)).slice(0, 400)
    let best: { start: string; outfall: string; n: number } | null = null
    for (const h of heads) {
      const r = routeToOutfall(g, h)
      if (r && (!best || r.nodes.length > best.n)) best = { start: h, outfall: r.outfall, n: r.nodes.length }
    }
    if (best && best.n >= 2) {
      setProfileVia([])
      setProfileStart(best.start)
      setProfileEnd(best.outfall)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, network.data])
  // "Pick on map" from the Profile tab: go to the map, then come back
  // once both ends are picked.
  const pickReturnRef = useRef(false)
  useEffect(() => {
    if (pickMode && view === 'profile' && !paneOpen) {
      pickReturnRef.current = true
      setView('map')
    } else if (!pickMode && pickReturnRef.current) {
      pickReturnRef.current = false
      setView('profile')
    }
  }, [pickMode, view, paneOpen])
  const graph = useMemo(() => (network.data ? buildGraph(network.data) : null), [network.data])
  // While picking a profile's end: the route it would take, start → via… → the node under the pointer.
  const pickRoute = useMemo(() => {
    if (pickMode !== 'end' || !profileStart || !network.data) return null
    const stops = [...profileVia, ...(pickHover && pickHover !== profileStart ? [pickHover] : [])]
    if (!stops.length) return null
    return profileRoute(network.data, profileStart, stops[stops.length - 1], stops.slice(0, -1))
  }, [pickMode, profileStart, profileVia, pickHover, network.data])
  // The path picked by Shift-clicking, while it is still what is selected.
  const activePath =
    pathSel && selection?.object_type === 'node' && selection.id === pathSel.end && multiSel.length === pathSel.nodes.length + pathSel.links.length ? pathSel : null
  /** Shift-click a node with a node selected: select the route between them (as Profile finds it). */
  const selectPathTo = (target: string): boolean => {
    if (!network.data) return false
    const extending = activePath && activePath.end !== target && !activePath.nodes.includes(target)
    // A new path starts from one selected node; a bigger selection keeps Shift-click adding to it.
    const start = extending ? activePath!.start : selection?.object_type === 'node' && multiSel.length <= 1 ? selection.id : null
    if (!start || start === target) return false
    const via = extending ? [...activePath!.via, activePath!.end] : []
    const route = profileRoute(network.data, start, target, via)
    if (!route) {
      toast({ title: `No route from ${start} to ${target}` })
      return false
    }
    const nodes = [...new Set(route.nodes)]
    const links = [...new Set(route.links)]
    setPathSel({ start, via, end: target, nodes, links })
    selectItems([
      ...links.map((id) => ({ object_type: 'link', id }) as NonNullable<Selection>),
      ...nodes.filter((n) => n !== target).map((id) => ({ object_type: 'node', id }) as NonNullable<Selection>),
      { object_type: 'node', id: target },
    ])
    if (!extending) toast({ title: `Path ${start} → ${target}: ${links.length} link${links.length === 1 ? '' : 's'}`, description: 'Right-click it for a quick profile. Shift-click on to extend it.' })
    return true
  }
  const nodeIdList = useMemo(
    () => (network.data?.geojson.features ?? []).filter((f) => f.properties?.object_type === 'node').map((f) => String(f.properties?.id)),
    [network.data],
  )
  const showProfileBetween = (start: string, end: string) => {
    setProfileVia([])
    setProfileStart(start)
    setProfileEnd(end)
    setShowProfile(true)
    setPickMode(null)
    setView('profile')
  }
  // Split view: the pane follows the map selection. A node or pipe shows its
  // profile down to the outfall; Graphs plots what is selected.
  useEffect(() => {
    if (!paneOpen || !graph || pickMode) return
    const sel = multiSel.length > 1 ? multiSel : selection ? [selection] : []
    if (!sel.length) return
    if (view === 'profile') {
      const first = sel[0]!
      const start = first.object_type === 'node' ? first.id : first.object_type === 'link' ? graph.linkEnds.get(first.id)?.[0] : undefined
      const route = start ? routeToOutfall(graph, start) : null
      if (!start || !route) return
      setProfileVia([])
      setProfileStart(start)
      setProfileEnd(route.outfall)
      setShowProfile(true)
    } else if (view === 'charts') {
      const keys = sel
        .filter((x) => x.object_type === 'node' || x.object_type === 'link' || x.object_type === 'subcatchment')
        .map((x) => `${x.object_type}:${x.id}`)
      if (keys.length) setGraphChecked(keys)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection?.object_type, selection?.id, multiSel.length, paneOpen, view, graph])
  const runDelineate = async (x: number, y: number) => {
    setDelinBusy(true)
    try {
      const r = await api.delineate({ x, y })
      // Drains to the nearest node to where the flow leaves the area.
      let best = ''
      let bd = Infinity
      for (const f of network.data?.geojson.features ?? []) {
        const p = f.properties ?? {}
        if (p.object_type !== 'node') continue
        const d = (Number(p.x) - r.outlet[0]) ** 2 + (Number(p.y) - r.outlet[1]) ** 2
        if (d < bd) {
          bd = d
          best = String(p.id)
        }
      }
      const taken = new Set((network.data?.geojson.features ?? []).filter((f) => f.properties?.object_type === 'subcatchment').map((f) => String(f.properties?.id)))
      let n = taken.size + 1
      while (taken.has(`S${n}`)) n++
      setDelin({ ...r, id: `S${n}`, outletNode: best })
    } catch (e) {
      toast({ title: 'Couldn’t delineate here', description: (e as Error).message, tone: 'danger' })
    } finally {
      setDelinBusy(false)
    }
  }
  const createDelineated = useMutation({
    mutationFn: (d: NonNullable<typeof delin>) =>
      api.createSubcatchment({
        id: d.id,
        outlet: d.outletNode,
        area: d.area,
        width: d.width ?? undefined,
        slope: Math.max(0.01, d.slope_pct),
        pct_imperv: d.pct_imperv ?? 50,
        polygon: d.polygon,
      }),
    onSuccess: (obj) => {
      refreshAfterEdit(queryClient)
      setDelin(null)
      selectItems([{ object_type: 'subcatchment', id: obj.id }])
      setInspectorCollapsed(false)
      toast({ title: `Added subcatchment ${obj.id}`, description: 'Check its values in the inspector; Ctrl+Z undoes it.', tone: 'success' })
    },
    onError: (e: Error) => toast({ title: 'Couldn’t add the subcatchment', description: e.message, tone: 'danger' }),
  })
  const copy = (text: string, what: string) => {
    void navigator.clipboard?.writeText(text)
    toast({ title: `Copied ${what}`, tone: 'success' })
  }

  const runTool = async (tool: Parameters<typeof api.networkTool>[0], body: Record<string, unknown>, done: (r: Record<string, unknown>) => string) => {
    try {
      const r = await api.networkTool(tool, body)
      refreshAfterEdit(queryClient)
      toast({ title: done(r), description: 'Ctrl+Z undoes it.', tone: 'success' })
      return r
    } catch (e) {
      toast({ title: 'That didn’t work', description: (e as Error).message, tone: 'danger' })
      return null
    }
  }

  // Move / reshape / reconnect from the right-click menu (Edit mode).
  const startGeomEdit = async (t: NonNullable<Selection>, mode: GeomEditSession['mode'], extra?: { end?: 'from' | 'to'; anchor?: [number, number] }) => {
    try {
      // The map draws large outlines simplified; edit the full shape.
      const obj = await api.getObject(t.object_type, t.id)
      if (!obj.geometry) throw new Error(`${t.id} has no coordinates`)
      const geometry = obj.geometry as GeoJSON.Geometry
      setDrawMode('select')
      setPendingLinkFromId(null)
      if (mode === 'move') setGeomEdit({ mode, object_type: t.object_type as 'node' | 'subcatchment', id: t.id, geometry, anchor: extra?.anchor ?? [0, 0] })
      else if (mode === 'vertices') setGeomEdit({ mode, object_type: t.object_type as 'link' | 'subcatchment', id: t.id, geometry })
      else
        setGeomEdit({
          mode,
          object_type: 'link',
          id: t.id,
          geometry,
          end: extra?.end ?? 'to',
          fromNode: String(obj.attributes.from_node ?? ''),
          toNode: String(obj.attributes.to_node ?? ''),
        })
    } catch (e) {
      toast({ title: 'Can’t edit that shape', description: (e as Error).message, tone: 'danger' })
    }
  }
  const finishGeomEdit = (c: GeomEditCommit | null) => {
    setGeomEdit(null)
    if (!c) return
    if (c.kind === 'geometry') {
      queryClient.setQueryData<ModelNetwork>(networkKey, (prev) => (prev ? applyGeometryEdit(prev, c) : prev))
      void runTool('geometry', { nodes: c.nodes ?? {}, vertices: c.vertices ?? {}, polygons: c.polygons ?? {}, label: c.label }, () => c.label)
    } else void runTool('reconnect', { link: c.link, end: c.end, node: c.node }, () => `Connected the ${c.end === 'from' ? 'upstream' : 'downstream'} end of ${c.link} to ${c.node}`)
  }

  const contextItems = (): MenuItem[] => {
    if (!ctxMenu) return []
    const t = ctxMenu.target
    const items: MenuItem[] = []
    const inMulti = t && multiSel.length > 1 && multiSel.some((x) => sameSel(x, t))
    const zoomTo = (sel: NonNullable<Selection>) => {
      setSelection(sel)
      setZoomNonce((n) => n + 1)
    }
    const traceSelect = (node: string, dir: 'up' | 'down') => {
      if (!graph) return
      const r = trace(graph, node, dir)
      selectItems([
        ...r.links.map((id) => ({ object_type: 'link', id }) as NonNullable<Selection>),
        ...r.nodes.map((id) => ({ object_type: 'node', id }) as NonNullable<Selection>),
      ])
      toast({ title: `Selected ${r.nodes.length} nodes and ${r.links.length} links ${dir === 'up' ? 'upstream' : 'downstream'}`, tone: 'success' })
    }
    const pt = ctxMenu.point
    // A spill can start anywhere on the 2D surface, also under a subcatchment, pipe or manhole.
    const startSpill = (node?: string) => {
      const f = twodFrameCount > 0 ? Math.min(period, twodFrameCount - 1) : 0
      setSpill({ xy: ctxMenu.xy, lngLat: ctxMenu.lngLat, startSec: twodPeriods.data?.times_sec?.[f] ?? 0, startLabel: fmtClock(timeLabel) || 'the start', node })
      setSpillHidden(false)
      setSpillFrames(null)
      setSpillSummary(null)
      setSpillError(null)
    }
    const spillItem: MenuItem | null =
      !IS_VIEWER && hasTwoDResults
        ? { label: 'Release a spill here', hint: '2D', icon: <Droplets className="h-3.5 w-3.5" />, onSelect: () => startSpill() }
        : null
    // Into a manhole or inlet: followed through the pipes, and back onto the surface where they overflow.
    const nodeSpillItem = (id: string): MenuItem | null =>
      !IS_VIEWER && hasTwoDResults
        ? { label: 'Release a spill into this node', hint: 'pipes', icon: <Droplets className="h-3.5 w-3.5" />, onSelect: () => startSpill(id) }
        : null
    const hasOut = Boolean(project.data?.has_out)
    const quickGraphItem = (keys: string[]): MenuItem => ({
      label: keys.length > QUICK_GRAPH_MAX ? `Quick graph (first ${QUICK_GRAPH_MAX})` : 'Quick graph',
      hint: hasOut ? undefined : 'run first',
      icon: <ChartLine className="h-3.5 w-3.5" />,
      disabled: !hasOut || !keys.length,
      onSelect: () => setQuickGraph({ x: pt.x, y: pt.y, keys }),
    })
    if (inMulti) {
      const path = activePath
      items.push({ kind: 'header', label: path ? `Path ${path.start} → ${path.end} · ${multiSel.length} selected` : `${multiSel.length} selected` })
      if (path) {
        items.push({
          label: 'Quick profile',
          icon: <Mountain className="h-3.5 w-3.5" />,
          onSelect: () => setQuickProfile({ x: pt.x, y: pt.y, start: path.start, end: path.end, via: path.via }),
        })
        items.push({
          label: 'Open in Profile',
          icon: <Mountain className="h-3.5 w-3.5" />,
          onSelect: () => {
            showProfileBetween(path.start, path.end)
            setProfileVia(path.via)
          },
        })
      }
      // A path graphs its nodes; any other selection graphs all of it.
      const graphKeys = quickGraphKeys(path ? multiSel.filter((x) => x.object_type === 'node') : multiSel)
      if (path) items.push({ kind: 'separator' })
      items.push(quickGraphItem(graphKeys))
      if (graphKeys.length)
        items.push({ label: `Show ${graphKeys.length} in Graphs`, icon: <ChartLine className="h-3.5 w-3.5" />, onSelect: () => showInGraphs(graphKeys) })
      items.push({ kind: 'separator' })
      items.push({ label: 'Copy IDs', icon: <Copy className="h-3.5 w-3.5" />, hint: 'Ctrl+C', onSelect: () => copy(multiSel.map((x) => x.id).join('\n'), `${multiSel.length} IDs`) })
      const selLinks = multiSel.filter((x) => x.object_type === 'link').map((x) => x.id)
      if (selLinks.length) {
        items.push({ kind: 'separator' })
        items.push({ label: `Reverse ${selLinks.length} link${selLinks.length === 1 ? '' : 's'}`, icon: <ArrowLeftRight className="h-3.5 w-3.5" />, onSelect: () => void runTool('reverse', { links: selLinks }, () => `Reversed ${selLinks.length} links`) })
        items.push({ label: `Set ${selLinks.length} length${selLinks.length === 1 ? '' : 's'} from the map`, icon: <Ruler className="h-3.5 w-3.5" />, onSelect: () => void runTool('lengths', { links: selLinks }, (r) => `Updated ${(r.changed as unknown[]).length} lengths`) })
      }
      items.push({ kind: 'separator' }, { label: `Delete ${multiSel.length} objects`, icon: <Trash2 className="h-3.5 w-3.5" />, hint: 'Del', danger: true, onSelect: () => setBulkDeleteItems(multiSel) })
      items.push({ kind: 'separator' }, { label: 'Clear selection', hint: 'Esc', onSelect: () => selectItems([]) })
      return items
    }
    if (t) {
      const props = network.data?.geojson.features.find((f) => f.properties?.object_type === t.object_type && String(f.properties?.id) === t.id)?.properties ?? {}
      const kind = String(props.node_kind ?? props.link_kind ?? t.object_type)
      // The header says what is under the pointer and, with results, how it is doing now.
      const snap = canShowResults ? displaySnapshot : null
      let detail: string | undefined
      if (snap && t.object_type === 'node') {
        const k = snap.node_ids.indexOf(t.id)
        if (k >= 0) detail = `${sig3(snap.node_depths[k] ?? 0)} ${usUnits ? 'ft' : 'm'} deep ${showAllPeaks ? 'at its highest' : 'now'}`
      } else if (snap && t.object_type === 'link') {
        const k = snap.link_ids.indexOf(t.id)
        if (k >= 0) detail = `${sig3(snap.link_flows[k] ?? 0)} ${showUnit(String(project.data?.flow_units ?? 'CFS'))} ${showAllPeaks ? 'at its peak' : 'now'}`
      }
      items.push({ kind: 'header', label: `${kind.charAt(0).toUpperCase()}${kind.slice(1)} ${t.id}`, detail })
      items.push({
        label: canShowResults ? 'Properties and results' : 'Properties',
        icon: <Info className="h-3.5 w-3.5" />,
        onSelect: () => {
          setSelection(t)
          setMultiSel([t])
          if (canShowResults) setBottomCollapsed(false)
        },
      })
      items.push({ label: 'Zoom to', icon: <ZoomIn className="h-3.5 w-3.5" />, onSelect: () => zoomTo(t) })
      if (t.object_type === 'node' || t.object_type === 'link' || t.object_type === 'subcatchment') {
        // Right-click on part of a multi-selection: graph the whole selection.
        const group = multiSel.some((m) => m.object_type === t.object_type && m.id === t.id) ? multiSel : [t]
        const keys = group
          .filter((g) => g.object_type === 'node' || g.object_type === 'link' || g.object_type === 'subcatchment')
          .map((g) => `${g.object_type}:${g.id}`)
        const graphItems: MenuItem[] = [
          quickGraphItem(keys),
          { label: keys.length > 1 ? `Show ${keys.length} in Graphs` : 'Show in Graphs', icon: <ChartLine className="h-3.5 w-3.5" />, onSelect: () => showInGraphs(keys) },
        ]
        if (graphChecked.length && keys.some((k) => !graphChecked.includes(k)))
          graphItems.push({ label: 'Add to the current graph', icon: <ChartLine className="h-3.5 w-3.5" />, onSelect: () => showInGraphs(keys, true) })
        items.push({ kind: 'sub', label: 'Graph', icon: <ChartLine className="h-3.5 w-3.5" />, items: graphItems })
      }
      const edit: MenuItem[] = []
      if (t.object_type === 'node' && graph) {
        const route = routeToOutfall(graph, t.id)
        items.push({
          kind: 'sub',
          label: 'Profile',
          icon: <Mountain className="h-3.5 w-3.5" />,
          items: [
            { label: route ? `To outfall ${route.outfall}` : 'To the outfall', icon: <Mountain className="h-3.5 w-3.5" />, disabled: !route, onSelect: () => route && showProfileBetween(t.id, route.outfall) },
            { label: 'From the top of the branch', icon: <Mountain className="h-3.5 w-3.5" />, onSelect: () => showProfileBetween(topOfBranch(graph, t.id), t.id) },
            {
              label: 'From here to…',
              hint: 'pick end',
              icon: <Mountain className="h-3.5 w-3.5" />,
              onSelect: () => {
                setProfileStart(t.id)
                setProfileEnd('')
                setShowProfile(true)
                setBottomCollapsed(false)
                setPickMode('end')
              },
            },
          ],
        })
        items.push({
          kind: 'sub',
          label: 'Trace',
          icon: <GitMerge className="h-3.5 w-3.5" />,
          items: [
            { label: 'Select everything upstream', icon: <ArrowUpFromLine className="h-3.5 w-3.5" />, onSelect: () => traceSelect(t.id, 'up') },
            { label: 'Select everything downstream', icon: <ArrowDownToLine className="h-3.5 w-3.5" />, onSelect: () => traceSelect(t.id, 'down') },
            { kind: 'separator' },
            { label: 'Where the flow here comes from', hint: hasOut ? 'run average' : 'run first', icon: <GitMerge className="h-3.5 w-3.5" />, disabled: !hasOut, onSelect: () => setFlowShareReq({ node: t.id, dir: 'up' }) },
            { label: 'Where the flow from here goes', hint: hasOut ? 'run average' : 'run first', icon: <GitFork className="h-3.5 w-3.5" />, disabled: !hasOut, onSelect: () => setFlowShareReq({ node: t.id, dir: 'down' }) },
          ],
        })
        if (mapMode === 'edit') {
          edit.push({
            label: 'Draw a link from here',
            icon: <Spline className="h-3.5 w-3.5" />,
            onSelect: () => {
              setDrawMode('add-conduit')
              setPendingLinkFromId(t.id)
            },
          })
          if (selection?.object_type === 'node' && selection.id !== t.id)
            edit.push({
              label: `Merge ${selection.id} into ${t.id}`,
              icon: <Merge className="h-3.5 w-3.5" />,
              onSelect: () => void runTool('merge', { keep: t.id, remove: selection.id }, (r) => `Merged ${selection.id} into ${t.id}${(r.dropped_links as string[]).length ? `; removed ${(r.dropped_links as string[]).join(', ')}` : ''}`).then(() => setSelection({ object_type: 'node', id: t.id })),
            })
          const path = profile.data
          if (showProfile && path && path.path_node_ids.length > 2 && path.path_node_ids.includes(t.id))
            edit.push({
              label: `Grade inverts along the profile (${path.path_node_ids[0]} → ${path.path_node_ids[path.path_node_ids.length - 1]})`,
              icon: <TrendingDown className="h-3.5 w-3.5" />,
              onSelect: () => void runTool('interpolate', { nodes: path.path_node_ids, links: path.path_link_ids }, (r) => `Re-graded ${(r.changed as unknown[]).length} junction inverts`),
            })
        }
      }
      if (t.object_type === 'link' && graph) {
        const ends = graph.linkEnds.get(t.id)
        if (ends) {
          const route = routeToOutfall(graph, ends[1])
          items.push({
            kind: 'sub',
            label: 'Profile',
            icon: <Mountain className="h-3.5 w-3.5" />,
            items: [
              { label: 'Along this link', icon: <Mountain className="h-3.5 w-3.5" />, onSelect: () => showProfileBetween(ends[0], ends[1]) },
              { label: 'From here to the outfall', icon: <Mountain className="h-3.5 w-3.5" />, disabled: !route, onSelect: () => route && showProfileBetween(ends[0], route.outfall) },
            ],
          })
          items.push({
            kind: 'sub',
            label: 'Trace',
            icon: <GitMerge className="h-3.5 w-3.5" />,
            items: [
              { label: 'Select everything upstream', icon: <ArrowUpFromLine className="h-3.5 w-3.5" />, onSelect: () => traceSelect(ends[0], 'up') },
              { label: 'Select everything downstream', icon: <ArrowDownToLine className="h-3.5 w-3.5" />, onSelect: () => traceSelect(ends[1], 'down') },
              { kind: 'separator' },
              { label: `Go to upstream node ${ends[0]}`, onSelect: () => zoomTo({ object_type: 'node', id: ends[0] }) },
              { label: `Go to downstream node ${ends[1]}`, onSelect: () => zoomTo({ object_type: 'node', id: ends[1] }) },
            ],
          })
          {
            edit.push({ label: 'Reverse direction', icon: <ArrowLeftRight className="h-3.5 w-3.5" />, onSelect: () => void runTool('reverse', { links: [t.id] }, () => `Reversed ${t.id}`) })
            if (props.link_kind === 'conduit' || !props.link_kind) {
              edit.push({
                label: 'Split in the middle',
                icon: <Scissors className="h-3.5 w-3.5" />,
                onSelect: () => void runTool('split', { link: t.id, fraction: 0.5 }, (r) => `Split ${t.id}: new junction ${r.node}`).then((r) => r && setSelection({ object_type: 'node', id: String(r.node) })),
              })
              edit.push({ label: 'Set length from the map', icon: <Ruler className="h-3.5 w-3.5" />, onSelect: () => void runTool('lengths', { links: [t.id] }, (r) => `Length of ${t.id} is now ${(r.changed as { new: number }[])[0]?.new ?? '?'}`) })
            if (!IS_VIEWER)
              edit.push({
                label: String(props.shape ?? '').toUpperCase() === 'IRREGULAR' ? 'Redraw its transect from the DEM' : 'Draw a transect from the DEM',
                hint: 'click both banks',
                icon: <Activity className="h-3.5 w-3.5" />,
                onSelect: () =>
                  void (async () => {
                    const irregular = String(props.shape ?? '').toUpperCase() === 'IRREGULAR'
                    const row = irregular ? (await api.getSection('XSECTIONS')).rows?.find((r) => r.values[0] === t.id) : undefined
                    startTransect(t.id, row?.values[2] ?? null)
                  })(),
              })
            if (String(props.shape ?? '').toUpperCase() === 'IRREGULAR')
              edit.push({
                label: 'Edit its transect',
                icon: <Activity className="h-3.5 w-3.5" />,
                onSelect: () =>
                  void api.getSection('XSECTIONS').then((x) => {
                    const name = x.rows?.find((r) => r.values[0] === t.id)?.values[2]
                    navigate(name ? `/transects?item=${encodeURIComponent(name)}` : '/transects?section=conduits')
                  }),
              })
            }
          }
        }
      } else if (t.object_type === 'link' && mapMode === 'edit') {
        edit.push({ label: 'Reverse direction', icon: <ArrowLeftRight className="h-3.5 w-3.5" />, onSelect: () => void runTool('reverse', { links: [t.id] }, () => `Reversed ${t.id}`) })
      }
      if (t.object_type === 'subcatchment' && props.outlet) {
        const out = String(props.outlet)
        const isSub = network.data?.geojson.features.some((f) => f.properties?.object_type === 'subcatchment' && String(f.properties?.id) === out)
        items.push({ label: `Go to outlet ${out}`, icon: <ArrowDownToLine className="h-3.5 w-3.5" />, onSelect: () => zoomTo({ object_type: isSub ? 'subcatchment' : 'node', id: out }) })
      }
      if (mapMode === 'edit') {
        const anchor = ctxMenu.lngLat
        const geom: MenuItem[] = []
        if (t.object_type === 'node' || t.object_type === 'subcatchment')
          geom.push({ label: 'Move', hint: 'click to place', icon: <Move className="h-3.5 w-3.5" />, onSelect: () => void startGeomEdit(t, 'move', { anchor }) })
        if (t.object_type === 'link' || t.object_type === 'subcatchment')
          geom.push({ label: 'Edit vertices', icon: <Waypoints className="h-3.5 w-3.5" />, onSelect: () => void startGeomEdit(t, 'vertices') })
        if (t.object_type === 'link') {
          const from = String(props.from_node ?? '')
          const to = String(props.to_node ?? '')
          geom.push({ label: `Reconnect upstream end${from ? ` (${from})` : ''}`, icon: <Unplug className="h-3.5 w-3.5" />, onSelect: () => void startGeomEdit(t, 'reconnect', { end: 'from' }) })
          geom.push({ label: `Reconnect downstream end${to ? ` (${to})` : ''}`, icon: <Unplug className="h-3.5 w-3.5" />, onSelect: () => void startGeomEdit(t, 'reconnect', { end: 'to' }) })
        }
        edit.unshift(...geom, ...(geom.length && edit.length ? [{ kind: 'separator' } as MenuItem] : []))
      }
      if (edit.length) items.push({ kind: 'sub', label: 'Edit', icon: <Pencil className="h-3.5 w-3.5" />, items: edit })
      const intoNode = t.object_type === 'node' ? nodeSpillItem(t.id) : null
      if (intoNode || spillItem) items.push({ kind: 'separator' })
      if (intoNode) items.push(intoNode)
      else if (spillItem) items.push(spillItem)
      items.push({ kind: 'separator' })
      items.push({ label: 'Copy ID', icon: <Copy className="h-3.5 w-3.5" />, hint: 'Ctrl+C', onSelect: () => copy(t.id, t.id) })
      items.push({ label: 'Delete', icon: <Trash2 className="h-3.5 w-3.5" />, hint: 'Del', danger: true, onSelect: () => requestDelete(t) })
      return items
    }
    const [x, y] = ctxMenu.xy
    const fmtXY = `${x.toFixed(2)}, ${y.toFixed(2)}`
    items.push({ kind: 'header', label: `X ${x.toFixed(1)} · Y ${y.toFixed(1)}` })
    for (const [k, label, icon] of [
      ['junction', 'Add junction here', <Circle key="j" className="h-3.5 w-3.5" />],
      ['outfall', 'Add outfall here', <Triangle key="o" className="h-3.5 w-3.5" />],
      ['storage', 'Add storage unit here', <Hexagon key="s" className="h-3.5 w-3.5" />],
    ] as const)
      // Adding objects is editing: only offered with Edit on.
      if (mapMode === 'edit') items.push({ label, icon, onSelect: () => createNode.mutate({ node_kind: k, x, y, elevation: 0, max_depth: 0 }) })
    if (spillItem) items.push({ kind: 'separator' }, spillItem)
    if (!IS_VIEWER) {
      items.push({ kind: 'separator' })
      items.push({
        label: 'Delineate the area draining here',
        icon: <Mountain className="h-3.5 w-3.5" />,
        hint: 'DEM',
        onSelect: () => void runDelineate(x, y),
      })
    }
    items.push({ kind: 'separator' })
    items.push({ label: 'Copy coordinates', icon: <Copy className="h-3.5 w-3.5" />, onSelect: () => copy(fmtXY, fmtXY) })
    items.push({ label: 'Zoom to model extent', icon: <Maximize2 className="h-3.5 w-3.5" />, hint: 'Home', onSelect: () => setFitExtentNonce((n) => n + 1) })
    if (multiSel.length || selection) items.push({ label: 'Clear selection', hint: 'Esc', onSelect: () => selectItems([]) })
    if (editHistory.undo.length) {
      items.push({ kind: 'separator' })
      items.push({ label: `Undo ${editHistory.undo[0]}`, icon: <Undo2 className="h-3.5 w-3.5" />, hint: 'Ctrl+Z', onSelect: () => void editHistory.run('undo') })
    }
    return items
  }

  // One Tools menu on the map (and the same tools in Ctrl+K): occasional tools that draw on the map.
  const startTool = (m: 'distance' | 'area' | 'section' | 'region') => {
    setMeasure(null)
    setMeasureMode(m)
  }
  const mapTools: MapTool[] = [
    { id: 'section', label: 'Cross-section', hint: 'draw a line', icon: <Spline className="h-4 w-4" />, active: measureMode === 'section', onSelect: () => startTool('section') },
    { id: 'distance', label: 'Measure distance', icon: <Ruler className="h-4 w-4" />, active: measureMode === 'distance', onSelect: () => startTool('distance') },
    { id: 'area', label: 'Measure area', icon: <Pentagon className="h-4 w-4" />, active: measureMode === 'area', onSelect: () => startTool('area') },
    { id: 'lasso', label: 'Select with a lasso', hint: 'Shift+Alt drag', icon: <LassoSelect className="h-4 w-4" />, active: lassoOn, onSelect: () => setLassoOn(true) },
    {
      id: 'trace',
      label: 'Trace flow',
      hint: selection?.object_type === 'node' ? undefined : 'select a node',
      icon: <GitFork className="h-4 w-4" />,
      disabled: selection?.object_type !== 'node' || !project.data?.has_out,
      onSelect: () => selection?.object_type === 'node' && setFlowShareReq({ node: selection.id, dir: 'down' }),
    },
    ...(!IS_VIEWER && hasTwoDResults
      ? [
          { id: 'region', label: 'Track the water in an area', hint: 'draw', icon: <Hexagon className="h-4 w-4" />, active: measureMode === 'region', onSelect: () => startTool('region') },
          { id: 'spill', label: 'Release a spill', hint: 'right-click a spot', icon: <Droplets className="h-4 w-4" />, active: Boolean(spill), disabled: true, onSelect: () => undefined },
        ]
      : []),
  ]
  mapToolsRef.current = mapTools
  mapActionsRef.current = {
    profile: (node) => {
      const route = graph ? routeToOutfall(graph, node) : null
      if (route) showProfileBetween(node, route.outfall)
    },
    trace: (node) => setFlowShareReq({ node, dir: 'down' }),
  }

  // Under the map: only the time bar. Views live in the tabs along the top.
  const profilePopped = windows.some((w) => w.kind === 'profile')
  const dockHasContent = mapMode === 'results' || liveActive
  const dockNeedsRoom = false
  // With the profile showing, its time bar sits under the profile instead.
  const dockHidden = bottomCollapsed || !dockHasContent || (paneOpen && view === 'profile')


  const workspaceSlider = (
    <TimeSlider
                      period={period}
                      periodCount={scrubberPeriodCount}
                      timeLabel={timeLabel}
                      startTime={periods.data?.times?.[0] ?? null}
                      secondTime={periods.data?.times?.[1] ?? null}
                      onChange={setPeriod}
                      disabled={liveActive}
                      hasExistingOut={Boolean(
                        project.data?.has_out,
                      )}
                      peakPeriod={peak.period}
                      peakTime={peak.time}
                      peakKind={peak.kind}
                      peakDepthMax={
                        periods.data?.peak_depth_max ??
                        autoSymbology.twodDepthMax ??
                        null
                      }
                      showAllPeaks={showAllPeaks}
                      onShowAllPeaksChange={setShowAllPeaks}
                      playing={playing}
                      onPlayingChange={setPlaying}
                      recording={recording}
                      onRecord={() => (recording ? void stopRecording() : startRecording())}
                      spill={spillButton}
                      playIntervalMs={450}
                    />
  )
  // Room left in a full-size tab after the time bar and the view's own toolbar.
  // The room a view has: the whole workspace, or the pane in split view.
  const paneBelow = paneOpen && split === 'below'
  const viewRoom = (paneBelow ? paneSize : viewHeight) - (project.data?.has_out && hasResultPeriods && !(paneOpen && !dockHidden) ? 50 : 0) - 24
  const graphsStacked = false
  const profileView = (
    <ProfileViewer
      fill
      profile={profile.data}
      start={profileStart}
      end={profileEnd}
      onStartChange={setProfileStart}
      onEndChange={setProfileEnd}
      via={profileVia}
      onViaChange={setProfileVia}
      nodeIds={nodeIdList}
      onToOutfall={() => {
        const r = graph && profileStart ? routeToOutfall(graph, profileStart) : null
        if (r) {
          setProfileVia([])
          setProfileEnd(r.outfall)
        } else toast({ title: 'No outfall downstream', description: `Nothing drains from ${profileStart} to an outfall.`, tone: 'danger' })
      }}
      outfallOf={(id) => (graph ? (routeToOutfall(graph, id)?.outfall ?? null) : null)}
      topOfBranch={(id) => (graph ? topOfBranch(graph, id) : null)}
      savedKey={projectPath}
      pickMode={pickMode}
      onPickMode={setPickMode}
      loading={profile.isFetching && !profile.data}
      error={profile.isError ? (profile.error as Error).message : null}
      compare={profileCompare}
      scenarioLabel={cmp.current?.label ?? null}
      timeLabel={periods.data && periods.data.period_count > 0 ? timeLabel : null}
      onSelect={setSelection}
      onShowOnMap={(t) => {
        selectItems([t])
        setInspectorCollapsed(false)
        if (!paneOpen) setView('map')
        setZoomNonce((n) => n + 1)
      }}
      onShowInGraphs={(t) => showInGraphs([`${t.object_type}:${t.id}`])}
      onWindowChange={setProfileZoom}
    />
  )
  const chartsView = network.data ? (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {selectedTriangleIndex != null && (
        <TimeSeriesChart
          series={triangleSeries.series.data}
          yLabel={triangleSeries.yLabel}
          variables={triangleSeries.variables}
          variable={triangleSeries.variable}
          onVariableChange={triangleSeries.setVariable}
          height={200}
        />
      )}
      <div className="min-h-0 flex-1">
        <GraphsView
          network={network.data}
          checked={graphChecked}
          onCheckedChange={setGraphChecked}
          mapSelection={multiSel.length ? multiSel : selection ? [selection] : []}
          hasResults={Boolean(project.data?.has_out)}
          runStamp={`${runStatus?.status ?? ''}-${runStatus?.out_path ?? ''}`}
          onSelectElement={(it) => {
            selectItems([it])
            setInspectorCollapsed(false)
          }}
          onShowOnMap={(it) => {
            selectItems([it])
            setInspectorCollapsed(false)
            if (!paneOpen) setView('map')
            setZoomNonce((n) => n + 1)
          }}
          height={Math.round((viewRoom - (selectedTriangleIndex != null ? 270 : 0)) * (graphsStacked ? 0.62 : 1))}
          stacked={graphsStacked}
        />
      </div>
    </div>
  ) : null

  const dockIconBtn = 'my-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg'
  /** A full-page Profile or Graphs: its name, back to the map (keeping the selection), pop out. */
  const dockHeader = (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-elevated px-3">
      {(() => {
        const Icon = WORKSPACE_ICON[view === 'charts' ? 'charts' : 'profile']
        return <Icon className={cn('h-4 w-4', WORKSPACE_TONE[view === 'charts' ? 'charts' : 'profile'])} aria-hidden />
      })()}
      <h1 className="m-0 text-[13px] font-semibold text-fg">{WORKSPACE_LABEL[view === 'charts' ? 'charts' : 'profile']}</h1>
      <span className="flex-1" />
      {view === 'profile' && !profilePopped && (
        <Tooltip content="Open the profile in its own window over the map">
          <button type="button" aria-label="Open the profile in its own window" onClick={() => openWindow({ key: 'profile', kind: 'profile' })} className={dockIconBtn}>
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </Tooltip>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setView('map')
          if (selection || multiSel.length) setZoomNonce((n) => n + 1)
        }}
      >
        <MapPin className="h-3.5 w-3.5" /> Show on map
      </Button>
    </div>
  )
  const viewSwitcher = (
    <div className="flex shrink-0 items-center gap-1">
      <div role="tablist" aria-label="Views" className="flex items-center gap-0.5 rounded-md bg-fg/[0.05] p-0.5">
        {WORKSPACE_VIEWS.map((v) => {
          const Icon = WORKSPACE_ICON[v]
          const on = view === v
          return (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={WORKSPACE_LABEL[v]}
              title={WORKSPACE_LABEL[v]}
              onClick={() => {
                if (v === 'profile') setShowProfile(true)
                setView(v)
              }}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded px-2 text-[12.5px] transition-colors',
                on ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-muted hover:text-fg',
              )}
            >
              <Icon className={cn('h-3.5 w-3.5', WORKSPACE_TONE[v])} />
              <span className={on ? '' : 'hidden 2xl:inline'}>{WORKSPACE_LABEL[v]}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
  // One set of props for the toolbar button and the docked panel.
  const layerProps: Omit<LayersButtonProps, 'toolbar' | 'compact' | 'dock' | 'onOpenTable'> = {
    basemap,
    onBasemap: setBasemap,
    customTiles: customTilesUrl,
    onCustomTiles: (u) => setPref('custom-tiles-url', u),
    hasCrs: !crsUnconfirmed,
    visible: layerVisible,
    counts: layerCounts,
    onToggle: toggleLayer,
    style: mapStyle.style,
    onStyle: mapStyle.update,
    showLabels,
    onShowLabels: (v) => setPref('map-labels2', v ? '1' : '0'),
    show3DBuildings,
    buildingStyle,
    onBuildingStyle: (patch: Partial<BuildingStyle>) => setPref('map-building-style', JSON.stringify({ ...buildingStyle, ...patch })),
    onShow3DBuildings: (v) => setPref(`map-buildings:${viewKey}`, v ? '1' : '0'),
    show3DBridges,
    onShow3DBridges: (v: boolean) => setPref(`map-bridges:${viewKey}`, v ? '1' : '0'),
    bridgeStyle,
    onBridgeStyle: (patch: Partial<BridgeStyle>) =>
      // Unlinking starts from the buildings' settings, so nothing jumps.
      setPref('map-bridge-style', JSON.stringify(patch.link === false && bridgeStyle.link ? { ...buildingStyle, ...patch } : { ...bridgeStyle, ...patch })),
    terrain: {
      hillshade: showHillshade,
      onHillshade: setShowHillshade,
      ramp: hillshadeRamp,
      onRamp: (v) => setPref('terrain-ramp', v),
      fit: hillshadeFit,
      onFit: (v: ReliefFit) => setPref('terrain-ramp-fit', v),
      range: reliefRange,
      feet: usUnits,
      relief: show3DTerrain,
      onRelief: setShow3DTerrain,
      haze: showHaze,
      onHaze: setShowHaze,
      exaggeration: terrainExaggeration,
      onExaggeration: (v) => setPref('terrain-exaggeration', String(v)),
      reliefBlocked: showNetwork3D ? 'Off while 3D pipes are shown' : undefined,
    },
    resultsMode: resultsSymbology && canShowResults,
    surface: twodInfo.data?.has_mesh
      ? {
          triangles: twodInfo.data.triangle_count,
          mesh: show2dMesh,
          onMesh: setShow2dMesh,
          depth: show2dDepth,
          onDepth: setShow2dDepth,
          variable: twodVariable,
          variables: surfaceChoices,
          onVariable: (v: SurfaceVariable) => {
            setTwodVariablePick(v)
            setShow2dDepth(true)
            // Each variable has its own scale.
            setLegendOverrides((prev) => {
              const next = { ...prev }
              delete next.twodDepthMax
              return next
            })
          },
          hasResults: Boolean(hasTwoDResults),
          opacity: meshOpacity,
          waterLook,
          onWaterLook: (v: boolean) => setPref('mesh-water-look', v ? '1' : '0'),
          waterStrength,
          onWaterStrength: (v: number) => setPref('mesh-water-strength', String(v)),
          boundaries: show2dBoundaries,
          onBoundaries: (v: boolean) => {
            setShow2dBoundaries(v)
            if (!v) setSelectedBoundaryId(null)
          },
          onOpacity: (v) => setPref('mesh-opacity', String(v)),
          contours: showContours,
          onContours: (v: boolean) => setPref('mesh-contours', v ? '1' : '0'),
          arrows: hasVelocity ? showArrows : undefined,
          onArrows: hasVelocity ? (v: boolean) => setPref('mesh-arrows', v ? '1' : '0') : undefined,
        }
      : null,
    floodplain: IS_VIEWER
      ? { on: false, onToggle: () => undefined, available: false, note: 'Desktop app' }
      : {
          on: showFlowAccum,
          onToggle: setShowFlowAccum,
          available: Boolean(flowAccum.data?.available),
          note: flowAccum.data?.polygon_count ? `${flowAccum.data.polygon_count.toLocaleString()} polygons` : undefined,
        },
    elements: layerElements,
    attributes: attrOptions,
    graduatedLegend: layerGrad.legends,
    onPickElement: (k, id) => {
      selectItems([{ object_type: kindObject(k), id }])
      setZoomNonce((n) => n + 1)
    },
    onSelectLayer: (k) => {
      selectItems((layerElements[k] ?? []).map((id) => ({ object_type: kindObject(k), id })))
      setZoomNonce((n) => n + 1)
    },
    flow: {
      on: showFlowAnim,
      onToggle: setShowFlowAnim,
      ...(compactMeshWgs ? { where: flowWhere, onWhere: (v: FlowWhere) => setPref('flow-lines-where', v) } : {}),
    },
    gis: projectPath ? (
      <BackgroundLayersPanel
        {...gisLayerPanelProps}
        tree
        extra={
          <button
            type="button"
            onClick={() => setPref('gis-panel', '1')}
            className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]"
          >
            <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
            <span>
              <span className="block text-[12px] text-fg">Site data (US)…</span>
              <span className="block text-[11px] text-muted">Elevation, impervious cover and soils</span>
            </span>
          </button>
        }
      />
    ) : undefined,
  }
  const layersDocked = usePref('layers-dock', '1') === '1'
  // Review's colouring wins for its element type; layer colours apply outside Results.
  const mapThematic = useMemo(() => {
    const list = layerGrad.thematics
    const all = thematic ? [...list.filter((t) => t.target !== thematic.target), thematic] : list
    return all.length ? all : null
  }, [layerGrad.thematics, thematic])

  const renderInspector = (floating: boolean) => (
    <aside
      aria-label="Inspector"
      className={cn(
        'relative flex shrink-0 flex-col gap-3 overflow-y-auto overflow-x-hidden border-l border-border bg-elevated/30 p-3 scrollbar-none',
        // Floating: over the map's right edge, so the map keeps its size and nothing shifts.
        floating && 'absolute inset-y-0 right-0 z-30 bg-elevated shadow-[-8px_0_24px_rgba(0,0,0,0.18)]',
        inspectorCollapsed && 'w-0 overflow-hidden border-0 p-0',
        // Phones: a sheet over the bottom of the map.
        phone && !inspectorCollapsed && 'fixed inset-x-0 bottom-0 z-40 max-h-[58vh] rounded-t-2xl border-l-0 border-t bg-elevated shadow-[0_-8px_30px_rgba(0,0,0,0.25)]',
      )}
      style={inspectorCollapsed || phone ? undefined : { width: inspectorWidth }}
    >
      {!inspectorCollapsed && (
        <>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector panel"
            title="Drag to resize"
            onPointerDown={(e) => onPanelResizePointerDown('inspector', e)}
            className="absolute inset-y-0 left-0 z-40 w-1.5 cursor-col-resize touch-none hover:bg-accent-soft/40 active:bg-accent-soft/60"
          />
          <div className="-mb-1 flex items-center gap-1">
            <h2 className="m-0 flex-1 text-[13px] font-semibold text-fg">Inspector</h2>
            <button
              type="button"
              aria-pressed={inspectorPinned}
              aria-label={inspectorPinned ? 'Unpin the inspector' : 'Pin the inspector open'}
              title={inspectorPinned ? 'Pinned: stays open with nothing selected' : 'Pin: keep open with nothing selected'}
              className={cn('rounded p-1 hover:bg-fg/5', inspectorPinned ? 'text-accent-soft' : 'text-muted hover:text-fg')}
              onClick={() => setPref('inspector-pinned', inspectorPinned ? '0' : '1')}
            >
              <PinIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Close the inspector"
              title="Close and clear the selection"
              className="rounded p-1 text-muted hover:bg-fg/5 hover:text-fg"
              onClick={() => {
                setPref('inspector-pinned', '0')
                selectItems([])
                setSelectedTriangleIndex(null)
                setSelectedBoundaryId(null)
                setInspectorCollapsed(true)
              }}
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
          {selectedBoundaryFeature ? (
            <BoundaryInspector
              feature={selectedBoundaryFeature}
              bcTypes={twodBoundaries.data?.bc_types}
              bcDraftType={bcDraftType}
              bcDraftParam1={bcDraftParam1}
              onTypeChange={setBcDraftType}
              onParam1Change={setBcDraftParam1}
              saving={saveBoundaries.isPending}
              onClear={() => setSelectedBoundaryId(null)}
              onSave={() => {
                if (!boundaryGeoJson) return
                const items: TwoDBoundaryItem[] = boundaryGeoJson.features.map((f) => {
                  const p = f.properties ?? {}
                  const id = String(p.id ?? '')
                  const isSel = id === selectedBoundaryId
                  return {
                    triangle_index: Number(p.triangle_index),
                    edge: Number(p.edge),
                    bc_type: isSel ? bcDraftType : String(p.bc_type ?? 'WALL'),
                    param1: isSel
                      ? bcDraftParam1 === ''
                        ? null
                        : Number(bcDraftParam1)
                      : p.param1 != null
                        ? Number(p.param1)
                        : null,
                    param2: p.param2 != null ? String(p.param2) : null,
                    group: p.group != null ? String(p.group) : null,
                  }
                })
                saveBoundaries.mutate(items)
              }}
            />
          ) : selectedTriangleIndex != null ? (
            <TriangleInspector
              triangleIndex={selectedTriangleIndex}
              cellIndex={faceInfoQ.data?.cell_index}
              cellKind={faceInfoQ.data?.cell_kind}
              manningsN={faceInfoQ.data?.mannings_n}
              zMin={faceInfoQ.data?.z_min}
              zMax={faceInfoQ.data?.z_max}
              zMean={faceInfoQ.data?.z_mean}
              area={faceInfoQ.data?.area}
              coupledNode={faceInfoQ.data?.coupled_node}
              cd={faceInfoQ.data?.cd}
              couplingArea={faceInfoQ.data?.coupling_area}
              currentDepth={triangleCurrentDepth}
              valueLabel={twodVariable === 'depth' ? 'Depth' : twodVariableInfo.label}
              depthUnit={
                displayTwodBinary?.unit ?? displayTwodSnapshot?.unit ?? 'm'
              }
              loading={faceInfoQ.isLoading}
              onClear={() => setSelectedTriangleIndex(null)}
            />
          ) : (
            multiSel.length > 1 ? (
              <MultiInspector
                items={multiSel}
                network={network.data}
                onClear={() => selectItems([])}
                onDelete={(items) => setBulkDeleteItems(items)}
              />
            ) : (
              <ObjectInspector
                selection={selection}
                onSaved={invalidateNetwork}
                onDeleteRequest={requestDelete}
              />
            )
          )}
          {!runStatus || runStatus.status === 'idle' ? (
            <p className="px-1 text-xs text-muted">
              <Play className="mr-1 inline h-3 w-3" />
              Set the dates and time steps in Simulation options, then press Run.
            </p>
          ) : null}
        </>
      )}
    </aside>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="relative flex min-h-0 flex-1">

        <main
          ref={mainRef}
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface"
          style={{ '--inspector-inset': `${inspectorInset}px` } as React.CSSProperties}
        >
          <div
            className="relative flex min-h-0 flex-1 flex-col"
          >
          {network.data && (
            <ToolbarFit.Provider value={toolFit}>
            <div
              ref={toolsRef}
              className={cn(
                phone
                  ? 'relative z-40 flex h-10 shrink-0 items-center gap-2 border-b border-border bg-elevated pl-1 pr-2 max-md:overflow-x-auto max-md:scrollbar-none'
                  : // Desktop: no row of its own; a small floating group at the map's top right.
                    'map-overlay absolute right-inset-3 top-3 z-40 flex h-10 max-w-[calc(100%-1.5rem-var(--inspector-inset,0px))] items-center gap-1 px-1.5',
              )}
            >
              {phone && (view === 'map' || paneOpen) && (
                <>
                  {viewSwitcher}
                  <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden />
                </>
              )}
              <div role="group" aria-label="Map" className="ml-1 flex shrink-0 items-center gap-0.5">
                <Tooltip content={mapMode === 'edit' ? 'Stop editing' : 'Draw and edit the network'}>
                  <button
                    type="button"
                    aria-pressed={mapMode === 'edit'}
                    onClick={toggleEdit}
                    className={cn('inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] transition-colors', mapMode === 'edit' ? 'bg-accent/15 font-medium text-accent-soft' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg')}
                  >
                    <Pencil className={cn('h-3.5 w-3.5', mapMode === 'edit' && 'text-ic-tools')} aria-hidden />
                    {t('Edit')}
                  </button>
                </Tooltip>
              </div>
              <span className="h-5 w-px shrink-0 bg-border" aria-hidden />
              <ToolbarFit.Provider value={Math.max(0, toolFit - 1)}>
              <div
                className={cn(
                  'flex items-center gap-0.5',
                  // Full size (so running out of room is measured) until icons-only isn't enough;
                  // then this group scrolls and its edge fades to say so.
                  phone && toolFit >= 3
                    ? 'min-w-0 flex-1 overflow-x-auto scrollbar-none [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]'
                    : 'flex-[1_0_auto]',
                )}
              >
                                {mapMode === 'edit' && (
                  <FillFromMapMenu
                    selectedLinks={multiSel.filter((m) => m.object_type === 'link').map((m) => m.id)}
                    selectedNodes={multiSel.filter((m) => m.object_type === 'node').map((m) => m.id)}
                    hasDem={(gisLayers.data?.layers ?? []).some((l) => l.type === 'dem')}
                    usUnits={usUnits}
                    onLengths={(links) =>
                      void runTool('lengths', { links }, (r) => {
                        const n = (r.changed as unknown[]).length
                        return `Set ${n} pipe length${n === 1 ? '' : 's'} from the map`
                      })
                    }
                    onRims={(nodes, dem_unit) =>
                      void runTool('rims-from-dem', { nodes, dem_unit }, (r) => {
                        const n = (r.changed as unknown[]).length
                        const k = (r.skipped as unknown[]).length
                        return `Set ${n} rim${n === 1 ? '' : 's'} from the DEM${k ? ` · ${k} skipped` : ''}`
                      })
                    }
                  />
                )}
                {mapMode === 'edit' && inheritance && (
                  <TabTool
                    active={showScenarioChanges}
                    icon={<GitBranch className="h-3.5 w-3.5" />}
                    label={`Changes vs ${inheritance.parentName}`}
                    title={`Highlight what this scenario changed from ${inheritance.parentName}: green = added, amber = changed, dashed grey = removed`}
                    onClick={() => setShowScenarioChanges((v) => !v)}
                  />
                )}
                {showNetwork3D && (
                  <select
                    value={ve3d ?? ''}
                    onChange={(e) => setVe3d(e.target.value ? Number(e.target.value) : null)}
                    title="Vertical exaggeration"
                    aria-label="3D vertical exaggeration"
                    className="field h-7 w-28 shrink-0 text-[12px]"
                  >
                    <option value="">Depth: auto</option>
                    {[1, 2, 5, 10, 20, 50].map((v) => (
                      <option key={v} value={v}>
                        Depth ×{v}
                      </option>
                    ))}
                  </select>
                )}
                {liveActive && (
                  <span className="ml-2 inline-flex shrink-0 items-center gap-1.5 text-[11px] text-accent-soft">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-success" />
                    Live · {liveSnapshot.data?.time ?? 'waiting…'}
                  </span>
                )}
              </div>
              </ToolbarFit.Provider>
              <TabTool
                active={checksOpen}
                icon={<ListChecks className="h-3.5 w-3.5" />}
                label="Design checks"
                title="Check the design against your rules (pipe capacity, velocity, slope, cover, flooding), fix undersized pipes and estimate cost"
                onClick={() => (checksOpen ? closeChecks() : setChecksOpen(true))}
              />
              <MapToolsMenu
                active={measureMode != null || lassoOn || Boolean(spill)}
                tools={mapTools}
              />
              {phone && <LayersButton toolbar compact={mapMode === 'edit'} {...layerProps} />}
              <MapMoreMenu
                active={showNetwork3D || selectByOpen || checksOpen}
                items={[
                  { kind: 'toggle', label: '3D pipes', icon: <Box className="h-3.5 w-3.5" />, title: 'Pipes at their depth below the map', checked: showNetwork3D, onChange: setShowNetwork3D },
                  { kind: 'toggle', label: 'Run summary', icon: <ChartLine className="h-3.5 w-3.5" />, title: 'Totals, peaks and continuity of the last run', checked: summaryOpen, onChange: setSummaryOpen, disabled: !project.data?.has_out },
                  { kind: 'toggle', label: 'Flow lines', icon: <Waves className="h-3.5 w-3.5" />, title: 'Animate flow along the pipes', checked: showFlowAnim, onChange: setShowFlowAnim },
                  { kind: 'sep' },
                  { kind: 'toggle', label: 'Select by…', icon: <ListFilter className="h-3.5 w-3.5" />, title: 'Select elements by property or result, e.g. diameter < 12 in and slope < 0.5 %', checked: selectByOpen, onChange: setSelectByOpen },
                  { kind: 'toggle', label: 'Checks, cost and flags', icon: <ListChecks className="h-3.5 w-3.5" />, title: 'Check the design against your rules, estimate construction cost, and see what is flagged', checked: checksOpen, onChange: (v) => (v ? setChecksOpen(true) : closeChecks()) },
                  { kind: 'action', label: 'Print or export…', icon: <Printer className="h-3.5 w-3.5" />, title: 'Print the map or save it as a PDF or PNG, with a title, legend and scale bar', onSelect: () => setPrintOpen(true) },
                  { kind: 'sep' },
                  {
                    kind: 'toggle',
                    label: 'Keep the inspector open',
                    icon: <PinIcon className="h-3.5 w-3.5" />,
                    title: 'Otherwise the inspector opens when you select something',
                    checked: inspectorPinned,
                    onChange: (v) => {
                      setPref('inspector-pinned', v ? '1' : '0')
                      setInspectorWidth((w) => (w < PANEL_MIN_W ? INSPECTOR_DEFAULT_W : w))
                    },
                  },
                ]}
              />
            </div>
            </ToolbarFit.Provider>
          )}
          <div className="relative flex min-h-[18%] flex-1 overflow-hidden">
            {inspectorFloats && renderInspector(true)}
            {!phone && !checksOpen && (
              layersDocked ? (
                <LayersDock {...layerProps} onOpenTable={(key) => navigate(`/table?tab=${TABLE_KIND[key]}`)} onClose={() => setPref('layers-dock', '0')} />
              ) : (
                <LayersRail onOpen={() => setPref('layers-dock', '1')} />
              )
            )}
            {network.data && checksOpen && (
              <ReviewPanel
                network={network.data}
                onSelectMany={(items) => {
                  selectItems(items)
                  if (!items.length) return
                  setInspectorCollapsed(false)
                  setZoomNonce((n) => n + 1)
                }}
                onThematic={setThematic}
                onClose={closeChecks}
                fix={checksFix}
              />
            )}
          <div
            className="relative min-w-0 flex-1 overflow-hidden"
            style={mapMode === 'edit' && network.data ? ({ '--map-dock-h': '5.25rem' } as React.CSSProperties) : undefined}
          >
            {(delin || delinBusy) && (
              <section aria-label="Delineated area" className="absolute left-3 top-14 z-30 w-[300px] rounded-xl border border-border bg-elevated p-3 text-[12px] shadow-[var(--shadow-panel)]">
                {delinBusy && !delin ? (
                  <p className="m-0 text-fg-soft">Tracing the area that drains here…</p>
                ) : delin ? (
                  <>
                    <h2 className="m-0 text-[13px] font-semibold text-fg">Drains here: {delin.area.toLocaleString('en-US', { maximumFractionDigits: 2 })} {delin.area_units}</h2>
                    <p className="mb-2 mt-0.5 text-muted">
                      From the DEM ({delin.cell_size} {delin.area_units === 'ac' ? 'ft' : 'm'} cells){delin.snapped ? ', snapped to the nearest flow path' : ''}.
                    </p>
                    <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1">
                      <dt className="text-muted">Mean slope</dt>
                      <dd className="m-0 text-right tabular-nums">{delin.slope_pct} %</dd>
                      <dt className="text-muted">Longest flow path</dt>
                      <dd className="m-0 text-right tabular-nums">{delin.flow_length.toLocaleString('en-US')} {delin.area_units === 'ac' ? 'ft' : 'm'}</dd>
                      <dt className="text-muted">Width (area ÷ path)</dt>
                      <dd className="m-0 text-right tabular-nums">{delin.width ?? '—'} {delin.area_units === 'ac' ? 'ft' : 'm'}</dd>
                      <dt className="text-muted">Impervious</dt>
                      <dd className="m-0 text-right tabular-nums" title={delin.pct_imperv == null ? 'Download NLCD impervious data in GIS → Site data to fill this in' : 'Mean of NLCD 2021 impervious cover'}>
                        {delin.pct_imperv == null ? '50 % (assumed)' : `${delin.pct_imperv} %`}
                      </dd>
                    </dl>
                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      <label className="block text-muted">
                        Name
                        <input className="field mt-0.5 h-7 w-full text-[12px]" value={delin.id} onChange={(e) => setDelin({ ...delin, id: e.target.value.replace(/\s/g, '_') })} />
                      </label>
                      <label className="block text-muted">
                        Drains to
                        <input className="field mt-0.5 h-7 w-full text-[12px]" value={delin.outletNode} onChange={(e) => setDelin({ ...delin, outletNode: e.target.value })} />
                      </label>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <Button size="sm" variant="primary" disabled={!delin.id || !delin.outletNode || createDelineated.isPending} onClick={() => createDelineated.mutate(delin)}>
                        Create subcatchment
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setDelin(null)}>
                        Discard
                      </Button>
                    </div>
                  </>
                ) : null}
              </section>
            )}
            {network.data && selectByOpen && (
              <SelectByAttribute
                network={network.data}
                onSelectMany={(items) => {
                  selectItems(items)
                  setInspectorCollapsed(false)
                  setZoomNonce((n) => n + 1)
                }}
                onClose={() => setSelectByOpen(false)}
              />
            )}
            {network.isLoading && (
              <p className="absolute left-64 top-3 z-20 map-overlay px-2 py-1 text-xs text-muted">
                Loading network…
              </p>
            )}
            {network.isError && (
              <p className="absolute left-64 top-3 z-20 rounded-lg border border-danger/40 bg-elevated/90 px-2 py-1 text-xs text-danger">
                {(network.error as Error).message}
              </p>
            )}
            {showNetwork3D && (
              <div className="pointer-events-none absolute bottom-12 left-1/2 z-20 -translate-x-1/2 map-overlay px-3 py-1.5 text-[11px] text-fg-soft">
                Manhole rims sit on the map; pipes hang at their depth below it (stretched).{' '}
                <span className="text-sky-300">Blue</span> water, <span className="text-red-400">red</span> surcharged,{' '}
                <span className="text-orange-400">orange</span> flooding. Right-drag to tilt and turn.
              </div>
            )}
            {showNetwork3D && (network.data?.counts?.links ?? 0) > 2000 && (
              <p className="absolute left-64 top-3 z-20 rounded-lg border border-amber-500/40 bg-elevated/90 px-2 py-1 text-xs text-amber-700 dark:text-amber-300">
                Large network ({network.data?.counts?.links} links) — 3D may be slow.
              </p>
            )}
            {IS_VIEWER && aiBuild && <AiBuildPanel onLayersChanged={() => void queryClient.invalidateQueries({ queryKey: ['gis-layers'] })} />}
            {!crsUnconfirmed && !aiBuild && basemap !== 'projected' && network.data && !(network.data.geojson?.features?.length) && !placeSearchDone && (
              <PlaceSearch
                onClose={() => setPlaceSearchDone(true)}
                onPick={(b) => {
                  setPlaceSearchDone(true)
                  setFitWgsBoundsRequest({ nonce: Date.now(), ...b })
                }}
              />
            )}
            {crsUnconfirmed && !crsPromptDismissed && network.data && (
              <div className="pointer-events-auto absolute left-1/2 top-20 z-30 flex w-[min(34rem,calc(100%-2rem))] -translate-x-1/2 flex-wrap items-center gap-3 rounded-xl border border-amber-500/40 bg-elevated/95 px-4 py-3 text-sm shadow-[var(--shadow-panel)]">
                <span className="min-w-0 flex-1 text-fg-soft">
                  <strong className="text-fg">Where is this model?</strong> It has no coordinate system yet, so it’s shown on a plain grid.
                </span>
                <Button size="sm" variant="primary" onClick={() => setCrsDialogOpen(true)}>
                  Choose coordinate system
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setCrsPromptDismissed(true)
                    void api.setProjectCrs(projectCrs).then(() => queryClient.invalidateQueries({ queryKey: ['project'] }))
                  }}
                >
                  Keep the grid
                </Button>
              </div>
            )}
            <PrintMapDialog
              open={printOpen}
              onOpenChange={setPrintOpen}
              us={['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase())}
              defaultTitle={(project.data?.inp_name ?? 'Map').replace(/\.inp$/i, '')}
              defaultSubtitle={[
                project.data?.scenario_name && `${project.data.scenario_name} scenario`,
                project.data?.storm_name,
                mapMode === 'results' && project.data?.has_out ? (timeLabel ? `Results at ${String(timeLabel).replace('T', ' ').replace(/:\d\d$/, '')}` : 'Results') : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            />
            <Dialog open={crsDialogOpen} onOpenChange={setCrsDialogOpen}>
              <DialogContent title="Coordinate system" description="Pick the coordinate system the model's X/Y coordinates are in, e.g. a State Plane or UTM zone.">
                <ProjectCrsControls
                  projectPath={projectPath}
                  className="border-0 bg-transparent p-0 shadow-none"
                  // Close on Apply: left open, its backdrop ate the next click on the map or Layers
                  // (Terrain shading wouldn't tick, the first click only closed the dialog).
                  onApplied={() => setCrsDialogOpen(false)}
                />
              </DialogContent>
            </Dialog>
            {flowShareReq && (
              <FlowSharePanel
                result={flowShareResult}
                loading={outAverages.isLoading}
                error={outAverages.error ? (outAverages.error instanceof Error ? outAverages.error.message : String(outAverages.error)) : null}
                flowUnit={(outAverages.data?.flow_units || 'CFS').toLowerCase()}
                colour={flowShareColour}
                onColour={(c) => {
                  setFlowShareColour(c)
                  setPref('flow-share-colour', c)
                }}
                onDirection={(d) => setFlowShareReq((r) => (r ? { ...r, dir: d } : r))}
                onPickNode={(id) => {
                  setSelection({ object_type: 'node', id })
                  setZoomNonce((n) => n + 1)
                }}
                onClose={() => setFlowShareReq(null)}
              />
            )}
            {spill && !spillHidden && (
              <SpillPanel
                startLabel={spill.startLabel}
                nodeId={spill.node}
                saved={spillSaved}
                hiddenGroups={spillGroupsHidden}
                onToggleGroup={(g) =>
                  setSpillGroupsHidden((prev) => {
                    const next = new Set(prev)
                    if (next.has(g)) next.delete(g)
                    else next.add(g)
                    return next
                  })
                }
                color={spillColor}
                onColorChange={(c) => {
                  setSpillColor(c)
                  setPref('spill-color', c)
                }}
                trail={spillTrail}
                onTrailChange={(t) => {
                  setSpillTrail(t)
                  setPref('spill-trail', t)
                }}
                ramp={spillRamp}
                onRampChange={(r) => {
                  setSpillRamp(r)
                  setPref('spill-ramp', r)
                }}
                running={spillRunning}
                error={spillError}
                summary={spillSummary}
                frame={spillFrame}
                frameLabel={fmtClock(timeLabel) || 'this time'}
                onRun={(o) => void runSpill(o)}
                onClose={closeSpill}
              />
            )}
            {summaryOpen && (
              <RunSummaryCard runKey={[projectPath, runStatus?.status, runStatus?.engine]} onClose={() => setSummaryOpen(false)} />
            )}
            {network.data && (
              <NetworkMap
                scenarioChanges={scenarioChanges}
                customTilesUrl={customTilesUrl}
                layerStyle={mapStyle.style}
                meshOpacity={meshOpacity}
                surfaceFlow={surfaceFlow}
                spill={spillDisplay}
                flowShare={flowShareDisplay}
                twodContours={twodContours}
                twodArrows={twodArrows}
                twodWaterLook={waterLook && !showAllPeaks}
                twodWaterStrength={waterStrength}
                twodVelocity={waterVelWanted && velocity.data && displayTwodBinary?.values && velocity.data.vx.length === displayTwodBinary.values.length ? velocity.data : null}
                showLabels={showLabels}
                show3DBuildings={show3DBuildings && !crsUnconfirmed}
                show3DBridges={show3DBridges && !crsUnconfirmed}
                buildingStyle={buildingStyle}
                bridgeStyle={bridgeLook}
                showHillshade={showHillshade && !crsUnconfirmed}
                hillshadeRamp={hillshadeRamp}
                hillshadeFit={hillshadeFit}
                onReliefRange={setReliefRange}
                show3DTerrain={show3DTerrain && !crsUnconfirmed}
                showHaze={showHaze}
                terrainExaggeration={terrainExaggeration}
                measureMode={measureMode}
                onMeasureChange={setMeasure}
                thematic={mapThematic}
                network={network.data}
                basemap={basemap}
                showSubcatchments={showSubcatchments}
                showLinks={showLinks}
                visibleLinkKinds={visibleLinkKinds}
                showJunctions={showJunctions}
                showOutfalls={showOutfalls}
                showStorage={showStorage}
                backgroundLayers={gisLayers.data?.layers ?? []}
                flowAccumOverlay={
                  flowAccum.data?.available
                    ? {
                        available: true,
                        pngUrl: flowAccum.data.png_url ?? '/api/gis/flow/accum.png',
                        geojsonUrl: flowAccum.data.geojson_url ?? null,
                        bounds: flowAccum.data.bounds,
                        revision: flowAccum.dataUpdatedAt,
                      }
                    : null
                }
                showFlowAccum={showFlowAccum}
                selection={selection}
                onSelect={(sel, opts) => {
                  if (sel && opts?.range && sel.object_type === 'node' && !multiSel.some((x) => sameSel(x, sel)) && selectPathTo(sel.id)) {
                    setSelectedBoundaryId(null)
                    setSelectedTriangleIndex(null)
                    return
                  }
                  if (sel && opts?.additive) {
                    const has = multiSel.some((x) => sameSel(x, sel))
                    const base = multiSel.length ? multiSel : selection ? [selection] : []
                    selectItems(has ? base.filter((x) => !sameSel(x, sel)) : [...base, sel])
                  } else {
                    setMultiSel(sel ? [sel] : [])
                    setSelection(sel)
                  }
                  if (sel) {
                    setSelectedBoundaryId(null)
                    setSelectedTriangleIndex(null)
                  }
                }}
                multiSelection={multiSel}
                onBoxSelect={(items, additive) => {
                  if (additive) {
                    const base = multiSel.length ? multiSel : selection ? [selection] : []
                    selectItems([...base, ...items.filter((i) => !base.some((b) => sameSel(b, i)))])
                  } else selectItems(items)
                }}
                lasso={lassoOn}
                onLassoEnd={() => setLassoOn(false)}
                onContextMenu={(info) => setCtxMenu(info)}
                snapshot={mapSnapshot}
                resultsSymbology={resultsSymbology && canShowResults}
                symbologyExtents={cmpMapMode === 'change' && changeSnap ? { ...symbology, depthMax: changeExtents.depthMax, flowMax: changeExtents.flowMax, runoffMax: changeExtents.runoffMax } : symbology}
                changeMode={cmpMapMode === 'change' && Boolean(changeSnap)}
                meshGeoJson={meshGeoJson}
                compactMeshWgs={compactMeshWgs}
                show2dMesh={Boolean(
                  twodInfo.data?.has_mesh &&
                    show2dMesh,
                )}
                show2dDepth={show2dDepthActive}
                twodPalette={twodVariable === 'depth' ? undefined : twodVariableInfo.stops}
                allowTrianglePick={Boolean(
                  twodInfo.data?.has_mesh &&
                    show2dMesh,
                )}
                boundaryGeoJson={show2dBoundaries ? boundaryGeoJson : null}
                show2dBoundaries={show2dBoundaries}
                selectedBoundaryId={selectedBoundaryId}
                onSelectBoundary={(id) => {
                  setSelectedBoundaryId(id)
                  if (id) {
                    setSelection(null)
                    setSelectedTriangleIndex(null)
                    setInspectorCollapsed(false)
                  }
                }}
                selectedTriangleIndex={selectedTriangleIndex}
                onSelectTriangle={(ti) => {
                  setSelectedTriangleIndex(ti)
                  if (ti != null) {
                    setSelection(null)
                    setSelectedBoundaryId(null)
                    setInspectorCollapsed(false)
                    setBottomCollapsed(false)
                  }
                }}
                twodSnapshot={displayTwodSnapshot}
                twodBinarySnapshot={displayTwodBinary}
                meshPreviewGeoJson={
                  meshPreview?.geojson ??
                  channelOutlineGeoJson ??
                  (delin
                    ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...delin.polygon, delin.polygon[0]!]] } }] }
                    : null)
                }
                meshAoiDraft={drawsLine(drawMode) ? (mesh.channelDraft as Position[]) : meshAoiDraft}
                onMeshAoiDraftChange={(pts) => patchMeshSettings(drawsLine(drawMode) ? { channelDraft: pts } : { aoiDraft: pts })}
                onMeshAoiComplete={(ring) => {
                  if (drawsLine(drawMode)) {
                    finishLine(ring)
                    return
                  }
                  patchMeshSettings({
                    aoiPolygon: ring,
                    aoiDraft: [],
                    preview: null,
                  })
                  setDrawMode('select')
                }}
                profileNodeIds={profile.data?.path_node_ids}
                profileLinkIds={profile.data?.path_link_ids}
                profileWindow={profileWindow}
                profilePickMode={pickMode}
                profilePickedIds={
                  pickMode === 'end' && profileStart
                    ? [profileStart, ...profileVia, ...(pickRoute && pickHover ? [pickHover] : [])]
                    : activePath && !pickMode
                      ? [activePath.start, ...activePath.via, activePath.end]
                      : []
                }
                profilePickRoute={pickRoute ?? (activePath && !pickMode ? activePath : null)}
                onProfileHoverNode={setPickHover}
                showFlowAnim={showFlowAnim && cmpMapMode !== 'change' && !(compactMeshWgs && flowWhere === '2d')}
                showNetwork3D={showNetwork3D}
                verticalExaggeration={ve3d}
                lengthUnitScale={['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? '').toUpperCase()) ? 0.3048 : 1}
                onProfileNodePick={(id, opts) => {
                  if (pickMode === 'start') {
                    setProfileStart(id)
                    setProfileEnd('')
                    setProfileVia([])
                    setPickMode('end')
                  } else if (pickMode === 'end') {
                    // Shift-click: route through this node and keep picking.
                    if (opts?.shift && id !== profileStart) setProfileVia((v) => [...v, id])
                    else {
                      setProfileEnd(id)
                      setPickMode(null)
                    }
                  }
                }}
                onNodeDragEnd={(id, x, y) => moveNode.mutate({ id, x, y })}
                geomEdit={mapMode === 'edit' ? geomEdit : null}
                onGeomEditEnd={finishGeomEdit}
                drawMode={drawMode}
                editing={mapMode === 'edit'}
                pendingLinkFromId={pendingLinkFromId}
                polygonDraft={polygonDraft}
                onCreateNode={(kind, x, y) =>
                  createNode.mutate({ node_kind: kind, x, y, elevation: 0, max_depth: 0 })
                }
                onCreateLink={(fromId, toId) => {
                  const length =
                    linkDrawKind === 'conduit' && network.data != null
                      ? gisConduitLength(network.data, fromId, toId)
                      : undefined
                  createLink.mutate({
                    link_kind: linkDrawKind,
                    from_node: fromId,
                    to_node: toId,
                    ...(length != null ? { length: Math.round(length * 1000) / 1000 } : {}),
                  })
                }}
                onLinkFromPicked={setPendingLinkFromId}
                onPolygonDraftChange={setPolygonDraft}
                onCreateSubcatchment={(ringWgs) => {
                  if (!network.data) return
                  const ring = ringWgs.map(([lng, lat]) =>
                    wgs84ToProject(lng, lat, network.data.crs),
                  )
                  const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length
                  const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length
                  const outlet =
                    (selection?.object_type === 'node' ? selection.id : null) ||
                    nearestNodeId(network.data, cx, cy)
                  if (!outlet) {
                    toast({
                      title: 'Need an outlet node',
                      description: 'Create or select a node first',
                      tone: 'danger',
                    })
                    return
                  }
                  createSub.mutate({ outlet, polygon: ring })
                }}
                onRequestDelete={requestDelete}
                projectKey={projectPath}
                visible={visible}
                fitExtentNonce={fitExtentNonce}
                networkUpdatedAt={network.dataUpdatedAt}
                autoFitNonce={autoFitNonce}
                fitWgsBoundsRequest={fitWgsBoundsRequest}
                emptyBounds={layerBounds}
                fitInsetRight={aiBuild ? 348 : 0}
                zoomToSelectionNonce={zoomNonce}
                rightInset={inspectorInset}
              />
            )}
            {mapMode === 'edit' && network.data && (
              <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-3">
                <MapToolbar dock mode={drawMode} onModeChange={changeDrawMode} linkKind={linkDrawKind} onLinkKindChange={setLinkDrawKind} />
              </div>
            )}
            {mapMode === 'edit' && drawMode !== 'select' && (
              <div className="map-overlay pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 px-2.5 py-1 text-xs text-fg-soft">
                {drawHint(
                  drawMode,
                  pendingLinkFromId,
                  drawMode === 'draw-mesh-aoi' ? meshAoiDraft.length : drawsLine(drawMode) ? mesh.channelDraft.length : polygonDraft.length,
                  linkDrawKind,
                  (drawMode === 'draw-road' ? mesh.roadDrawKind === 'edges' : mesh.channelDrawKind === 'banks') ? (mesh.pendingBank ? 'second' : 'first') : null,
                )}
              </div>
            )}
            {windows.map((w, i) => (
              <FloatingWindow
                key={w.key}
                title={w.kind === 'profile' ? `Profile ${profileStart ?? ''} → ${profileEnd ?? ''}` : `${w.target?.id} · ${w.target?.object_type}`}
                initial={{ x: 80 + i * 36, y: 70 + i * 36, w: w.kind === 'profile' ? 760 : 520, h: w.kind === 'profile' ? 420 : 300 }}
                zIndex={topWindow === w.key ? 45 : 40}
                onFocus={() => setTopWindow(w.key)}
                onClose={() => closeWindow(w.key)}
              >
                {w.kind === 'profile' ? (
                  <ProfileViewer
                    embedded
                    profile={profile.data}
                    start={profileStart}
                    end={profileEnd}
                    onStartChange={setProfileStart}
                    onEndChange={setProfileEnd}
                    via={profileVia}
                    onViaChange={setProfileVia}
                    nodeIds={nodeIdList}
                    pickMode={pickMode}
                    onPickMode={setPickMode}
                    loading={profile.isFetching && !profile.data}
                    error={profile.isError ? (profile.error as Error).message : null}
                    timeLabel={periods.data && periods.data.period_count > 0 ? timeLabel : null}
                    onSelect={setSelection}
                    compare={profileCompare}
      scenarioLabel={cmp.current?.label ?? null}
                    onWindowChange={setProfileZoom}
                  />
                ) : w.target ? (
                  <ElementChart kind={w.target.object_type} id={w.target.id} />
                ) : null}
              </FloatingWindow>
            ))}
            {measureMode === 'transect' && !measure?.done && (
              <div className="map-overlay pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 px-3 py-1.5 text-[12px]">
                <span className="text-fg">
                  {measure?.points ? 'Now click the other bank' : `Click one bank of the channel${transectDraw?.link ? ` at ${transectDraw.link}` : ''}, then the other`}
                </span>
                <span className="hidden text-[11px] text-muted md:inline">The ground comes from the DEM · Esc to clear</span>
                <button type="button" onClick={() => (setMeasureMode(null), setTransectDraw(null))} className="rounded px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
                  Cancel
                </button>
              </div>
            )}
            {measureMode === 'transect' && measure?.done && measure.coords.length >= 2 && (
              <DemTransectCard
                key={measure.coords.map((c) => c.join(',')).join(';')}
                coords={measure.coords}
                crs={projectCrs}
                us={usUnits}
                conduits={conduitLines}
                link={transectDraw?.link}
                replace={transectDraw?.replace}
                onClose={() => (setMeasureMode(null), setTransectDraw(null))}
                onRedraw={() => {
                  setMeasureMode(null)
                  requestAnimationFrame(() => (setMeasure(null), setMeasureMode('transect')))
                }}
                onSaved={(msg) => {
                  refreshAfterEdit(queryClient)
                  toast({ title: msg, description: 'Ctrl+Z undoes it.', tone: 'success' })
                }}
                onOpen={(name) => {
                  setMeasureMode(null)
                  setTransectDraw(null)
                  navigate(`/transects?item=${encodeURIComponent(name)}`)
                }}
              />
            )}
            {measureMode === 'section' && !measure?.done && (
              <div className="map-overlay pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 px-2 py-1.5 text-[12px]">
                <div className="flex rounded-md bg-fg/[0.06] p-0.5" role="tablist" aria-label="Measure">
                  {(['distance', 'area', 'section'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="tab"
                      aria-selected={measureMode === m}
                      // Keep focus off the tab, so Enter finishes the line rather than pressing the tab again.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMeasure(null)
                        setMeasureMode(m)
                      }}
                      className={cn('rounded px-2 py-0.5 capitalize', measureMode === m ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-muted hover:text-fg')}
                    >
                      {m === 'section' ? 'Cross-section' : m}
                    </button>
                  ))}
                </div>
                <span className="text-fg">{measure?.points ? 'Keep clicking, double-click to finish' : 'Click along the line for the cross-section'}</span>
                <span className="hidden text-[11px] text-muted md:inline">Double-click or Enter finishes · Backspace removes a point · Esc clears</span>
                <button type="button" onClick={() => setMeasureMode(null)} className="rounded px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
                  Cancel
                </button>
              </div>
            )}
            {measureMode === 'section' && measure?.done && measure.coords.length >= 2 && (
              <CrossSectionCard
                coords={measure.coords}
                hasMesh={Boolean(twodInfo.data?.has_mesh)}
                us={usUnits}
                frame={hasTwoDResults && twodFrameCount > 0 ? Math.min(period, twodFrameCount - 1) : null}
                frameLabel={fmtClock(timeLabel) || 'this time'}
                onClose={() => setMeasureMode(null)}
                onRedraw={() => {
                  setMeasureMode(null)
                  requestAnimationFrame(() => (setMeasure(null), setMeasureMode('section')))
                }}
              />
            )}
            {lassoOn && (
              <div className="map-overlay pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 px-3 py-1.5 text-[12px]">
                <span className="text-fg">Drag a loop around what to select</span>
                <span className="hidden text-[11px] text-muted md:inline">Ctrl adds to the selection · Shift+Alt-drag works any time</span>
                <button type="button" onClick={() => setLassoOn(false)} className="rounded px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
                  Cancel
                </button>
              </div>
            )}
            {measureMode === 'region' && !measure?.done && (
              <div className="map-overlay pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 px-3 py-1.5 text-[12px]">
                <span className="text-fg">{measure?.points ? 'Keep clicking around the area, double-click to finish' : 'Click around an area of the 2D surface'}</span>
                <span className="hidden text-[11px] text-muted md:inline">Enter finishes · Esc clears</span>
                <button type="button" onClick={() => setMeasureMode(null)} className="rounded px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg">
                  Cancel
                </button>
              </div>
            )}
            {measureMode === 'region' && measure?.done && measure.coords.length >= 3 && (
              <RegionWaterCard
                coords={measure.coords}
                frame={twodFrameCount > 0 ? Math.min(period, twodFrameCount - 1) : null}
                onPickFrame={(f) => setPeriod(f)}
                onClose={() => setMeasureMode(null)}
                onRedraw={() => {
                  setMeasureMode(null)
                  requestAnimationFrame(() => (setMeasure(null), setMeasureMode('region')))
                }}
              />
            )}
            {measureMode && measureMode !== 'transect' && measureMode !== 'section' && measureMode !== 'region' && (
              <div className="map-overlay pointer-events-auto absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 px-2 py-1.5 text-[12px]">
                <div className="flex rounded-md bg-fg/[0.06] p-0.5" role="tablist" aria-label="Measure">
                  {(['distance', 'area', 'section'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="tab"
                      aria-selected={measureMode === m}
                      // Keep focus off the tab, so Enter finishes the line rather than pressing the tab again.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setMeasure(null)
                        setMeasureMode(m)
                      }}
                      className={cn('rounded px-2 py-0.5 capitalize', measureMode === m ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-muted hover:text-fg')}
                    >
                      {m === 'section' ? 'Cross-section' : m}
                    </button>
                  ))}
                </div>
                <span className="min-w-[9rem] tabular-nums text-fg">
                  {!measure || measure.points === 0
                    ? 'Click on the map to start'
                    : measureMode === 'area'
                      ? measure.points < 3 && !measure.done
                        ? `${formatLength(measure.distance_m, usUnits)} · add points`
                        : `${formatArea(measure.area_m2, usUnits)} · perimeter ${formatLength(measure.distance_m, usUnits)}`
                      : formatLength(measure.distance_m, usUnits)}
                </span>
                <span className="hidden text-[11px] text-muted md:inline">Double-click or Enter finishes · Esc clears</span>
                <button type="button" onClick={() => setMeasureMode(null)} className="rounded px-1.5 text-muted hover:bg-fg/[0.06] hover:text-fg" aria-label="Stop measuring">
                  Done
                </button>
              </div>
            )}
            {network.data && (
              <FindObject
                network={network.data}
                onFind={(t) => {
                  setSelection(t)
                  setZoomNonce((n) => n + 1)
                }}
              />
            )}
            {thematic ? (
              <div className="map-overlay absolute bottom-3 right-inset-3 z-10 w-52 p-3 text-xs">
                <div className="mb-2 flex items-center gap-2 font-medium text-fg-soft">
                  <span className="min-w-0 flex-1 truncate" title={thematic.title}>{thematic.title}</span>
                  <button type="button" className="text-[11px] font-normal text-accent-soft hover:underline" onClick={() => setThematic(null)}>
                    Reset
                  </button>
                </div>
                <ul className="m-0 list-none space-y-1 p-0">
                  {thematic.legend.map((l) => (
                    <li key={l.label} className="flex items-center gap-2 tabular-nums text-fg-soft">
                      <span className="h-2.5 w-4 rounded-sm" style={{ background: l.color }} />
                      {l.label}
                    </li>
                  ))}
                </ul>
              </div>
            ) : cmpMapMode === 'change' && changeSnap && resultsSymbology && canShowResults ? (
              <ChangeLegend
                currentLabel={cmp.current?.label ?? 'This run'}
                otherLabel={cmp.target?.label ?? ''}
                peaks={showAllPeaks}
                depthMax={changeExtents.depthMax}
                flowMax={changeExtents.flowMax}
                units={{
                  len: ['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase()) ? 'ft' : 'm',
                  flow: String(project.data?.flow_units ?? 'CFS').toLowerCase().replace('cms', 'm³/s').replace('lps', 'L/s').replace('mld', 'ML/d'),
                }}
              />
            ) : (
            <MapLegend
              when={showAllPeaks ? 'Highest of the run' : formatSimTime(timeLabel) ? `At ${formatSimTime(timeLabel)}` : undefined}
              ground={
                showHillshade && !crsUnconfirmed && hillshadeRamp !== 'grey' && reliefRange
                  ? { gradient: rampCssGradient(hillshadeRamp), range: reliefRange, feet: usUnits, fit: hillshadeFit }
                  : undefined
              }
              units={{
                len: ['CFS', 'GPM', 'MGD'].includes(String(project.data?.flow_units ?? 'CFS').toUpperCase()) ? 'ft' : 'm',
                flow: String(project.data?.flow_units ?? 'CFS').toLowerCase().replace('cms', 'm³/s').replace('lps', 'L/s').replace('mld', 'ML/d'),
              }}
              counts={network.data?.counts}
              hideElementTypes={!phone && layersDocked && !checksOpen}
              depthMax={symbology.depthMax}
              flowMax={symbology.flowMax}
              runoffMax={symbology.runoffMax}
              hasSnapshot={canShowResults && Boolean(displaySnapshot)}
              resultsSymbology={resultsSymbology && canShowResults}
              twodDepthMax={symbology.twodDepthMax}
              show2dDepth={show2dDepthActive}
              twodLegend={
                twodVariable === 'depth'
                  ? undefined
                  : twodVariableInfo.logDecades
                    ? {
                        label: `${twodVariableInfo.label}, log scale`,
                        unit: twodVariableUnit,
                        gradient: surfaceCssGradient(twodVariable),
                        zeroLabel: formatPowerOfTen(symbology.twodDepthMax * 10 ** -twodVariableInfo.logDecades),
                      }
                    : { label: twodVariableInfo.label, unit: twodVariableUnit, gradient: surfaceCssGradient(twodVariable), zeroLabel: twodVariableInfo.zeroLabel, classes: twodVariableInfo.classes }
              }
              autoDepthMax={autoSymbology.depthMax}
              autoFlowMax={autoSymbology.flowMax}
              autoRunoffMax={autoSymbology.runoffMax}
              autoTwodDepthMax={autoSymbology.twodDepthMax}
              overrides={legendOverrides}
              onOverrideChange={(key, value) => {
                setLegendOverrides((prev) => {
                  const next = { ...prev }
                  if (value == null) delete next[key]
                  else next[key] = value
                  return next
                })
              }}
            />
            )}

          </div>
          </div>

          <div
            className={cn(
              'relative z-20 shrink-0',
              dockHidden && 'h-0',
            )}
            style={paneOpen ? { marginBottom: paneSize } : undefined}
          >
            <div
              className={cn(
                'relative min-h-0 border-t border-border bg-elevated',
                dockHidden
                  ? 'h-0 max-h-0 overflow-hidden border-0 p-0'
                  : 'overflow-y-auto overflow-x-hidden py-2.5 pl-4 pr-9 scrollbar-none',
              )}
              style={
                dockHidden
                  ? undefined
                  : dockNeedsRoom
                    ? { height: bottomHeight }
                    : { maxHeight: bottomHeight }
              }
            >
              {!dockHidden && (
                <>
                  {periods.isError && (
                    <p className="mb-2 text-xs text-danger">
                      Could not load results: {(periods.error as Error).message}
                    </p>
                  )}
                  {project.data?.has_out && periods.isLoading && (
                    <p className="mb-2 text-xs text-muted">Loading existing results…</p>
                  )}
                  {mapMode !== 'results' && !liveActive ? null : liveActive && !hasResultPeriods ? (
                    <div className="rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-muted">
                      Live rendering active — file time scrubbing unlocks when the run finishes.
                      {liveSnapshot.data?.available
                        ? ` Showing solver state at ${liveSnapshot.data.time ?? '…'}.`
                        : ' Waiting for first live frame…'}
                    </div>
                  ) : (
                    <TimeSlider
                      period={period}
                      periodCount={scrubberPeriodCount}
                      timeLabel={timeLabel}
                      startTime={periods.data?.times?.[0] ?? null}
                      secondTime={periods.data?.times?.[1] ?? null}
                      onChange={setPeriod}
                      disabled={liveActive}
                      hasExistingOut={Boolean(
                        project.data?.has_out,
                      )}
                      peakPeriod={peak.period}
                      peakTime={peak.time}
                      peakKind={peak.kind}
                      peakDepthMax={
                        periods.data?.peak_depth_max ??
                        autoSymbology.twodDepthMax ??
                        null
                      }
                      showAllPeaks={showAllPeaks}
                      onShowAllPeaksChange={setShowAllPeaks}
                      playing={playing}
                      onPlayingChange={setPlaying}
                      recording={recording}
                      onRecord={() => (recording ? void stopRecording() : startRecording())}
                      spill={spillButton}
                      playIntervalMs={450}
                    />
                  )}
                </>
              )}
            </div>
          </div>
          </div>
          {view !== 'map' && (
            <section
              className={cn(
                'absolute z-40 flex min-h-0 flex-col overflow-hidden bg-surface',
                !paneOpen && 'inset-0',
                paneOpen && 'inset-x-0 bottom-0 border-t border-border',
              )}
              style={paneOpen ? { height: paneSize } : undefined}
              aria-label={WORKSPACE_LABEL[view]}
            >
              {paneOpen && (
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  aria-label="Resize"
                  onPointerDown={startPaneResize}
                  className={cn(
                    'absolute z-10 bg-transparent transition-colors hover:bg-accent/40',
                    'inset-x-0 top-0 h-1.5 cursor-row-resize',
                  )}
                />
              )}
              {!phone ? (
                // Graphs has its own title and tools; the Map tab goes back to the map.
                view === 'charts' ? null : dockHeader
              ) : (
                <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border bg-elevated pl-1 pr-2">{viewSwitcher}</div>
              )}
              {/* In split view the time bar under the map drives the pane too. */}
              <div className={cn('min-h-0 flex-1 px-4 py-3', view === 'profile' && !profilePopped ? 'flex flex-col overflow-hidden' : 'overflow-y-auto')}>
                {view === 'profile' && (profilePopped ? (
                  <p className="text-sm text-muted">The profile is open in its own window.</p>
                ) : profileView)}
                {view === 'charts' && <div className="h-full">{chartsView}</div>}
              </div>
              {/* The profile's own play, peak and record controls, under it like a player. */}
              {view === 'profile' && !profilePopped && project.data?.has_out && hasResultPeriods && (
                <div className="shrink-0 border-t border-border bg-elevated px-4 py-2">{workspaceSlider}</div>
              )}
            </section>
          )}
        </main>

        {gisOpen && projectPath ? (
          <aside
            aria-label="GIS"
            className={cn(
              'relative flex w-[360px] shrink-0 flex-col overflow-hidden border-l border-border bg-elevated/30 p-3',
              phone && 'fixed inset-x-0 bottom-0 z-40 max-h-[62vh] w-auto rounded-t-2xl border-l-0 border-t bg-elevated shadow-[0_-8px_30px_rgba(0,0,0,0.25)]',
            )}
          >
            <GisPanel
              onClose={() => setPref('gis-panel', '0')}
              onSelectSubcatchment={(id) => {
                selectItems([{ object_type: 'subcatchment', id }])
                setZoomNonce((n) => n + 1)
              }}
            />
          </aside>
        ) : null}

        {!inspectorFloats && renderInspector(false)}
      </div>

      {visible && quickGraph && (
        <QuickGraphCard
          key={quickGraph.keys.join('|')}
          x={quickGraph.x}
          y={quickGraph.y}
          keys={quickGraph.keys}
          flowUnits={String(project.data?.flow_units ?? 'CFS')}
          runStamp={`${runStatus?.status ?? ''}-${runStatus?.out_path ?? ''}`}
          onOpenInGraphs={() => {
            showInGraphs(quickGraph.keys)
            setQuickGraph(null)
          }}
          onClose={() => setQuickGraph(null)}
        />
      )}
      {visible && quickProfile && (
        <QuickProfileCard
          key={`${quickProfile.start}|${quickProfile.via.join(',')}|${quickProfile.end}`}
          x={quickProfile.x}
          y={quickProfile.y}
          start={quickProfile.start}
          end={quickProfile.end}
          via={quickProfile.via}
          period={periods.data && periods.data.period_count > 0 ? queryPeriod : undefined}
          timeLabel={periods.data && periods.data.period_count > 0 ? timeLabel : null}
          onOpenInProfile={() => {
            showProfileBetween(quickProfile.start, quickProfile.end)
            setProfileVia(quickProfile.via)
            setQuickProfile(null)
          }}
          onClose={() => setQuickProfile(null)}
        />
      )}
      {ctxMenu && <MapContextMenu x={ctxMenu.point.x} y={ctxMenu.point.y} items={contextItems()} onClose={() => setCtxMenu(null)} />}
      <AlertDialog
        open={Boolean(bulkDeleteItems)}
        onOpenChange={(o) => !o && setBulkDeleteItems(null)}
        title={`Delete ${bulkDeleteItems?.length ?? 0} objects?`}
        description="Links connected to deleted nodes are removed too, along with every reference to them in the model. You can undo this with Ctrl+Z."
        confirmLabel="Delete"
        danger
        confirming={bulkDelete.isPending}
        onConfirm={() => bulkDeleteItems && bulkDelete.mutate(bulkDeleteItems)}
      />
      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setDeleteTarget(null)
            setCascadeLinks([])
            setForceCascade(false)
          }
        }}
        title={forceCascade ? 'Delete node and connected links?' : 'Delete object?'}
        description={
          deleteTarget ? (
            forceCascade ? (
              <>
                <span className="block">
                  {deleteTarget.id} is connected to {cascadeLinks.length} link(s):{' '}
                  {cascadeLinks.slice(0, 8).join(', ')}
                  {cascadeLinks.length > 8 ? '…' : ''}.
                </span>
                <span className="mt-2 block">This will remove the node and those links from the INP.</span>
              </>
            ) : (
              `Permanently remove ${deleteTarget.object_type} “${deleteTarget.id}” from the INP.`
            )
          ) : (
            ''
          )
        }
        confirmLabel={forceCascade ? 'Delete all' : 'Delete'}
        confirming={deleteObject.isPending}
        onConfirm={() => {
          if (!deleteTarget) return
          const sel = deleteTarget
          const cascade = forceCascade
          void (async () => {
            let cached = queryClient.getQueryData<ModelObjectResponse>([
              'object',
              sel.object_type,
              sel.id,
            ])
            if (!cached) {
              try {
                cached = await api.getObject(sel.object_type, sel.id)
              } catch {
                cached = undefined
              }
            }
            const undoSnapshot = cached ? snapshotForRecreate(cached) : null
            deleteObject.mutate({ sel, cascade, undoSnapshot })
          })()
        }}
      />
    </div>
  )
}

function TabTool({ active, icon, label, title, onClick, disabled, compact }: { active: boolean; icon: ReactNode; label: string; title?: string; onClick: () => void; disabled?: boolean; compact?: boolean }) {
  const squeezed = useContext(ToolbarFit) >= 1
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      disabled={disabled}
      title={title ?? label}
      onClick={onClick}
      className={cn(
        'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors disabled:opacity-40',
        active ? 'bg-accent/15 font-medium text-accent-soft' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg',
      )}
    >
      {icon}
      {!squeezed && <span className={compact ? 'hidden 2xl:inline' : 'hidden lg:inline'}>{label}</span>}
    </button>
  )
}

function formatLength(m: number, us: boolean): string {
  if (us) {
    const ft = m / 0.3048
    return ft >= 5280 ? `${(ft / 5280).toFixed(2)} mi` : `${ft.toFixed(ft < 100 ? 1 : 0)} ft`
  }
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(m < 100 ? 1 : 0)} m`
}

function formatArea(m2: number, us: boolean): string {
  if (us) {
    const ft2 = m2 / 0.09290304
    return ft2 >= 43560 ? `${(ft2 / 43560).toFixed(2)} ac` : `${Math.round(ft2).toLocaleString('en-US')} ft²`
  }
  return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2).toLocaleString('en-US')} m²`
}
