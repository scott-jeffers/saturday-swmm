/** Rain gages in the model and the rain files in the project, in one place:
 *  what each gage reads, how and how often, which subcatchments use it. */

import { CalendarRange, CloudRain, Eye, FileText, Grid3x3, MoreHorizontal, Plus, Trash2, Users } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { AlertDialog, Button, Tooltip } from '../ui'
import { RowMenu, type RowAction } from './RowMenu'

export type GageInfo = {
  name: string
  format: string
  interval: string
  scf?: number
  source: string
  filename?: string | null
  station?: string | null
  timeseries?: string | null
  units?: string | null
  subcatchments?: number
  subcatchments_total?: number
}

export type GageSave = {
  new_name?: string
  format: string
  interval: string
  scf?: number
  source: 'TIMESERIES' | 'FILE'
  timeseries?: string | null
  filename?: string | null
  station?: string | null
  units?: string | null
}

export type RainFile = { filename: string; size_bytes: number }

const FORMATS: [string, string, string][] = [
  ['INTENSITY', 'Intensity', 'Each value is a rain rate (in/hr or mm/hr).'],
  ['VOLUME', 'Depth per step', 'Each value is the depth that fell in that time step.'],
  ['CUMULATIVE', 'Cumulative depth', 'Each value is the total depth since the start.'],
]
const FORMAT_LABEL = Object.fromEntries(FORMATS.map(([v, l]) => [v, l]))

const INTERVALS: [string, string][] = [
  ['0:01', '1 min'], ['0:02', '2 min'], ['0:05', '5 min'], ['0:10', '10 min'], ['0:15', '15 min'],
  ['0:30', '30 min'], ['1:00', '1 hr'], ['6:00', '6 hr'], ['24:00', '1 day'],
]

function toMinutes(iv: string) {
  if (iv.includes(':')) {
    const [h, m, s] = iv.split(':').map(Number)
    return (h || 0) * 60 + (m || 0) + (s || 0) / 60
  }
  return Number(iv) * 60
}

/** "0:05" → "5 min", "1:00" → "1 hr", "0.25" (hours) → "15 min". */
export function intervalLabel(iv: string) {
  const min = toMinutes(iv)
  if (!Number.isFinite(min) || min <= 0) return iv
  if (min === 1440) return '1 day'
  if (min % 60 === 0) return `${min / 60} hr`
  return `${Math.round(min * 10) / 10} min`
}

const baseName = (f?: string | null) => (f ?? '').replace(/^.*[\\/]/, '')
const iconBtn = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg disabled:opacity-40'

const fileSize = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

/** The gage's fields as a save body, with `patch` on top. */
function body(g: GageInfo, patch: Partial<GageSave>): GageSave {
  return {
    format: g.format.toUpperCase(),
    interval: g.interval,
    scf: g.scf ?? 1,
    source: g.source === 'FILE' ? 'FILE' : 'TIMESERIES',
    timeseries: g.timeseries,
    filename: g.filename,
    station: g.station,
    units: g.units,
    ...patch,
  }
}

const selectCls = 'field mt-1 block h-8 w-full min-w-0 py-0 text-[12.5px]'
const labelCls = 'block min-w-0 text-[12px] font-medium text-fg-soft'
const hintCls = 'mt-1 block text-[11.5px] font-normal text-muted'
const sectionCls = 'm-0 border-t border-border pt-3 text-[12px] font-semibold uppercase tracking-wide text-muted'

/** A text or number field that saves when you leave it. */
function CommitInput({ label, value, onCommit, valid = () => true, clean = (v) => v, type = 'text', disabled, hint }: {
  label: string
  value: string
  onCommit: (v: string) => void
  valid?: (v: string) => boolean
  clean?: (v: string) => string
  type?: 'text' | 'number'
  disabled?: boolean
  hint?: ReactNode
}) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  const ok = valid(v)
  const commit = () => {
    if (ok && v !== value) onCommit(v)
    else if (!ok) setV(value)
  }
  return (
    <label className={labelCls}>
      {label}
      <input
        type={type}
        step={type === 'number' ? 'any' : undefined}
        className={cn(selectCls, !ok && 'border-danger')}
        value={v}
        disabled={disabled}
        onChange={(e) => setV(clean(e.target.value))}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') setV(value)
        }}
      />
      {hint && <span className={hintCls}>{hint}</span>}
    </label>
  )
}

