/** The inspector's Flags tab: where each value came from, and the model's own flags, on one element. */
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { useFlags } from '../../hooks/useFlags'
import type { Target } from '../../lib/elementAttributes'
import { FLAG_TYPE_LABEL, flagKey, flagName, flagProblem, prettyFlag, SOURCE_FIELDS, sourceDef, sourceField, sourceOf, SOURCES, type FlagDef, type FlagType } from '../../lib/flags'
import { Button } from '../ui'

type Sel = { object_type: Target; id: string }
const ROW = 'grid grid-cols-[minmax(0,1fr)_minmax(0,9.5rem)] items-center gap-x-2 text-[12px] text-fg-soft'

/** Pick a source; a value another program wrote stays in the list as it is. */
export function SourceSelect({ value, onChange, label, empty = 'Not marked', disabled }: { value: string; onChange: (v: string) => void; label: string; empty?: string; disabled?: boolean }) {
  return (
    <select className="field h-7 py-0 text-[12px]" aria-label={label} value={sourceOf(value)?.value ?? value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {value && !sourceOf(value) && <option value={value}>{value}</option>}
      {SOURCES.map((s) => (
        <option key={s.value} value={s.value} title={s.hint}>
          {s.label}
        </option>
      ))}
    </select>
  )
}

/** One flag's value, edited as its type; saves on leaving the field or Enter. */
export function FlagValueInput({ def, value, onSave, disabled }: { def: FlagDef; value: string; onSave: (v: string) => void; disabled?: boolean }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  if (def.type === 'BOOLEAN')
    return (
      <select className="field h-7 py-0 text-[12px]" aria-label={prettyFlag(def.name)} value={value} disabled={disabled} onChange={(e) => onSave(e.target.value)}>
        <option value="">Not set</option>
        <option value="YES">Yes</option>
        <option value="NO">No</option>
      </select>
    )
  const problem = flagProblem(def.type, text)
  const commit = () => !problem && text.trim() !== value && onSave(text.trim())
  return (
    <span className="min-w-0">
      <input
        className={`field h-7 w-full py-0 text-right text-[12px] ${problem ? 'border-danger ring-1 ring-danger/40' : ''}`}
        aria-label={prettyFlag(def.name)}
        aria-invalid={Boolean(problem)}
        value={text}
        disabled={disabled}
        placeholder="Not set"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') setText(value)
        }}
      />
      {problem && <span role="alert" className="mt-0.5 block text-[11px] text-danger">{problem}</span>}
    </span>
  )
}

/** Name, type and description of a new flag. */
export function NewFlagForm({ taken, onAdd, onCancel, busy }: { taken: string[]; onAdd: (d: FlagDef) => void; onCancel: () => void; busy?: boolean }) {
  const [typed, setTyped] = useState('')
  const [type, setType] = useState<FlagType>('BOOLEAN')
  const [description, setDescription] = useState('')
  const name = flagName(typed)
  const problem = !name ? null : !/^[A-Z]/.test(name) ? 'Start the name with a letter.' : taken.includes(name) ? 'There is already a flag with this name.' : description.includes('"') ? 'Leave out double quotes.' : null
  return (
    <form
      className="space-y-2 rounded-lg border border-border p-2.5 text-[12px]"
      onSubmit={(e) => {
        e.preventDefault()
        if (name && !problem) onAdd({ name, type, description: description.trim() })
      }}
    >
      <label className="block font-medium text-fg-soft">
        Name
        <input autoFocus className="field mt-0.5 h-7 w-full text-[12px]" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Inspected" />
      </label>
      {name && name !== typed && !problem && <p className="m-0 text-[11px] text-muted">Saved in the model as {name}</p>}
      {problem && <p role="alert" className="m-0 text-[11px] text-danger">{problem}</p>}
      <label className="block font-medium text-fg-soft">
        Type
        <select className="field mt-0.5 h-7 w-full py-0 text-[12px]" value={type} onChange={(e) => setType(e.target.value as FlagType)}>
          {(Object.keys(FLAG_TYPE_LABEL) as FlagType[]).map((t) => (
            <option key={t} value={t}>
              {FLAG_TYPE_LABEL[t]}
            </option>
          ))}
        </select>
      </label>
      <label className="block font-medium text-fg-soft">
        Description
        <input className="field mt-0.5 h-7 w-full text-[12px]" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Has it been seen on site?" />
      </label>
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!name || Boolean(problem) || busy}>
          Add flag
        </Button>
      </div>
    </form>
  )
}

