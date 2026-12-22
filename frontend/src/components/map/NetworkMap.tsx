import { useEffect, useMemo, useRef, useState } from 'react'
import { PIPE_FLOW_LAYER_ID, PipeFlowLayer } from './layers/PipeFlowLayer'
import { SURFACE_FLOW_LAYER_ID, SurfaceFlowLayer, type SurfaceField } from './layers/SurfaceFlowLayer'
import { MapLabels } from './MapLabels'
import { MeasureTool, type MeasureMode, type MeasureResult } from './MeasureTool'
import { GeometryEditor, type GeomEditCommit, type GeomEditSession } from './GeometryEditor'
import { styleColor, styleOpacity, styleSize, type MapStyle } from '../../lib/mapStyle'
import { buildNodeIconImageData } from '../../lib/nodeIcons'
import { useQuery } from '@tanstack/react-query'
import { getCurrentMap, setCurrentMap } from '../../lib/mapRegistry'
import { attachMotionResolution } from './layers/motionResolution'
import { elementLabel, labelKindOf } from '../../lib/labelText'
import { useLabelChoices } from '../../lib/labelPrefs'
import { api } from '../../api/client'
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { SPILL_AGE_RAMP } from '../../lib/spill'

const ageColor = (stops: readonly string[]) =>
  ['interpolate', ['linear'], ['get', 'age'], ...stops.flatMap((c, i) => [i / (stops.length - 1), c])] as maplibregl.ExpressionSpecification
import { FLOW_SHARE_RAMP, FLOW_TIME_RAMP } from './FlowSharePanel'
import { flowShareFeatures, type FlowShareLink } from '../../lib/flowShare'
import { GLYPHS_URL } from '../../lib/gisSources'

import { pointInRing } from '../../lib/pointInRing'
import type { Feature, FeatureCollection, Position } from 'geojson'
import type {
  ModelNetwork,
  OutSnapshotResponse,
  GisLayer,
  TwoDSnapshotResponse,
  TwoDBinarySnapshot,
} from '../../api/client'
import type { CompactMeshWgs } from '../../lib/meshGeoJson'
import { findTriangleAt, triangleRingWgs } from '../../lib/pickTriangle'
import {
  MESH2D_CUSTOM_LAYER_ID,
  Mesh2DCustomLayer,
} from './layers/Mesh2DCustomLayer'
import {
  NETWORK3D_CUSTOM_LAYER_ID,
  Network3DCustomLayer,
} from './layers/Network3DCustomLayer'
import { pinMeshLayersAboveSubs, pinNetwork3DLayer } from './layers/NetworkLayer'
import { DEFAULT_TERRAIN_EXAGGERATION, groundAt, groundGrid, hasTerrain, onGroundChange, syncHillshade, syncTerrain } from './layers/terrain'
import {
  boundsToViewState,
  boundsToWgs84,
  geoJsonWgsBounds,
  projectToWgs84,
  reprojectGeoJson,
  wgs84ToProject,
} from '../../lib/projection'
import { clearCamera, getLastShownCamera, getSavedCamera, getStartView, saveCamera, setStartView, takeSharedView } from '../../lib/mapViewStore'
import { modelOpenFlyPending, subscribeModelOpened, takeModelOpenFly } from '../../lib/modelOpen'
import { ensureNodeIcons, NODE_ICON_IDS, NODE_ICON_SHAPE_RADIUS, NODE_ICON_STROKE_PX } from '../../lib/nodeIcons'
import {
  defaultVisibleLinkKinds,
  enabledLinkKinds,
  type LinkKind,
} from '../../lib/linkKinds'
import { BC_TYPE_COLORS } from '../../lib/boundaryColors'
import {
  junctionDepthColorExpr,
  junctionDepthSizeExpr,
  NODE_DEPTH_COLORS,
  linkFlowColorExpr,
  linkFlowWidthExpr,
  meshDepthColorExpr,
  runoffColorExpr,
  setChangeSymbology,
  isChangeSymbology,
} from '../../lib/resultsSymbology'

/** Subcatchments as pale land with white edges, so the network and the water lead. */
const SUB_FILL = '#d6e0d2'
const SUB_OUTLINE = '#ffffff'
import { drawsLine, type DrawMode } from './MapToolbar'
import { BLANK_DARK, BLANK_LIGHT, CANVAS_MAXZOOM, CARTO_ATTRIBUTION, CARTO_TILES, effectiveBasemap, emptyStyle, ESRI_IMAGERY, ESRI_LABELS, ESRI_ROADS, isLightBasemap, TOPO_PAPER, type BasemapMode, type MapBackground } from './MapCanvas'
import { syncTopo, TOPO_HILLSHADE_PAINT } from './layers/topo'
import type { ReliefFit, ReliefRampId } from './layers/colorRelief'
import { followTilt, syncHaze } from './layers/haze'
import { applyBuildingStyle, buildingMinZoom, buildingPaint, DEFAULT_BUILDING_STYLE, type BuildingStyle } from './layers/buildings'
import {
  BRIDGE_FILTER,
  BRIDGES_LAYER,
  bridgeMinZoom,
  BRIDGES_PROBE_LAYER,
  BRIDGES_SOURCE,
  bridgeLinesFromFeatures,
  bridgePaint,
  buildBridges,
  groundPoints,
  linesKey,
  withDrawnGround,
  type BridgeProps,
  type DeckAnchor,
} from './layers/bridges'
import { groundSampler } from './layers/demSampler'
import { useResolvedTheme } from '../../lib/theme'
import { getPref, usePref } from '../../lib/prefs'
import { groundMetres, readoutText, triangleUnder } from './cursorReadout'
import {
  pinDemLayersBelowOverlays,
  gisVectorLayerIds,
  syncGisBackgroundLayers,
} from './layers/GisBackgroundLayer'
import {
  syncFlowAccumLayer,
  type FlowAccumOverlay,
} from './layers/FlowAccumLayer'

export type { BasemapMode }
export type Selection = {
  object_type: 'node' | 'link' | 'subcatchment'
  id: string
} | null

export type NodeKind = 'junction' | 'outfall' | 'storage'

interface NetworkMapProps {
  /** XYZ / WMS tile URL template for the `custom` basemap ({z}/{x}/{y} or {bbox-epsg-3857}). */
  customTilesUrl?: string
  /** Colour elements by a chosen property or check result (overrides the default colours). */
  /** One colouring, or several (one per element type: nodes, links, subcatchments). */
  thematic?: ThematicStyle | ThematicStyle[] | null
  network: ModelNetwork
  basemap: BasemapMode
  showSubcatchments: boolean
  showLinks: boolean
  showJunctions?: boolean
  showOutfalls?: boolean
  showStorage?: boolean
  /** Per link-kind visibility (conduit, pump, …). */
  visibleLinkKinds?: Record<LinkKind, boolean>
  /** Background DEM / shapefile overlays (under network). */
  backgroundLayers?: GisLayer[]
  /** DEM flow-accumulation PNG overlay (above DEM, below network). */
  flowAccumOverlay?: FlowAccumOverlay | null
  showFlowAccum?: boolean
  selection: Selection
  /** Bump to pan/zoom the camera onto the current selection. */
  zoomToSelectionNonce?: number
  /** additive: Shift/Ctrl/Cmd held, so add to (or remove from) the selection. */
  /** `range`: a plain Shift-click (no drag), which picks a path from a selected node. */
  onSelect: (sel: Selection, opts?: { additive?: boolean; range?: boolean }) => void
  /** Everything selected (highlighted together); defaults to `selection`. */
  multiSelection?: NonNullable<Selection>[]
  /** Shift-drag box selection, and lasso selection (Shift+Alt-drag, or a drag while `lasso`). */
  onBoxSelect?: (items: NonNullable<Selection>[], additive: boolean) => void
  /** The next drag draws a lasso instead of panning. */
  lasso?: boolean
  /** A lasso finished or was abandoned. */
  onLassoEnd?: () => void
  /** Right-click (without dragging): what's under the pointer and where. */
  onContextMenu?: (info: { target: Selection; lngLat: [number, number]; xy: [number, number]; point: { x: number; y: number } }) => void
  snapshot?: OutSnapshotResponse | null
  /** When true, color by results (depth/flow/runoff). When false, color by object type. */
  resultsSymbology?: boolean
  /** Optional fixed color-scale maxima (simulation-wide). Falls back to snapshot period max. */
  symbologyExtents?: {
    depthMax?: number
    flowMax?: number
    runoffMax?: number
    twodDepthMax?: number
  } | null
  /** 2D triangle mesh GeoJSON already in WGS84 (unique verts reprojected once). */
  meshGeoJson?: FeatureCollection | null
  /**
   * Compact WGS84 mesh for large meshes (≥ MESH_LARGE_THRESHOLD), or any mesh while the water look is on.
   * When set with enough triangles, depth uses Mesh2DCustomLayer (not GeoJSON fill).
   */
  compactMeshWgs?: CompactMeshWgs | null
  show2dMesh?: boolean
  show2dDepth?: boolean
  /** Colour stops of the surface variable shown (surfaceVariables.ts); flood depth when absent. */
  twodPalette?: readonly { t: number; c: string }[]
  /** Open mesh edges with BC types (project CRS reprojected by parent). */
  boundaryGeoJson?: FeatureCollection | null
  show2dBoundaries?: boolean
  selectedBoundaryId?: string | null
  onSelectBoundary?: (id: string | null) => void
  /** Selected 2D mesh triangle index (null = none). */
  selectedTriangleIndex?: number | null
  onSelectTriangle?: (index: number | null) => void
  /** When false, triangle picking is disabled. */
  allowTrianglePick?: boolean
  twodSnapshot?: TwoDSnapshotResponse | null
  /** Binary depth buffer for large-mesh custom layer. */
  twodBinarySnapshot?: TwoDBinarySnapshot | null
  /** Preview mesh from generate API (project CRS). */
  meshPreviewGeoJson?: FeatureCollection | null
  /** AOI polygon vertices in WGS84 while drawing. */
  meshAoiDraft?: Position[]
  onMeshAoiDraftChange?: (ring: Position[]) => void
  /** Fired when polygon AOI is finished (project CRS ring, open). */
  onMeshAoiComplete?: (ring: number[][]) => void
  profileNodeIds?: string[]
  profileLinkIds?: string[]
  /** The stretch the profile is zoomed to: trimmed pipe lines and the manholes in it. */
  profileWindow?: { geojson: GeoJSON.FeatureCollection; nodeIds: string[] } | null
  profilePickMode?: 'start' | 'end' | null
  /** Nodes already picked for a profile (start, then via points) while picking the end. */
  profilePickedIds?: string[]
  /** While picking the end: the route so far (to the node under the pointer). */
  profilePickRoute?: { nodes: string[]; links: string[] } | null
  /** While picking a profile: the node under the pointer (null when none). */
  onProfileHoverNode?: (nodeId: string | null) => void
  /** Marching-dash flow animation overlay on pipes. */
  showFlowAnim?: boolean
  /** Snapshot values are a change between two runs: colour them on a two-sided scale. */
  changeMode?: boolean
  /** Per-element-type size, opacity and colour (Layers button). */
  layerStyle?: MapStyle
  /** Element ID labels once zoomed in. */
  showLabels?: boolean
  /** 2D surface opacity multiplier (Layers panel). */
  meshOpacity?: number
  /** 2D velocity + depth for the current period: animates surface flow. */
  surfaceFlow?: SurfaceField | null
  /** A spill tracked on the 2D mesh: its particles now, the paths they took, and where it started. */
  spill?: {
    particles: GeoJSON.FeatureCollection
    /** Bands of trail, each with `age` (0..1, time since release). */
    paths: GeoJSON.FeatureCollection
    release: [number, number][]
    color?: 'where' | 'age'
    /** Gradient for time since release (paths, and particles coloured by age). */
    ramp?: readonly string[]
    /** How see-through each trail is (overlaps add up). */
    pathOpacity?: number
  } | null
  /** Flow share and travel time: links drawn by their share of the flow, coloured by time or share, and the node it's for. */
  flowShare?: { links: Map<string, FlowShareLink>; node: string; colour: 'time' | 'share'; maxMinutes: number } | null
  /** 2D depth contours (lines with a `level`) and velocity arrows (points with `speed`, `bearing`). */
  twodContours?: { lines: GeoJSON.FeatureCollection; unit: string } | null
  twodArrows?: { points: GeoJSON.FeatureCollection; max: number } | null
  /** Draw 2D flood depths as water (ripples, foam, caustics) rather than a colour ramp. */
  twodWaterLook?: boolean
  /** Water look strength: 0 is the default see-through water, 1 nearly opaque. */
  twodWaterStrength?: number
  /** Cell velocities for the water look's foam (the period shown). */
  twodVelocity?: { vx: Float32Array; vy: Float32Array } | null
  /** Extruded OpenStreetMap buildings (OpenFreeMap vector tiles). */
  show3DBuildings?: boolean
  /** Look of the 3D buildings (opacity, draw distance, colour, height). */
  buildingStyle?: BuildingStyle
  /** OpenStreetMap bridges raised into 3D decks, so water reads as passing under them. */
  show3DBridges?: boolean
  /** Look of the 3D bridges (already resolved: the buildings' while linked). */
  bridgeStyle?: BuildingStyle
  /** Shaded relief from streamed elevation tiles, under the model (Google-style Terrain). */
  showHillshade?: boolean
  /** Colour ramp for terrain shading: grey (plain shading) or the ground coloured by height. */
  hillshadeRamp?: ReliefRampId
  /** What the terrain colours stretch over: the model's area (fixed, the default) or the view. */
  hillshadeFit?: ReliefFit
  /** The heights (m) the terrain colours run over, for the legend; null when not coloured. */
  onReliefRange?: (range: [number, number] | null) => void
  /** 3D terrain: the ground rises when the map is tilted; the model sits on it. */
  show3DTerrain?: boolean
  /** Distance haze and a tilt-shift blur at the screen's far and near edges, when tilted. */
  showHaze?: boolean
  /** Height multiplier for 3D terrain. */
  terrainExaggeration?: number
  /** Measure tool; map selection and editing pause while it is on. */
  measureMode?: MeasureMode | null
  onMeasureChange?: (r: MeasureResult) => void
  /** 3D pipe + junction water rendering (Three.js custom layer). */
  showNetwork3D?: boolean
  /** Model length unit in meters (0.3048 for US-unit models); 3D uses meters. */
  lengthUnitScale?: number
  /** 3D vertical exaggeration; null/undefined = automatic. */
  verticalExaggeration?: number | null
  onProfileNodePick?: (nodeId: string, opts?: { shift?: boolean }) => void
  onNodeDragEnd?: (nodeId: string, x: number, y: number) => void
  /** Move / reshape / reconnect from the right-click menu (Edit mode). Null when none. */
  geomEdit?: GeomEditSession | null
  /** The edit finished (one change to save) or was cancelled (null). */
  onGeomEditEnd?: (commit: GeomEditCommit | null) => void
  drawMode?: DrawMode
  /** Edit mode: the tools dock sits at the bottom, so the viewer's how-to hint stays out of its way. */
  editing?: boolean
  /** "Changes vs parent": elements added or changed in this scenario, and ghosts of those removed (model coordinates). */
  scenarioChanges?: { added: string[]; modified: string[]; ghosts: FeatureCollection | null } | null
  pendingLinkFromId?: string | null
  polygonDraft?: Position[]
  onCreateNode?: (kind: NodeKind, x: number, y: number) => void
  onCreateLink?: (fromId: string, toId: string) => void
  onLinkFromPicked?: (nodeId: string | null) => void
  onPolygonDraftChange?: (ring: Position[]) => void
  onCreateSubcatchment?: (ring: Position[]) => void
  onRequestDelete?: (sel: NonNullable<Selection>) => void
  /** Stable key for camera persistence (e.g. project path). */
  projectKey?: string
  /** When false, map is hidden — call resize when becoming true. */
  visible?: boolean
  /** Increment to fit network bounds. */
  fitExtentNonce?: number
  /** Pixels on the map's right edge covered by a floating panel (the inspector). */
  rightInset?: number
  /** When the network was last fetched: a model just opened fits once this moves on. */
  networkUpdatedAt?: number
  /** Fit without being asked (project opened, CRS changed): uses the start view if set. */
  autoFitNonce?: number
  /** Zoom map to these WGS84 bounds (west/south/east/north). Bump nonce each request. */
  /** Where to open when the model is still empty: background layers waiting for a check. */
  emptyBounds?: [[number, number], [number, number]] | null
  /** Pixels a panel covers on the right, kept clear when fitting (wide screens only). */
  fitInsetRight?: number
  fitWgsBoundsRequest?: {
    nonce: number
    west: number
    south: number
    east: number
    north: number
  } | null
}

/** North + Plan View controls under the zoom buttons. */
class OrientationControl implements maplibregl.IControl {
  private _container: HTMLDivElement | undefined
  private onFit: () => void
  private onStartView: (anchor: HTMLElement) => void
  constructor(onFit: () => void, onStartView: (anchor: HTMLElement) => void) {
    this.onFit = onFit
    this.onStartView = onStartView
  }

  onAdd(map: MapLibreMap): HTMLElement {
    const container = document.createElement('div')
    container.className = 'maplibregl-ctrl maplibregl-ctrl-group'
    container.setAttribute('data-testid', 'map-orientation-ctrl')

    const north = document.createElement('button')
    north.type = 'button'
    north.className = 'maplibregl-ctrl-icon'
    north.title = 'North (reset bearing)'
    north.setAttribute('aria-label', 'North')
    north.textContent = 'N'
    north.style.cssText =
      'font: 700 12px/20px system-ui,sans-serif; width: 29px; height: 29px; display: flex; align-items: center; justify-content: center;'
    north.addEventListener('click', (e) => {
      e.preventDefault()
      map.easeTo({ bearing: 0, duration: 400 })
    })

    const plan = document.createElement('button')
    plan.type = 'button'
    plan.className = 'maplibregl-ctrl-icon'
    plan.title = 'Plan view (top-down)'
    plan.setAttribute('aria-label', 'Plan view')
    plan.textContent = '2D'
    plan.style.cssText =
      'font: 700 10px/20px system-ui,sans-serif; width: 29px; height: 29px; display: flex; align-items: center; justify-content: center;'
    plan.addEventListener('click', (e) => {
      e.preventDefault()
      map.easeTo({ pitch: 0, bearing: 0, duration: 400 })
    })

    const fit = document.createElement('button')
    fit.type = 'button'
    fit.className = 'maplibregl-ctrl-icon'
    fit.title = 'Zoom to model extent (Home)'
    fit.setAttribute('aria-label', 'Zoom to model extent')
    fit.setAttribute('data-testid', 'map-fit-extent')
    fit.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/></svg>'
    fit.style.cssText = 'width: 29px; height: 29px; display: flex; align-items: center; justify-content: center;'
    fit.addEventListener('click', (e) => {
      e.preventDefault()
      this.onFit()
    })

    const start = document.createElement('button')
    start.type = 'button'
    start.className = 'maplibregl-ctrl-icon'
    start.title = 'Where this model opens'
    start.setAttribute('aria-label', 'Where this model opens')
    start.setAttribute('aria-haspopup', 'menu')
    start.setAttribute('data-testid', 'map-start-view')
    // Lucide "bookmark".
    start.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/></svg>'
    start.style.cssText = 'width: 29px; height: 29px; display: flex; align-items: center; justify-content: center;'
    start.addEventListener('click', (e) => {
      e.preventDefault()
      this.onStartView(start)
    })

    container.appendChild(north)
    container.appendChild(plan)
    container.appendChild(fit)
    container.appendChild(start)
    this._container = container
    return container
  }

  onRemove(): void {
    this._container?.remove()
    this._container = undefined
  }
}

/**
 * True once the style itself is parsed and can take addSource/addLayer.
 * Unlike `isStyleLoaded()`, it does not wait for basemap tiles: on a fast
 * screen with many tiles that wait held the network back for many seconds.
 */
function styleReady(map: MapLibreMap): boolean {
  return Boolean((map as unknown as { style?: { _loaded?: boolean } }).style?._loaded)
}

/**
 * Run `cb` once the style can accept layer/source mutations.
 *
 * `isStyleLoaded()` goes false whenever a source is still loading, so an effect
 * that re-runs mid-load must not wait on `'load'` alone — that event fires once
 * and never again, which strands the callback forever. Listen on the repeating
 * events too and re-check each time.
 */
/**
 * Keep the 3D buildings above the basemap and the flat layers, just under the
 * drawing and measuring layers. Layers added later (a basemap switch, the network
 * layers on first load) would otherwise be drawn over them, and an opaque basemap
 * such as satellite or streets hid them completely.
 */
function placeBuildings(map: MapLibreMap) {
  // Bridges too: decks above the water and flow lines, under the drawing layers.
  for (const id of ['buildings-3d', BRIDGES_LAYER]) {
    if (!map.getLayer(id)) continue
    const before = ['measure-fill', 'draw-temp-fill'].find((l) => map.getLayer(l))
    const ids = map.getLayersOrder()
    const at = ids.indexOf(id)
    const want = before ? ids.indexOf(before) - 1 : ids.length - 1
    if (at !== want) map.moveLayer(id, before)
  }
}

function whenMapStyleReady(map: MapLibreMap, cb: () => void): () => void {
  if (styleReady(map)) {
    cb()
    return () => {}
  }
  let done = false
  const detach = () => {
    map.off('load', attempt)
    map.off('styledata', attempt)
    map.off('idle', attempt)
  }
  function attempt() {
    if (done || !styleReady(map)) return
    done = true
    detach()
    cb()
  }
  map.on('load', attempt)
  map.on('styledata', attempt)
  map.on('idle', attempt)
  return () => {
    done = true
    detach()
  }
}

/**
 * Apply depths and return a FeatureCollection MapLibre will treat as new data.
 *
 * Critical: MapLibre's GeoJSON worker can keep stale fill tiles when Feature `id`
 * + geometry stay the same across setData (layer stays visible). Off→on depth
 * toggle works because visibility none→visible forces a full re-read. We stamp
 * each Feature `id` with the period so tiles cannot be reused, and callers should
 * briefly hide→show the fill layer around setData (same as the working toggle).
 */
function meshDataForMap(
  mesh: FeatureCollection,
  values: number[] | null | undefined,
  period: number | null = null,
): FeatureCollection {
  applyMeshDepthsInPlace(mesh, values, period)
  const periodTag = period ?? -1
  return {
    type: 'FeatureCollection',
    features: mesh.features.map((f) => {
      const idx = Number(f.properties?.triangle_index ?? f.id ?? 0)
      // Period-stamped id forces geojson-vt to treat triangles as new features.
      const id =
        periodTag >= 0 && Number.isFinite(idx)
          ? periodTag * 1_000_000 + idx
          : idx
      return {
        type: 'Feature' as const,
        id,
        geometry: f.geometry,
        properties: f.properties,
      }
    }),
  }
}