function usageText(g: GageInfo) {
  const n = g.subcatchments ?? 0
  const total = g.subcatchments_total ?? 0
  if (!total) return 'No subcatchments in the model yet'
  if (n === total) return total === 1 ? 'Used by the only subcatchment' : `Used by all ${total} subcatchments`
  return n ? `Used by ${n} of ${total} subcatchments` : 'Not used by any subcatchment'
}

/** One gage as EPA SWMM's property editor has it, in SWMM's own words. Each change saves to the model. */
function GageForm({ g, files, timeseries, busy, save, onApplyAll, onMenu }: {
  g: GageInfo
  files: RainFile[]
  timeseries: string[]
  busy?: boolean
  save: (patch: Partial<GageSave>) => void
  onApplyAll: () => void
  onMenu: (at: { x: number; y: number }) => void
}) {
  const isFile = g.source === 'FILE'
  const fmt = g.format.toUpperCase()
  const iv = INTERVALS.find(([v]) => toMinutes(v) === toMinutes(g.interval))?.[0]
  const fileName = baseName(g.filename)
  const missing = isFile ? !files.some((f) => f.filename === fileName) : !timeseries.includes(g.timeseries ?? '')
  const n = g.subcatchments ?? 0
  const total = g.subcatchments_total ?? 0
  return (
    <section aria-label={`Rain gage ${g.name}`} className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-panel)] border border-border bg-elevated p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[15px] font-semibold text-fg">{g.name}</h2>
          <p className={cn('m-0 mt-0.5 text-[12px]', total && !n ? 'text-warning' : 'text-muted')}>
            {usageText(g)}
            {total > 0 && n < total && (
              <>
                {' · '}
                <button type="button" disabled={busy} onClick={onApplyAll} className="font-medium text-accent-soft hover:underline disabled:opacity-50">
                  Use for all
                </button>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          aria-label={`More for ${g.name}`}
          aria-haspopup="menu"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-fg/[0.06] hover:text-fg"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onMenu({ x: r.right - 224, y: r.bottom + 4 })
          }}
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <CommitInput
          label="Name"
          value={g.name}
          disabled={busy}
          clean={(v) => v.replace(/\s/g, '_')}
          valid={(v) => v.trim() !== ''}
          onCommit={(v) => save({ new_name: v.trim() })}
        />
        <CommitInput
          label="Snow catch factor"
          type="number"
          value={String(g.scf ?? 1)}
          disabled={busy}
          valid={(v) => Number(v) > 0}
          onCommit={(v) => save({ scf: Number(v) })}
        />
      </div>
      <h3 className={sectionCls}>Rain data</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={labelCls}>
          Rain format
          <select aria-label="Rain format" title={FORMATS.find(([v]) => v === fmt)?.[2]} className={selectCls} value={fmt} disabled={busy} onChange={(e) => save({ format: e.target.value })}>
            {!FORMAT_LABEL[fmt] && <option value={fmt}>{g.format}</option>}
            {FORMATS.map(([v]) => <option key={v} value={v}>{v}</option>)}
          </select>
          <span className={hintCls}>{FORMATS.find(([v]) => v === fmt)?.[2]}</span>
        </label>
        <label className={labelCls}>
          Time interval
          <select aria-label="Time interval" className={selectCls} value={iv ?? g.interval} disabled={busy} onChange={(e) => save({ interval: e.target.value })}>
            {!iv && <option value={g.interval}>{g.interval}</option>}
            {INTERVALS.map(([v, l]) => <option key={v} value={v}>{v} ({l})</option>)}
          </select>
        </label>
        <label className={labelCls}>
          Data source
          <select
            aria-label="Data source"
            className={selectCls}
            value={isFile ? 'FILE' : 'TIMESERIES'}
            disabled={busy}
            onChange={(e) => {
              if (e.target.value === 'FILE') save({ source: 'FILE', filename: files[0]?.filename, station: null, units: g.units ?? 'IN' })
              else save({ source: 'TIMESERIES', timeseries: timeseries[0] })
            }}
          >
            <option value="TIMESERIES" disabled={!isFile ? false : !timeseries.length}>TIMESERIES</option>
            <option value="FILE" disabled={isFile ? false : !files.length}>FILE</option>
          </select>
        </label>
        {isFile ? (
          <label className={labelCls}>
            File name
            <select aria-label="File name" className={cn(selectCls, missing && 'border-warning')} value={fileName} disabled={busy} onChange={(e) => save({ filename: e.target.value, station: null })}>
              {missing && <option value={fileName}>{fileName || '(none)'} (not found)</option>}
              {files.map((f) => <option key={f.filename} value={f.filename}>{f.filename}</option>)}
            </select>
          </label>
        ) : (
          <label className={labelCls}>
            Series name
            <select aria-label="Series name" className={cn(selectCls, missing && 'border-warning')} value={g.timeseries ?? ''} disabled={busy} onChange={(e) => save({ timeseries: e.target.value })}>
              {missing && <option value={g.timeseries ?? ''}>{g.timeseries || '(none)'} (not found)</option>}
              {timeseries.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        )}
        {isFile && (
          <>
            <CommitInput
              label="Station ID"
              value={g.station ?? ''}
              disabled={busy}
              clean={(v) => v.replace(/\s/g, '')}
              valid={(v) => v.trim() !== ''}
              onCommit={(v) => save({ station: v.trim() })}
            />
            <label className={labelCls}>
              Rain units
              <select aria-label="Rain units" className={selectCls} value={(g.units ?? 'IN').toUpperCase()} disabled={busy} onChange={(e) => save({ units: e.target.value })}>
                <option value="IN">IN</option>
                <option value="MM">MM</option>
              </select>
            </label>
          </>
        )}
      </div>
    </section>
  )
}

