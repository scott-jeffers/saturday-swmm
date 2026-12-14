/**
 * Pieces of the Site data panel and the Add a layer menu that only Saturday-SWMM
 * Online needs: the download progress bar, and taking a DEM GeoTIFF from the
 * computer (the desktop app reads it from disk itself).
 */
import { useRef, useState, useSyncExternalStore } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { siteProgress, type SiteTask } from '../../viewer/siteProgress'
import { useToast } from '../ui'

const mb = (b: number) => (b / 1048576).toFixed(b < 10 * 1048576 ? 1 : 0)

/** A thin bar while a download runs: bytes received, against the total when the service says it. */
export function SiteProgressBar({ task }: { task: SiteTask }) {
  const p = useSyncExternalStore(siteProgress.subscribe, siteProgress.get).get(task)
  if (!p) return null
  const frac = p.total ? Math.min(1, p.done / p.total) : null
  return (
    <div className="space-y-1" role="status" aria-live="polite">
      <div className="h-1.5 overflow-hidden rounded-full bg-fg/10">
        {frac === null ? (
          <div className="h-full w-1/3 animate-[site-progress_1.2s_ease-in-out_infinite] rounded-full bg-accent" />
        ) : (
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${Math.round(frac * 100)}%` }} />
        )}
      </div>
      <p className="m-0 text-[11px] text-muted">
        {p.label}
        {p.done > 0 ? ` · ${mb(p.done)}${p.total ? ` of ${mb(p.total)}` : ''} MB` : '…'}
      </p>
      <style>{'@keyframes site-progress{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}'}</style>
    </div>
  )
}

/** Pick a DEM GeoTIFF from the computer and add it to the background layers (online). */
export function useDemUpload() {
  const qc = useQueryClient()
  const { toast } = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const onFiles = async (files: FileList | null) => {
    const f = files?.[0]
    if (!f) return
    setBusy(true)
    try {
      const { addDemFile } = await import('../../viewer/siteData')
      const layer = await addDemFile(f)
      void qc.invalidateQueries({ queryKey: ['gis-layers'] })
      toast({ title: 'DEM added to the GIS layers', description: layer.warning ?? `${layer.name}, kept with the model in this browser`, tone: 'success' })
    } catch (e) {
      toast({ title: `Couldn’t add ${f.name}`, description: (e as Error).message, tone: 'danger' })
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  const element = <input ref={input} type="file" accept=".tif,.tiff,.geotiff,image/tiff" className="hidden" onChange={(e) => void onFiles(e.target.files)} />
  return { pick: () => input.current?.click(), busy, element }
}
