/**
 * The map view kept with a desktop project (view.json in its folder), so a project .zip
 * opens with the map as it was left, here or in Saturday-SWMM Online, which writes the
 * same file. Only the map's part is kept: the desktop app shows the project's current
 * results when it opens.
 */
import { api } from '../api/client'
import { collectMapShare, setPendingMapShare } from './shareLink'
import { readView, VIEW_FILE } from '../viewer/projectZip'

/** Write the map as it is now into the project folder (when the map has been open). */
export async function saveDesktopView(): Promise<void> {
  const v = collectMapShare()
  if (!Object.keys(v).length) return
  await api.writeProjectFile(VIEW_FILE, JSON.stringify(v, null, 1)).catch(() => undefined)
}

/** Hand the map the view saved with the project just opened, if there is one. */
export async function applyDesktopView(): Promise<void> {
  const f = await api.readProjectFile(VIEW_FILE, { optional: true }).catch(() => null)
  if (!f || f.exists === false || !f.content) return
  const v = readView(f.content)
  if (!v) return
  const { run: _r, compare: _c, ...map } = v
  void _r, void _c
  if (Object.keys(map).length) setPendingMapShare(map)
}