/** "Intensity · 5 min · TIMESERIES 2yr24hr" */
export function gageSummary(g: GageInfo) {
  const src = g.source === 'FILE' ? `FILE ${baseName(g.filename)}${g.station ? ` · ${g.station}` : ''}` : `TIMESERIES ${g.timeseries ?? ''}`
  return `${FORMAT_LABEL[g.format.toUpperCase()] ?? g.format} · ${intervalLabel(g.interval)} · ${src}`
}

/** One line on Storms saying where the .inp reads rain, with a way to edit it. */
export function GageStrip({ gages, loading, onEdit }: { gages: GageInfo[]; loading?: boolean; onEdit: () => void }) {
  if (loading) return null
  const one = gages.length === 1 ? gages[0] : null
  return (
    <section aria-label="Rain gage" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-panel)] border border-border bg-elevated px-4 py-2.5 text-[12.5px]">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted">{gages.length > 1 ? 'Rain gages' : 'Rain gage'}</span>
      {one ? (
        <>
          <span className="font-semibold text-fg">{one.name}</span>
          <span className="min-w-0 truncate text-fg-soft">{gageSummary(one)}</span>
          <span className={cn((one.subcatchments_total ?? 0) > 0 && !one.subcatchments ? 'text-warning' : 'text-muted')}>{usageText(one)}</span>
        </>
      ) : gages.length ? (
        <span className="min-w-0 truncate text-fg-soft">
          {gages.length} gages: {gages.map((g) => g.name).join(', ')}
        </span>
      ) : (
        <span className="text-warning">None in the model, so no subcatchment gets rain</span>
      )}
      <button type="button" onClick={onEdit} className="ml-auto text-[12.5px] font-medium text-accent-soft hover:underline">
        {gages.length > 1 ? 'Edit gages' : gages.length ? 'Edit gage' : 'Add a gage'}
      </button>
    </section>
  )
}