/** `attributes`: the element's values, to list only the fields it has. */
export function ElementFlags({ selection, attributes }: { selection: Sel; attributes: Record<string, unknown> }) {
  const { flags, loading, error, save } = useFlags()
  const [adding, setAdding] = useState(false)
  useEffect(() => setAdding(false), [selection.object_type, selection.id])
  if (loading) return <p className="m-0 text-[13px] text-muted">Loading…</p>
  if (error) return <p className="m-0 text-[12px] text-danger">{error.message}</p>
  const on = flags.values.get(flagKey(selection.object_type, selection.id)) ?? {}
  const own = flags.defs.filter((d) => !sourceField(d))
  const has = (f: string) => {
    const v = attributes[f] ?? (f === 'geom1' ? attributes.diameter : undefined)
    return v != null && v !== ''
  }
  const fields = SOURCE_FIELDS[selection.object_type].filter(([f]) => has(f) || on[sourceDef(f).name])
  const setSources = (list: string[], value: string) => {
    const missing = list.map(sourceDef).filter((d) => value && !flags.defs.some((x) => x.name === d.name))
    // Clearing a source that was never set would name a flag for nothing.
    const values = list.map((f) => ({ ...selection, flag: sourceDef(f).name, value })).filter((v) => value || on[v.flag])
    if (values.length) save.mutate({ define: missing, values, label: `Mark where values of ${selection.id} came from` })
  }
  return (
    <div className="space-y-4">
      <section aria-label="Where the values came from">
        <h3 className="m-0 mb-1.5 text-[12px] font-medium text-fg">Where the values came from</h3>
        <div className="space-y-1.5">
          <label className={`${ROW} border-b border-border pb-1.5`}>
            <span>All of them</span>
            <SourceSelect value="" empty="Mark all as…" label="Mark every value" disabled={save.isPending} onChange={(v) => v && setSources(fields.map(([f]) => f), v)} />
          </label>
          {fields.map(([f, label]) => (
            <label key={f} className={ROW}>
              <span>{label}</span>
              <SourceSelect value={on[sourceDef(f).name] ?? ''} label={`Source of ${label}`} disabled={save.isPending} onChange={(v) => setSources([f], v)} />
            </label>
          ))}
        </div>
      </section>
      <section aria-label="Flags">
        <h3 className="m-0 mb-1.5 text-[12px] font-medium text-fg">Flags</h3>
        <div className="space-y-1.5">
          {own.map((d) => (
            <div key={d.name} className={ROW}>
              <span className="truncate" title={d.description || d.name}>
                {prettyFlag(d.name)}
              </span>
              <FlagValueInput key={`${selection.id}:${d.name}`} def={d} value={on[d.name] ?? ''} disabled={save.isPending} onSave={(value) => save.mutate({ values: [{ ...selection, flag: d.name, value }], label: `Set ${d.name} on ${selection.id}` })} />
            </div>
          ))}
          {adding ? (
            <NewFlagForm taken={flags.defs.map((d) => d.name)} busy={save.isPending} onCancel={() => setAdding(false)} onAdd={(d) => save.mutate({ define: [d], label: `Add flag ${d.name}` }, { onSuccess: () => setAdding(false) })} />
          ) : (
            <button type="button" className="inline-flex items-center gap-1 text-[12px] text-accent-soft hover:underline" onClick={() => setAdding(true)}>
              <Plus className="h-3 w-3" aria-hidden /> New flag
            </button>
          )}
        </div>
      </section>
      <p className="m-0 text-[11px] text-muted">Saved in the model as OpenSWMM flags. They don’t change results.</p>
    </div>
  )
}

/** In the inspector for several elements: one source or flag, set on all of them. */
export function BulkFlags({ target, ids, noun }: { target: Target; ids: string[]; noun: string }) {
  const { flags, save } = useFlags()
  const own = flags.defs.filter((d) => !sourceField(d))
  const [pick, setPick] = useState('')
  const [value, setValue] = useState('')
  useEffect(() => {
    setPick('')
    setValue('')
  }, [target])
  const field = SOURCE_FIELDS[target].find(([f]) => sourceDef(f).name === pick)?.[0]
  const def = field ? sourceDef(field) : own.find((d) => d.name === pick)
  const problem = def ? flagProblem(def.type, value) : null
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border p-2.5">
      <div className="text-xs font-medium text-fg">Flag all at once</div>
      <select
        className="field h-8 w-full py-0 text-xs"
        aria-label="Flag to set"
        value={pick}
        onChange={(e) => {
          setPick(e.target.value)
          setValue('')
        }}
      >
        <option value="">Choose what to mark…</option>
        <optgroup label="Where a value came from">
          {SOURCE_FIELDS[target].map(([f, l]) => (
            <option key={f} value={sourceDef(f).name}>
              {l}
            </option>
          ))}
        </optgroup>
        {own.length > 0 && (
          <optgroup label="Flags">
            {own.map((d) => (
              <option key={d.name} value={d.name}>
                {prettyFlag(d.name)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      {def && (
        <>
          {field ? <SourceSelect value={value} onChange={setValue} label="Source" /> : <BulkValue def={def} value={value} onChange={setValue} />}
          {problem && <p role="alert" className="m-0 text-[11px] text-danger">{problem}</p>}
          <Button
            size="sm"
            variant="primary"
            className="w-full"
            disabled={Boolean(problem) || save.isPending}
            onClick={() =>
              save.mutate({
                define: field && value && !flags.defs.some((d) => d.name === def.name) ? [def] : [],
                values: ids.map((id) => ({ object_type: target, id, flag: def.name, value })),
                label: `${value ? 'Set' : 'Clear'} ${def.name} on ${ids.length} ${noun}`,
              })
            }
          >
            {value.trim() ? 'Mark' : 'Clear'} {ids.length} {noun}
          </Button>
        </>
      )}
    </div>
  )
}

function BulkValue({ def, value, onChange }: { def: FlagDef; value: string; onChange: (v: string) => void }) {
  return def.type === 'BOOLEAN' ? (
    <FlagValueInput def={def} value={value} onSave={onChange} />
  ) : (
    <input className="field h-7 w-full text-[12px]" aria-label={prettyFlag(def.name)} value={value} placeholder="Not set" onChange={(e) => onChange(e.target.value)} />
  )
}
