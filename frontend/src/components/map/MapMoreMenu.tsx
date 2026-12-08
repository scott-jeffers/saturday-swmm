/**
 * The map toolbar's "More" menu: view toggles and occasional tools that don't
 * need a button of their own (3D pipes, flow animation, print…).
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { Check, Ellipsis } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'

export type MoreItem =
  | { kind: 'toggle'; label: string; icon: ReactNode; checked: boolean; onChange: (v: boolean) => void; title?: string; disabled?: boolean }
  | { kind: 'action'; label: string; icon: ReactNode; onSelect: () => void; title?: string; disabled?: boolean }
  | { kind: 'sep' }

const item =
  'flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-[13px] text-fg-soft outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-fg/[0.06] data-[highlighted]:text-fg'

export function MapMoreMenu({ items, active }: { items: MoreItem[]; active?: boolean }) {
  return (
    <DM.Root>
      <DM.Trigger
        aria-label="More map tools"
        title="More map tools: 3D, flow, select by, print…"
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/50',
          active ? 'bg-accent/15 font-medium text-accent-soft' : 'text-fg-soft hover:bg-fg/[0.06] hover:text-fg',
        )}
      >
        <Ellipsis className="h-4 w-4" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className="z-50 w-60 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
          {items.map((it, i) =>
            it.kind === 'sep' ? (
              <DM.Separator key={i} className="my-1 h-px bg-border" />
            ) : it.kind === 'toggle' ? (
              <DM.CheckboxItem
                key={it.label}
                className={item}
                checked={it.checked}
                disabled={it.disabled}
                title={it.title}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(v) => it.onChange(Boolean(v))}
              >
                <span className="grid w-4 shrink-0 place-items-center text-muted">{it.icon}</span>
                <span className="flex-1">{it.label}</span>
                <DM.ItemIndicator>
                  <Check className="h-3.5 w-3.5 text-accent-soft" />
                </DM.ItemIndicator>
              </DM.CheckboxItem>
            ) : (
              <DM.Item key={it.label} className={item} disabled={it.disabled} title={it.title} onSelect={it.onSelect}>
                <span className="grid w-4 shrink-0 place-items-center text-muted">{it.icon}</span>
                <span className="flex-1">{it.label}</span>
              </DM.Item>
            ),
          )}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}