export function RainGageList({
  gages,
  files,
  timeseries,
  loading,
  busy,
  onSave,
  onApplyAll,
  onSnap,
  onSyncTimes,
  onRemove,
  onView,
  onDeleteFile,
  preview,
  onMake,
}: {
  gages: GageInfo[]
  files: RainFile[]
  timeseries: string[]
  loading?: boolean
  busy?: boolean
  onSave: (name: string, body: GageSave) => void
  onApplyAll: (name: string) => void
  onSnap: (name: string) => void
  onSyncTimes: (filename: string) => void
  onRemove: (name: string) => void
  /** Show the rain a gage reads, or a rain file, below the list. */
  onView: (what: { file: string } | { timeseries: string; gage: GageInfo }) => void
  onDeleteFile: (filename: string) => void
  preview?: ReactNode
  /** Go to a view that makes rain (the empty state's next step). */
  onMake?: (view: 'design' | 'record') => void
}) {
  const [removing, setRemoving] = useState<GageInfo | null>(null)
  const [deletingFile, setDeletingFile] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ g: GageInfo; x: number; y: number } | null>(null)
  const [fileMenu, setFileMenu] = useState<{ f: string; x: number; y: number } | null>(null)

  const gageActions = (g: GageInfo): RowAction[] => {
    const isFile = g.source === 'FILE'
    const fileName = baseName(g.filename)
    const missing = isFile ? !files.some((f) => f.filename === fileName) : !timeseries.includes(g.timeseries ?? '')
    const all = (g.subcatchments ?? 0) === (g.subcatchments_total ?? 0)
    return [
      { label: 'Show its rain', icon: <Eye className="h-3.5 w-3.5" />, on: () => onView(isFile ? { file: fileName } : { timeseries: g.timeseries ?? '', gage: g }), disabled: missing },
      { label: 'Add another gage', icon: <Plus className="h-3.5 w-3.5" />, on: () => addGage(), disabled: busy || !canAdd },
      { label: 'Use for all subcatchments', icon: <Users className="h-3.5 w-3.5" />, on: () => onApplyAll(g.name), hide: all || !g.subcatchments_total, disabled: busy, separator: true },
      { label: 'Set simulation dates to its file', icon: <CalendarRange className="h-3.5 w-3.5" />, on: () => onSyncTimes(fileName), hide: !isFile || !fileName || missing, separator: all || !g.subcatchments_total },
      { label: 'Move to the 2D mesh centre', icon: <Grid3x3 className="h-3.5 w-3.5" />, on: () => onSnap(g.name) },
      { label: 'Remove gage…', icon: <Trash2 className="h-3.5 w-3.5" />, on: () => setRemoving(g), danger: true, separator: true },
    ]
  }

  const readers = (file: string) => gages.filter((g) => g.source === 'FILE' && baseName(g.filename) === file)
  const canAdd = timeseries.length > 0 || files.length > 0
  const nextName = () => {
    let i = gages.length + 1
    while (gages.some((g) => g.name === `RG${i}`)) i++
    return `RG${i}`
  }
  const addGage = (file?: string) => {
    const f = file ?? (timeseries.length ? undefined : files[0]?.filename)
    onSave(
      nextName(),
      f
        ? { source: 'FILE', filename: f, format: 'VOLUME', interval: '0:05', units: 'IN' }
        : { source: 'TIMESERIES', timeseries: timeseries[0], format: 'INTENSITY', interval: '0:05' },
    )
  }
  const deletingReaders = deletingFile ? readers(deletingFile) : []

  const [picked, setPicked] = useState<string | null>(null)
  const current = gages.find((g) => g.name === picked) ?? gages[0] ?? null
  const save = (g: GageInfo) => (patch: Partial<GageSave>) => {
    if (patch.new_name) setPicked(patch.new_name)
    onSave(g.name, body(g, patch))
  }
  const form = current && (
    <GageForm
      key={current.name}
      g={current}
      files={files}
      timeseries={timeseries}
      busy={busy}
      save={save(current)}
      onApplyAll={() => onApplyAll(current.name)}
      onMenu={(at) => setMenu({ g: current, ...at })}
    />
  )
  const many = gages.length > 1
  /** Pick a gage and show the rain it reads. */
  const pick = (g: GageInfo) => {
    setPicked(g.name)
    const f = baseName(g.filename)
    if (g.source === 'FILE' ? files.some((x) => x.filename === f) : timeseries.includes(g.timeseries ?? '')) onView(g.source === 'FILE' ? { file: f } : { timeseries: g.timeseries ?? '', gage: g })
  }
  const th = 'px-3 py-2 text-left text-[11.5px] font-medium text-muted'

  return (
    <section aria-label="Rain gages" className="flex flex-col gap-4">
      {loading ? (
        <p className="m-0 text-[13px] text-muted">Loading…</p>
      ) : !gages.length ? (
        <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
          <CloudRain className="mx-auto h-6 w-6 text-ic-rain" aria-hidden />
          <p className="m-0 mt-2 text-[13px] text-fg">No rain gage yet, so no subcatchment gets rain.</p>
          <div className="mt-3 flex justify-center gap-2">
            {onMake && <Button size="sm" variant="primary" onClick={() => onMake('design')}>Make a design storm</Button>}
            <Tooltip content={canAdd ? 'A gage reading the first time series or rain file' : 'Save a storm or a rain record to the model first'}>
              <span>
                <Button size="sm" variant="outline" disabled={!canAdd || busy} onClick={() => addGage()}>
                  <Plus className="h-3.5 w-3.5" /> Add gage
                </Button>
              </span>
            </Tooltip>
          </div>
        </div>
      ) : many ? (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="overflow-x-auto rounded-[var(--radius-panel)] border border-border bg-elevated">
              <table className="w-full border-collapse text-[12.5px]">
                <thead className="border-b border-border">
                  <tr>
                    <th className={th}>Name</th>
                    <th className={th}>Rain format</th>
                    <th className={th}>Interval</th>
                    <th className={th}>Data source</th>
                    <th className={th}>Subcatchments</th>
                  </tr>
                </thead>
                <tbody>
                  {gages.map((g) => {
                    const on = g.name === current?.name
                    const n = g.subcatchments ?? 0
                    return (
                      <tr
                        key={g.name}
                        aria-selected={on}
                        onClick={() => pick(g)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setPicked(g.name)
                          setMenu({ g, x: e.clientX, y: e.clientY })
                        }}
                        className={cn('cursor-pointer border-t border-border/70 first:border-t-0', on ? 'bg-accent/10' : 'hover:bg-fg/[0.04]')}
                      >
                        <td className="px-3 py-2">
                          <button type="button" className="font-semibold text-fg" onClick={(e) => (e.stopPropagation(), pick(g))}>{g.name}</button>
                        </td>
                        <td className="px-3 py-2 text-fg-soft">{g.format.toUpperCase()}</td>
                        <td className="px-3 py-2 tabular-nums text-fg-soft">{g.interval}</td>
                        <td className="max-w-[18rem] truncate px-3 py-2 text-fg-soft">{g.source === 'FILE' ? `FILE ${baseName(g.filename)}${g.station ? ` · ${g.station}` : ''}` : `TIMESERIES ${g.timeseries ?? ''}`}</td>
                        <td className={cn('px-3 py-2 tabular-nums', g.subcatchments_total && !n ? 'text-warning' : 'text-fg-soft')}>{g.subcatchments_total && !n ? 'None' : n}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <p className="m-0 border-t border-border px-3 py-2 text-[12px] text-muted">Assign subcatchments to a gage on the Map or in the Table, as in SWMM.</p>
            </div>
            {preview}
          </div>
          {form}
        </div>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]">
          {form}
          <div className="min-w-0">{preview}</div>
        </div>
      )}

      {files.length > 0 && (
        <div className="rounded-[var(--radius-panel)] border border-border bg-elevated p-4">
          <h3 className="m-0 mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted">Rain files in the project</h3>
          <ul className="m-0 grid list-none gap-2 p-0 [grid-template-columns:repeat(auto-fill,minmax(min(100%,21rem),1fr))]">
            {files.map((f) => {
              const by = readers(f.filename)
              return (
                <li
                  key={f.filename}
                  className="flex min-w-0 items-center gap-2 rounded-lg border border-border py-1.5 pl-3 pr-1.5"
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setFileMenu({ f: f.filename, x: e.clientX, y: e.clientY })
                  }}
                >
                  <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium text-fg" title={f.filename}>{f.filename}</span>
                    <span className="block truncate text-[11.5px] text-muted">
                      {fileSize(f.size_bytes)} ·{' '}
                      {by.length ? (
                        `read by ${by.map((g) => g.name).join(', ')}`
                      ) : (
                        <button type="button" disabled={busy} className="font-medium text-accent-soft hover:underline disabled:opacity-50" onClick={() => addGage(f.filename)}>
                          Add a gage for it
                        </button>
                      )}
                    </span>
                  </span>
                  <Tooltip content="Set the simulation dates to this file’s first and last records">
                    <button type="button" className="h-7 shrink-0 rounded-md px-1.5 text-[11.5px] text-fg-soft hover:bg-fg/[0.06] hover:text-fg" onClick={() => onSyncTimes(f.filename)}>
                      Match dates
                    </button>
                  </Tooltip>
                  <button type="button" aria-label={`Show ${f.filename}`} onClick={() => onView({ file: f.filename })} className={cn(iconBtn, 'h-7 w-7')}>
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" aria-label={`Delete ${f.filename}`} onClick={() => setDeletingFile(f.filename)} className={cn(iconBtn, 'h-7 w-7 hover:bg-danger/10 hover:text-danger')}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      <RowMenu at={menu} label={menu ? `Rain gage ${menu.g.name}` : ''} actions={menu ? gageActions(menu.g) : []} onClose={() => setMenu(null)} />
      <RowMenu
        at={fileMenu}
        label={fileMenu ? `Rain file ${fileMenu.f}` : ''}
        onClose={() => setFileMenu(null)}
        actions={
          fileMenu
            ? [
                { label: 'Show its rain', icon: <Eye className="h-3.5 w-3.5" />, on: () => onView({ file: fileMenu.f }) },
                { label: 'Add a gage for it', icon: <Plus className="h-3.5 w-3.5" />, on: () => addGage(fileMenu.f), disabled: busy },
                { label: 'Set simulation dates to it', icon: <CalendarRange className="h-3.5 w-3.5" />, on: () => onSyncTimes(fileMenu.f) },
                { label: 'Delete file…', icon: <Trash2 className="h-3.5 w-3.5" />, on: () => setDeletingFile(fileMenu.f), danger: true, separator: true },
              ]
            : []
        }
      />

      <AlertDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Remove rain gage ${removing?.name ?? ''}?`}
        description={
          removing?.subcatchments
            ? `${removing.subcatchments} subcatchment${removing.subcatchments === 1 ? '' : 's'} still read it and will need another gage before the model runs. You can undo this.`
            : 'No subcatchment reads it. You can undo this.'
        }
        confirmLabel="Remove"
        onConfirm={() => {
          if (removing) onRemove(removing.name)
          setRemoving(null)
        }}
      />
      <AlertDialog
        open={!!deletingFile}
        onOpenChange={(o) => !o && setDeletingFile(null)}
        title={`Delete ${deletingFile ?? ''}?`}
        description={
          deletingReaders.length
            ? `${deletingReaders.map((g) => g.name).join(', ')} read${deletingReaders.length === 1 ? 's' : ''} this file, so the model won’t run until ${deletingReaders.length === 1 ? 'that gage reads' : 'they read'} something else. Undo can’t bring the file back.`
            : 'No gage reads it. Undo can’t bring the file back.'
        }
        confirmLabel="Delete"
        onConfirm={() => {
          if (deletingFile) onDeleteFile(deletingFile)
          setDeletingFile(null)
        }}
      />
    </section>
  )
}
