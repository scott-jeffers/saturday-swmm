/**
 * Keeps the open EPANET model in this browser (its own IndexedDB database, so it
 * never touches saved SWMM projects). Results are not stored: EPANET re-runs in
 * milliseconds when the page opens, unless the results came from a file.
 */
export type SavedModel = { name: string; inpText: string; crs: string | null; outBuf: ArrayBuffer | null }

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
