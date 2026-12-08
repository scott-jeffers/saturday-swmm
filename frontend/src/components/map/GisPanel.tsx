/**
 * Site data for US models (elevation, impervious cover, soils), in a panel at
 * the right of the map. GIS layers themselves live in the Layers tree.
 */
import { X } from 'lucide-react'
import { DesktopOnly, DesktopOnlyBanner } from '../DesktopOnly'
import { SiteDataSections } from './SiteDataSections'

export function GisPanel({ onClose, onSelectSubcatchment }: { onClose: () => void; onSelectSubcatchment: (id: string) => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 pb-2">
        <h2 className="m-0 flex-1 text-[13px] font-semibold text-fg">Site data (US)</h2>
        <button type="button" aria-label="Close site data" title="Close" className="rounded p-1 text-muted hover:bg-fg/5 hover:text-fg" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-none">
        {/* Downloads from USGS, NLCD and SSURGO go through the desktop app (the services don't allow pages to fetch them). */}
        <DesktopOnlyBanner what="Site data" />
        <DesktopOnly block what="Site data">
          <SiteDataSections onSelectSubcatchment={onSelectSubcatchment} />
        </DesktopOnly>
      </div>
    </div>
  )
}
