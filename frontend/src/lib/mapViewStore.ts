/** Persist MapLibre camera across route remounts / tab switches / reloads. */

export type MapCamera = {
  longitude: number
  latitude: number
  zoom: number
  bearing?: number
  pitch?: number
}

const STORAGE_PREFIX = 'saturday-swmm-map-camera:'

const byProject = new Map<string, MapCamera>()

function storageKey(projectKey: string): string {
  return `${STORAGE_PREFIX}${projectKey}`
}

function readStoredCamera(projectKey: string): MapCamera | null {
  try {
    const raw = sessionStorage.getItem(storageKey(projectKey))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<MapCamera>
    if (
      typeof parsed.longitude !== 'number' ||
      typeof parsed.latitude !== 'number' ||
      typeof parsed.zoom !== 'number'
    ) {
      return null
    }
    const camera: MapCamera = {
      longitude: parsed.longitude,
      latitude: parsed.latitude,
      zoom: parsed.zoom,
    }
    if (typeof parsed.bearing === 'number') camera.bearing = parsed.bearing
    if (typeof parsed.pitch === 'number') camera.pitch = parsed.pitch
    return camera
  } catch {
    return null
  }
}

function writeStoredCamera(projectKey: string, camera: MapCamera): void {
  try {
    sessionStorage.setItem(storageKey(projectKey), JSON.stringify(camera))
  } catch {
    /* private browsing / quota */
  }
}

function removeStoredCamera(projectKey: string): void {
  try {
    sessionStorage.removeItem(storageKey(projectKey))
  } catch {
    /* ignore */
  }
}

export function getSavedCamera(projectKey: string): MapCamera | null {
  const mem = byProject.get(projectKey)
  if (mem) return mem
  const stored = readStoredCamera(projectKey)
  if (stored) byProject.set(projectKey, stored)
  return stored
}

/** Where the map last looked, whatever model: a map made for a newly opened model starts here and
 *  flies to the new one. */
let lastShown: MapCamera | null = null
export function getLastShownCamera(): MapCamera | null {
  return lastShown
}

export function saveCamera(projectKey: string, camera: MapCamera): void {
  lastShown = camera
  byProject.set(projectKey, camera)
  writeStoredCamera(projectKey, camera)
}

export function clearCamera(projectKey: string): void {
  byProject.delete(projectKey)
  removeStoredCamera(projectKey)
}

// ------------------------------------------------------------ start view
/** A view the user chose to open this project at, instead of the whole model.
 *  Kept in localStorage so it lasts between sessions. */
const START_PREFIX = 'saturday-swmm.start-view:'

export function getStartView(projectKey: string): MapCamera | null {
  try {
    const raw = localStorage.getItem(START_PREFIX + projectKey)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<MapCamera>
    if (typeof v.longitude !== 'number' || typeof v.latitude !== 'number' || typeof v.zoom !== 'number') return null
    return { longitude: v.longitude, latitude: v.latitude, zoom: v.zoom, bearing: v.bearing ?? 0, pitch: v.pitch ?? 0 }
  } catch {
    return null
  }
}

export function setStartView(projectKey: string, camera: MapCamera | null): void {
  try {
    if (camera) localStorage.setItem(START_PREFIX + projectKey, JSON.stringify(camera))
    else localStorage.removeItem(START_PREFIX + projectKey)
  } catch {
    /* private browsing / quota */
  }
}

// ------------------------------------------------------------ shared view
/** A view from a share link: the next fit of a newly opened model goes there once, instead of
 *  the model's extent. Not remembered. */
let sharedView: MapCamera | null = null

export function setSharedView(camera: MapCamera | null): void {
  sharedView = camera
}

export function takeSharedView(): MapCamera | null {
  const v = sharedView
  sharedView = null
  return v
}