/**
 * Update depth on triangle features. Assigns a **new properties object** per
 * feature so MapLibre's GeoJSON worker cannot keep stale painted depths
 * (in-place `props.depth = …` alone is not reliably picked up after setData).
 */
function applyMeshDepthsInPlace(
  mesh: FeatureCollection,
  values: number[] | null | undefined,
  period: number | null = null,
): FeatureCollection {
  const features = mesh.features
  const n = values?.length ?? 0
  const periodTag = period ?? -1
  for (let i = 0; i < features.length; i++) {
    const f = features[i]
    const prev = f.properties ?? {}
    const idx = Number(prev.triangle_index ?? f.id ?? i)
    const depth =
      values && Number.isFinite(idx) && idx >= 0 && idx < n ? (values[idx] ?? 0) : 0
    f.properties = {
      triangle_index: prev.triangle_index ?? idx,
      object_type: prev.object_type ?? 'triangle',
      id: prev.id ?? String(idx),
      mannings_n: prev.mannings_n,
      z_min: prev.z_min,
      z_max: prev.z_max,
      coupled_node: prev.coupled_node,
      cd: prev.cd,
      coupling_area: prev.coupling_area,
      depth,
      _period: periodTag,
    }
  }
  return mesh
}

function enrichWithSnapshot(
  fc: FeatureCollection,
  snapshot: OutSnapshotResponse,
): FeatureCollection {
  const depthByNode = new Map<string, number>()
  for (let i = 0; i < snapshot.node_ids.length; i++) {
    depthByNode.set(snapshot.node_ids[i], snapshot.node_depths[i] ?? 0)
  }
  const flowByLink = new Map<string, number>()
  for (let i = 0; i < snapshot.link_ids.length; i++) {
    flowByLink.set(snapshot.link_ids[i], snapshot.link_flows[i] ?? 0)
  }
  const subIds = snapshot.subcatchment_ids ?? []
  const subVals = snapshot.subcatchment_runoffs ?? []
  const runoffBySub = new Map<string, number>()
  for (let i = 0; i < subIds.length; i++) {
    // A change between runs keeps its sign (lower / higher).
    runoffBySub.set(subIds[i], isChangeSymbology() ? (subVals[i] ?? 0) : Math.abs(subVals[i] ?? 0))
  }

  return {
    type: 'FeatureCollection',
    features: fc.features.map((f) => {
      const t = f.properties?.object_type
      const id = String(f.properties?.id ?? '')
      const props = { ...f.properties }
      if (t === 'node') props.depth = depthByNode.get(id) ?? 0
      else if (t === 'link') {
        const signed = flowByLink.get(id) ?? 0
        props.flow_signed = signed
        props.flow = isChangeSymbology() ? signed : Math.abs(signed)
      } else if (t === 'subcatchment') props.runoff = runoffBySub.get(id) ?? 0
      return { ...f, properties: props }
    }),
  }
}

/** Area-weighted centre of a polygon's outer ring (vertex mean if degenerate). */
function ringCentre(ring: number[][]): [number, number] | null {
  if (!ring?.length) return null
  let a = 0
  let cx = 0
  let cy = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
    a += f
    cx += (ring[j][0] + ring[i][0]) * f
    cy += (ring[j][1] + ring[i][1]) * f
  }
  if (Math.abs(a) < 1e-14) {
    const n = ring.length
    return [ring.reduce((t, p) => t + p[0], 0) / n, ring.reduce((t, p) => t + p[1], 0) / n]
  }
  return [cx / (3 * a), cy / (3 * a)]
}

/** A short line from each subcatchment's centre to its outlet (a node, or another subcatchment's centre). */
function subcatchmentOutletLines(nodes: FeatureCollection, subs: FeatureCollection): FeatureCollection {
  const nodeAt = new Map<string, number[]>()
  for (const f of nodes.features) if (f.geometry?.type === 'Point') nodeAt.set(String(f.properties?.id), (f.geometry as GeoJSON.Point).coordinates)
  const centre = new Map<string, [number, number]>()
  for (const f of subs.features) {
    const g = f.geometry
    const ring = g?.type === 'Polygon' ? g.coordinates[0] : g?.type === 'MultiPolygon' ? g.coordinates[0]?.[0] : null
    const c = ring ? ringCentre(ring) : null
    if (c) centre.set(String(f.properties?.id), c)
  }
  const features: GeoJSON.Feature[] = []
  for (const f of subs.features) {
    const id = String(f.properties?.id)
    const out = String(f.properties?.outlet ?? '')
    const from = centre.get(id)
    const to = nodeAt.get(out) ?? centre.get(out)
    if (!from || !to || out === id) continue
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [from, to] }, properties: { id, outlet: out } })
  }
  return { type: 'FeatureCollection', features }
}

function splitByType(fc: FeatureCollection) {
  const nodes: FeatureCollection = { type: 'FeatureCollection', features: [] }
  const links: FeatureCollection = { type: 'FeatureCollection', features: [] }
  const subs: FeatureCollection = { type: 'FeatureCollection', features: [] }
  for (const f of fc.features) {
    const t = f.properties?.object_type
    if (t === 'node') nodes.features.push(f)
    else if (t === 'link') links.features.push(f)
    else if (t === 'subcatchment') subs.features.push(f)
  }
  return { nodes, links, subs }
}

/** Result properties enrichWithSnapshot puts on features; the only ones that change from period to period. */
const RESULT_PROPS = ['depth', 'flow', 'flow_signed', 'runoff'] as const

/** What was last sent to each network source, so a new period sends only the values that changed. */
const pushedNetwork = new WeakMap<maplibregl.Map, Map<string, { source: unknown; key: readonly unknown[]; vals: (unknown[] | undefined)[] }>>()

/**
 * Put a network collection (nodes, links, subcatchments) on its source. The result
 * values (RESULT_PROPS) go on as feature state, which the result colours and widths
 * read (resultsSymbology.ts): a new time step then only restyles the features whose
 * values changed, on the page. Sending them as data instead (setData or updateData)
 * made MapLibre's worker cut every loaded tile of the network again on every step,
 * about a second of work per step on Philadelphia citywide. The geometry and the
 * other properties go on as data only when `key` (geometry, filters) changes.
 */
function pushNetworkSource(map: maplibregl.Map, name: string, fc: FeatureCollection, key: readonly unknown[]) {
  const source = map.getSource(name) as GeoJSONSource | undefined
  if (!source) return
  let bySource = pushedNetwork.get(map)
  if (!bySource) pushedNetwork.set(map, (bySource = new Map()))
  const vals = fc.features.map((f) => {
    const p = f.properties
    if (!p) return undefined
    let v: unknown[] | undefined
    for (let k = 0; k < RESULT_PROPS.length; k++) {
      const x = p[RESULT_PROPS[k]]
      if (x !== undefined) (v ??= new Array(RESULT_PROPS.length))[k] = x
    }
    return v
  })
  const last = bySource.get(name)
  const same =
    last && last.source === source && last.vals.length === vals.length && last.key.length === key.length && last.key.every((x, i) => x === key[i])
  if (!same) {
    // Feature ids (the index) let later periods restyle features in place.
    source.setData({ type: 'FeatureCollection', features: fc.features.map((f, i) => ({ ...f, id: i })) })
  }
  for (let i = 0; i < vals.length; i++) {
    const a = same ? last.vals[i] : undefined
    const b = vals[i]
    if (same && a === b) continue
    let changed = !same
    const state: Record<string, unknown> = {}
    for (let k = 0; k < RESULT_PROPS.length; k++) {
      const y = b?.[k] ?? null
      if (!changed && (a?.[k] ?? null) !== y) changed = true
      state[RESULT_PROPS[k]] = y
    }
    if (changed) map.setFeatureState({ source: name, id: i }, state)
  }
  bySource.set(name, { source, key, vals })
}

/** Min |flow| to show a marching dash (m³/s or CFS — tiny residual). */
const FLOW_ANIM_EPS = 1e-6

/**
 * Each link's flow for the flow lines, in link order: signed (negative runs
 * against the drawn direction), 0–1 of the run's peak on a sqrt scale so small
 * pipes still read as moving, and 0 where nothing flows. Without results every
 * link runs forward at 0.4.
 */
function buildFlowRatios(
  links: FeatureCollection,
  snapshot: OutSnapshotResponse | null | undefined,
  flowMax: number,
): Float32Array {
  const out = new Float32Array(links.features.length)
  if (!snapshot) return out.fill(0.4)
  const flowByLink = new Map<string, number>()
  for (let i = 0; i < snapshot.link_ids.length; i++) flowByLink.set(snapshot.link_ids[i], snapshot.link_flows[i] ?? 0)
  links.features.forEach((f, i) => {
    const fromProps = f.properties?.flow_signed
    const signed =
      typeof fromProps === 'number' && Number.isFinite(fromProps) ? fromProps : (flowByLink.get(String(f.properties?.id ?? '')) ?? 0)
    if (!(Math.abs(signed) > FLOW_ANIM_EPS)) return
    out[i] = Math.sign(signed) * Math.min(1, Math.sqrt(Math.abs(signed) / Math.max(flowMax, FLOW_ANIM_EPS)))
  })
  return out
}

/**
 * Node icon scale (of the 64px bitmap) by zoom. Zoomed out, nodes shrink to small
 * dots so a citywide network reads as lines and the flood, not a carpet of circles;
 * zoomed in they grow to a comfortable size to click.
 */
const NODE_ICON_ZOOM_SCALE: [number, number][] = [
  [9, 0.05],
  [10, 0.07],
  [12, 0.12],
  [14, 0.2],
  [16, 0.32],
  [18, 0.46],
]

/** 64px SDF glyphs — scale with zoom so overview stays readable */
function nodeIconSizeExpr(): maplibregl.ExpressionSpecification {
  return scaleNodeIconMetric(1)
}

/** Scale a pixel metric from the 64px node icon bitmap by zoom-dependent icon-size. */
function scaleNodeIconMetric(metric: number): maplibregl.ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], ...NODE_ICON_ZOOM_SCALE.flatMap(([z, f]) => [z, f * metric])] as maplibregl.ExpressionSpecification
}

/** Zoomed out, junctions fade back by this much so pipes, outfalls and water lead. */
const JUNCTION_FADE_ZOOMED_OUT = 0.55
/** Zoomed out, lines draw at this fraction of their width. */
const LINK_WIDTH_ZOOMED_OUT = 0.55

/** A value at full strength from zoom `to` in, and `out` times it at zoom `from` and below. */
function zoomedOut(value: unknown, out: number, from = 10, to = 13): maplibregl.ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], from, ['*', out, value], to, value] as maplibregl.ExpressionSpecification
}

function nodeDepthRadiusExpr(): maplibregl.ExpressionSpecification {
  return scaleNodeIconMetric(NODE_ICON_SHAPE_RADIUS)
}

function nodeDepthStrokeWidthExpr(): maplibregl.ExpressionSpecification {
  return scaleNodeIconMetric(NODE_ICON_STROKE_PX)
}

const junctionNodeFilter = [
  'match',
  ['get', 'node_kind'],
  'outfall',
  false,
  'storage',
  false,
  true,
] as maplibregl.FilterSpecification

function applyLinkKindFilter(
  map: MapLibreMap,
  visibleLinkKinds: Record<LinkKind, boolean>,
): void {
  const enabled = enabledLinkKinds(visibleLinkKinds)
  const filter: maplibregl.FilterSpecification | null =
    enabled.length === 0
      ? (['==', ['get', 'id'], ''] as maplibregl.FilterSpecification)
      : enabled.length >= 5
        ? null
        : ([
            'in',
            ['get', 'link_kind'],
            ['literal', enabled],
          ] as maplibregl.FilterSpecification)
  for (const layerId of ['links', 'links-hit']) {
    if (map.getLayer(layerId)) map.setFilter(layerId, filter)
  }
}

/** Depth circles sit above icons but below selection halos. */
function pinJunctionDepthLayerOnTop(map: MapLibreMap): void {
  if (!map.getLayer('nodes-junction-depth')) return
  const before = map.getLayer('nodes-selected')
    ? 'nodes-selected'
    : map.getLayer('nodes-profile')
      ? 'nodes-profile'
      : undefined
  if (before) map.moveLayer('nodes-junction-depth', before)
}

function nodeHitRadiusExpr(): maplibregl.ExpressionSpecification {
  return ['interpolate', ['linear'], ['zoom'], 10, 6, 14, 10, 18, 14]
}

function nodeImageExpr(): maplibregl.ExpressionSpecification {
  return [
    'match',
    ['get', 'node_kind'],
    'outfall',
    NODE_ICON_IDS.outfall,
    'storage',
    NODE_ICON_IDS.storage,
    NODE_ICON_IDS.junction,
  ]
}

function boundaryColorExpr(): maplibregl.ExpressionSpecification {
  const entries: Array<string | maplibregl.ExpressionSpecification> = [
    'match',
    ['get', 'bc_type'],
  ]
  for (const [type, color] of Object.entries(BC_TYPE_COLORS)) {
    entries.push(type, color)
  }
  entries.push('#94a3b8')
  return entries as maplibregl.ExpressionSpecification
}

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] }

