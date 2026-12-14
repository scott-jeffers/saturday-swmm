/**
 * Where Saturday-SWMM Online keeps downloaded site data and DEM rasters: files
 * of the project folder, by their path inside it, in the desktop app's layout
 * (`site-data/…` for downloads, `gis/source/…` and `gis/preview/…` for DEM layers).
 *
 * Everything that reads or writes those files goes through here, so how they are
 * stored (today: the project's folder held in this browser's IndexedDB, which the
 * project download already packs) can change in one place.
 */
import { getProject, setProjectFile } from './store'

/** Folders whose files are big rasters the in-browser Python editor never reads:
 *  they stay out of its copy of the project folder. */
export const SITE_PREFIXES = ['site-data/', 'gis/'] as const

export const isSiteFile = (path: string) => SITE_PREFIXES.some((p) => path.startsWith(p))

export const siteStore = {
  read(path: string): Uint8Array | null {
    return getProject()?.projectFiles?.[path] ?? null
  },
  readText(path: string): string | null {
    const b = siteStore.read(path)
    return b ? new TextDecoder().decode(b) : null
  },
  async write(path: string, data: Uint8Array | string): Promise<void> {
    await setProjectFile(path, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  },
  async remove(path: string): Promise<void> {
    if (siteStore.read(path)) await setProjectFile(path, null)
  },
  list(prefix: string): string[] {
    return Object.keys(getProject()?.projectFiles ?? {}).filter((k) => k.startsWith(prefix))
  },
}
