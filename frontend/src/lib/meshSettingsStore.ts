/** Shared 2D mesh generation UI state (Map AOI + Settings page). Meshes come from HydroCouple MeshKit. */
import { DEFAULT_CHANNEL_N, type RiverChannelSpec } from './riverChannels'

export type MeshSettingsState = {
  /** Largest cell (nominal edge length, project CRS units). */
  cellSize: number
  /** Smallest cell, along creeks and break lines; null = half the largest. */
  minCellSize: number | null
  /** Largest gap between mesh and DEM, model length units; null = 0.1 m / 0.33 ft. */
  terrainTolerance: number | null
  followChannels: boolean
  pinNodes: boolean
  /** GIS vector layers whose lines the mesh follows (streets, curbs, walls). */
  breaklineLayerIds: string[]
  mannings: number
  demId: string
  aoiPolygon: number[][] | null
  aoiDraft: number[][]
  preview: import('../api/client').MeshPreviewResponse | null
  /** River channels meshed with bank-following quads (project CRS). */
  channels: RiverChannelSpec[]
  /** How the map's Channel tool draws: a centerline (with `channelWidth`) or two banks. */
  channelDrawKind: 'centerline' | 'banks'
  /** Width given to a drawn centerline, project CRS units. */
  channelWidth: number
  /** The line being drawn with the Channel tool (lng/lat). */
  channelDraft: number[][]
  /** The first bank, while the second is drawn (project CRS). */
  pendingBank: number[][] | null
}

const defaultState: MeshSettingsState = {
  cellSize: 10,
  minCellSize: null,
  terrainTolerance: null,
  followChannels: true,
  pinNodes: true,
  breaklineLayerIds: [],
  mannings: 0.03,
  demId: '',
  aoiPolygon: null,
  aoiDraft: [],
  preview: null,
  channels: [],
  channelDrawKind: 'centerline',
  channelWidth: 10,
  channelDraft: [],
  pendingBank: null,
}

let state: MeshSettingsState = { ...defaultState }
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

export function getMeshSettings(): MeshSettingsState {
  return state
}

export function subscribeMeshSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function patchMeshSettings(partial: Partial<MeshSettingsState>): void {
  state = { ...state, ...partial }
  emit()
}

export function clearMeshAoi(): void {
  state = { ...state, aoiPolygon: null, aoiDraft: [], preview: null }
  emit()
}

/** A line drawn with the map's Channel tool (project CRS): a new channel from a centerline,
 *  the first bank of one, or its second bank. Returns what happened, for the hint. */
export function finishChannelLine(line: number[][]): 'added' | 'first-bank' {
  const name = `Channel ${state.channels.length + 1}`
  const base = { name, mannings_n: DEFAULT_CHANNEL_N, depth: 0, shape: 'parabolic' as const, across: 0, start_full: true }
  if (state.channelDrawKind === 'banks') {
    if (!state.pendingBank) {
      state = { ...state, pendingBank: line, channelDraft: [], preview: null }
      emit()
      return 'first-bank'
    }
    state = { ...state, channels: [...state.channels, { ...base, left: state.pendingBank, right: line }], pendingBank: null, channelDraft: [], preview: null }
  } else {
    state = { ...state, channels: [...state.channels, { ...base, centerline: line, width: state.channelWidth }], channelDraft: [], preview: null }
  }
  emit()
  return 'added'
}

export function patchChannel(i: number, partial: Partial<RiverChannelSpec>): void {
  state = { ...state, channels: state.channels.map((c, k) => (k === i ? { ...c, ...partial } : c)), preview: null }
  emit()
}

export function removeChannel(i: number): void {
  state = { ...state, channels: state.channels.filter((_, k) => k !== i), preview: null }
  emit()
}
