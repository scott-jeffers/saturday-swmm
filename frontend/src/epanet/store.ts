/**
 * Keeps the open EPANET model in this browser (its own IndexedDB database, so it
 * never touches saved SWMM projects). Results are not stored: EPANET re-runs in
 * milliseconds when the page opens, unless the results came from a file.
 */
/** `example`: the example's key while it's unedited (share links then point at it). */
export type SavedModel = { name: string; inpText: string; crs: string | null; outBuf: ArrayBuffer | null; example?: string | null }

const DB = 'saturday-swmm-epanet'
const KEY = 'current'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('kv')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export async function loadSaved(): Promise<SavedModel | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(KEY)
      r.onsuccess = () => resolve((r.result as SavedModel | undefined) ?? null)
      r.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function save(m: SavedModel | null): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite')
      if (m) tx.objectStore('kv').put(m, KEY)
      else tx.objectStore('kv').delete(KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* private mode without IndexedDB: the model just isn't kept */
  }
}

/** A saved map view (bookmark). */
export type Bookmark = { name: string; center: [number, number]; zoom: number; bearing: number; pitch: number }
/** Map extras kept per model file: added layers (with their features) and bookmarks. */
/** styles: each kind's look from the Layers panel (colour, size and opacity multipliers). */
export type MapExtras = { layers: unknown[]; bookmarks: Bookmark[]; styles?: Partial<Record<string, { color?: string; size?: number; opacity?: number }>> }

export async function loadExtras(model: string): Promise<MapExtras> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(`extras:${model}`)
      r.onsuccess = () => resolve((r.result as MapExtras | undefined) ?? { layers: [], bookmarks: [] })
      r.onerror = () => resolve({ layers: [], bookmarks: [] })
    })
  } catch {
    return { layers: [], bookmarks: [] }
  }
}

export async function saveExtras(model: string, x: MapExtras): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(x, `extras:${model}`)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* not kept */
  }
}

/** A model's scenarios (see scenarios.ts), kept per model file. */
export async function loadScenarios<T>(model: string): Promise<T | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(`scenarios:${model}`)
      r.onsuccess = () => resolve((r.result as T | undefined) ?? null)
      r.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function saveScenarios<T>(model: string, x: T | null): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite')
      if (x) tx.objectStore('kv').put(x, `scenarios:${model}`)
      else tx.objectStore('kv').delete(`scenarios:${model}`)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* not kept */
  }
}

/** Any small value kept per key (saved profiles, graphs, limits…), in the same store. */
export async function loadKv<T>(key: string): Promise<T | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const r = db.transaction('kv').objectStore('kv').get(key)
      r.onsuccess = () => resolve((r.result as T | undefined) ?? null)
      r.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function saveKv<T>(key: string, x: T | null): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const tx = db.transaction('kv', 'readwrite')
      if (x != null) tx.objectStore('kv').put(x, key)
      else tx.objectStore('kv').delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* not kept */
  }
}
