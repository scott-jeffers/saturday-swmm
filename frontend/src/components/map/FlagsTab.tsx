/** The review panel's Flags tab: how much of the model each flag covers, on the map or as a selection. */
import { useMemo, useState } from 'react'
import { Flag, Plus, Trash2 } from 'lucide-react'
import type { Feature } from 'geojson'
import { useFlags } from '../../hooks/useFlags'
import type { Target } from '../../lib/elementAttributes'
import { flagLabel, groupByFlag, sourceField, type FlagDef, type FlagGroup } from '../../lib/flags'
import { cn } from '../../lib/cn'
import { NewFlagForm } from '../inspector/ElementFlags'
import { Button, useToast } from '../ui'
import type { Selection, ThematicStyle } from './NetworkMap'

const TARGETS: [Target, string][] = [
  ['link', 'Links'],
  ['node', 'Nodes'],
  ['subcatchment', 'Subcatchments'],
]

export function FlagsTab({
  features,
  onSelectMany,
  onThematic,
}: {
  features: Feature[]
  onSelectMany: (items: NonNullable<Selection>[]) => void
  onThematic: (t: (ThematicStyle & { legend: { label: string; color: string }[]; title: string }) | null) => void
}) {
  const { flags, loading, error, save } = useFlags()
  const { toast } = useToast()
  const [target, setTarget] = useState<Target>('link')
  const [adding, setAdding] = useState(false)
  const ids = useMemo(() => features.filter((f) => f.properties?.object_type === target).map((f) => String(f.properties?.id)), [features, target])
  // Source flags belong to a field that only some kinds of element have.
  const rows = useMemo(
    () =>
      flags.defs
        .map((def) => ({ def, groups: groupByFlag(flags, def, target, ids) }))
        .filter(({ def, groups }) => !sourceField(def) || groups.some((g) => g.label !== 'Not marked')),
    [flags, target, ids],
  )
  if (loading) return <p className="m-0 text-[13px] text-muted">Loading…</p>
  if (error) return <p className="m-0 text-danger">{error.message}</p>
  const show = (def: FlagDef, groups: FlagGroup[]) => {
    const colorById: Record<string, string> = {}
    for (const g of groups) for (const id of g.ids) colorById[id] = g.color
    onSelectMany([]) // the selection's own colour would cover the flag colours
    onThematic({ target, colorById, fallback: '#9ca3af', legend: groups.map(({ color, label }) => ({ color, label })), title: flagLabel(def) })
  }
  return (
    <div className="space-y-2.5">
      <div className="flex gap-1">
        {TARGETS.map(([t, l]) => (
          <button key={t} type="button" aria-pressed={t === target} onClick={() => setTarget(t)} className={cn('h-7 flex-1 rounded-md text-[12px]', t === target ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:bg-fg/5')}>
            {l}
          </button>
        ))}
      </div>
      {!rows.length && !adding && (
        <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-4 py-6 text-center">
          <Flag className="mx-auto mb-2 h-5 w-5 text-ic-report" aria-hidden />
          <p className="m-0 text-fg-soft">No flags on {TARGETS.find(([t]) => t === target)![1].toLowerCase()} yet. Select some on the map and mark them in the inspector.</p>
        </div>
      )}
      <ul className="m-0 list-none space-y-2 p-0">
        {rows.map(({ def, groups }) => (
          <li key={def.name} className="rounded-md border border-border p-2">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium text-fg" title={def.description || def.name}>
                {flagLabel(def)}
              </span>
              <button type="button" className="shrink-0 text-accent-soft hover:underline" onClick={() => show(def, groups)}>
                Show on map
              </button>
              <button
                type="button"
                aria-label={`Remove flag ${def.name}`}
                title="Remove this flag from the whole model"
                className="shrink-0 rounded p-0.5 text-muted hover:text-danger"
                disabled={save.isPending}
                onClick={() => save.mutate({ remove: [def.name] }, { onSuccess: () => toast({ title: `Removed ${def.name} and its values`, description: 'Undo takes it back.', tone: 'success' }) })}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
            <ul className="m-0 mt-1 list-none p-0">
              {groups.map((g) => (
                <li key={`${g.value}:${g.label}`}>
                  <button type="button" title="Select these on the map" onClick={() => onSelectMany(g.ids.map((id) => ({ object_type: target, id })))} className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-fg-soft hover:bg-fg/5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-[2px] ring-1 ring-black/20" style={{ background: g.color }} aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{g.label}</span>
                    <span className="tabular-nums text-fg">{g.ids.length.toLocaleString('en-US')}</span>
                  </button>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {adding ? (
        <NewFlagForm taken={flags.defs.map((d) => d.name)} busy={save.isPending} onCancel={() => setAdding(false)} onAdd={(d) => save.mutate({ define: [d], label: `Add flag ${d.name}` }, { onSuccess: () => setAdding(false) })} />
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus className="h-3.5 w-3.5" /> New flag
        </Button>
      )}
    </div>
  )
}