/** Scenario "changes vs parent": halos on added (green) and changed (amber) elements, grey ghosts of removed ones. */
function applyScenarioOverlay(map: MapLibreMap, o: { added: string[]; modified: string[]; ghosts: FeatureCollection | null } | null): void {
  if (!map.getSource('scen-ghosts')) map.addSource('scen-ghosts', { type: 'geojson', data: EMPTY_FC })
  ;(map.getSource('scen-ghosts') as GeoJSONSource).setData(o?.ghosts ?? EMPTY_FC)
  const before = map.getLayer('links-selected') ? 'links-selected' : undefined
  const ids = (list: string[], kind: string) => list.filter((k) => k.startsWith(`${kind}:`)).map((k) => k.slice(kind.length + 1))
  const inIds = (list: string[]) => ['in', ['get', 'id'], ['literal', list]] as unknown as maplibregl.FilterSpecification
  const defs: [string, maplibregl.LayerSpecification][] = [
    ['scen-ghost-subs', { id: 'scen-ghost-subs', type: 'fill', source: 'scen-ghosts', filter: ['==', ['get', 'object_type'], 'subcatchment'], paint: { 'fill-color': '#94a3b8', 'fill-opacity': 0.18 } }],
    ['scen-ghost-links', { id: 'scen-ghost-links', type: 'line', source: 'scen-ghosts', filter: ['==', ['get', 'object_type'], 'link'], paint: { 'line-color': '#94a3b8', 'line-width': 2.5, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } }],
    ['scen-ghost-nodes', { id: 'scen-ghost-nodes', type: 'circle', source: 'scen-ghosts', filter: ['==', ['get', 'object_type'], 'node'], paint: { 'circle-radius': 5, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': '#94a3b8', 'circle-stroke-width': 1.5 } }],
    ['scen-sub-mod', { id: 'scen-sub-mod', type: 'line', source: 'subs', paint: { 'line-color': '#f59e0b', 'line-width': 3 } }],
    ['scen-sub-add', { id: 'scen-sub-add', type: 'line', source: 'subs', paint: { 'line-color': '#22c55e', 'line-width': 3 } }],
    ['scen-link-mod', { id: 'scen-link-mod', type: 'line', source: 'links', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#f59e0b', 'line-width': 11, 'line-opacity': 0.6 } }],
    ['scen-link-add', { id: 'scen-link-add', type: 'line', source: 'links', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#22c55e', 'line-width': 10, 'line-opacity': 0.5 } }],
    ['scen-node-mod', { id: 'scen-node-mod', type: 'circle', source: 'nodes', paint: { 'circle-radius': 12, 'circle-color': '#f59e0b', 'circle-opacity': 0.4, 'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2 } }],
    ['scen-node-add', { id: 'scen-node-add', type: 'circle', source: 'nodes', paint: { 'circle-radius': 12, 'circle-color': '#22c55e', 'circle-opacity': 0.45, 'circle-stroke-color': '#22c55e', 'circle-stroke-width': 2 } }],
  ]
  for (const [id, spec] of defs) {
    if (!map.getLayer(id) && map.getSource((spec as { source: string }).source)) map.addLayer(spec, before)
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', o ? 'visible' : 'none')
  }
  if (!o) return
  const set = (id: string, list: string[]) => map.getLayer(id) && map.setFilter(id, inIds(list))
  set('scen-sub-mod', ids(o.modified, 'subcatchment'))
  set('scen-sub-add', ids(o.added, 'subcatchment'))
  set('scen-link-mod', ids(o.modified, 'link'))
  set('scen-link-add', ids(o.added, 'link'))
  set('scen-node-mod', ids(o.modified, 'node'))
  set('scen-node-add', ids(o.added, 'node'))
}

/** Maps inside ensureLayers now: adding the node icons fires 'styledata', whose listeners
 *  call ensureLayers again, and that inner call added the node layers the outer one was
 *  about to add (logging "Layer … already exists" five times on every page). */
const ensuring = new WeakSet<MapLibreMap>()

function ensureLayers(
  map: MapLibreMap,
  basemap: MapBackground,
  depthMax: number,
  flowMax: number,
  runoffMax: number,
  resultsSymbology: boolean,
  twodDepthMax = 0.01,
  visibleLinkKinds: Record<LinkKind, boolean> = defaultVisibleLinkKinds(),
) {
  if (ensuring.has(map)) return
  ensuring.add(map)
  try {
    addLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
  } finally {
    ensuring.delete(map)
  }
}

function addLayers(
  map: MapLibreMap,
  basemap: MapBackground,
  depthMax: number,
  flowMax: number,
  runoffMax: number,
  resultsSymbology: boolean,
  twodDepthMax: number,
  visibleLinkKinds: Record<LinkKind, boolean>,
) {
  if (!map.getSource('mesh-2d')) {
    map.addSource('mesh-2d', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }
  if (!map.getSource('mesh-preview')) {
    map.addSource('mesh-preview', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }
  if (!map.getSource('mesh-aoi')) {
    map.addSource('mesh-aoi', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }
  if (!map.getSource('mesh-boundaries')) {
    map.addSource('mesh-boundaries', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }
  if (!map.getSource('mesh-2d-selection')) {
    map.addSource('mesh-2d-selection', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }
  if (!map.getSource('sub-outlets')) {
    map.addSource('sub-outlets', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  }
  if (!map.getSource('subs')) {
    map.addSource('subs', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  }
  if (!map.getSource('links')) {
    map.addSource('links', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  }
  if (!map.getSource('nodes')) {
    map.addSource('nodes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
  }
  if (!map.getSource('draw-temp')) {
    map.addSource('draw-temp', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    })
  }

  // Mesh under 1D network (above GIS backgrounds)
  if (!map.getLayer('mesh-2d-fill')) {
    map.addLayer({
      id: 'mesh-2d-fill',
      type: 'fill',
      source: 'mesh-2d',
      layout: { visibility: 'none' },
      paint: {
        'fill-color': meshDepthColorExpr(twodDepthMax),
        'fill-opacity': 0.72,
      },
    })
  }
  if (!map.getLayer('mesh-2d-outline')) {
    map.addLayer({
      id: 'mesh-2d-outline',
      type: 'line',
      source: 'mesh-2d',
      layout: { visibility: 'none' },
      paint: {
        'line-color': isLightBasemap(basemap) ? '#64748b' : '#94a3b8',
        'line-width': 0.4,
        'line-opacity': 0.55,
      },
    })
  } else {
    // Undo any prior minzoom gate so mesh is visible at all zoom levels.
    map.setLayerZoomRange('mesh-2d-outline', 0, 24)
  }
  if (!map.getLayer('mesh-2d-selected')) {
    map.addLayer({
      id: 'mesh-2d-selected-fill',
      type: 'fill',
      source: 'mesh-2d-selection',
      paint: {
        'fill-color': '#fbbf24',
        'fill-opacity': 0.28,
      },
    })
    map.addLayer({
      id: 'mesh-2d-selected',
      type: 'line',
      source: 'mesh-2d-selection',
      paint: {
        'line-color': '#f59e0b',
        'line-width': 2.5,
        'line-opacity': 1,
      },
    })
  }
  if (!map.getLayer('mesh-preview-fill')) {
    map.addLayer({
      id: 'mesh-preview-fill',
      type: 'fill',
      source: 'mesh-preview',
      layout: { visibility: 'none' },
      paint: {
        'fill-color': '#f59e0b',
        'fill-opacity': 0.22,
      },
    })
    map.addLayer({
      id: 'mesh-preview-outline',
      type: 'line',
      source: 'mesh-preview',
      layout: { visibility: 'none' },
      paint: {
        'line-color': '#d97706',
        'line-width': 0.6,
        'line-opacity': 0.85,
      },
    })
  }
  if (!map.getLayer('mesh-aoi-fill')) {
    map.addLayer({
      id: 'mesh-aoi-fill',
      type: 'fill',
      source: 'mesh-aoi',
      paint: {
        'fill-color': '#6366f1',
        'fill-opacity': 0.12,
      },
    })
    map.addLayer({
      id: 'mesh-aoi-outline',
      type: 'line',
      source: 'mesh-aoi',
      paint: {
        'line-color': '#4f46e5',
        'line-width': 2,
        'line-dasharray': [2, 1],
      },
    })
  }

  if (!map.getLayer('mesh-boundaries')) {
    map.addLayer({
      id: 'mesh-boundaries-hit',
      type: 'line',
      source: 'mesh-boundaries',
      layout: { visibility: 'none' },
      paint: { 'line-color': '#000', 'line-width': 14, 'line-opacity': 0 },
    })
    map.addLayer({
      id: 'mesh-boundaries',
      type: 'line',
      source: 'mesh-boundaries',
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': boundaryColorExpr(),
        'line-width': 3.5,
        'line-opacity': 0.95,
      },
    })
    map.addLayer({
      id: 'mesh-boundaries-selected',
      type: 'line',
      source: 'mesh-boundaries',
      filter: ['==', 'id', ''],
      layout: { visibility: 'none' },
      paint: {
        'line-color': '#fbbf24',
        'line-width': 7,
        'line-opacity': 1,
      },
    })
  }

  if (!map.getLayer('subs-fill')) {
    map.addLayer({
      id: 'subs-fill',
      type: 'fill',
      source: 'subs',
      paint: {
        'fill-color': SUB_FILL,
        'fill-opacity': isLightBasemap(basemap) ? 0.45 : 0.4,
      },
    })
    map.addLayer({
      id: 'subs-outline',
      type: 'line',
      source: 'subs',
      paint: { 'line-color': SUB_OUTLINE, 'line-width': 0.8, 'line-opacity': 0.8 },
    })
  }
  if (!map.getLayer('sub-outlets')) {
    // Where each subcatchment drains: a fine dotted line from its centre to its outlet.
    map.addLayer({
      id: 'sub-outlets',
      type: 'line',
      source: 'sub-outlets',
      minzoom: 13,
      layout: { 'line-cap': 'round' },
      paint: {
        'line-color': isLightBasemap(basemap) ? '#166534' : '#86efac',
        'line-width': 1.1,
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, 0, 14, 0.75],
        'line-dasharray': [0.5, 2.5],
      },
    })
  }
  if (!map.getLayer('subs-selected')) {
    map.addLayer({
      id: 'subs-selected',
      type: 'fill',
      source: 'subs',
      filter: ['==', 'id', ''],
      paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.35 },
    })
    map.addLayer({
      id: 'subs-selected-outline',
      type: 'line',
      source: 'subs',
      filter: ['==', 'id', ''],
      paint: { 'line-color': '#ef4444', 'line-width': 3 },
    })
  }

  if (!map.getLayer('links')) {
    map.addLayer({
      id: 'links-hit',
      type: 'line',
      source: 'links',
      paint: { 'line-color': '#000', 'line-width': 12, 'line-opacity': 0 },
    })
    map.addLayer({
      id: 'links',
      type: 'line',
      source: 'links',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1d4ed8', 'line-width': 2.5, 'line-opacity': 0.95 },
    })
    map.addLayer({
      id: 'links-selected',
      type: 'line',
      source: 'links',
      filter: ['==', 'id', ''],
      paint: { 'line-color': '#ef4444', 'line-width': 5 },
    })
    map.addLayer({
      id: 'links-profile',
      type: 'line',
      source: 'links',
      filter: ['==', 'id', ''],
      paint: { 'line-color': '#f59e0b', 'line-width': 5 },
    })
  }

  // Rebuild node layers when migrating off SDF/halo (black squares) to baked-border icons
  if (
    map.getLayer('nodes') &&
    (!map.getLayer('nodes-junction-depth') || !map.hasImage(NODE_ICON_IDS.junction))
  ) {
    for (const id of [
      'nodes-profile',
      'nodes-selected',
      'nodes-junction-depth',
      'nodes',
      'nodes-hit',
    ]) {
      if (map.getLayer(id)) map.removeLayer(id)
    }
  }

  if (map.getLayer('nodes') && map.getLayer('nodes')?.type !== 'symbol') {
    for (const id of [
      'nodes-profile',
      'nodes-selected',
      'nodes-junction-depth',
      'nodes',
      'nodes-hit',
    ]) {
      if (map.getLayer(id)) map.removeLayer(id)
    }
  }

  if (!map.getLayer('nodes')) {
    ensureNodeIcons(map)
    map.addLayer({
      id: 'nodes-hit',
      type: 'circle',
      source: 'nodes',
      paint: { 'circle-radius': nodeHitRadiusExpr(), 'circle-opacity': 0 },
    })
    map.addLayer({
      id: 'nodes',
      type: 'symbol',
      source: 'nodes',
      layout: {
        'icon-image': nodeImageExpr(),
        'icon-size': nodeIconSizeExpr(),
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })
    map.addLayer({
      id: 'nodes-junction-depth',
      type: 'circle',
      source: 'nodes',
      filter: junctionNodeFilter,
      layout: { visibility: 'none' },
      paint: {
        'circle-radius': nodeDepthRadiusExpr(),
        'circle-color': NODE_DEPTH_COLORS.zero,
        'circle-stroke-width': nodeDepthStrokeWidthExpr(),
        'circle-stroke-color': '#ffffff',
        'circle-opacity': 1,
      },
    })
    map.addLayer({
      id: 'nodes-selected',
      type: 'circle',
      source: 'nodes',
      filter: ['==', 'id', ''],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 14, 7.5, 18, 11],
        'circle-color': 'transparent',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ef4444',
      },
    })
    map.addLayer({
      id: 'nodes-profile',
      type: 'circle',
      source: 'nodes',
      filter: ['==', 'id', ''],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 14, 7, 18, 10],
        'circle-color': 'transparent',
        'circle-stroke-width': 2,
        'circle-stroke-color': '#f59e0b',
      },
    })
  } else {
    ensureNodeIcons(map)
    map.setLayoutProperty('nodes', 'icon-size', nodeIconSizeExpr())
    map.setLayoutProperty('nodes', 'icon-image', nodeImageExpr())
    if (map.getLayer('nodes-hit')) {
      map.setPaintProperty('nodes-hit', 'circle-radius', nodeHitRadiusExpr())
    }
    if (!map.getLayer('nodes-junction-depth')) {
      map.addLayer(
        {
          id: 'nodes-junction-depth',
          type: 'circle',
          source: 'nodes',
          filter: junctionNodeFilter,
          layout: { visibility: 'none' },
          paint: {
            'circle-radius': nodeDepthRadiusExpr(),
            'circle-color': '#38bdf8',
            'circle-stroke-width': nodeDepthStrokeWidthExpr(),
            'circle-stroke-color': '#000000',
            'circle-opacity': 1,
          },
        },
        map.getLayer('nodes-selected') ? 'nodes-selected' : undefined,
      )
    } else {
      map.setFilter('nodes-junction-depth', junctionNodeFilter)
    }
  }

  if (!map.getLayer('draw-temp-fill')) {
    map.addLayer({
      id: 'draw-temp-fill',
      type: 'fill',
      source: 'draw-temp',
      filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.2 },
    })
    map.addLayer({
      id: 'draw-temp-line',
      type: 'line',
      source: 'draw-temp',
      paint: { 'line-color': '#38bdf8', 'line-width': 2, 'line-dasharray': [2, 1] },
    })
    map.addLayer({
      id: 'draw-temp-points',
      type: 'circle',
      source: 'draw-temp',
      filter: ['==', '$type', 'Point'],
      paint: {
        'circle-radius': 5,
        'circle-color': '#38bdf8',
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#fff',
      },
    })
  }

  if (resultsSymbology) {
    map.setPaintProperty('links', 'line-color', linkFlowColorExpr(flowMax))
    map.setPaintProperty('links', 'line-width', linkFlowWidthExpr(flowMax))
    if (map.getLayer('nodes-junction-depth')) {
      map.setLayoutProperty('nodes-junction-depth', 'visibility', 'visible')
      map.setPaintProperty('nodes-junction-depth', 'circle-color', junctionDepthColorExpr(depthMax))
      map.setPaintProperty('nodes-junction-depth', 'circle-radius', scaleExpr(nodeDepthRadiusExpr(), junctionDepthSizeExpr(depthMax)))
      map.setLayoutProperty('nodes-junction-depth', 'circle-sort-key', ['abs', ['coalesce', ['get', 'depth'], 0]])
      map.setPaintProperty('nodes-junction-depth', 'circle-stroke-width', nodeDepthStrokeWidthExpr())
    }
    // Hide baked junction symbols while depth circles show; keep outfall/storage icons
    map.setFilter('nodes', [
      'match',
      ['get', 'node_kind'],
      'outfall',
      true,
      'storage',
      true,
      false,
    ])
    map.setPaintProperty('subs-fill', 'fill-color', runoffColorExpr(runoffMax))
  } else {
    map.setPaintProperty('links', 'line-color', [
      'match',
      ['get', 'link_kind'],
      'pump',
      '#db2777',
      'orifice',
      '#7c3aed',
      'weir',
      '#ca8a04',
      'outlet',
      '#ea580c',
      '#1d4ed8',
    ])
    map.setPaintProperty('links', 'line-width', 2.5)
    if (map.getLayer('nodes-junction-depth')) {
      map.setLayoutProperty('nodes-junction-depth', 'visibility', 'none')
    }
    map.setFilter('nodes', null)
    map.setPaintProperty('subs-fill', 'fill-color', SUB_FILL)
  }

  map.setPaintProperty('subs-fill', 'fill-opacity', 0.45)
  applyLinkKindFilter(map, visibleLinkKinds)
  pinJunctionDepthLayerOnTop(map)
}

/** Multiply every output of a zoom interpolation (or a plain value) by `f`. */
function scaleExpr(expr: unknown, f: maplibregl.ExpressionSpecification): maplibregl.ExpressionSpecification {
  if (Array.isArray(expr) && expr[0] === 'interpolate' && Array.isArray(expr[2]) && expr[2][0] === 'zoom') {
    const out = expr.slice(0, 3) as unknown[]
    for (let i = 3; i < expr.length; i += 2) out.push(expr[i], ['*', expr[i + 1], f])
    return out as maplibregl.ExpressionSpecification
  }
  return ['*', expr as number, f] as maplibregl.ExpressionSpecification
}

const nodeKindMatch = (v: (k: 'junction' | 'outfall' | 'storage') => number | string) =>
  ['match', ['get', 'node_kind'], 'outfall', v('outfall'), 'storage', v('storage'), v('junction')] as maplibregl.ExpressionSpecification
const linkKindMatch = (v: (k: 'conduit' | 'pump' | 'orifice' | 'weir' | 'outlet') => number | string) =>
  [
    'match', ['get', 'link_kind'],
    'pump', v('pump'), 'orifice', v('orifice'), 'weir', v('weir'), 'outlet', v('outlet'),
    v('conduit'),
  ] as maplibregl.ExpressionSpecification

/**
 * Apply the user's per-type size, opacity and colour on top of the built-in
 * look. In results mode colours carry the results, so only size and opacity
 * apply there.
 */
function applyMapStyle(map: MapLibreMap, style: MapStyle | undefined, results: boolean, flowMax: number, _basemap: MapBackground) {
  const st = style ?? {}
  // Node colours are baked into the icon bitmaps: redraw an icon only when its colour changes.
  const applied = ((map as unknown as { __ssNodeFill?: Record<string, string> }).__ssNodeFill ??= {})
  for (const kind of ['junction', 'outfall', 'storage'] as const) {
    const want = styleColor(st, kind)
    if (applied[kind] === want || !map.hasImage(NODE_ICON_IDS[kind])) continue
    const img = buildNodeIconImageData(kind, want)
    map.updateImage(NODE_ICON_IDS[kind], { width: img.width, height: img.height, data: new Uint8Array(img.data.buffer) })
    applied[kind] = want
  }
  if (map.getLayer('nodes')) {
    map.setLayoutProperty('nodes', 'icon-size', scaleExpr(nodeIconSizeExpr(), nodeKindMatch((k) => styleSize(st, k))))
    map.setPaintProperty('nodes', 'icon-opacity', [
      'interpolate', ['linear'], ['zoom'],
      11, nodeKindMatch((k) => styleOpacity(st, k) * (k === 'junction' ? JUNCTION_FADE_ZOOMED_OUT : 1)),
      14.5, nodeKindMatch((k) => styleOpacity(st, k)),
    ] as maplibregl.ExpressionSpecification)
  }
  if (map.getLayer('nodes-junction-depth')) {
    map.setPaintProperty('nodes-junction-depth', 'circle-radius', scaleExpr(nodeDepthRadiusExpr(), styleSize(st, 'junction') as unknown as maplibregl.ExpressionSpecification))
    map.setPaintProperty('nodes-junction-depth', 'circle-opacity', zoomedOut(styleOpacity(st, 'junction'), JUNCTION_FADE_ZOOMED_OUT, 11, 14.5))
    map.setPaintProperty('nodes-junction-depth', 'circle-stroke-opacity', zoomedOut(styleOpacity(st, 'junction'), JUNCTION_FADE_ZOOMED_OUT, 11, 14.5))
  }
  if (map.getLayer('links')) {
    const base = results ? linkFlowWidthExpr(flowMax) : 2.5
    map.setPaintProperty('links', 'line-width', zoomedOut(['*', base, linkKindMatch((k) => styleSize(st, k))], LINK_WIDTH_ZOOMED_OUT))
    map.setPaintProperty('links', 'line-opacity', ['*', 0.95, linkKindMatch((k) => styleOpacity(st, k))] as maplibregl.ExpressionSpecification)
    if (!results) map.setPaintProperty('links', 'line-color', linkKindMatch((k) => styleColor(st, k)))
  }
  if (map.getLayer('subs-fill')) {
    const op = styleOpacity(st, 'subcatchment')
    map.setPaintProperty('subs-fill', 'fill-opacity', 0.45 * op)
    if (!results) map.setPaintProperty('subs-fill', 'fill-color', styleColor(st, 'subcatchment'))
  }
  if (map.getLayer('subs-outline')) {
    map.setPaintProperty('subs-outline', 'line-width', 0.8 * styleSize(st, 'subcatchment'))
    map.setPaintProperty('subs-outline', 'line-opacity', zoomedOut(0.8 * styleOpacity(st, 'subcatchment'), 0.5, 11, 14.5))
    map.setPaintProperty('subs-outline', 'line-color', st.subcatchment?.color ?? SUB_OUTLINE)
  }
}

/** Colours chosen per element (map styling by property, design checks). */
export type ThematicStyle = {
  target: 'link' | 'node' | 'subcatchment'
  colorById: Record<string, string>
  /** Colour for elements without a value. */
  fallback: string
  /** Line widths for links (e.g. thicker for higher classes). */
  widthById?: Record<string, number>
}

function applyThematic(map: MapLibreMap, th: ThematicStyle | ThematicStyle[] | null | undefined, style: MapStyle | undefined) {
  if (!th) return
  for (const t of Array.isArray(th) ? th : [th]) applyOneThematic(map, t, style ?? {})
}

/** Colour by element on top of the built-in look, keeping the user's per-type size from the Layers panel. */
function applyOneThematic(map: MapLibreMap, t: ThematicStyle, style: MapStyle) {
  const pairs: string[] = []
  for (const [id, c] of Object.entries(t.colorById)) pairs.push(id, c)
  const expr = (pairs.length ? ['match', ['to-string', ['get', 'id']], ...pairs, t.fallback] : t.fallback) as maplibregl.ExpressionSpecification
  if (t.target === 'link' && map.getLayer('links')) {
    map.setPaintProperty('links', 'line-color', expr)
    const w: (string | number)[] = []
    for (const [id, px] of Object.entries(t.widthById ?? {})) w.push(id, px)
    const width = w.length ? ['match', ['to-string', ['get', 'id']], ...w, 2] : 3.5
    map.setPaintProperty('links', 'line-width', ['*', width, linkKindMatch((k) => styleSize(style, k))] as maplibregl.ExpressionSpecification)
  } else if (t.target === 'subcatchment' && map.getLayer('subs-fill')) {
    map.setPaintProperty('subs-fill', 'fill-color', expr)
    // Keep the Opacity slider from the Layers panel working while coloured by element.
    map.setPaintProperty('subs-fill', 'fill-opacity', 0.6 * styleOpacity(style, 'subcatchment'))
  } else if (t.target === 'node' && map.getLayer('nodes-junction-depth')) {
    map.setLayoutProperty('nodes-junction-depth', 'visibility', 'visible')
    map.setPaintProperty('nodes-junction-depth', 'circle-color', expr)
    map.setPaintProperty('nodes-junction-depth', 'circle-radius', 6 * styleSize(style, 'junction'))
    map.setPaintProperty('nodes-junction-depth', 'circle-stroke-width', 1)
    map.setFilter('nodes', ['match', ['get', 'node_kind'], 'outfall', true, 'storage', true, false])
  }
}

function draftCollection(ring: Position[], open = false): FeatureCollection {
  const features: Feature[] = ring.map((c) => ({
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: c },
  }))
  if (ring.length >= 2) {
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: ring },
    })
  }
  if (ring.length >= 3 && !open) {
    const closed = [...ring, ring[0]]
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [closed] },
    })
  }
  return { type: 'FeatureCollection', features }
}

/** Shift, Ctrl or Cmd: add to the selection instead of replacing it. */
function additiveEvent(e: MouseEvent | undefined) {
  return Boolean(e && (e.shiftKey || e.ctrlKey || e.metaKey))
}

export function NetworkMap({
  customTilesUrl = '',
  thematic = null,
  network,
  basemap: basemapPref,
  showSubcatchments,
  showLinks,
  showJunctions = true,
  showOutfalls = true,
  showStorage = true,
  visibleLinkKinds = defaultVisibleLinkKinds(),
  backgroundLayers = [],
  flowAccumOverlay = null,
  showFlowAccum = false,
  selection,
  zoomToSelectionNonce = 0,
  onSelect,
  multiSelection,
  onBoxSelect,
  lasso = false,
  onLassoEnd,
  onContextMenu,
  snapshot,
  resultsSymbology = false,
  symbologyExtents = null,
  meshGeoJson = null,
  compactMeshWgs = null,
  show2dMesh = false,
  show2dDepth = false,
  twodPalette,
  boundaryGeoJson = null,
  show2dBoundaries = false,
  selectedBoundaryId = null,
  onSelectBoundary,
  selectedTriangleIndex = null,
  onSelectTriangle,
  allowTrianglePick = true,
  twodSnapshot = null,
  twodBinarySnapshot = null,
  meshPreviewGeoJson = null,
  meshAoiDraft = [],
  onMeshAoiDraftChange,
  onMeshAoiComplete,
  profileNodeIds = [],
  profileLinkIds = [],
  profileWindow = null,
  profilePickMode = null,
  profilePickedIds = [],
  profilePickRoute = null,
  onProfileHoverNode,
  showFlowAnim = false,
  changeMode = false,
  layerStyle,
  showLabels = false,
  meshOpacity = 1,
  surfaceFlow = null,
  spill = null,
  flowShare = null,
  twodContours = null,
  twodArrows = null,
  twodWaterLook = false,
  twodWaterStrength = 0,
  twodVelocity = null,
  show3DBuildings = false,
  buildingStyle = DEFAULT_BUILDING_STYLE,
  show3DBridges = false,
  bridgeStyle = DEFAULT_BUILDING_STYLE,
  showHillshade = false,
  hillshadeRamp = 'grey',
  hillshadeFit = 'model',
  onReliefRange,
  show3DTerrain = false,
  showHaze = false,
  terrainExaggeration = DEFAULT_TERRAIN_EXAGGERATION,
  measureMode = null,
  onMeasureChange,
  showNetwork3D = false,
  lengthUnitScale = 1,
  verticalExaggeration = null,
  onProfileNodePick,
  onNodeDragEnd,
  geomEdit = null,
  onGeomEditEnd,
  drawMode = 'select',
  editing = false,
  scenarioChanges = null,
  pendingLinkFromId = null,
  polygonDraft = [],
  onCreateNode,
  onCreateLink,
  onLinkFromPicked,
  onPolygonDraftChange,
  onCreateSubcatchment,
  onRequestDelete,
  projectKey = 'default',
  visible = true,
  fitExtentNonce = 0,
  rightInset = 0,
  networkUpdatedAt = 0,
  autoFitNonce = 0,
  fitWgsBoundsRequest = null,
  emptyBounds = null,
  fitInsetRight = 0,
}: NetworkMapProps) {
  // "None" follows the theme: dark in dark mode, light in light mode.
  const theme = useResolvedTheme()
  const basemap = effectiveBasemap(basemapPref, theme)
  const basemapModeRef = useRef(basemapPref)
  basemapModeRef.current = basemapPref
  // Before anything below builds features or colours from the snapshot.
  setChangeSymbology(changeMode)
  const containerRef = useRef<HTMLDivElement>(null)
  /** The "where this model opens" menu, placed beside its map button. */
  const [startMenu, setStartMenu] = useState<{ x: number; y: number } | null>(null)
  const [zoomHint, setZoomHint] = useState(false)
  useEffect(() => {
    if (!zoomHint) return
    const t = window.setTimeout(() => setZoomHint(false), 3500)
    return () => window.clearTimeout(t)
  }, [zoomHint])
  const [hasStartView, setHasStartView] = useState(() => Boolean(getStartView(projectKey)))
  useEffect(() => {
    setHasStartView(Boolean(getStartView(projectKey)))
    setStartMenu(null)
  }, [projectKey])
  useEffect(() => {
    if (!startMenu) return
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return
      const t = e.target as HTMLElement | null
      if (e.type === 'pointerdown' && t?.closest('[data-start-menu],[data-testid="map-start-view"]')) return
      setStartMenu(null)
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('keydown', close)
    }
  }, [startMenu])
  useEffect(() => {
    const btn = containerRef.current?.parentElement?.querySelector<HTMLButtonElement>('[data-testid="map-start-view"]')
    if (!btn) return
    btn.style.color = hasStartView ? 'var(--color-accent)' : ''
    btn.querySelector('path')?.setAttribute('fill', hasStartView ? 'currentColor' : 'none')
    btn.title = hasStartView ? 'Opens at your saved view' : 'Where this model opens'
  })
  const editingRef = useRef(editing)
  editingRef.current = editing
  const saveStartView = () => {
    const map = mapRef.current
    if (!map) return
    const c = map.getCenter()
    setStartView(projectKey, { longitude: c.lng, latitude: c.lat, zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() })
    setHasStartView(true)
    setStartMenu(null)
  }
  const useWholeModel = () => {
    setStartView(projectKey, null)
    setHasStartView(false)
    setStartMenu(null)
  }
  const mapRef = useRef<MapLibreMap | null>(null)
  const dragNodeIdRef = useRef<string | null>(null)
  const profileHoverRef = useRef<string | null>(null)
  const geomEditorRef = useRef<GeometryEditor | null>(null)
  const [geomHint, setGeomHint] = useState<string | null>(null)
  const geomEditing = () => Boolean(geomEditorRef.current?.active)
  const middlePanRef = useRef({ active: false, lastX: 0, lastY: 0 })
  const hoverRafRef = useRef<number | null>(null)
  const hoverElRef = useRef<HTMLDivElement | null>(null)
  const setHover = (h: { x: number; y: number; id: string; kind: string; value?: string } | null) => {
    const el = hoverElRef.current
    if (!el) return
    if (!h || getPref('map-hover-info', '1') === '0') {
      el.style.display = 'none'
      return
    }
    el.style.display = 'block'
    el.style.left = `${h.x + 14}px`
    el.style.top = `${h.y + 14}px`
    ;(el.children[0] as HTMLElement).textContent = h.id
    ;(el.children[1] as HTMLElement).textContent = h.kind
    ;(el.children[2] as HTMLElement).textContent = h.value ?? ''
  }
  const customTilesRef = useRef(customTilesUrl)
  customTilesRef.current = customTilesUrl
  const thematicRef = useRef(thematic)
  thematicRef.current = thematic
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const scaleRef = useRef<maplibregl.ScaleControl | null>(null)
  const layerStyleRef = useRef(layerStyle)
  layerStyleRef.current = layerStyle
  const unitsRef = useRef(lengthUnitScale)
  unitsRef.current = lengthUnitScale
  const projectKeyRef = useRef(projectKey)
  projectKeyRef.current = projectKey
  /** Fit extent once network data is ready after open / toolbar request */
  const pendingFitRef = useRef(true)
  /** Project path we last successfully fitted — avoids fitting stale network on switch */
  const lastFittedProjectRef = useRef<string | null>(null)
  /** A model was just opened while this map showed another: the network it showed, which the fit
   *  must wait past (the web app keeps the same project key for every model it opens). */
  const staleNetworkRef = useRef<number | null>(null)
  const networkUpdatedAtRef = useRef(networkUpdatedAt)
  networkUpdatedAtRef.current = networkUpdatedAt

  const lassoRef = useRef({ on: lasso, end: onLassoEnd })
  lassoRef.current = { on: lasso, end: onLassoEnd }
  const handlersRef = useRef({
    onSelect,
    onBoxSelect,
    onContextMenu,
    onProfileNodePick,
    onProfileHoverNode,
    onNodeDragEnd,
    onGeomEditEnd,
    profilePickMode,
    networkCrs: network.crs,
    drawMode,
    pendingLinkFromId,
    polygonDraft,
    meshAoiDraft,
    onCreateNode,
    onCreateLink,
    onLinkFromPicked,
    onPolygonDraftChange,
    onCreateSubcatchment,
    onRequestDelete,
    onMeshAoiDraftChange,
    onMeshAoiComplete,
    onSelectBoundary,
    onSelectTriangle,
    compactMeshWgs,
    useCustomMesh: false as boolean,
    allowTrianglePick: true as boolean,
    measuring: false as boolean,
  })

  handlersRef.current = {
    onSelect,
    onBoxSelect,
    onContextMenu,
    onProfileNodePick,
    onProfileHoverNode,
    onNodeDragEnd,
    onGeomEditEnd,
    profilePickMode,
    networkCrs: network.crs,
    drawMode,
    pendingLinkFromId,
    polygonDraft,
    meshAoiDraft,
    onCreateNode,
    onCreateLink,
    onLinkFromPicked,
    onPolygonDraftChange,
    onCreateSubcatchment,
    onRequestDelete,
    onMeshAoiDraftChange,
    onMeshAoiComplete,
    onSelectBoundary,
    onSelectTriangle,
    compactMeshWgs,
    useCustomMesh: false,
    allowTrianglePick,
    measuring: measureMode != null,
  }

  const wgsGeojson = useMemo(
    () => reprojectGeoJson(network.geojson, network.crs),
    [network.geojson, network.crs],
  )
  const wgsGeojsonRef = useRef(wgsGeojson)
  wgsGeojsonRef.current = wgsGeojson
  // Start (or replace) a move / reshape / reconnect; drop it when the page clears it.
  useEffect(() => {
    const ed = geomEditorRef.current
    if (!ed) return
    if (geomEdit) ed.start(geomEdit)
    else ed.stop()
  }, [geomEdit])
  const scenarioOverlay = useMemo(
    () => (scenarioChanges ? { ...scenarioChanges, ghosts: scenarioChanges.ghosts ? reprojectGeoJson(scenarioChanges.ghosts, network.crs) : null } : null),
    [scenarioChanges, network.crs],
  )
  const networkRef = useRef(network)
  const projectInfo = useQuery({ queryKey: ['project'], queryFn: api.currentProject, staleTime: 30_000 })
  const crsAreaRef = useRef<[number, number, number, number] | null>(null)
  crsAreaRef.current = projectInfo.data?.crs_area ?? null
  const emptyBoundsRef = useRef(emptyBounds)
  emptyBoundsRef.current = emptyBounds
  const fitInsetRef = useRef(fitInsetRight)
  fitInsetRef.current = fitInsetRight
  const fitRight = (map: maplibregl.Map) => 56 + (map.getContainer().clientWidth > 800 ? fitInsetRef.current : 0)
  // Topo contours in feet for US-unit models, metres otherwise.
  const topoFeetRef = useRef(true)
  topoFeetRef.current = ['CFS', 'GPM', 'MGD'].includes(String(projectInfo.data?.flow_units ?? 'CFS').toUpperCase())
  networkRef.current = network

  const wgsMesh = meshGeoJson ?? null
  const meshDataRef = useRef(wgsMesh)
  meshDataRef.current = wgsMesh
  /** Last mesh identity loaded into MapLibre (geometry only). */
  const lastLoadedMeshRef = useRef<FeatureCollection | null>(null)
  /** Last 2D depth period applied onto the shared mesh features. */
  const lastAppliedPeriodRef = useRef<number | null>(null)
  /** Last values array reference applied (detects new period payloads). */
  const lastAppliedValuesRef = useRef<number[] | null>(null)
  /** Bumps so a deferred visibility-show from an older apply is ignored. */
  const depthApplyGenRef = useRef(0)
  const customMeshLayerRef = useRef<Mesh2DCustomLayer | null>(null)
  const network3dLayerRef = useRef<Network3DCustomLayer | null>(null)
  const network3dPitchedRef = useRef(false)

  // The page passes a compact mesh for large meshes, and for any mesh while the water look is on.
  const useCustomMesh = Boolean(compactMeshWgs) && (compactMeshWgs?.triangles.length ?? 0) > 0

  handlersRef.current.useCustomMesh = useCustomMesh
  handlersRef.current.compactMeshWgs = compactMeshWgs
  handlersRef.current.onSelectTriangle = onSelectTriangle
  handlersRef.current.allowTrianglePick = allowTrianglePick

  /** The 2D mesh's WGS84 bounds, from whichever form it was loaded in (small: GeoJSON, large: compact). */
  const compactMeshRef = useRef(compactMeshWgs)
  compactMeshRef.current = compactMeshWgs
  const currentMeshBounds = (): [[number, number], [number, number]] | null => {
    if (meshDataRef.current) return geoJsonWgsBounds(meshDataRef.current)
    const c = compactMeshRef.current
    if (!c?.vertices?.length) return null
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
    for (const v of c.vertices) {
      if (!Number.isFinite(v[0]) || !Number.isFinite(v[1])) continue
      if (v[0] < w) w = v[0]
      if (v[0] > e) e = v[0]
      if (v[1] < s) s = v[1]
      if (v[1] > n) n = v[1]
    }
    return e > w && n > s ? [[w, s], [e, n]] : null
  }
  /** The last fit's bounds left out the 2D mesh, which hadn't loaded yet (WGS84 [[w, s], [e, n]]). */
  const fitWithoutMeshRef = useRef<[[number, number], [number, number]] | null>(null)
  const applyPendingFit = () => {
    if (!pendingFitRef.current) return
    const map = mapRef.current
    if (!map) return
    // Don't wait on raster tiles — only the style must be ready
    if (!styleReady(map)) {
      map.once('idle', () => applyPendingFitRef.current())
      return
    }
    // Still the last model's network: the new one is on its way.
    if (staleNetworkRef.current != null && networkUpdatedAtRef.current === staleNetworkRef.current) return
    staleNetworkRef.current = null

    // A model the user just opened: fly there from where the map was (not on a reload, which jumps).
    const flyToModel = takeModelOpenFly()
    const reduceMotion = !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    /** Long hops (another town or country) get a longer flight, so the zoom out and in reads. */
    const flightMs = (lng: number, lat: number) => {
      if (reduceMotion) return 0
      const c = map.getCenter()
      const far = Math.abs(c.lng - lng) > 0.5 || Math.abs(c.lat - lat) > 0.5
      return far ? 2200 : 1000
    }

    // Opening the project (not a click on the extent button): go to the view
    // the user saved for it, if there is one.
    // A share link's view comes first, once.
    const startView = !fitAnimatedRef.current ? (takeSharedView() ?? getStartView(projectKeyRef.current)) : null
    if (startView) {
      fitWithoutMeshRef.current = null
      pendingFitRef.current = false
      lastFittedProjectRef.current = projectKeyRef.current
      map.resize()
      map.stop()
      const view = { center: [startView.longitude, startView.latitude] as [number, number], zoom: startView.zoom, bearing: startView.bearing ?? 0, pitch: startView.pitch ?? 0 }
      const ms = flyToModel ? flightMs(startView.longitude, startView.latitude) : 0
      if (ms > 0) map.flyTo({ ...view, duration: ms, essential: true })
      else map.jumpTo(view)
      return
    }
    const featureBounds = geoJsonWgsBounds(wgsGeojsonRef.current)
    const meshBounds = currentMeshBounds()
    let swNe: [[number, number], [number, number]] | null = featureBounds
    if (meshBounds) {
      if (!swNe) {
        swNe = meshBounds
      } else {
        swNe = [
          [
            Math.min(swNe[0][0], meshBounds[0][0]),
            Math.min(swNe[0][1], meshBounds[0][1]),
          ],
          [
            Math.max(swNe[1][0], meshBounds[1][0]),
            Math.max(swNe[1][1], meshBounds[1][1]),
          ],
        ]
      }
    }
    // An empty model has no real extent: its bounds sit at coordinate (0, 0),
    // which for most projected CRSs is open ocean (UTM 32N: the Gulf of
    // Guinea). Show the CRS's own area of use instead, or the world.
    const empty = !featureBounds && !meshBounds && !(wgsGeojsonRef.current?.features?.length)
    if (empty) {
      const area = crsAreaRef.current
      pendingFitRef.current = false
      lastFittedProjectRef.current = projectKeyRef.current
      map.resize()
      map.stop()
      if (basemapModeRef.current === 'projected') {
        // A plain grid has no place to find: open at a scale for drawing a
        // sewer (about 2 m a pixel), around a round grid coordinate.
        const [lng, lat] = projectToWgs84(500000, 5500000, networkRef.current.crs || undefined)
        map.jumpTo({ center: [lng, lat], zoom: 16 })
      } else if (emptyBoundsRef.current) {
        map.fitBounds(emptyBoundsRef.current, { padding: { top: 56, bottom: 56, left: 56, right: fitRight(map) }, animate: false, maxZoom: 17 })
      } else if (area && area[2] > area[0] && area[3] > area[1]) {
        map.fitBounds(
          [
            [area[0], Math.max(area[1], -56)],
            [area[2], Math.min(area[3], 72)],
          ],
          { padding: 40, animate: false, maxZoom: 9 },
        )
      } else {
        map.jumpTo({ center: [0, 20], zoom: 1.5 })
      }
      return
    }
    if (!swNe && networkRef.current.bounds) {
      swNe = boundsToWgs84(networkRef.current.bounds, networkRef.current.crs)
    }
    if (!swNe) return
    fitWithoutMeshRef.current = meshBounds ? null : swNe

    const [[minLng, minLat], [maxLng, maxLat]] = swNe
    // Degenerate / empty → skip (keep pending)
    if (!(maxLng > minLng) || !(maxLat > minLat)) {
      if (Math.abs(maxLng - minLng) < 1e-9 && Math.abs(maxLat - minLat) < 1e-9) {
        pendingFitRef.current = false
        lastFittedProjectRef.current = projectKeyRef.current
        map.jumpTo({ center: [minLng, minLat], zoom: 16 })
        return
      }
    }

    pendingFitRef.current = false
    lastFittedProjectRef.current = projectKeyRef.current
    map.resize()
    map.stop()
    map.fitBounds(
      [
        [minLng, minLat],
        [maxLng, maxLat],
      ],
      {
        // In Edit mode the tools dock covers the bottom of the map.
        padding: { top: 56, bottom: editingRef.current ? 104 : 56, left: 56, right: fitRight(map) },
        duration: flyToModel ? flightMs((minLng + maxLng) / 2, (minLat + maxLat) / 2) : fitAnimatedRef.current ? 500 : 0,
        maxZoom: 17,
        essential: flyToModel,
      },
    )
    fitAnimatedRef.current = false
  }
  /** The next fit was asked for by the user: move there instead of jumping. */
  const fitAnimatedRef = useRef(false)
  const applyPendingFitRef = useRef(applyPendingFit)
  applyPendingFitRef.current = applyPendingFit
  // Geometry + optional per-period result properties on features.
  const displayGeojson = useMemo(() => {
    if (resultsSymbology && snapshot) {
      return enrichWithSnapshot(wgsGeojson, snapshot)
    }
    return wgsGeojson
  }, [wgsGeojson, snapshot, resultsSymbology])
  const { nodes, links, subs } = useMemo(() => splitByType(displayGeojson), [displayGeojson])
  // The same features without results: stays put from period to period, for what only needs the geometry.
  const geom = useMemo(() => splitByType(wgsGeojson), [wgsGeojson])
  const subOutlets = useMemo(() => subcatchmentOutletLines(geom.nodes, geom.subs), [geom])
  const depthMax = Math.max(
    symbologyExtents?.depthMax ?? snapshot?.node_depth_max ?? 0.01,
    0.01,
  )
  const flowMax = Math.max(
    symbologyExtents?.flowMax ?? snapshot?.link_flow_max ?? 0.01,
    0.01,
  )
  const [geomSyncTick, setGeomSyncTick] = useState(0)
  const backgroundLayersRef = useRef<GisLayer[]>([])
  const flowRatios = useMemo(
    () => (showFlowAnim && showLinks ? buildFlowRatios(links, snapshot, flowMax) : null),
    [showFlowAnim, showLinks, links, snapshot, flowMax],
  )
  const runoffMax = Math.max(
    symbologyExtents?.runoffMax ?? snapshot?.subcatchment_runoff_max ?? 0.01,
    0.01,
  )
  const twodDepthMax = Math.max(
    symbologyExtents?.twodDepthMax ??
      twodBinarySnapshot?.value_max ??
      twodSnapshot?.value_max ??
      0.01,
    0.01,
  )
  const extentView = useMemo(() => {
    if (network.bounds) return boundsToViewState(network.bounds, network.crs)
    return { longitude: 10.35, latitude: 55.35, zoom: 12 }
  }, [network.bounds, network.crs])

  const initialCamera = useMemo(() => {
    // A model was just opened: start where the last one was shown and fly over.
    const last = modelOpenFlyPending() ? getLastShownCamera() : null
    if (last) return last
    const saved = getSavedCamera(projectKey)
    if (saved) return saved
    return { ...extentView, bearing: 0, pitch: 0 }
    // Only for first mount of this map instance
  }, [])

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: emptyStyle(basemap),
      center: [initialCamera.longitude, initialCamera.latitude],
      zoom: initialCamera.zoom,
      bearing: initialCamera.bearing ?? 0,
      pitch: initialCamera.pitch ?? 0,
      attributionControl: isLightBasemap(basemap) ? {} : false,
      dragRotate: true,
      pitchWithRotate: true,
      touchPitch: true,
      maxPitch: 85,
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-left')
    map.addControl(
      new OrientationControl(() => {
        fitAnimatedRef.current = true
        pendingFitRef.current = true
        lastFittedProjectRef.current = null
        applyPendingFitRef.current()
      }, (anchor) => {
        const r = anchor.getBoundingClientRect()
        const box = containerRef.current?.getBoundingClientRect()
        setStartMenu((open) => (open ? null : { x: r.right - (box?.left ?? 0) + 8, y: r.top - (box?.top ?? 0) }))
      }),
      'top-left',
    )
    const scale = new maplibregl.ScaleControl({ maxWidth: 110, unit: unitsRef.current !== 1 ? 'imperial' : 'metric' })
    map.addControl(scale, 'bottom-left')
    scaleRef.current = scale
    mapRef.current = map
    // Screen recordings for the website drive the camera through this (only when the page asks for it).
    if (typeof location !== 'undefined' && /[?&]capture\b/.test(location.search)) (window as unknown as { __ssMap?: unknown }).__ssMap = map
    setCurrentMap(map)
    // Fewer pixels while the camera moves or results play, on high-DPI screens.
    const detachMotion = attachMotionResolution(map)
    if (import.meta.env.DEV || localStorage.getItem("saturday-swmm.debug") === "1") {
      ;(window as unknown as { __ssMap?: maplibregl.Map }).__ssMap = map
    }

    geomEditorRef.current = new GeometryEditor(map, {
      toWgs: (x, y) => projectToWgs84(x, y, networkRef.current.crs || undefined) as [number, number],
      toProject: (lng, lat) => wgs84ToProject(lng, lat, handlersRef.current.networkCrs) as [number, number],
      wgsNetwork: () => wgsGeojsonRef.current,
      projNetwork: () => networkRef.current.geojson,
      onEnd: (c) => handlersRef.current.onGeomEditEnd?.(c),
      onHint: setGeomHint,
    })

    const canvas = map.getCanvas()
    const blockContextMenu = (e: Event) => e.preventDefault()
    canvas.addEventListener('contextmenu', blockContextMenu)

    const persistCamera = () => {
      const c = map.getCenter()
      saveCamera(projectKeyRef.current, {
        longitude: c.lng,
        latitude: c.lat,
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      })
    }
    map.on('moveend', persistCamera)

    map.on('load', () => {
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)
      // The data the map was created with may be stale by now (results for the
      // shown time step often arrive while the style loads), so let the geometry
      // sync effect push the current features rather than this closure's.
      setGeomSyncTick((t) => t + 1)
      if (meshDataRef.current) {
        ;(map.getSource('mesh-2d') as GeoJSONSource)?.setData(meshDataRef.current)
      }
      map.getCanvas().style.cursor = 'grab'
      // Fit as soon as style is up (network may arrive later via effect)
      requestAnimationFrame(() => applyPendingFitRef.current())
    })

    const selectableLayers = () =>
      [
        'mesh-boundaries',
        'mesh-boundaries-hit',
        'nodes',
        'nodes-hit',
        'links',
        'links-hit',
        'subs-fill',
        'mesh-2d-fill',
      ].filter((id) => Boolean(map.getLayer(id)))

    const pickFeature = (point: maplibregl.PointLike) => {
      const feats = map.queryRenderedFeatures(point, { layers: selectableLayers() })
      const boundary = feats.find((f) => f.properties?.object_type === '2d_boundary')
      if (boundary) return boundary
      const node = feats.find((f) => f.properties?.object_type === 'node')
      if (node) return node
      const link = feats.find((f) => f.properties?.object_type === 'link')
      if (link) return link
      const sub = feats.find((f) => f.properties?.object_type === 'subcatchment')
      if (sub) return sub
      return feats.find((f) => f.properties?.object_type === 'triangle') ?? null
    }

    const pickTriangleIndex = (lng: number, lat: number, point: maplibregl.PointLike) => {
      const h = handlersRef.current
      // Prefer GeoJSON fill hit when that layer is queryable (small meshes).
      const f = pickFeature(point)
      if (f?.properties?.object_type === 'triangle') {
        const ti = Number(f.properties.triangle_index ?? f.properties.id)
        return Number.isFinite(ti) ? ti : null
      }
      // Large-mesh custom layer: geometric pick against compact WGS84 mesh.
      if (h.useCustomMesh && h.compactMeshWgs) {
        return findTriangleAt(lng, lat, h.compactMeshWgs)
      }
      return null
    }

    // Clicking a background GIS feature shows its attributes.
    let gisPopup: maplibregl.Popup | null = null
    const showGisFeature = (point: maplibregl.PointLike, lngLat: maplibregl.LngLat) => {
      gisPopup?.remove()
      gisPopup = null
      const ids = gisVectorLayerIds(map).filter((id) => map.getLayoutProperty(id, 'visibility') !== 'none')
      if (!ids.length) return
      const hit = map.queryRenderedFeatures(point, { layers: ids })[0]
      if (!hit) return
      const layerId = String(hit.layer.id).replace(/^bg-vec-(fill|line|pt)-/, '')
      const layer = backgroundLayersRef.current.find((l) => l.id === layerId)
      const el = document.createElement('div')
      el.className = 'ss-gis-popup'
      const h = document.createElement('div')
      h.className = 'ss-gis-popup-title'
      h.textContent = layer?.name ?? 'Feature'
      el.appendChild(h)
      const entries = Object.entries(hit.properties ?? {}).filter(([, v]) => v !== null && v !== '' && typeof v !== 'object')
      const table = document.createElement('table')
      for (const [k, v] of entries.slice(0, 24)) {
        const tr = table.insertRow()
        tr.insertCell().textContent = k
        tr.insertCell().textContent = typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v)
      }
      if (!entries.length) {
        const p = document.createElement('p')
        p.textContent = 'No attributes'
        el.appendChild(p)
      } else el.appendChild(table)
      if (entries.length > 24) {
        const p = document.createElement('p')
        p.textContent = `and ${entries.length - 24} more`
        el.appendChild(p)
      }
      gisPopup = new maplibregl.Popup({ closeButton: true, maxWidth: '320px', className: 'ss-gis-popup-wrap' }).setLngLat(lngLat).setDOMContent(el).addTo(map)
    }

    map.on('click', (e) => {
      if (handlersRef.current.measuring || geomEditing()) return
      const h = handlersRef.current
      const mode = h.drawMode

      // Far out, one click spans kilometres: zoom in on it first so elements
      // land at a usable size and spacing.
      if (mode.startsWith('add-') && mode !== 'add-conduit') {
        if (map.getZoom() < 13 && !(mode === 'add-subcatchment' && h.polygonDraft.length)) {
          map.easeTo({ center: e.lngLat, zoom: Math.max(16, map.getZoom()), duration: 600 })
          setZoomHint(true)
          return
        }
      }
      if (mode.startsWith('add-') && mode !== 'add-conduit' && mode !== 'add-subcatchment') {
        const kind = mode.replace('add-', '') as NodeKind
        const [x, y] = wgs84ToProject(e.lngLat.lng, e.lngLat.lat, h.networkCrs)
        h.onCreateNode?.(kind, x, y)
        return
      }

      if (mode === 'add-conduit') {
        const feats = map.queryRenderedFeatures(e.point, {
          layers: ['nodes', 'nodes-hit'].filter((id) => Boolean(map.getLayer(id))),
        })
        const node = feats.find((f) => f.properties?.object_type === 'node')
        if (!node?.properties) return
        const id = String(node.properties.id)
        if (!h.pendingLinkFromId) {
          h.onLinkFromPicked?.(id)
          return
        }
        if (h.pendingLinkFromId === id) return
        h.onCreateLink?.(h.pendingLinkFromId, id)
        h.onLinkFromPicked?.(null)
        return
      }

      if (mode === 'add-subcatchment') {
        const coord: Position = [e.lngLat.lng, e.lngLat.lat]
        const next = [...h.polygonDraft, coord]
        h.onPolygonDraftChange?.(next)
        return
      }

      if (mode === 'draw-mesh-aoi' || drawsLine(mode)) {
        const coord: Position = [e.lngLat.lng, e.lngLat.lat]
        const next = [...(h.meshAoiDraft ?? []), coord]
        h.onMeshAoiDraftChange?.(next)
        return
      }

      if (mode === 'delete') {
        const f = pickFeature(e.point)
        if (!f?.properties) return
        const ot = String(f.properties.object_type)
        if (ot === 'triangle' || ot === '2d_boundary') return
        h.onRequestDelete?.({
          object_type: ot as NonNullable<Selection>['object_type'],
          id: String(f.properties.id),
        })
        return
      }

      // Shift-clicks in select mode go through the box-select handler.
      if (e.originalEvent.shiftKey && h.onBoxSelect && !h.profilePickMode) return
      const f = pickFeature(e.point)
      if (f?.properties && String(f.properties.object_type) === '2d_boundary') {
        h.onSelect(null)
        h.onSelectTriangle?.(null)
        h.onSelectBoundary?.(String(f.properties.id))
        return
      }
      if (f?.properties) {
        const object_type = String(f.properties.object_type)
        if (
          object_type === 'node' ||
          object_type === 'link' ||
          object_type === 'subcatchment'
        ) {
          h.onSelectBoundary?.(null)
          h.onSelectTriangle?.(null)
          const id = String(f.properties.id)
          if (h.profilePickMode && object_type === 'node' && h.onProfileNodePick) {
            h.onProfileNodePick(id, { shift: e.originalEvent.shiftKey })
            return
          }
          h.onSelect({ object_type, id }, { additive: additiveEvent(e.originalEvent) })
          return
        }
      }

      const tri =
        h.allowTrianglePick !== false
          ? pickTriangleIndex(e.lngLat.lng, e.lngLat.lat, e.point)
          : null
      if (tri != null) {
        h.onSelect(null)
        h.onSelectBoundary?.(null)
        h.onSelectTriangle?.(tri)
        return
      }

      if (additiveEvent(e.originalEvent)) return // keep the selection when Shift/Ctrl-clicking empty map
      showGisFeature(e.point, e.lngLat)
      h.onSelect(null)
      h.onSelectBoundary?.(null)
      h.onSelectTriangle?.(null)
    })

    // ---- right-click menu (ignored when the right button dragged to rotate/tilt)
    let rightDown: { x: number; y: number } | null = null
    map.on('mousedown', (e) => {
      if (handlersRef.current.measuring) return
      if (e.originalEvent.button === 2) rightDown = { x: e.point.x, y: e.point.y }
    })
    map.on('mouseup', (e) => {
      if (handlersRef.current.measuring) return
      if (e.originalEvent.button !== 2 || !rightDown) return
      if (geomEditing()) {
        rightDown = null
        return
      }
      const moved = Math.hypot(e.point.x - rightDown.x, e.point.y - rightDown.y)
      rightDown = null
      const h = handlersRef.current
      if (moved > 4 || !h.onContextMenu) return
      const f = pickFeature(e.point)
      const ot = String(f?.properties?.object_type ?? '')
      const target =
        f?.properties && (ot === 'node' || ot === 'link' || ot === 'subcatchment')
          ? ({ object_type: ot, id: String(f.properties.id) } as NonNullable<Selection>)
          : null
      const [x, y] = wgs84ToProject(e.lngLat.lng, e.lngLat.lat, h.networkCrs)
      const r = map.getContainer().getBoundingClientRect()
      h.onContextMenu({ target, lngLat: [e.lngLat.lng, e.lngLat.lat], xy: [x, y], point: { x: e.point.x + r.left, y: e.point.y + r.top } })
    })

    // ---- Shift-drag box selection (replaces MapLibre's shift box-zoom)
    map.boxZoom.disable()
    const container = map.getCanvasContainer()
    let box: { start: maplibregl.Point; el: HTMLDivElement; additive: boolean } | null = null
    const pos = (ev: MouseEvent) => {
      const r = container.getBoundingClientRect()
      return new maplibregl.Point(ev.clientX - r.left - container.clientLeft, ev.clientY - r.top - container.clientTop)
    }
    const onBoxMove = (ev: MouseEvent) => {
      if (!box) return
      const p = pos(ev)
      const minX = Math.min(box.start.x, p.x)
      const minY = Math.min(box.start.y, p.y)
      Object.assign(box.el.style, {
        transform: `translate(${minX}px, ${minY}px)`,
        width: `${Math.abs(p.x - box.start.x)}px`,
        height: `${Math.abs(p.y - box.start.y)}px`,
      })
    }
    const onBoxUp = (ev: MouseEvent) => {
      document.removeEventListener('mousemove', onBoxMove)
      document.removeEventListener('mouseup', onBoxUp)
      if (!box) return
      const p = pos(ev)
      const b = box
      box = null
      b.el.remove()
      map.dragPan.enable()
      if (Math.abs(p.x - b.start.x) < 4 && Math.abs(p.y - b.start.y) < 4) {
        // No drag: a Shift-click (the map's own click handler skips these).
        const f = pickFeature(p)
        const ot = String(f?.properties?.object_type ?? '')
        if (f?.properties && (ot === 'node' || ot === 'link' || ot === 'subcatchment'))
          handlersRef.current.onSelect({ object_type: ot, id: String(f.properties.id) } as NonNullable<Selection>, { additive: true, range: !(ev.ctrlKey || ev.metaKey) })
        return
      }
      const feats = map.queryRenderedFeatures([b.start, p], {
        layers: ['nodes', 'nodes-hit', 'links', 'links-hit', 'subs-fill'].filter((id) => Boolean(map.getLayer(id))),
      })
      const seen = new Set<string>()
      const items: NonNullable<Selection>[] = []
      for (const f of feats) {
        const ot = String(f.properties?.object_type ?? '')
        if (ot !== 'node' && ot !== 'link' && ot !== 'subcatchment') continue
        const key = `${ot}:${f.properties?.id}`
        if (seen.has(key)) continue
        seen.add(key)
        items.push({ object_type: ot, id: String(f.properties?.id) } as NonNullable<Selection>)
      }
      handlersRef.current.onBoxSelect?.(items, b.additive)
    }
    // ---- Lasso: a freehand loop; what falls inside is selected.
    let loop: { pts: maplibregl.Point[]; svg: SVGSVGElement; path: SVGPathElement; additive: boolean } | null = null
    const onLassoMove = (ev: MouseEvent) => {
      if (!loop) return
      const p = pos(ev)
      const last = loop.pts[loop.pts.length - 1]
      if (Math.hypot(p.x - last.x, p.y - last.y) < 3) return
      loop.pts.push(p)
      loop.path.setAttribute('d', `M${loop.pts.map((q) => `${q.x},${q.y}`).join('L')}Z`)
    }
    const onLassoUp = () => {
      document.removeEventListener('mousemove', onLassoMove)
      document.removeEventListener('mouseup', onLassoUp)
      if (!loop) return
      const l = loop
      loop = null
      l.svg.remove()
      map.dragPan.enable()
      lassoRef.current.end?.()
      if (l.pts.length < 3) return
      const ring = l.pts.map((q) => [q.x, q.y] as [number, number])
      const xs = ring.map((q) => q[0])
      const ys = ring.map((q) => q[1])
      const feats = map.queryRenderedFeatures(
        [new maplibregl.Point(Math.min(...xs), Math.min(...ys)), new maplibregl.Point(Math.max(...xs), Math.max(...ys))],
        { layers: ['nodes', 'nodes-hit', 'links', 'links-hit', 'subs-fill'].filter((id) => Boolean(map.getLayer(id))) },
      )
      const inside = (c: number[]) => {
        const q = map.project(c as [number, number])
        return pointInRing([q.x, q.y], ring)
      }
      const seen = new Set<string>()
      const items: NonNullable<Selection>[] = []
      for (const f of feats) {
        const ot = String(f.properties?.object_type ?? '')
        if (ot !== 'node' && ot !== 'link' && ot !== 'subcatchment') continue
        const key = `${ot}:${f.properties?.id}`
        if (seen.has(key)) continue
        const g = f.geometry
        // Nodes by their point, pipes by their middle, areas by their centre.
        let hit = false
        if (g.type === 'Point') hit = inside(g.coordinates)
        else if (g.type === 'LineString' && g.coordinates.length) {
          const a = g.coordinates[0], b = g.coordinates[g.coordinates.length - 1]
          hit = inside(g.coordinates.length > 2 ? g.coordinates[Math.floor(g.coordinates.length / 2)] : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2])
        } else if (g.type === 'Polygon' && g.coordinates[0]?.length) {
          const r = g.coordinates[0]
          hit = inside([r.reduce((t, c) => t + c[0], 0) / r.length, r.reduce((t, c) => t + c[1], 0) / r.length])
        }
        if (!hit) continue
        seen.add(key)
        items.push({ object_type: ot, id: String(f.properties?.id) } as NonNullable<Selection>)
      }
      handlersRef.current.onBoxSelect?.(items, l.additive)
    }
    container.addEventListener(
      'mousedown',
      (ev: MouseEvent) => {
        const h = handlersRef.current
        const wantLasso = lassoRef.current.on || (ev.shiftKey && ev.altKey)
        if (!wantLasso || h.measuring || geomEditing() || ev.button !== 0 || !h.onBoxSelect || h.profilePickMode) return
        ev.preventDefault()
        ev.stopImmediatePropagation()
        map.dragPan.disable()
        const NS = 'http://www.w3.org/2000/svg'
        const svg = document.createElementNS(NS, 'svg')
        svg.setAttribute('class', 'pointer-events-none absolute left-0 top-0 z-10 h-full w-full')
        const path = document.createElementNS(NS, 'path')
        path.setAttribute('fill', 'rgba(56,189,248,0.15)')
        path.setAttribute('stroke', '#38bdf8')
        path.setAttribute('stroke-width', '1.5')
        path.setAttribute('stroke-dasharray', '5 3')
        svg.appendChild(path)
        container.appendChild(svg)
        loop = { pts: [pos(ev)], svg, path, additive: ev.ctrlKey || ev.metaKey }
        document.addEventListener('mousemove', onLassoMove)
        document.addEventListener('mouseup', onLassoUp)
      },
      true,
    )
    container.addEventListener(
      'mousedown',
      (ev: MouseEvent) => {
        const h = handlersRef.current
        if (loop) return
        if (h.measuring || geomEditing() || !ev.shiftKey || ev.button !== 0 || h.drawMode !== 'select' || !h.onBoxSelect || h.profilePickMode) return
        ev.preventDefault()
        ev.stopPropagation()
        map.dragPan.disable()
        const el = document.createElement('div')
        el.className = 'pointer-events-none absolute left-0 top-0 z-10 rounded-sm border border-sky-400 bg-sky-400/15'
        container.appendChild(el)
        box = { start: pos(ev), el, additive: ev.ctrlKey || ev.metaKey }
        document.addEventListener('mousemove', onBoxMove)
        document.addEventListener('mouseup', onBoxUp)
      },
      true,
    )

    map.on('dblclick', (e) => {
      if (handlersRef.current.measuring || geomEditing()) return
      const h = handlersRef.current
      if (h.drawMode === 'add-subcatchment') {
        e.preventDefault()
        if (h.polygonDraft.length >= 3) {
          h.onCreateSubcatchment?.(h.polygonDraft)
        }
        return
      }
      if (h.drawMode === 'draw-mesh-aoi' || drawsLine(h.drawMode)) {
        e.preventDefault()
        const draft = h.meshAoiDraft ?? []
        // A double-click adds its point twice (two clicks): a channel or road line needs two others.
        if (draft.length < (drawsLine(h.drawMode) ? 2 : 3)) return
        const ring = draft.map(([lng, lat]) =>
          wgs84ToProject(lng, lat, h.networkCrs),
        )
        h.onMeshAoiComplete?.(ring)
      }
    })

    map.on('mousemove', (e) => {
      if (handlersRef.current.measuring) return
      if (geomEditing()) {
        setHover(null)
        return
      }
      if (dragNodeIdRef.current || middlePanRef.current.active) return
      if (e.originalEvent.buttons !== 0) return
      const point = e.point
      if (hoverRafRef.current != null) return
      hoverRafRef.current = requestAnimationFrame(() => {
        hoverRafRef.current = null
        const h = handlersRef.current
        if (h.profilePickMode && h.drawMode === 'select') {
          const f = pickFeature(point)
          const id = f?.properties?.object_type === 'node' ? String(f.properties.id) : null
          map.getCanvas().style.cursor = id ? 'pointer' : 'crosshair'
          if (id !== profileHoverRef.current) {
            profileHoverRef.current = id
            h.onProfileHoverNode?.(id)
          }
          return
        }
        if (h.profilePickMode || h.drawMode !== 'select') {
          map.getCanvas().style.cursor = 'crosshair'
          return
        }
        const f = pickFeature(point)
        map.getCanvas().style.cursor = f ? 'pointer' : 'grab'
        const ot = f?.properties?.object_type
        if (!f || !['node', 'link', 'subcatchment'].includes(String(ot))) {
          setHover(null)
          return
        }
        const p = f.properties as Record<string, unknown>
        const id = String(p.id ?? '')
        const kind = String(p.node_kind ?? p.link_kind ?? 'subcatchment')
        const snap = snapshotRef.current
        const us = unitsRef.current !== 1
        let value: string | undefined
        if (snap) {
          if (ot === 'node') {
            const i = snap.node_ids.indexOf(id)
            if (i >= 0) value = `Depth ${(snap.node_depths[i] ?? 0).toFixed(2)} ${us ? 'ft' : 'm'}`
          } else if (ot === 'link') {
            const i = snap.link_ids.indexOf(id)
            if (i >= 0) value = `Flow ${(snap.link_flows[i] ?? 0).toFixed(3)}`
          } else {
            const i = (snap.subcatchment_ids ?? []).indexOf(id)
            if (i >= 0) value = `Runoff ${(snap.subcatchment_runoffs?.[i] ?? 0).toFixed(3)}`
          }
        } else if (ot === 'node' && p.max_depth != null) {
          value = `Max depth ${p.max_depth}`
        } else if (ot === 'link' && p.diameter != null) {
          value = `Size ${p.diameter}`
        }
        setHover({ x: point.x, y: point.y, id, kind, value })
      })
    })
    map.on('mouseout', () => {
      setHover(null)
      if (profileHoverRef.current) {
        profileHoverRef.current = null
        handlersRef.current.onProfileHoverNode?.(null)
      }
      if (dragNodeIdRef.current || middlePanRef.current.active) return
      const h = handlersRef.current
      map.getCanvas().style.cursor =
        h.profilePickMode || h.drawMode !== 'select' ? 'crosshair' : 'grab'
    })

    const onMiddleDown = (ev: MouseEvent) => {
      if (ev.button !== 1) return
      ev.preventDefault()
      middlePanRef.current = { active: true, lastX: ev.clientX, lastY: ev.clientY }
      canvas.style.cursor = 'grabbing'
    }
    const onMiddleMove = (ev: MouseEvent) => {
      const state = middlePanRef.current
      if (!state.active) return
      const dx = ev.clientX - state.lastX
      const dy = ev.clientY - state.lastY
      state.lastX = ev.clientX
      state.lastY = ev.clientY
      map.panBy([-dx, -dy], { animate: false })
    }
    const onMiddleUp = () => {
      if (!middlePanRef.current.active) return
      middlePanRef.current.active = false
      const h = handlersRef.current
      canvas.style.cursor =
        h.profilePickMode || h.drawMode !== 'select' ? 'crosshair' : 'grab'
    }
    const preventAutoScroll = (ev: MouseEvent) => {
      if (ev.button === 1) ev.preventDefault()
    }
    canvas.addEventListener('mousedown', onMiddleDown)
    window.addEventListener('mousemove', onMiddleMove)
    window.addEventListener('mouseup', onMiddleUp)
    canvas.addEventListener('auxclick', preventAutoScroll)
    canvas.addEventListener('mousedown', preventAutoScroll)

    map.on('mousedown', (e) => {
      if (handlersRef.current.measuring) return
      if (e.originalEvent.button === 1 || geomEditing()) return
      if (handlersRef.current.drawMode !== 'select') return
      if (!e.originalEvent.altKey || handlersRef.current.profilePickMode) return
      const feats = map.queryRenderedFeatures(e.point, {
        layers: ['nodes', 'nodes-hit'].filter((id) => Boolean(map.getLayer(id))),
      })
      const f = feats.find((feat) => feat.properties?.object_type === 'node')
      if (!f?.properties) return
      e.preventDefault()
      dragNodeIdRef.current = String(f.properties.id)
      map.dragPan.disable()
      map.dragRotate.disable()
      map.getCanvas().style.cursor = 'grabbing'
    })

    const endDrag = (e?: maplibregl.MapMouseEvent) => {
      const id = dragNodeIdRef.current
      if (!id) return
      dragNodeIdRef.current = null
      map.dragPan.enable()
      map.dragRotate.enable()
      const h = handlersRef.current
      map.getCanvas().style.cursor =
        h.profilePickMode || h.drawMode !== 'select' ? 'crosshair' : 'grab'
      if (e) {
        const [x, y] = wgs84ToProject(e.lngLat.lng, e.lngLat.lat, h.networkCrs)
        h.onNodeDragEnd?.(id, x, y)
      }
    }
    map.on('mouseup', endDrag)
    const windowMouseUp = () => endDrag()
    window.addEventListener('mouseup', windowMouseUp)

    const onKey = (ev: KeyboardEvent) => {
      const h = handlersRef.current
      if (ev.key === 'Escape') {
        h.onLinkFromPicked?.(null)
        h.onPolygonDraftChange?.([])
        return
      }
      if (
        (ev.key === 'Enter' || ev.key === ' ') &&
        h.drawMode === 'add-subcatchment' &&
        h.polygonDraft.length >= 3
      ) {
        ev.preventDefault()
        h.onCreateSubcatchment?.(h.polygonDraft)
      }
    }
    window.addEventListener('keydown', onKey)

    return () => {
      if (hoverRafRef.current != null) {
        cancelAnimationFrame(hoverRafRef.current)
        hoverRafRef.current = null
      }
      canvas.removeEventListener('contextmenu', blockContextMenu)
      canvas.removeEventListener('mousedown', onMiddleDown)
      window.removeEventListener('mousemove', onMiddleMove)
      window.removeEventListener('mouseup', onMiddleUp)
      canvas.removeEventListener('auxclick', preventAutoScroll)
      canvas.removeEventListener('mousedown', preventAutoScroll)
      window.removeEventListener('mouseup', windowMouseUp)
      window.removeEventListener('keydown', onKey)
      geomEditorRef.current?.stop()
      geomEditorRef.current = null
      detachMotion()
      map.remove()
      mapRef.current = null
      if (getCurrentMap() === map) setCurrentMap(null)
    }
  }, [])

  // Bottom-right readout: ground elevation, and the 2D cell's depth and WSE, under the pointer.
  const readoutOn = usePref('map-cursor-readout', '1') !== '0'
  const readoutElRef = useRef<HTMLDivElement | null>(null)
  const readoutAtRef = useRef<{ lng: number; lat: number } | null>(null)
  const readoutDataRef = useRef({ twodSnapshot, twodBinarySnapshot, show2dDepth, wgsMesh: meshGeoJson ?? null, compactMeshWgs })
  readoutDataRef.current = { twodSnapshot, twodBinarySnapshot, show2dDepth, wgsMesh: meshGeoJson ?? null, compactMeshWgs }
  const drawReadoutRef = useRef<() => void>(() => {})
  drawReadoutRef.current = () => {
    const el = readoutElRef.current
    const map = mapRef.current
    const at = readoutAtRef.current
    if (!el || !map) return
    if (!at || getPref('map-cursor-readout', '1') === '0') {
      el.style.display = 'none'
      return
    }
    const d = readoutDataRef.current
    let depth: number | null = null
    let depthUnit = 'm'
    let peak = false
    const snap = d.twodBinarySnapshot ?? d.twodSnapshot
    const mesh = d.compactMeshWgs ?? d.wgsMesh
    if (d.show2dDepth && snap && mesh && (snap.variable ?? 'depth') === 'depth') {
      const t = triangleUnder(mesh, at.lng, at.lat)
      if (t != null && t < snap.values.length) {
        depth = snap.values[t] ?? null
        depthUnit = snap.unit || 'm'
        peak = snap.period < 0
      }
    }
    const groundM = groundMetres(at.lng, at.lat, map.getZoom(), () => drawReadoutRef.current())
    el.textContent = readoutText({ us: unitsRef.current !== 1, groundM, depth, depthUnit, peak })
    el.style.display = 'block'
    // Sit just left of the legend (folded or open), on the same baseline.
    const box = el.parentElement?.getBoundingClientRect()
    const legend = document.querySelector('[data-map-legend]')?.getBoundingClientRect()
    el.style.right = box && legend && legend.width > 0 ? `${Math.max(12, box.right - legend.left + 8)}px` : '12px'
  }
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    let raf: number | null = null
    const onMove = (e: maplibregl.MapMouseEvent) => {
      readoutAtRef.current = { lng: e.lngLat.lng, lat: e.lngLat.lat }
      if (raf != null) return
      raf = requestAnimationFrame(() => {
        raf = null
        drawReadoutRef.current()
      })
    }
    const onOut = () => {
      readoutAtRef.current = null
      drawReadoutRef.current()
    }
    map.on('mousemove', onMove)
    map.on('mouseout', onOut)
    return () => {
      if (raf != null) cancelAnimationFrame(raf)
      map.off('mousemove', onMove)
      map.off('mouseout', onOut)
    }
  }, [])
  // A new time step (or the toggle) changes what's under a pointer that hasn't moved.
  useEffect(() => {
    drawReadoutRef.current()
  }, [twodSnapshot, twodBinarySnapshot, show2dDepth, readoutOn, lengthUnitScale])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return

    const insertBefore = map.getLayer('subs-fill')
      ? 'subs-fill'
      : map.getLayer('mesh-2d-fill')
        ? 'mesh-2d-fill'
        : undefined

    const ensureOsm = () => {
      if (!map.getSource('osm')) {
        map.addSource('osm', {
          type: 'raster',
          tiles: [
            'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'https://b.tile.openstreetmap.org/{z}/{x}/{y}.png',
            'https://c.tile.openstreetmap.org/{z}/{x}/{y}.png',
          ],
          tileSize: 256,
          attribution: '© OpenStreetMap',
        })
      }
      if (!map.getLayer('osm')) {
        map.addLayer(
          { id: 'osm', type: 'raster', source: 'osm', paint: { 'raster-opacity': 0.9 } },
          insertBefore,
        )
      }
    }

    const ensureImagery = (refs: boolean) => {
      if (!map.getSource('esri-imagery')) map.addSource('esri-imagery', ESRI_IMAGERY)
      if (!map.getLayer('esri-imagery')) map.addLayer({ id: 'esri-imagery', type: 'raster', source: 'esri-imagery', paint: { 'raster-opacity': 1 } }, insertBefore)
      if (!refs) return
      if (!map.getSource('esri-roads')) map.addSource('esri-roads', ESRI_ROADS)
      if (!map.getSource('esri-labels')) map.addSource('esri-labels', ESRI_LABELS)
      if (!map.getLayer('esri-roads')) map.addLayer({ id: 'esri-roads', type: 'raster', source: 'esri-roads', paint: { 'raster-opacity': 0.9 } }, insertBefore)
      if (!map.getLayer('esri-labels')) map.addLayer({ id: 'esri-labels', type: 'raster', source: 'esri-labels', paint: { 'raster-opacity': 0.95 } }, insertBefore)
    }

    const setVis = (id: string, visible: boolean) => {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none')
      }
    }

    const ensureCustom = () => {
      const url = customTilesRef.current
      const src = map.getSource('custom-tiles') as (maplibregl.RasterTileSource & { tiles?: string[] }) | undefined
      if (src && src.tiles?.[0] !== url) {
        if (map.getLayer('custom-tiles')) map.removeLayer('custom-tiles')
        map.removeSource('custom-tiles')
      }
      if (!url) return
      if (!map.getSource('custom-tiles')) map.addSource('custom-tiles', { type: 'raster', tiles: [url], tileSize: 256, attribution: 'Custom tiles' })
      if (!map.getLayer('custom-tiles')) map.addLayer({ id: 'custom-tiles', type: 'raster', source: 'custom-tiles' }, insertBefore)
    }
    const ensureCarto = (kind: 'light' | 'dark') => {
      const id = `canvas-${kind}`
      if (!map.getSource(id)) map.addSource(id, { type: 'raster', tiles: CARTO_TILES[kind], tileSize: 256, maxzoom: CANVAS_MAXZOOM, attribution: CARTO_ATTRIBUTION })
      if (!map.getLayer(id)) map.addLayer({ id, type: 'raster', source: id }, insertBefore)
    }
    setVis('custom-tiles', false)
    setVis('canvas-light', false)
    setVis('canvas-dark', false)
    syncTopo(map, basemap === 'topo', insertBefore, topoFeetRef.current)
    if (basemap === 'topo') {
      setVis('osm', false)
      setVis('esri-imagery', false)
      setVis('esri-labels', false)
      setVis('esri-roads', false)
      map.setPaintProperty('background', 'background-color', TOPO_PAPER)
    } else if (basemap === 'light' || basemap === 'dark') {
      ensureCarto(basemap)
      setVis('osm', false)
      setVis('esri-imagery', false)
      setVis('esri-labels', false)
      setVis('esri-roads', false)
      setVis(`canvas-${basemap}`, true)
      map.setPaintProperty('background', 'background-color', basemap === 'light' ? '#f2f3f0' : '#0e0e10')
    } else if (basemap === 'custom') {
      ensureCustom()
      setVis('osm', false)
      setVis('esri-imagery', false)
      setVis('esri-labels', false)
      setVis('esri-roads', false)
      setVis('custom-tiles', true)
      map.setPaintProperty('background', 'background-color', '#dbe4ee')
    } else if (basemap === 'osm') {
      ensureOsm()
      setVis('osm', true)
      setVis('esri-imagery', false)
      setVis('esri-labels', false)
      setVis('esri-roads', false)
      map.setPaintProperty('background', 'background-color', '#dbe4ee')
    } else if (basemap === 'satellite' || basemap === 'hybrid') {
      const refs = basemap === 'hybrid'
      ensureImagery(refs)
      setVis('osm', false)
      setVis('esri-imagery', true)
      setVis('esri-labels', refs)
      setVis('esri-roads', refs)
      map.setPaintProperty('background', 'background-color', '#0b1220')
    } else {
      setVis('osm', false)
      setVis('esri-imagery', false)
      setVis('esri-labels', false)
      setVis('esri-roads', false)
      map.setPaintProperty('background', 'background-color', basemap === 'projected-light' ? BLANK_LIGHT : BLANK_DARK)
    }
    if (map.getLayer('subs-fill')) {
      map.setPaintProperty(
        'subs-fill',
        'fill-opacity',
        isLightBasemap(basemap) ? 0.28 : 0.4,
      )
    }
    placeBuildings(map)
  }, [basemap, customTilesUrl])

  // (a) Static 1D geometry + layer paint modes (not per-period result values)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // The style may still be loading; retry once it is, or a toggle made then
    // (e.g. Flow) is silently dropped.
    if (!styleReady(map)) {
      const retry = () => {
        if (styleReady(map)) setGeomSyncTick((t) => t + 1)
      }
      map.on('styledata', retry)
      map.once('load', retry)
      return () => {
        map.off('styledata', retry)
        map.off('load', retry)
      }
    }
    ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
    placeBuildings(map)
    applyScenarioOverlay(map, scenarioOverlay)
    applyMapStyle(map, layerStyle, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)
    pushNetworkSource(map, 'subs', showSubcatchments ? subs : { type: 'FeatureCollection', features: [] }, [geom.subs, showSubcatchments])
    ;(map.getSource('sub-outlets') as GeoJSONSource)?.setData(
      showSubcatchments ? subOutlets : { type: 'FeatureCollection', features: [] },
    )
    if (map.getLayer('sub-outlets')) map.setPaintProperty('sub-outlets', 'line-color', isLightBasemap(basemap) ? '#166534' : '#86efac')
    pushNetworkSource(map, 'links', showLinks ? links : { type: 'FeatureCollection', features: [] }, [geom.links, showLinks])
    // 3D pipes hang below the map: keep a thin dashed trace of each pipe and the
    // manholes on the ground, so the shafts visibly drop from where the network is.
    if (map.getLayer('links')) {
      map.setLayoutProperty('links', 'visibility', showLinks ? 'visible' : 'none')
      if (showNetwork3D) {
        map.setPaintProperty('links', 'line-width', 1.6)
        map.setPaintProperty('links', 'line-opacity', 0.55)
        map.setPaintProperty('links', 'line-dasharray', [2, 2])
      } else {
        map.setPaintProperty('links', 'line-dasharray', undefined)
      }
    }
    if (map.getLayer('nodes')) {
      map.setLayoutProperty('nodes', 'visibility', 'visible')
      if (showNetwork3D) map.setPaintProperty('nodes', 'icon-opacity', 0.8)
    }
    if (map.getLayer('nodes-junction-depth') && showNetwork3D) {
      map.setLayoutProperty('nodes-junction-depth', 'visibility', 'none')
    }
    const visibleNodes: FeatureCollection = {
      type: 'FeatureCollection',
      features: nodes.features.filter((f) => {
            const kind = String(f.properties?.node_kind ?? 'junction')
          if (kind === 'outfall') return showOutfalls
          if (kind === 'storage') return showStorage
          return showJunctions
        }),
    }
    pushNetworkSource(map, 'nodes', visibleNodes, [geom.nodes, showJunctions, showOutfalls, showStorage])
    pinDemLayersBelowOverlays(map)
    pinMeshLayersAboveSubs(map)
    pinNetwork3DLayer(map)
  }, [
    geomSyncTick,
    scenarioOverlay,
    layerStyle,
    geom,
    nodes,
    links,
    subs,
    subOutlets,
    showSubcatchments,
    showLinks,
    showFlowAnim,
    showNetwork3D,
    showJunctions,
    showOutfalls,
    showStorage,
    resultsSymbology,
    depthMax,
    flowMax,
    runoffMax,
    basemap,
    twodDepthMax,
    visibleLinkKinds,
  ])

  // Flow lines along the pipes: a GPU layer drawn just above the pipes.
  const pipeFlowRef = useRef<PipeFlowLayer | null>(null)
  const flowOn = showFlowAnim && showLinks && !showNetwork3D
  useEffect(() => {
    const map = mapRef.current
    if (!map || !flowOn) return
    const layer = new PipeFlowLayer()
    pipeFlowRef.current = layer
    // Re-added if a basemap change drops it with the rest of the style.
    const place = () => {
      if (!styleReady(map) || map.getLayer(PIPE_FLOW_LAYER_ID)) return
      map.addLayer(layer, map.getLayer('links-selected') ? 'links-selected' : undefined)
    }
    const cancel = whenMapStyleReady(map, place)
    map.on('styledata', place)
    return () => {
      cancel()
      map.off('styledata', place)
      if (map.getLayer(PIPE_FLOW_LAYER_ID)) map.removeLayer(PIPE_FLOW_LAYER_ID)
      pipeFlowRef.current = null
    }
  }, [flowOn])
  useEffect(() => {
    const layer = pipeFlowRef.current
    if (!layer) return
    // Geometry is laid out once; each period only updates the flows.
    layer.setPipes(geom.links)
    layer.setFlows(flowRatios)
    const enabled = enabledLinkKinds(visibleLinkKinds)
    layer.setKinds(enabled.length >= 5 ? null : enabled)
    layer.setOptions({
      light: isLightBasemap(basemap),
      still: !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    })
  }, [flowOn, geom, flowRatios, visibleLinkKinds, basemap])

  // 3D buildings: OpenFreeMap's OpenMapTiles "building" layer, extruded by height.
  const buildingsTiltedRef = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      const light = isLightBasemap(basemap)
      if (show3DBuildings) {
        if (!map.getSource('ofm')) map.addSource('ofm', { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' })
        // Drawn above the flat layers: flat layers drawn after an extrusion are
        // painted over it regardless of depth, which wrapped subcatchment fills
        // around the buildings. Above them, buildings stand on the ground.
        // Very faint over 3D pipes, so the network underneath stays readable.
        if (!map.getLayer('buildings-3d')) {
          const before = ['measure-fill', 'draw-temp-fill'].find((id) => map.getLayer(id))
          map.addLayer(
            {
              id: 'buildings-3d',
              type: 'fill-extrusion',
              source: 'ofm',
              'source-layer': 'building',
              minzoom: buildingMinZoom(buildingStyle),
              paint: buildingPaint(buildingStyle, light, showNetwork3D),
            },
            before,
          )
        } else {
          placeBuildings(map)
          map.setLayoutProperty('buildings-3d', 'visibility', 'visible')
          applyBuildingStyle(map, 'buildings-3d', buildingStyle, light, showNetwork3D)
        }
        // Buildings only read in 3D: tilt once when they're first turned on.
        if (!buildingsTiltedRef.current && map.getPitch() < 20) {
          buildingsTiltedRef.current = true
          map.easeTo({ pitch: 55, duration: 700 })
        }
      } else if (map.getLayer('buildings-3d')) {
        map.setLayoutProperty('buildings-3d', 'visibility', 'none')
      }
    }
    return whenMapStyleReady(map, apply)
  }, [show3DBuildings, basemap, showNetwork3D, buildingStyle])

  // The model's area (network and 2D mesh), for a terrain colour scale that stays put.
  const modelBox = useMemo<[number, number, number, number] | null>(() => {
    let b = geoJsonWgsBounds(wgsGeojson)
    const m = currentMeshBounds()
    if (m) b = b ? [[Math.min(b[0][0], m[0][0]), Math.min(b[0][1], m[0][1])], [Math.max(b[1][0], m[1][0]), Math.max(b[1][1], m[1][1])]] : m
    if (!b || !(b[1][0] > b[0][0]) || !(b[1][1] > b[0][1])) return null
    const r = (v: number) => Math.round(v * 1e4) / 1e4
    return [r(b[0][0]), r(b[0][1]), r(b[1][0]), r(b[1][1])]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wgsGeojson, wgsMesh, compactMeshWgs])
  const onReliefRangeRef = useRef(onReliefRange)
  onReliefRangeRef.current = onReliefRange
  // Terrain shading: streamed elevation tiles, drawn right above the basemap.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // The Topo basemap always has its warm shading.
    const topo = basemap === 'topo'
    const relief = { fixedBox: hillshadeFit === 'model' ? modelBox : null, onRange: (r: [number, number] | null) => onReliefRangeRef.current?.(r) }
    return whenMapStyleReady(map, () =>
      syncHillshade(map, showHillshade || topo, isLightBasemap(basemap), topo ? TOPO_HILLSHADE_PAINT : undefined, showHillshade ? hillshadeRamp : 'grey', relief),
    )
  }, [showHillshade, hillshadeRamp, hillshadeFit, modelBox, basemap, backgroundLayers])

  // Haze and depth blur: fog in MapLibre, blur as CSS bands that follow the tilt.
  const hazeRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => syncHaze(map, showHaze, isLightBasemap(basemap)))
  }, [showHaze, basemap])
  useEffect(() => {
    const map = mapRef.current
    const el = hazeRef.current
    if (!map || !el || !showHaze) return
    return followTilt(map, el)
  }, [showHaze])

  // 3D terrain. Off under 3D pipes, which show the network below a flat ground.
  const terrainOn = show3DTerrain && !showNetwork3D
  const terrainTiltedRef = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      syncTerrain(map, terrainOn, terrainExaggeration)
      // The ground only reads tilted: tilt once when it is first turned on.
      if (terrainOn && !terrainTiltedRef.current && map.getPitch() < 20) {
        terrainTiltedRef.current = true
        map.easeTo({ pitch: 60, duration: 700 })
      }
    })
  }, [terrainOn, terrainExaggeration])

  // 3D bridges: OSM bridge lines from the same OpenFreeMap tiles, raised into decks.
  // Road surfaces the model knows (ROADWAY weir crests) win over the estimate.
  const bridgeAnchors = useMemo<DeckAnchor[]>(() => {
    const ft = ['CFS', 'GPM', 'MGD'].includes(String(projectInfo.data?.flow_units ?? 'CFS').toUpperCase()) ? 0.3048 : 1
    const inverts = new Map<string, number>()
    for (const f of wgsGeojson.features) {
      const p = f.properties ?? {}
      if (p.object_type === 'node' && Number.isFinite(Number(p.elevation))) inverts.set(String(p.id), Number(p.elevation))
    }
    const out: DeckAnchor[] = []
    for (const f of wgsGeojson.features) {
      const p = f.properties ?? {}
      if (p.object_type !== 'link' || p.link_kind !== 'weir' || String(p.weir_type ?? '').toUpperCase() !== 'ROADWAY') continue
      if (f.geometry?.type !== 'LineString') continue
      const inv = inverts.get(String(p.from_node))
      const crest = Number(p.crest_height_depth ?? p.crest_height)
      if (inv == null || !Number.isFinite(crest)) continue
      const c = f.geometry.coordinates
      const a = c[0], b = c[c.length - 1]
      out.push({ id: String(p.id), lng: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2, elev: (inv + crest) * ft })
    }
    return out
  }, [wgsGeojson, projectInfo.data?.flow_units])
  // Read when the layers are made; the effect below restyles them in place, without a rebuild.
  const bridgeStyleRef = useRef(bridgeStyle)
  bridgeStyleRef.current = bridgeStyle
  const bridgeRebuildRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const exag = terrainOn ? terrainExaggeration : 1
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastKey = ''
    const rebuild = async () => {
      timer = null
      if (!alive || !map.getSource('ofm') || map.getZoom() < bridgeMinZoom(bridgeStyleRef.current)) return
      const lines = bridgeLinesFromFeatures(
        map.querySourceFeatures('ofm', { sourceLayer: 'transportation', filter: BRIDGE_FILTER }) as unknown as Parameters<typeof bridgeLinesFromFeatures>[0],
      )
      const key = linesKey(lines)
      if (key === lastKey) return
      const ground = await groundSampler(groundPoints(lines))
      if (!alive) return
      lastKey = key
      built = buildBridges(lines, ground, bridgeAnchors)
      push()
    }
    // Hand the decks to the map, standing on the ground as drawn (refreshed as terrain tiles land).
    let built: GeoJSON.FeatureCollection<GeoJSON.Polygon, BridgeProps> | null = null
    const push = () => {
      const src = map.getSource(BRIDGES_SOURCE) as maplibregl.GeoJSONSource | undefined
      if (!alive || !built || !src) return
      src.setData(withDrawnGround(built, exag, hasTerrain(map) ? (lng, lat) => groundAt(map, lng, lat) : undefined))
      if (hasTerrain(map)) {
        if (kickTimer) clearTimeout(kickTimer)
        kickTimer = setTimeout(relayout, 1000)
      }
    }
    let kickTimer: ReturnType<typeof setTimeout> | null = null
    // Under 3D terrain, new GeoJSON extrusion data isn't drawn until the camera moves.
    // Re-setting the zoom range once the map settles re-lays the source out.
    const relayout = () => {
      kickTimer = null
      if (alive && map.getLayer(BRIDGES_LAYER)) map.setLayerZoomRange(BRIDGES_LAYER, bridgeMinZoom(bridgeStyleRef.current), 24)
    }
    const schedule = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => void rebuild(), 350)
    }
    const onData = (e: { sourceId?: string; tile?: unknown }) => {
      if (e.sourceId === 'ofm' && e.tile) schedule()
    }
    const detachGround = terrainOn ? onGroundChange(map, push) : () => {}
    let listening = false
    const detachReady = whenMapStyleReady(map, () => {
      if (!show3DBridges) {
        for (const id of [BRIDGES_LAYER, BRIDGES_PROBE_LAYER]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
        return
      }
      const light = isLightBasemap(basemap)
      if (!map.getSource('ofm')) map.addSource('ofm', { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors' })
      if (!map.getSource(BRIDGES_SOURCE)) map.addSource(BRIDGES_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      // Never seen: only there so the tiles' bridge lines load and can be read.
      if (!map.getLayer(BRIDGES_PROBE_LAYER)) {
        map.addLayer({ id: BRIDGES_PROBE_LAYER, type: 'line', source: 'ofm', 'source-layer': 'transportation', minzoom: bridgeMinZoom(bridgeStyleRef.current), filter: BRIDGE_FILTER, paint: { 'line-opacity': 0 } })
      }
      map.setLayoutProperty(BRIDGES_PROBE_LAYER, 'visibility', 'visible')
      const style = bridgeStyleRef.current
      const minZoom = bridgeMinZoom(style)
      map.setLayerZoomRange(BRIDGES_PROBE_LAYER, minZoom, 24)
      const paint = bridgePaint(light, exag, style)
      if (!map.getLayer(BRIDGES_LAYER)) {
        map.addLayer({ id: BRIDGES_LAYER, type: 'fill-extrusion', source: BRIDGES_SOURCE, minzoom: minZoom, paint })
      } else {
        map.setLayoutProperty(BRIDGES_LAYER, 'visibility', 'visible')
        for (const [k, v] of Object.entries(paint)) map.setPaintProperty(BRIDGES_LAYER, k, v)
        map.setLayerZoomRange(BRIDGES_LAYER, minZoom, 24)
      }
      placeBuildings(map)
      map.on('sourcedata', onData)
      map.on('moveend', schedule)
      listening = true
      bridgeRebuildRef.current = schedule
      schedule()
    })
    return () => {
      alive = false
      detachReady()
      detachGround()
      if (timer) clearTimeout(timer)
      if (kickTimer) clearTimeout(kickTimer)
      if (listening) {
        map.off('sourcedata', onData)
        map.off('moveend', schedule)
      }
      if (bridgeRebuildRef.current === schedule) bridgeRebuildRef.current = null
    }
  }, [show3DBridges, basemap, terrainOn, terrainExaggeration, bridgeAnchors])
  // Bridge look (opacity, draw distance, colour, height): paint and zoom range only.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !show3DBridges) return
    return whenMapStyleReady(map, () => {
      if (!map.getLayer(BRIDGES_LAYER)) return
      const exag = terrainOn ? terrainExaggeration : 1
      for (const [k, v] of Object.entries(bridgePaint(isLightBasemap(basemap), exag, bridgeStyle))) map.setPaintProperty(BRIDGES_LAYER, k, v)
      const minZoom = bridgeMinZoom(bridgeStyle)
      map.setLayerZoomRange(BRIDGES_LAYER, minZoom, 24)
      if (map.getLayer(BRIDGES_PROBE_LAYER)) map.setLayerZoomRange(BRIDGES_PROBE_LAYER, minZoom, 24)
      // They may come in further out now: read the tiles in view again.
      bridgeRebuildRef.current?.()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridgeStyle])

  // 2D surface flow lines (a GPU layer just above the mesh), while Flow lines is on and depths show.
  const surfaceFlowRef = useRef<SurfaceFlowLayer | null>(null)
  const surfaceOn = Boolean(surfaceFlow && compactMeshWgs && !showNetwork3D)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !surfaceOn || !compactMeshWgs) return
    const layer = new SurfaceFlowLayer()
    layer.setMesh(compactMeshWgs)
    surfaceFlowRef.current = layer
    const place = () => {
      if (!styleReady(map) || map.getLayer(SURFACE_FLOW_LAYER_ID)) return
      map.addLayer(layer, map.getLayer('links') ? 'links' : undefined)
      pinMeshLayersAboveSubs(map)
    }
    const cancel = whenMapStyleReady(map, place)
    map.on('styledata', place)
    return () => {
      cancel()
      map.off('styledata', place)
      if (map.getLayer(SURFACE_FLOW_LAYER_ID)) map.removeLayer(SURFACE_FLOW_LAYER_ID)
      surfaceFlowRef.current = null
    }
  }, [surfaceOn, compactMeshWgs])
  useEffect(() => {
    const layer = surfaceFlowRef.current
    if (!layer) return
    layer.setField(surfaceFlow ?? null)
    layer.setOptions({
      light: isLightBasemap(basemap),
      still: !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    })
  }, [surfaceFlow, surfaceOn, basemap])
  // Under 3D terrain the tracers ride on the ground, like the mesh.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !terrainOn || !surfaceOn) return
    const apply = () => {
      const layer = surfaceFlowRef.current
      const box = layer?.bounds
      if (layer && box) layer.setGround(groundGrid(map, box))
    }
    const cancel = whenMapStyleReady(map, apply)
    const detach = onGroundChange(map, apply)
    return () => {
      cancel()
      detach()
      surfaceFlowRef.current?.setGround(null)
    }
  }, [terrainOn, surfaceOn])

  // Scale bar follows the model's length unit.
  useEffect(() => {
    scaleRef.current?.setUnit(lengthUnitScale !== 1 ? 'imperial' : 'metric')
  }, [lengthUnitScale])

  // Element ID labels (canvas overlay, only when zoomed in).
  const labelsRef = useRef<MapLabels | null>(null)
  // What labels say (Layers → On the map): IDs, or a property such as pipe size or invert.
  const labelChoice = useLabelChoices()
  const labelKey = JSON.stringify(labelChoice)
  const labelUs = ['CFS', 'GPM', 'MGD'].includes(String(projectInfo.data?.flow_units ?? 'CFS').toUpperCase())
  const nodeInvert = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of geom.nodes.features) {
      const e = Number(f.properties?.elevation)
      if (Number.isFinite(e)) m.set(String(f.properties?.id), e)
    }
    return m
  }, [geom])
  useEffect(() => {
    const map = mapRef.current
    if (!map || !showLabels) return
    const l = new MapLabels(map)
    labelsRef.current = l
    return () => {
      l.destroy()
      labelsRef.current = null
    }
  }, [showLabels])
  useEffect(() => {
    const l = labelsRef.current
    if (!l) return
    const enabled = new Set(enabledLinkKinds(visibleLinkKinds))
    l.setData(
      {
        type: 'FeatureCollection',
        features: showNetwork3D
          ? []
          : geom.nodes.features.filter((f) => {
              const k = String(f.properties?.node_kind ?? 'junction')
              return k === 'outfall' ? showOutfalls : k === 'storage' ? showStorage : showJunctions
            }),
      },
      {
        type: 'FeatureCollection',
        features:
          showLinks && !showNetwork3D
            ? geom.links.features.filter((f) => enabled.has(String(f.properties?.link_kind ?? 'conduit') as LinkKind))
            : [],
      },
      {
        node: (p) => elementLabel(p, labelChoice[labelKindOf(p)], labelUs, (id) => nodeInvert.get(id)),
        link: (p) => elementLabel({ ...p, object_type: 'link' }, labelChoice[labelKindOf({ ...p, object_type: 'link' })], labelUs, (id) => nodeInvert.get(id)),
        sub: (p) => elementLabel({ ...p, object_type: 'subcatchment' }, labelChoice.subcatchment, labelUs, (id) => nodeInvert.get(id)),
      },
      showSubcatchments && !showNetwork3D ? geom.subs : undefined,
    )
    l.setLight(isLightBasemap(basemap))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labelKey stands for labelChoice
  }, [showLabels, geom, showSubcatchments, showJunctions, showOutfalls, showStorage, showLinks, showNetwork3D, visibleLinkKinds, basemap, labelKey, labelUs, nodeInvert])

  // Measure tool.
  const onMeasureRef = useRef(onMeasureChange)
  onMeasureRef.current = onMeasureChange
  useEffect(() => {
    const map = mapRef.current
    if (!map || !measureMode) return
    const start = () => new MeasureTool(map, measureMode, (r) => onMeasureRef.current?.(r))
    let tool: MeasureTool | null = null
    const off = whenMapStyleReady(map, () => (tool = start()))
    return () => {
      off()
      tool?.destroy()
    }
  }, [measureMode])

  // Switching between peak / change colouring redraws the result colours.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeMode])

  // (c+d) 2D mesh geometry + flood depth coloring
  // Deps intentionally exclude 1D depthMax/flowMax/runoffMax — those change on every
  // out-snapshot fetch and would re-run this effect (and used to cancel pending depth applies).
  // Meshes passed as compactMeshWgs use Mesh2DCustomLayer instead — see effect below.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const sync = () => {
      if (!styleReady(map)) return
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)

      // Custom WebGL path owns fill for large meshes — clear GeoJSON fill/source.
      if (useCustomMesh) {
        if (map.getLayer('mesh-2d-fill')) {
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'none')
        }
        // Outline skipped at large scale (performance).
        if (map.getLayer('mesh-2d-outline')) {
          map.setLayoutProperty('mesh-2d-outline', 'visibility', 'none')
        }
        const meshSrc = map.getSource('mesh-2d') as GeoJSONSource | undefined
        if (meshSrc && lastLoadedMeshRef.current != null) {
          lastLoadedMeshRef.current = null
          lastAppliedPeriodRef.current = null
          lastAppliedValuesRef.current = null
          meshSrc.setData({ type: 'FeatureCollection', features: [] })
        }
        pinDemLayersBelowOverlays(map)
        pinMeshLayersAboveSubs(map)
        return
      }

      const showGeometry = Boolean((show2dMesh || show2dDepth) && wgsMesh)
      const meshSrc = map.getSource('mesh-2d') as GeoJSONSource | undefined

      if (map.getLayer('mesh-2d-outline')) {
        map.setLayoutProperty(
          'mesh-2d-outline',
          'visibility',
          show2dMesh && showGeometry ? 'visible' : 'none',
        )
        map.setPaintProperty(
          'mesh-2d-outline',
          'line-color',
          basemap === 'satellite' || basemap === 'hybrid' || basemap === 'osm' ? '#64748b' : '#94a3b8',
        )
        map.setLayerZoomRange('mesh-2d-outline', 0, 24)
      }

      const showFill = Boolean(show2dDepth && showGeometry && twodSnapshot && wgsMesh)
      // Visibility is set after setData when depth changes — see applyDepthToMap.
      // Keep paint scale in sync whenever fill should be shown.
      if (map.getLayer('mesh-2d-fill') && showFill) {
        map.setPaintProperty('mesh-2d-fill', 'fill-color', meshDepthColorExpr(twodDepthMax, twodPalette))
      }

      if (!meshSrc) {
        pinDemLayersBelowOverlays(map)
        pinMeshLayersAboveSubs(map)
        return
      }

      if (!showGeometry || !wgsMesh) {
        if (lastLoadedMeshRef.current != null) {
          lastLoadedMeshRef.current = null
          lastAppliedPeriodRef.current = null
          lastAppliedValuesRef.current = null
          meshSrc.setData({ type: 'FeatureCollection', features: [] })
        }
        if (map.getLayer('mesh-2d-fill')) {
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'none')
        }
        pinDemLayersBelowOverlays(map)
        pinMeshLayersAboveSubs(map)
        return
      }

      const meshChanged = lastLoadedMeshRef.current !== wgsMesh
      const values = showFill ? twodSnapshot!.values : null
      const period = showFill ? twodSnapshot!.period : null
      const depthNeedsApply =
        showFill &&
        values != null &&
        period != null &&
        (lastAppliedPeriodRef.current !== period || lastAppliedValuesRef.current !== values)

      /** Mimic the working off→on toggle so MapLibre re-reads fill tiles.
       * Hide + setData must run now; show is deferred one frame (same-tick
       * none→visible is coalesced and does nothing — unlike a real UI toggle). */
      const applyDepthToMap = (data: FeatureCollection, visible: boolean) => {
        const gen = ++depthApplyGenRef.current
        if (map.getLayer('mesh-2d-fill')) {
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'none')
        }
        meshSrc.setData(data)
        if (!visible) {
          map.triggerRepaint()
          return
        }
        requestAnimationFrame(() => {
          if (gen !== depthApplyGenRef.current) return
          if (!styleReady(map) || !map.getLayer('mesh-2d-fill')) return
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'visible')
          map.triggerRepaint()
        })
      }

      if (!meshChanged && !depthNeedsApply && showFill) {
        // Paint scale may still need a repaint when only value_max changed.
        if (map.getLayer('mesh-2d-fill')) {
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'visible')
        }
        map.triggerRepaint()
        pinDemLayersBelowOverlays(map)
        pinMeshLayersAboveSubs(map)
        return
      }

      if (!meshChanged && !depthNeedsApply && !showFill) {
        if (map.getLayer('mesh-2d-fill')) {
          map.setLayoutProperty('mesh-2d-fill', 'visibility', 'none')
        }
        pinDemLayersBelowOverlays(map)
        pinMeshLayersAboveSubs(map)
        return
      }

      if (showFill && values != null && period != null) {
        lastLoadedMeshRef.current = wgsMesh
        lastAppliedPeriodRef.current = period
        lastAppliedValuesRef.current = values
        applyDepthToMap(meshDataForMap(wgsMesh, values, period), true)
      } else {
        lastAppliedPeriodRef.current = null
        lastAppliedValuesRef.current = null
        lastLoadedMeshRef.current = wgsMesh
        applyDepthToMap(meshDataForMap(wgsMesh, null, null), false)
      }
      pinDemLayersBelowOverlays(map)
      pinMeshLayersAboveSubs(map)
    }

    // whenMapStyleReady already invokes sync() immediately when the style is
    // loaded. Calling sync() again here would run it twice in the same tick and
    // collapse applyDepthToMap's hide→rAF→show sequence (same-tick none→visible
    // is coalesced by MapLibre, so the fill keeps stale tiles until a real toggle).
    const cancel = whenMapStyleReady(map, sync)
    return cancel
    // depthMax/flowMax/runoffMax omitted on purpose — per-period 1D snapshot
    // arrivals must not re-run this effect. twodDepthMax is typically a static
    // simulation-wide extent and is safe to include for paint scale updates.
  }, [
    wgsMesh,
    show2dMesh,
    show2dDepth,
    twodSnapshot,
    twodDepthMax,
    twodPalette,
    basemap,
    resultsSymbology,
    visibleLinkKinds,
    useCustomMesh,
  ])

  // Large-mesh custom WebGL layer (geometry once, Float32Array depths per period).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const sync = () => {
      if (!styleReady(map)) return
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)

      if (!useCustomMesh || !compactMeshWgs) {
        if (map.getLayer(MESH2D_CUSTOM_LAYER_ID)) {
          try {
            map.removeLayer(MESH2D_CUSTOM_LAYER_ID)
          } catch {
            /* ignore */
          }
        }
        customMeshLayerRef.current = null
        return
      }

      let layer = customMeshLayerRef.current
      if (!layer || !map.getLayer(MESH2D_CUSTOM_LAYER_ID)) {
        layer = new Mesh2DCustomLayer()
        customMeshLayerRef.current = layer
        // Insert under 1D network (above GIS). Prefer before mesh-2d-fill if present.
        const before =
          map.getLayer('mesh-2d-fill')
            ? 'mesh-2d-fill'
            : map.getLayer('subs-fill')
              ? 'subs-fill'
              : undefined
        try {
          if (before) map.addLayer(layer as unknown as maplibregl.CustomLayerInterface, before)
          else map.addLayer(layer as unknown as maplibregl.CustomLayerInterface)
        } catch (err) {
          console.error('Failed to add Mesh2DCustomLayer', err)
          try {
            map.addLayer(layer as unknown as maplibregl.CustomLayerInterface)
          } catch (err2) {
            console.error('Retry add Mesh2DCustomLayer failed', err2)
            customMeshLayerRef.current = null
            return
          }
        }
      }

      layer.setGeometry(compactMeshWgs)
      layer.setOpacity(meshOpacity)
      layer.setPalette(twodPalette)
      layer.setDepthMax(twodDepthMax)
      const hasDepth = Boolean(show2dDepth && twodBinarySnapshot?.values)
      layer.setWaterLook(Boolean(twodWaterLook && hasDepth && !twodPalette), isLightBasemap(basemap))
      layer.setWaterStrength(twodWaterStrength)
      layer.setVelocity(twodVelocity?.vx ?? null, twodVelocity?.vy ?? null)
      const showLayer = Boolean(show2dMesh || hasDepth)
      layer.setVisible(showLayer)
      layer.setWireframe(show2dMesh && showLayer, isLightBasemap(basemap))
      if (hasDepth && twodBinarySnapshot?.values) {
        layer.setDepths(twodBinarySnapshot.values)
      } else if (show2dMesh) {
        layer.setSolidColor()
      } else {
        layer.setDepths(null)
      }
      pinDemLayersBelowOverlays(map)
      pinMeshLayersAboveSubs(map)
    }

    const cancel = whenMapStyleReady(map, sync)
    return cancel
  }, [
    useCustomMesh,
    compactMeshWgs,
    show2dMesh,
    show2dDepth,
    twodBinarySnapshot,
    twodDepthMax,
    twodPalette,
    basemap,
    resultsSymbology,
    visibleLinkKinds,
    meshOpacity,
    twodWaterLook,
    twodWaterStrength,
    twodVelocity,
    changeMode,
  ])

  // 3D terrain: lay the large-mesh custom layer on the ground (MapLibre drapes the
  // small-mesh fills, the network and the circles itself). Heights are sampled
  // once on a grid and refreshed when terrain tiles or the zoom level change.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !terrainOn || !useCustomMesh || !compactMeshWgs) return
    const apply = () => {
      const layer = customMeshLayerRef.current
      const box = layer?.bounds
      if (!layer || !box) return
      layer.setGround(groundGrid(map, box))
    }
    const cancel = whenMapStyleReady(map, apply)
    const detach = onGroundChange(map, apply)
    return () => {
      cancel()
      detach()
      customMeshLayerRef.current?.setGround(null)
    }
  }, [terrainOn, terrainExaggeration, useCustomMesh, compactMeshWgs])

  // Small meshes are plain fill/line layers: same opacity setting.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const apply = () => {
      if (map.getLayer('mesh-2d-fill')) map.setPaintProperty('mesh-2d-fill', 'fill-opacity', 0.72 * meshOpacity)
      if (map.getLayer('mesh-2d-outline')) map.setPaintProperty('mesh-2d-outline', 'line-opacity', 0.55 * meshOpacity)
    }
    return whenMapStyleReady(map, apply)
  }, [meshOpacity, compactMeshWgs, meshGeoJson])

  // 3D pipe network custom layer (built when toggled on; disposed when off).
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const sync = () => {
      if (!styleReady(map)) return
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)

      if (!showNetwork3D) {
        if (map.getLayer(NETWORK3D_CUSTOM_LAYER_ID)) {
          try {
            map.removeLayer(NETWORK3D_CUSTOM_LAYER_ID)
          } catch {
            /* ignore */
          }
        }
        network3dLayerRef.current = null
        if (network3dPitchedRef.current) map.easeTo({ pitch: 0, bearing: 0, duration: 500 })
        network3dPitchedRef.current = false
        return
      }

      let layer = network3dLayerRef.current
      if (!layer || !map.getLayer(NETWORK3D_CUSTOM_LAYER_ID)) {
        layer = new Network3DCustomLayer()
        network3dLayerRef.current = layer
        const before = map.getLayer('subs-fill')
          ? 'subs-fill'
          : map.getLayer('links-selected')
            ? 'links-selected'
            : map.getLayer('nodes')
              ? 'nodes'
              : undefined
        try {
          if (before) map.addLayer(layer as unknown as maplibregl.CustomLayerInterface, before)
          else map.addLayer(layer as unknown as maplibregl.CustomLayerInterface)
        } catch (err) {
          console.error('Failed to add Network3DCustomLayer', err)
          try {
            map.addLayer(layer as unknown as maplibregl.CustomLayerInterface)
          } catch (err2) {
            console.error('Retry add Network3DCustomLayer failed', err2)
            network3dLayerRef.current = null
            return
          }
        }
      }

      layer.setUnitScale(lengthUnitScale)
      layer.setVerticalExaggeration(verticalExaggeration ?? null)
      layer.setNetworkGeoJson(wgsGeojson)
      layer.setSnapshot(
        snapshot
          ? { node_ids: snapshot.node_ids, node_depths: snapshot.node_depths }
          : null,
      )
      layer.setVisible(true)
      // Flow animation and depth halos off in 3D; the pipes keep a thin dashed
      // trace on the ground (styled in geometry sync) under which they hang.
      for (const id of ['nodes-junction-depth']) {
        if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
      }
      if (map.getLayer('links')) {
        map.setPaintProperty('links', 'line-width', 1.6)
        map.setPaintProperty('links', 'line-opacity', 0.55)
        map.setPaintProperty('links', 'line-dasharray', [2, 2])
      }
      pinNetwork3DLayer(map)
      // A lighter ground so the pipes show through it.
      if (map.getLayer('subs-fill')) {
        const op = map.getPaintProperty('subs-fill', 'fill-opacity')
        if (typeof op === 'number') map.setPaintProperty('subs-fill', 'fill-opacity', Math.min(op, 0.3))
      }

      // Tilt once when entering 3D so the depth reads; keep the view centred.
      if (!network3dPitchedRef.current && map.getPitch() < 40) {
        network3dPitchedRef.current = true
        map.easeTo({ pitch: 60, bearing: map.getBearing() || -20, duration: 700 })
      }
    }

    const cancel = whenMapStyleReady(map, sync)
    return cancel
  }, [
    showNetwork3D,
    wgsGeojson,
    snapshot,
    basemap,
    resultsSymbology,
    visibleLinkKinds,
    lengthUnitScale,
    verticalExaggeration,
  ])

  // Re-style when the chosen colouring changes.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      if (!map.getLayer('links')) return
      ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
      placeBuildings(map)
      applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
      applyThematic(map, thematic, layerStyleRef.current)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thematic])

  // 2D boundary condition edges
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return
    ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
    placeBuildings(map)
    applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)

    const wgs =
      boundaryGeoJson && boundaryGeoJson.features.length > 0
        ? reprojectGeoJson(boundaryGeoJson, network.crs)
        : { type: 'FeatureCollection' as const, features: [] }
    if (map.getSource('mesh-boundaries')) {
      ;(map.getSource('mesh-boundaries') as GeoJSONSource).setData(wgs)
    }
    const vis = show2dBoundaries && wgs.features.length > 0 ? 'visible' : 'none'
    for (const id of ['mesh-boundaries', 'mesh-boundaries-hit', 'mesh-boundaries-selected']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis)
    }
    if (map.getLayer('mesh-boundaries-selected')) {
      map.setFilter(
        'mesh-boundaries-selected',
        selectedBoundaryId
          ? (['==', 'id', selectedBoundaryId] as maplibregl.FilterSpecification)
          : (['==', 'id', ''] as maplibregl.FilterSpecification),
      )
    }
  }, [
    boundaryGeoJson,
    show2dBoundaries,
    selectedBoundaryId,
    network.crs,
    basemap,
    depthMax,
    flowMax,
    runoffMax,
    resultsSymbology,
    twodDepthMax,
    visibleLinkKinds,
  ])

  // Mesh preview + AOI overlay
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return
    ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
    placeBuildings(map)
    applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)

    const previewWgs = meshPreviewGeoJson
      ? reprojectGeoJson(meshPreviewGeoJson, network.crs)
      : null
    if (map.getSource('mesh-preview')) {
      ;(map.getSource('mesh-preview') as GeoJSONSource).setData(
        previewWgs ?? { type: 'FeatureCollection', features: [] },
      )
    }
    const showPreview = Boolean(previewWgs && previewWgs.features.length > 0)
    if (map.getLayer('mesh-preview-fill')) {
      map.setLayoutProperty('mesh-preview-fill', 'visibility', showPreview ? 'visible' : 'none')
    }
    if (map.getLayer('mesh-preview-outline')) {
      map.setLayoutProperty(
        'mesh-preview-outline',
        'visibility',
        showPreview ? 'visible' : 'none',
      )
    }

    if (map.getSource('mesh-aoi')) {
      ;(map.getSource('mesh-aoi') as GeoJSONSource).setData(draftCollection(meshAoiDraft, drawsLine(drawMode)))
    }
    pinDemLayersBelowOverlays(map)
  }, [
    meshPreviewGeoJson,
    meshAoiDraft,
    drawMode,
    network.crs,
    basemap,
    depthMax,
    flowMax,
    runoffMax,
    resultsSymbology,
    twodDepthMax,
    visibleLinkKinds,
  ])

  // Background GIS: DEM just above basemap; vectors under mesh/results/network
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return
    syncGisBackgroundLayers(map, backgroundLayers)
    backgroundLayersRef.current = backgroundLayers
  }, [backgroundLayers, basemap, geomSyncTick])

  // DEM flow-accumulation overlay (GIS-style drainage paths)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !styleReady(map)) return
    syncFlowAccumLayer(map, flowAccumOverlay, showFlowAccum)
  }, [flowAccumOverlay, showFlowAccum, basemap, backgroundLayers])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getSource('draw-temp')) return
    // Convert draft WGS84 positions already stored as lng/lat
    ;(map.getSource('draw-temp') as GeoJSONSource).setData(draftCollection(polygonDraft))
  }, [polygonDraft])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('nodes-selected')) return
    const all = multiSelection && multiSelection.length ? multiSelection : selection ? [selection] : []
    const ids = (t: string) => all.filter((x) => x.object_type === t).map((x) => x.id)
    const inFilter = (list: string[]) =>
      (list.length ? ['in', ['get', 'id'], ['literal', list]] : ['==', ['get', 'id'], '']) as maplibregl.FilterSpecification
    const nodeIds = ids('node')
    map.setFilter('nodes-selected', inFilter(pendingLinkFromId && !nodeIds.length ? [pendingLinkFromId] : nodeIds))
    map.setFilter('links-selected', inFilter(ids('link')))
    if (map.getLayer('subs-selected')) {
      map.setFilter('subs-selected', inFilter(ids('subcatchment')))
      map.setFilter('subs-selected-outline', inFilter(ids('subcatchment')))
    }
  }, [selection, multiSelection, pendingLinkFromId])

  useEffect(() => {
    const map = mapRef.current
    if (!(map && styleReady(map))) return
    ensureLayers(map, basemap, depthMax, flowMax, runoffMax, resultsSymbology, twodDepthMax, visibleLinkKinds)
    placeBuildings(map)
    applyMapStyle(map, layerStyleRef.current, resultsSymbology, flowMax, basemap)
    applyThematic(map, thematicRef.current, layerStyleRef.current)
    const src = map.getSource('mesh-2d-selection') as GeoJSONSource | undefined
    if (!src) return
    if (selectedTriangleIndex == null || selectedTriangleIndex < 0) {
      src.setData({ type: 'FeatureCollection', features: [] })
      return
    }
    let ring: number[][] | null = null
    if (compactMeshWgs) {
      ring = triangleRingWgs(compactMeshWgs, selectedTriangleIndex)
    } else if (meshGeoJson?.features?.length) {
      const feat = meshGeoJson.features.find(
        (f) => Number(f.properties?.triangle_index ?? f.id) === selectedTriangleIndex,
      )
      if (feat?.geometry?.type === 'Polygon') {
        ring = feat.geometry.coordinates[0] as number[][]
      }
    }
    if (!ring) {
      src.setData({ type: 'FeatureCollection', features: [] })
      return
    }
    src.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { triangle_index: selectedTriangleIndex },
          geometry: { type: 'Polygon', coordinates: [ring] },
        },
      ],
    })
  }, [
    selectedTriangleIndex,
    compactMeshWgs,
    meshGeoJson,
    basemap,
    depthMax,
    flowMax,
    runoffMax,
    resultsSymbology,
    twodDepthMax,
    visibleLinkKinds,
  ])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('nodes-profile')) return
    map.setFilter(
      'nodes-profile',
      profileNodeIds.length ? ['in', 'id', ...profileNodeIds] : ['==', 'id', ''],
    )
    map.setFilter(
      'links-profile',
      profileLinkIds.length ? ['in', 'id', ...profileLinkIds] : ['==', 'id', ''],
    )
  }, [profileNodeIds, profileLinkIds])

  // A spill on the 2D mesh: the paths drawn thin and see-through (so overlaps
  // build up where most of it went), light to dark by time since release, the
  // particles on top, and a ring where it was released.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
      for (const id of ['spill-paths', 'spill-particles', 'spill-release'])
        if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: empty })
      if (!map.getLayer('spill-paths')) {
        map.addLayer({
          id: 'spill-paths',
          type: 'line',
          source: 'spill-paths',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ageColor(SPILL_AGE_RAMP),
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.5, 17, 1.4],
            'line-opacity': 0.15,
          },
        })
        map.addLayer({
          id: 'spill-particles',
          type: 'circle',
          source: 'spill-particles',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 17, 4],
            // On the water: bright orange. Stranded on dry ground: brown. In the pipes: violet.
            'circle-color': ['match', ['get', 'state'], 2, '#92400e', 6, '#8b5cf6', '#f97316'],
            'circle-stroke-color': '#1f2937',
            'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 12, 0.3, 17, 0.8],
            'circle-opacity': 0.95,
          },
        })
        map.addLayer({
          id: 'spill-release',
          type: 'circle',
          source: 'spill-release',
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 11],
            'circle-color': 'transparent',
            'circle-stroke-color': '#dc2626',
            'circle-stroke-width': 2.5,
          },
        })
      }
      // Above the node icons, so particles in the pipes and at manholes show.
      if (spill) {
        const ids = map.getStyle().layers.map((l) => l.id)
        if (ids[ids.length - 1] !== 'spill-release') for (const id of ['spill-particles', 'spill-release']) map.moveLayer(id)
      }
      // Colour by where each particle is, or by time since release (the same gradient as the paths).
      const byState = ['match', ['get', 'state'], 2, '#92400e', 6, '#8b5cf6', '#f97316']
      const byAge = ageColor(spill?.ramp ?? SPILL_AGE_RAMP)
      map.setPaintProperty('spill-paths', 'line-color', byAge)
      map.setPaintProperty('spill-particles', 'circle-color', (spill?.color === 'age' ? byAge : byState) as maplibregl.ExpressionSpecification)
      map.setPaintProperty('spill-paths', 'line-opacity', spill?.pathOpacity ?? 0.15)
      ;(map.getSource('spill-paths') as GeoJSONSource).setData(spill?.paths ?? empty)
      ;(map.getSource('spill-particles') as GeoJSONSource).setData(spill?.particles ?? empty)
      ;(map.getSource('spill-release') as GeoJSONSource).setData(
        spill
          ? { type: 'FeatureCollection', features: spill.release.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) }
          : empty,
      )
    })
  }, [spill])

  // Flow share: the links that carry the flow, as wide as their share, coloured
  // by travel time (blue quick → red slow) or by share, and a ring on the node.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
      if (!map.getSource('flow-share')) map.addSource('flow-share', { type: 'geojson', data: empty })
      if (!map.getLayer('flow-share-casing')) {
        // Width grows with the square root of the share, so small branches still show.
        const width = (extra: number) =>
          ['interpolate', ['linear'], ['zoom'], 10, ['+', 1 + extra, ['*', 6, ['sqrt', ['get', 'share']]]], 16, ['+', 2 + extra, ['*', 16, ['sqrt', ['get', 'share']]]]] as unknown as maplibregl.ExpressionSpecification
        map.addLayer({
          id: 'flow-share-casing',
          type: 'line',
          source: 'flow-share',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#0f172a', 'line-width': width(2), 'line-opacity': 0.45 },
        })
        map.addLayer({
          id: 'flow-share',
          type: 'line',
          source: 'flow-share',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#2563eb', 'line-width': width(0), 'line-opacity': 0.95 },
        })
      }
      if (map.getSource('nodes') && !map.getLayer('flow-share-node')) {
        map.addLayer({
          id: 'flow-share-node',
          type: 'circle',
          source: 'nodes',
          filter: ['==', 'id', ''],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 8, 16, 14],
            'circle-color': 'transparent',
            'circle-stroke-width': 3,
            'circle-stroke-color': '#0ea5e9',
          },
        })
      }
      if (flowShare) {
        for (const id of ['flow-share-casing', 'flow-share', 'flow-share-node']) if (map.getLayer(id)) map.moveLayer(id)
        const maxT = Math.max(flowShare.maxMinutes, 1e-6)
        const timeRamp = FLOW_TIME_RAMP.flatMap((c, i) => [(i / (FLOW_TIME_RAMP.length - 1)) * maxT, c])
        const shareRamp = FLOW_SHARE_RAMP.flatMap((c, i) => [i / (FLOW_SHARE_RAMP.length - 1), c])
        const colour =
          flowShare.colour === 'time'
            ? ['case', ['<', ['get', 'minutes'], 0], '#9ca3af', ['interpolate', ['linear'], ['get', 'minutes'], ...timeRamp]]
            : ['interpolate', ['linear'], ['get', 'share'], ...shareRamp]
        map.setPaintProperty('flow-share', 'line-color', colour as maplibregl.ExpressionSpecification)
      }
      ;(map.getSource('flow-share') as GeoJSONSource).setData(flowShare ? flowShareFeatures(flowShare.links, links) : empty)
      if (map.getLayer('flow-share-node')) map.setFilter('flow-share-node', ['==', 'id', flowShare?.node ?? ''])
    })
  }, [flowShare, links])

  // 2D depth contours and velocity arrows, over the surface colours.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
      const light = isLightBasemap(basemap)
      if (!map.getSource('twod-contours')) map.addSource('twod-contours', { type: 'geojson', data: empty })
      if (!map.getSource('twod-arrows')) map.addSource('twod-arrows', { type: 'geojson', data: empty })
      if (!map.hasImage('twod-arrow')) {
        // A white arrow pointing up (north); SDF so the layer can colour it.
        const n = 32
        const c = document.createElement('canvas')
        c.width = c.height = n
        const g = c.getContext('2d')
        if (g) {
          g.fillStyle = '#fff'
          g.beginPath()
          g.moveTo(16, 2)
          g.lineTo(26, 14)
          g.lineTo(19, 14)
          g.lineTo(19, 30)
          g.lineTo(13, 30)
          g.lineTo(13, 14)
          g.lineTo(6, 14)
          g.closePath()
          g.fill()
          map.addImage('twod-arrow', g.getImageData(0, 0, n, n), { sdf: true })
        }
      }
      if (!map.getLayer('twod-contours')) {
        map.addLayer({
          id: 'twod-contours',
          type: 'line',
          source: 'twod-contours',
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: { 'line-color': light ? '#0c4a6e' : '#e0f2fe', 'line-width': 1.1, 'line-opacity': 0.85 },
        })
        if (!map.getStyle()?.glyphs) map.setGlyphs(GLYPHS_URL)
        map.addLayer({
          id: 'twod-contours-label',
          type: 'symbol',
          source: 'twod-contours',
          minzoom: 15,
          layout: {
            'symbol-placement': 'line',
            'text-field': ['get', 'label'],
            'text-font': ['Noto Sans Regular'],
            'text-size': 10.5,
            'symbol-spacing': 260,
          },
          paint: { 'text-color': light ? '#0c4a6e' : '#e0f2fe', 'text-halo-color': light ? '#ffffff' : '#0f172a', 'text-halo-width': 1.4 },
        })
      }
      if (!map.getLayer('twod-arrows')) {
        map.addLayer({
          id: 'twod-arrows',
          type: 'symbol',
          source: 'twod-arrows',
          layout: {
            'icon-image': 'twod-arrow',
            'icon-rotate': ['get', 'bearing'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': false,
            'icon-padding': 1,
            'icon-size': ['interpolate', ['linear'], ['get', 'rel'], 0, 0.32, 1, 0.8],
          },
          paint: {
            'icon-color': light ? '#0f172a' : '#f8fafc',
            'icon-halo-color': light ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.85)',
            'icon-halo-width': 1,
            'icon-opacity': ['interpolate', ['linear'], ['get', 'rel'], 0, 0.55, 0.3, 0.95],
          },
        })
      }
      if (twodContours || twodArrows) for (const id of ['twod-contours', 'twod-contours-label', 'twod-arrows']) if (map.getLayer(id)) map.moveLayer(id)
      ;(map.getSource('twod-contours') as GeoJSONSource).setData(
        twodContours
          ? { type: 'FeatureCollection', features: twodContours.lines.features.map((f) => ({ ...f, properties: { ...f.properties, label: `${f.properties?.level} ${twodContours.unit}` } })) }
          : empty,
      )
      const top = Math.max(twodArrows?.max ?? 0, 1e-6)
      ;(map.getSource('twod-arrows') as GeoJSONSource).setData(
        twodArrows
          ? { type: 'FeatureCollection', features: twodArrows.points.features.map((f) => ({ ...f, properties: { ...f.properties, rel: Math.min(1, Number(f.properties?.speed ?? 0) / top) } })) }
          : empty,
      )
    })
  }, [twodContours, twodArrows, basemap])

  // The stretch the profile is zoomed to: bright and thick, with the rest of
  // the route dimmed, so it is clear what the profile is showing.
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      if (!map.getSource('nodes') || !map.getLayer('links-profile')) return
      const empty: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }
      if (!map.getSource('profile-window')) map.addSource('profile-window', { type: 'geojson', data: empty })
      if (!map.getLayer('profile-window-casing')) {
        map.addLayer({
          id: 'profile-window-casing',
          type: 'line',
          source: 'profile-window',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#111827', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 11], 'line-opacity': 0.55 },
        })
        map.addLayer({
          id: 'profile-window',
          type: 'line',
          source: 'profile-window',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#fbbf24', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 7] },
        })
      }
      ;(map.getSource('profile-window') as GeoJSONSource).setData(profileWindow?.geojson ?? empty)
      map.setPaintProperty('links-profile', 'line-opacity', profileWindow ? 0.35 : 1)
      if (map.getLayer('nodes-profile')) {
        map.setPaintProperty('nodes-profile', 'circle-stroke-opacity', profileWindow ? 0.35 : 1)
      }
      if (!map.getLayer('nodes-profile-window')) {
        map.addLayer({
          id: 'nodes-profile-window',
          type: 'circle',
          source: 'nodes',
          filter: ['==', 'id', ''],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 5, 14, 8, 18, 11],
            'circle-color': 'transparent',
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#fbbf24',
          },
        })
      }
      const ids = profileWindow?.nodeIds ?? []
      map.setFilter('nodes-profile-window', ids.length ? ['in', 'id', ...ids] : ['==', 'id', ''])
    })
  }, [profileWindow])

  // While picking a profile: mark the start (and via) junctions, and draw the
  // route so far, to the node under the pointer.
  const pickedKey = `${profilePickedIds.join('|')}/${profilePickRoute?.links.join('|') ?? ''}`
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    return whenMapStyleReady(map, () => {
      if (!map.getSource('nodes')) return
      if (map.getSource('links') && !map.getLayer('links-profile-pick')) {
        map.addLayer({
          id: 'links-profile-pick',
          type: 'line',
          source: 'links',
          filter: ['==', 'id', ''],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': '#f59e0b', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 16, 7], 'line-opacity': 0.85 },
        }, ['nodes-hit', 'nodes'].find((id) => map.getLayer(id)))
      }
      if (map.getLayer('links-profile-pick')) {
        const ls = profilePickRoute?.links ?? []
        map.setFilter('links-profile-pick', ls.length ? ['in', 'id', ...ls] : ['==', 'id', ''])
      }
      if (!map.getLayer('nodes-profile-pick')) {
        map.addLayer({
          id: 'nodes-profile-pick',
          type: 'circle',
          source: 'nodes',
          filter: ['==', 'id', ''],
          paint: {
            'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 9, 14, 13, 18, 17],
            'circle-color': '#f59e0b',
            'circle-opacity': 0.28,
            'circle-stroke-width': 2.5,
            'circle-stroke-color': '#f59e0b',
          },
        })
      }
      map.setFilter('nodes-profile-pick', profilePickedIds.length ? ['in', 'id', ...profilePickedIds] : ['==', 'id', ''])
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedKey])

  // Zoom onto the selected object (Find, report tables, model check).
  // Asked for while the map is hidden (from another page), it waits until the
  // map is shown, so restoring the saved camera doesn't undo it.
  const pendingZoomRef = useRef(false)
  const rightInsetRef = useRef(rightInset)
  rightInsetRef.current = rightInset
  const zoomToSelection = () => {
    const map = mapRef.current
    if (!map || !selection) return
    // Everything selected (a "Select by" result, a box selection), not just the last one.
    const all = multiSelection && multiSelection.length > 1 ? multiSelection : [selection]
    const want = new Set(all.map((x) => `${x.object_type}:${x.id}`))
    const feats = wgsGeojsonRef.current.features.filter((f) => want.has(`${f.properties?.object_type}:${f.properties?.id}`))
    if (!feats.length) return
    const pts: number[][] = []
    const walk = (c: unknown) => {
      if (Array.isArray(c) && typeof c[0] === 'number') pts.push(c as number[])
      else if (Array.isArray(c)) c.forEach(walk)
    }
    for (const feat of feats) if (feat.geometry) walk((feat.geometry as { coordinates?: unknown }).coordinates)
    if (!pts.length) return
    const xs = pts.map((p) => p[0])
    const ys = pts.map((p) => p[1])
    const [w, e, s2, n] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    // A floating inspector covers the right edge: centre in the part still showing.
    const inset = Math.min(rightInsetRef.current, map.getContainer().clientWidth / 2)
    if (!(e > w) && !(n > s2)) {
      map.easeTo({ center: [w, s2], zoom: Math.max(map.getZoom(), 17), duration: 450, offset: [-inset / 2, 0] })
    } else {
      map.fitBounds([[w, s2], [e, n]], { padding: { top: 120, bottom: 120, left: 120, right: 120 + inset }, duration: 450, maxZoom: 18 })
    }
  }
  const zoomToSelectionRef = useRef(zoomToSelection)
  zoomToSelectionRef.current = zoomToSelection
  useEffect(() => {
    if (zoomToSelectionNonce <= 0) return
    if (!visible) {
      pendingZoomRef.current = true
      return
    }
    zoomToSelection()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomToSelectionNonce])

  // A clicked object that the floating inspector now covers: pan just far enough
  // to bring it back into the part of the map still showing. Nothing moves when
  // it is already in view. A zoom-to-selection (Find, tables) centres it instead.
  const revealNonceRef = useRef(zoomToSelectionNonce)
  const selectionKey = selection ? `${selection.object_type}:${selection.id}` : ''
  useEffect(() => {
    const zoomed = revealNonceRef.current !== zoomToSelectionNonce
    revealNonceRef.current = zoomToSelectionNonce
    const map = mapRef.current
    if (zoomed || !map || !visible || rightInset <= 0 || !selection) return
    const feat = wgsGeojsonRef.current.features.find(
      (f) => f.properties?.object_type === selection.object_type && f.properties?.id === selection.id,
    )
    if (!feat?.geometry) return
    const W = map.getContainer().clientWidth
    const H = map.getContainer().clientHeight
    const edge = W - rightInset
    if (edge < 120) return
    const xs: number[] = []
    const walk = (c: unknown) => {
      if (Array.isArray(c) && typeof c[0] === 'number') {
        const p = map.project(c as [number, number])
        if (p.y >= 0 && p.y <= H && p.x >= 0 && p.x <= W) xs.push(p.x)
      } else if (Array.isArray(c)) c.forEach(walk)
    }
    walk((feat.geometry as { coordinates?: unknown }).coordinates)
    if (!xs.length) return
    const pad = 48
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    // Some of it is still showing: leave the map alone.
    if (minX < edge - pad) return
    // Bring its right end inside the edge, without pushing its left end off the map.
    const dx = Math.min(maxX - (edge - pad), minX - pad)
    if (dx > 0) map.panBy([dx, 0], { duration: 300 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionKey, rightInset > 0, zoomToSelectionNonce])

  // A model opened while this map stays up (the web app reuses its project key): refit once the
  // new model's network replaces the one on screen.
  useEffect(
    () =>
      subscribeModelOpened(() => {
        staleNetworkRef.current = networkUpdatedAtRef.current
        pendingFitRef.current = true
        lastFittedProjectRef.current = null
      }),
    [],
  )

  // New project → discard prior camera; wait for this project's network before fitting
  useEffect(() => {
    clearCamera(projectKey)
    pendingFitRef.current = true
    lastFittedProjectRef.current = null
  }, [projectKey])

  useEffect(() => {
    if (fitExtentNonce > 0) {
      staleNetworkRef.current = null
      fitAnimatedRef.current = true
      pendingFitRef.current = true
      lastFittedProjectRef.current = null
      requestAnimationFrame(() => applyPendingFitRef.current())
    }
  }, [fitExtentNonce])

  useEffect(() => {
    if (autoFitNonce > 0) {
      pendingFitRef.current = true
      lastFittedProjectRef.current = null
      requestAnimationFrame(() => applyPendingFitRef.current())
    }
  }, [autoFitNonce])

  useEffect(() => {
    const map = mapRef.current
    const req = fitWgsBoundsRequest
    if (!map || !req || req.nonce <= 0) return
    const { west, south, east, north } = req
    if (
      !Number.isFinite(west) ||
      !Number.isFinite(south) ||
      !Number.isFinite(east) ||
      !Number.isFinite(north)
    ) {
      return
    }
    map.stop()
    map.fitBounds(
      [
        [west, south],
        [east, north],
      ],
      {
        padding: { top: 56, bottom: 56, left: 56, right: fitRight(map) },
        duration: 450,
        maxZoom: 17,
      },
    )
  }, [fitWgsBoundsRequest?.nonce])

  // The map's box changes without the window changing (a docked pane opening
  // or being dragged, the sidebar collapsing): redraw at the new size.
  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let raf = 0
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => mapRef.current?.resize())
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  // Restore size + camera when the map tab becomes visible again
  useEffect(() => {
    const map = mapRef.current
    if (!map || !visible) return
    map.resize()
    if (pendingZoomRef.current && lastFittedProjectRef.current === projectKey && !pendingFitRef.current) {
      pendingZoomRef.current = false
      requestAnimationFrame(() => zoomToSelectionRef.current())
      return
    }
    if (pendingFitRef.current || lastFittedProjectRef.current !== projectKey) {
      pendingFitRef.current = true
      requestAnimationFrame(() => applyPendingFitRef.current())
      return
    }
    const saved = getSavedCamera(projectKey)
    if (saved) {
      map.jumpTo({ center: [saved.longitude, saved.latitude], zoom: saved.zoom })
    }
  }, [visible, projectKey])

  // Zoom to extent as soon as this project's geojson/bounds exist
  useEffect(() => {
    if (!visible) return
    if (lastFittedProjectRef.current === projectKey && !pendingFitRef.current) return
    const hasData =
      wgsGeojson.features.length > 0 || Boolean(network.bounds)
    if (!hasData) return
    pendingFitRef.current = true
    requestAnimationFrame(() => applyPendingFitRef.current())
  }, [visible, projectKey, fitExtentNonce, wgsGeojson, network.bounds, network.crs, networkUpdatedAt])

  // A 2D mesh that arrives after the first fit and reaches past it (a model that is mostly
  // surface, such as two rivers and one node): fit again, once, to take it in.
  useEffect(() => {
    const before = fitWithoutMeshRef.current
    if (!visible || (!wgsMesh && !compactMeshWgs) || !before) return
    const mb = currentMeshBounds()
    fitWithoutMeshRef.current = null
    if (!mb) return
    const inside = mb[0][0] >= before[0][0] && mb[0][1] >= before[0][1] && mb[1][0] <= before[1][0] && mb[1][1] <= before[1][1]
    if (inside) return
    pendingFitRef.current = true
    lastFittedProjectRef.current = null
    requestAnimationFrame(() => applyPendingFitRef.current())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, wgsMesh, compactMeshWgs])

  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.getCanvas().style.cursor =
      profilePickMode || drawMode !== 'select' ? 'crosshair' : 'grab'
  }, [profilePickMode, drawMode])

  return (
    <div className="network-map relative h-full min-h-0 flex-1">
      <div ref={containerRef} className="network-map-canvas h-full w-full min-h-0" />
      {showHaze && (
        <div ref={hazeRef} className="map-tiltshift pointer-events-none absolute inset-0 z-[1]" aria-hidden>
          <div className="map-tiltshift-far" />
          <div className="map-tiltshift-near" />
        </div>
      )}
      <div
        ref={hoverElRef}
        className="map-overlay pointer-events-none absolute z-30 px-2 py-1 text-[11px]"
        style={{ display: 'none' }}
        aria-hidden
      >
        <span className="font-semibold text-fg" />
        <span className="ml-1.5 capitalize text-muted" />
        <div className="tabular-nums text-fg-soft empty:hidden" />
      </div>
      <div
        ref={readoutElRef}
        data-testid="cursor-readout"
        className="map-overlay pointer-events-none absolute bottom-[var(--map-dock-h,0.75rem)] right-inset-3 z-10 whitespace-nowrap px-2.5 py-1.5 text-xs tabular-nums text-fg-soft"
        style={{ display: 'none' }}
        aria-hidden
      />
      {geomHint && (
        <div role="status" className="map-overlay absolute bottom-[calc(var(--map-dock-h,0.75rem)+0.5rem)] left-1/2 z-30 flex w-max max-w-[min(46rem,calc(100%-2rem))] -translate-x-1/2 items-center gap-3 px-3 py-1.5 text-[12px] text-fg-soft" data-testid="geom-edit-bar">
          <span className="min-w-0">{geomHint}</span>
          {geomEdit?.mode !== 'reconnect' && (
            <button type="button" onClick={() => geomEditorRef.current?.finish()} className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[12px] font-medium text-white hover:opacity-90">
              Done
            </button>
          )}
          <button type="button" onClick={() => geomEditorRef.current?.cancel()} className="shrink-0 rounded-md px-2 py-1 text-[12px] text-fg-soft hover:bg-fg/[0.08]">
            Cancel
          </button>
        </div>
      )}
      {zoomHint && (
        <div role="status" className="map-overlay pointer-events-none absolute bottom-[calc(var(--map-dock-h,0.75rem)+0.5rem)] left-1/2 z-30 -translate-x-1/2 whitespace-nowrap px-3 py-1.5 text-[12px] text-fg-soft">
          Zoomed in so elements land at a usable size. Click again to place.
        </div>
      )}
      {startMenu && (
        <div
          data-start-menu
          role="menu"
          aria-label="Where this model opens"
          className="absolute z-40 w-64 rounded-lg border border-border bg-elevated p-1 text-[13px] shadow-[var(--shadow-panel)]"
          style={{ left: startMenu.x, top: startMenu.y }}
        >
          <div className="px-2 pb-1 pt-1.5 text-[11.5px] font-medium text-muted">When this model opens, show</div>
          <button type="button" role="menuitemradio" aria-checked={!hasStartView} onClick={useWholeModel} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]">
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${!hasStartView ? 'bg-accent' : ''}`} aria-hidden />
            <span>
              <span className="block text-fg">The whole model</span>
              <span className="block text-[11.5px] text-muted">Zoomed to fit every element</span>
            </span>
          </button>
          <button type="button" role="menuitemradio" aria-checked={hasStartView} onClick={saveStartView} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fg/[0.06]">
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${hasStartView ? 'bg-accent' : ''}`} aria-hidden />
            <span>
              <span className="block text-fg">{hasStartView ? 'My saved view' : 'This view'}</span>
              <span className="block text-[11.5px] text-muted">{hasStartView ? 'Click to replace it with the current view' : 'Where the map is now, at this zoom'}</span>
            </span>
          </button>
        </div>
      )}
    </div>
  )
}

export function useMapSymbologyExtents(snapshot?: OutSnapshotResponse | null) {
  return {
    depthMax: Math.max(snapshot?.node_depth_max ?? 0.01, 0.01),
    flowMax: Math.max(snapshot?.link_flow_max ?? 0.01, 0.01),
    runoffMax: Math.max(snapshot?.subcatchment_runoff_max ?? 0.01, 0.01),
    hasSnapshot: Boolean(snapshot),
  }
}
