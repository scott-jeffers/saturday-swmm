/** Shared 2D mesh generation UI state (Map AOI + Settings page). Meshes come from HydroCouple MeshKit. */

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
