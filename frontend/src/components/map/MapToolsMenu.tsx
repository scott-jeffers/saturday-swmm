/**
 * The map's Tools menu: occasional tools that draw on the map (cross-section,
 * measuring, lasso, tracing, spill), in one dropdown instead of a row of buttons.
 * The same tools are in Ctrl+K (see MAP_TOOL_COMMANDS).
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { ChevronDown, Wrench } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type MapTool = { id: string; label: string; icon: ReactNode; hint?: string; active?: boolean; disabled?: boolean; onSelect: () => void }

/** Ctrl+K entries for the map tools: the palette opens the map and sends the tool's id. */
export const MAP_TOOL_COMMANDS: { id: string; label: string; keywords: string }[] = [
  { id: 'section', label: 'Draw a cross-section', keywords: 'section ground water line profile' },
  { id: 'distance', label: 'Measure distance', keywords: 'ruler length' },
  { id: 'area', label: 'Measure area', keywords: 'polygon acres' },
  { id: 'lasso', label: 'Select with a lasso', keywords: 'freehand selection' },
  { id: 'trace', label: 'Trace flow from the selected node', keywords: 'downstream where does flow go' },
  { id: 'region', label: 'Track the water in an area', keywords: 'region volume 2d' },
]

const item =
  'flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-fg-soft outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-fg/[0.06] data-[highlighted]:text-fg'

export function MapToolsMenu({ tools, active }: { tools: MapTool[]; active?: boolean }) {
  return (
    <DM.Root>
      <DM.Trigger
        title="Cross-section, measure, lasso, trace flow…"
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12.5px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50',
          active ? 'bg-accent/15 font-medium text-accent-soft' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg',
        )}
      >
        <Wrench className="h-3.5 w-3.5" aria-hidden />
        Tools
        <ChevronDown className="h-3 w-3 text-muted" aria-hidden />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className="z-50 w-64 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
          {tools.map((t) => (
            <DM.Item key={t.id} className={cn(item, t.active && 'text-accent-soft')} disabled={t.disabled} onSelect={t.onSelect}>
              <span className="grid w-4 shrink-0 place-items-center text-muted">{t.icon}</span>
              <span className="flex-1">{t.label}</span>
              {t.hint && <span className="shrink-0 text-[11px] text-muted">{t.hint}</span>}
            </DM.Item>
          ))}
          <p className="m-0 border-t border-border px-2 pb-1 pt-1.5 text-[11px] text-muted">Also in search (Ctrl K)</p>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}
