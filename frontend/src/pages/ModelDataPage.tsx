/**
 * Every SWMM section as an editable grid (or text for CONTROLS/TITLE/
 * TRANSECTS): curves, time series, patterns, inflows, dry-weather flow,
 * LID, water quality, groundwater… Paste blocks from Excel, bulk-set a
 * column on selected rows, add and delete rows.
 */

import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { EditorPage } from './EditorPage'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Copy, FileCode2, FileText, Plus, Save, Table2, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { api, type SectionData } from '../api/client'
import { Button, useToast } from '../components/ui'
import { parseReport, scrollToReportSection, StatusReportView } from '../components/StatusReport'
import { useRunStatus } from '../hooks/useRunStatus'
import { IS_VIEWER } from '../lib/mode'
import { sideItemClass } from '../components/AppLifecycle'
import { MapContextMenu, type MenuItem } from '../components/map/MapContextMenu'
import { ViewHeader } from '../components/storm/RainParts'
import { cn } from '../lib/cn'
import type { InpAnalysis } from '../lib/inpLint'
import { GROUPS, isTwoDSection, prettySection, SECTION_INFO, sectionIcon, twoDOrder } from '../lib/inpSections'

type Row = { values: string[]; comment: string }

const MAX_ROWS_SHOWN = 1000

function SectionGrid({ name, data, onSaved }: { name: string; data: SectionData; onSaved: (d: SectionData) => void }) {
  const { toast } = useToast()
  const qc = useQueryClient()
  const [rows, setRows] = useState<Row[]>(data.rows ?? [])
  const [text, setText] = useState(data.text ?? '')
  const [dirty, setDirty] = useState(false)
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [filter, setFilter] = useState('')
  const [bulkCol, setBulkCol] = useState(1)
  const [bulkVal, setBulkVal] = useState('')
  const lastClicked = useRef<number | null>(null)

  useEffect(() => {
    setRows(data.rows ?? [])
    setText(data.text ?? '')
    setDirty(false)
    setSelected(new Set())
  }, [data])

  const cols = useMemo(() => {
    const w = Math.max(data.columns?.length ?? 0, ...rows.map((r) => r.values.length), 1)
    return Array.from({ length: w }, (_, i) => data.columns?.[i] ?? `Field ${i + 1}`)
  }, [data.columns, rows])

  const visible = useMemo(() => {
    const idx = rows.map((_, i) => i)
    const f = filter.trim().toLowerCase()
    return (f ? idx.filter((i) => rows[i].values.join(' ').toLowerCase().includes(f)) : idx).slice(0, MAX_ROWS_SHOWN)
  }, [rows, filter])

  const save = useMutation({
    mutationFn: () => (data.kind === 'text' ? api.putSection(name, { text }) : api.putSection(name, { rows })),
    onSuccess: (d) => {
      onSaved(d)
      for (const k of ['network', 'object', 'inp', 'project', 'model-check']) void qc.invalidateQueries({ queryKey: [k] })
      toast({ title: `Saved [${name}]`, tone: 'success' })
    },
    onError: (e: Error) => toast({ title: `Couldn’t save [${name}]`, description: e.message, tone: 'danger' }),
  })

  const setCell = (r: number, c: number, v: string) => {
    setRows((prev) => {
      const next = prev.slice()
      const vals = next[r].values.slice()
      while (vals.length <= c) vals.push('')
      vals[c] = v
      next[r] = { ...next[r], values: vals }
      return next
    })
    setDirty(true)
  }

  // Paste a block copied from Excel / Sheets (tab-separated) starting at this cell.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>, r: number, c: number) => {
    const t = e.clipboardData.getData('text/plain')
    if (!t.includes('\t') && !t.includes('\n')) return
    e.preventDefault()
    const block = t.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'))
    setRows((prev) => {
      const next = prev.slice()
      block.forEach((cells, i) => {
        const ri = r + i
        while (next.length <= ri) next.push({ values: [], comment: '' })
        const vals = next[ri].values.slice()
        cells.forEach((v, j) => {
          while (vals.length <= c + j) vals.push('')
          vals[c + j] = v.trim()
        })
        next[ri] = { ...next[ri], values: vals }
      })
      return next
    })
    setDirty(true)
  }

  if (data.kind === 'text') {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setDirty(true)
          }}
          spellCheck={false}
          className="min-h-[24rem] flex-1 rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg outline-none focus:border-accent"
        />
        <div className="flex gap-2">
          <Button variant="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            <Save className="h-4 w-4" /> Save
          </Button>
          <Button variant="ghost" disabled={!dirty} onClick={() => onSaved(data)}>
            <Undo2 className="h-4 w-4" /> Discard changes
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {(<>
        <Button variant="primary" size="sm" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          <Save className="h-3.5 w-3.5" /> Save
        </Button>
        <Button variant="ghost" size="sm" disabled={!dirty} onClick={() => onSaved(data)}>
          <Undo2 className="h-3.5 w-3.5" /> Discard
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setRows((p) => [...p, { values: cols.map(() => ''), comment: '' }])
            setDirty(true)
          }}
        >
          <Plus className="h-3.5 w-3.5" /> Add row
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!selected.size}
          onClick={() => {
            setRows((p) => p.filter((_, i) => !selected.has(i)))
            setSelected(new Set())
            setDirty(true)
          }}
        >
          <Trash2 className="h-3.5 w-3.5" /> Delete {selected.size || ''}
        </Button>
        {selected.size > 0 && (
          <span className="ml-2 inline-flex items-center gap-1.5 text-xs text-fg-soft">
            Set
            <select value={bulkCol} onChange={(e) => setBulkCol(Number(e.target.value))} className="h-7 rounded border border-border bg-surface px-1 text-xs">
              {cols.map((c, i) => (
                <option key={c + i} value={i}>
                  {c}
                </option>
              ))}
            </select>
            to
            <input value={bulkVal} onChange={(e) => setBulkVal(e.target.value)} className="h-7 w-24 rounded border border-border bg-surface px-2 text-xs" />
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setRows((p) =>
                  p.map((r, i) => {
                    if (!selected.has(i)) return r
                    const v = r.values.slice()
                    while (v.length <= bulkCol) v.push('')
                    v[bulkCol] = bulkVal
                    return { ...r, values: v }
                  }),
                )
                setDirty(true)
              }}
            >
              Apply to {selected.size} row{selected.size > 1 ? 's' : ''}
            </Button>
          </span>
        )}
        </>)}
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter rows"
          aria-label="Filter rows"
          className="ml-auto h-8 w-48 rounded-md border border-border bg-surface px-2 text-xs text-fg outline-none focus:border-accent"
        />
      </div>
      <p className="m-0 text-[11px] text-muted">
        {rows.length.toLocaleString()} rows{visible.length < rows.length ? ` · showing ${visible.length.toLocaleString()}` : ''}.
        {' Paste cells copied from Excel straight into the grid.'}
        {dirty && <span className="ml-2 text-amber-300">Unsaved changes</span>}
      </p>
      <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-border">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-elevated">
            <tr>
              <th className="w-8 px-2 py-1.5">
                <input
                  type="checkbox"
                  aria-label="Select all rows"
                  checked={visible.length > 0 && visible.every((i) => selected.has(i))}
                  onChange={(e) => setSelected(e.target.checked ? new Set(visible) : new Set())}
                />
              </th>
              {cols.map((c, i) => (
                <th key={c + i} className="whitespace-nowrap px-1 py-1.5 text-left font-medium text-muted">
                  {c}
                </th>
              ))}
              <th className="px-1 py-1.5 text-left font-medium text-muted">Comment</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((ri) => (
              <tr key={ri} className={`border-t border-border/50 ${selected.has(ri) ? 'bg-accent/10' : ''}`}>
                <td className="px-2">
                  <input
                    type="checkbox"
                    aria-label={`Select row ${ri + 1}`}
                    title="Shift-click to select a range"
                    checked={selected.has(ri)}
                    onClick={(e) => {
                      const on = !selected.has(ri)
                      const shift = e.shiftKey && lastClicked.current != null
                      const from = shift ? visible.indexOf(lastClicked.current!) : -1
                      const to = visible.indexOf(ri)
                      setSelected((s) => {
                        const n = new Set(s)
                        const range = shift && from >= 0 ? visible.slice(Math.min(from, to), Math.max(from, to) + 1) : [ri]
                        for (const r of range) on ? n.add(r) : n.delete(r)
                        return n
                      })
                      lastClicked.current = ri
                    }}
                    onChange={() => {}}
                  />
                </td>
                {cols.map((_, ci) => (
                  <td key={ci} className="p-0">
                    <input
                      value={rows[ri].values[ci] ?? ''}
                      onChange={(e) => setCell(ri, ci, e.target.value)}
                      onPaste={(e) => onPaste(e, ri, ci)}
                      className="h-7 w-full min-w-[5.5rem] border-0 bg-transparent px-1.5 font-mono text-[12px] text-fg outline-none focus:bg-accent/10"
                    />
                  </td>
                ))}
                <td className="p-0">
                  <input
                    value={rows[ri].comment}
                    onChange={(e) => {
                      const v = e.target.value
                      setRows((p) => p.map((r, i) => (i === ri ? { ...r, comment: v } : r)))
                      setDirty(true)
                    }}
                    className="h-7 w-full min-w-[8rem] border-0 bg-transparent px-1.5 text-[12px] text-muted outline-none focus:bg-accent/10"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const GROUP_LABEL = 'px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted'

type View = 'sections' | 'text' | 'report'
const VIEWS: [View, string, string][] = [
  ['sections', 'Sections', 'Edit the model section by section, in tables'],
  ['text', 'Text', 'The whole .inp as text'],
  ['report', 'Report', 'SWMM’s status report (.rpt) from the last run'],
]

export function ModelDataPage() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [params, setParams] = useSearchParams()
  const view: View = params.get('view') === 'text' ? 'text' : params.get('view') === 'report' ? 'report' : 'sections'
  const textView = view === 'text'
  const reportView = view === 'report'
  const setView = (to: View) => {
    const next = new URLSearchParams(params)
    if (to === 'sections') next.delete('view')
    else next.set('view', to)
    setParams(next, { replace: true })
  }
  const { data: runStatus } = useRunStatus()
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject, retry: false })
  const rpt = useQuery({
    queryKey: ['rpt', project.data?.inp_path, project.data?.has_rpt, runStatus?.status],
    queryFn: api.getRpt,
    enabled: reportView && Boolean(project.data),
    retry: false,
  })
  const report = useMemo(() => (rpt.data?.text ? parseReport(rpt.data.text) : null), [rpt.data?.text])
  const [activeRpt, setActiveRpt] = useState<string | null>(null)
  const list = useQuery({ queryKey: ['sections'], queryFn: api.listSections })
  const [current, setCurrent] = useState(() => params.get('section')?.toUpperCase() || 'TITLE')
  // A pick in the list jumps the text editor there, even to the section it is already in.
  const [jumpNonce, setJumpNonce] = useState(0)
  const pick = (n: string) => {
    setCurrent(n)
    setJumpNonce((k) => k + 1)
  }
  const [showEmpty, setShowEmpty] = useState(false)
  const [live, setLive] = useState<InpAnalysis | null>(null)
  const sec = useQuery({ queryKey: ['section', current], queryFn: () => api.getSection(current), enabled: !textView && !reportView })
  const saved = new Map((list.data?.sections ?? []).map((s) => [s.name.toUpperCase(), s.rows]))
  // The text view lists the sections in the text as typed; the tables list what is saved.
  const present: Map<string, number> = textView && live ? new Map(live.sections.map((s) => [s.name, s.rows])) : saved
  const problemsIn = useMemo(() => {
    const m = new Map<string, { errors: number; warnings: number }>()
    if (!textView || !live) return m
    for (const p of live.problems) {
      if (!p.section) continue
      const c = m.get(p.section) ?? { errors: 0, warnings: 0 }
      if (p.severity === 'error') c.errors++
      else c.warnings++
      m.set(p.section, c)
    }
    return m
  }, [textView, live])

  const known = new Set(GROUPS.flatMap(([, n]) => n))
  const unlisted = [...present.keys()].filter((n) => !known.has(n))
  // OpenSWMM 6's surface and groundwater sections, listed together when the model has them.
  const twod = unlisted.filter(isTwoDSection).sort((a, b) => twoDOrder(a) - twoDOrder(b))
  const other = unlisted.filter((n) => !isTwoDSection(n))
  const groups: [string, string[]][] = [
    ...GROUPS,
    ...(twod.length ? ([['2D surface & groundwater', twod]] as [string, string[]][]) : []),
    ...(other.length ? ([['Other', other]] as [string, string[]][]) : []),
  ]
  const shown = (n: string) => (textView ? present.has(n) : showEmpty || present.has(n) || n === current)
  const emptyCount = GROUPS.flatMap(([, n]) => n).filter((n) => !saved.has(n)).length

  const [menu, setMenu] = useState<{ x: number; y: number; name: string } | null>(null)
  const menuItems = (n: string): MenuItem[] => [
    { kind: 'header', label: `[${n}]` },
    { label: 'Open as a table', icon: <Table2 className="h-3.5 w-3.5" />, disabled: view === 'sections' && current === n, onSelect: () => (setView('sections'), pick(n)) },
    { label: 'Open in the text', icon: <FileCode2 className="h-3.5 w-3.5" />, disabled: !saved.has(n) && !present.has(n), onSelect: () => (setView('text'), pick(n)) },
    { kind: 'separator' },
    {
      label: 'Copy section name',
      icon: <Copy className="h-3.5 w-3.5" />,
      onSelect: () => void navigator.clipboard?.writeText(`[${n}]`).then(() => toast({ title: `Copied [${n}]`, tone: 'success' })),
    },
  ]

  const viewSwitch = (
    <div className="flex h-8 items-center rounded-lg bg-fg/[0.06] p-0.5" role="tablist" aria-label="View">
      {VIEWS.map(([v, l, tip]) => (
        <button
          key={v}
          type="button"
          role="tab"
          title={tip}
          aria-selected={view === v}
          onClick={() => setView(v)}
          className={`flex-1 rounded-md px-2.5 py-1 text-[12px] transition-colors ${view === v ? 'bg-elevated font-medium text-fg shadow-sm' : 'text-muted hover:text-fg'}`}
        >
          {l}
        </button>
      ))}
    </div>
  )

  return (
    <div className="flex h-full min-h-0 max-md:flex-col">
      <nav aria-label="INP sections" className="print-hidden hidden w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border bg-elevated px-2 py-3 md:flex">
        {reportView ? (
          report && (
            <div className="flex flex-col gap-0.5">
              <div className={GROUP_LABEL}>Report</div>
              {report.sections.map((r) => {
                const on = activeRpt === r.id
                const flag = r.id === 'rpt-header' ? (report.errors > 0 ? 'error' : report.warnings > 0 ? 'warning' : null) : null
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-current={on ? 'true' : undefined}
                    onClick={() => {
                      setActiveRpt(r.id)
                      scrollToReportSection(r.id)
                    }}
                    title={r.title}
                    className={sideItemClass(true, on)}
                  >
                    {on && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
                    <FileText className="h-4 w-4 shrink-0 text-ic-code" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-left">{r.title}</span>
                    {flag && <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', flag === 'error' ? 'bg-danger' : 'bg-warning')} aria-label={flag === 'error' ? 'Has errors' : 'Has warnings'} />}
                  </button>
                )
              })}
            </div>
          )
        ) : (
          <>
            {groups
              .map(([g, names]) => [g, names.filter(shown)] as const)
              .filter(([, items]) => items.length)
              .map(([g, items], gi) => (
                <div key={g} className="flex flex-col gap-0.5">
                  <div className={cn(GROUP_LABEL, gi > 0 && 'pt-4')}>{g}</div>
                  {items.map((n) => {
                    const rows = present.get(n)
                    const on = current === n
                    const prob = problemsIn.get(n)
                    const Icon = sectionIcon(n)
                    return (
                      <button
                        key={n}
                        type="button"
                        aria-current={on ? 'true' : undefined}
                        onClick={() => pick(n)}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          setMenu({ x: e.clientX, y: e.clientY, name: n })
                        }}
                        title={SECTION_INFO[n]}
                        className={cn(sideItemClass(true, on), rows == null && !on && 'opacity-60')}
                      >
                        {on && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
                        <Icon className="h-4 w-4 shrink-0 text-ic-code" strokeWidth={on ? 2.2 : 1.9} aria-hidden />
                        <span className="min-w-0 flex-1 truncate text-left">{prettySection(n)}</span>
                        {prob && <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', prob.errors ? 'bg-danger' : 'bg-warning')} title={`${prob.errors} errors, ${prob.warnings} warnings`} aria-label={prob.errors ? 'Has errors' : 'Has warnings'} />}
                        <span className="text-[11.5px] tabular-nums text-muted">{(rows ?? 0).toLocaleString()}</span>
                      </button>
                    )
                  })}
                </div>
              ))}
            {view === 'sections' && emptyCount > 0 && (
              <button type="button" onClick={() => setShowEmpty((v) => !v)} className="mt-3 rounded-md px-2.5 py-1 text-left text-[12px] text-accent-soft hover:bg-fg/5">
                {showEmpty ? 'Hide empty sections' : `Show empty sections (${emptyCount})`}
              </button>
            )}
          </>
        )}
      </nav>
      {/* Narrow screens: the view switch and a section dropdown above the content. */}
      <div className={cn('print-hidden flex items-center gap-2 border-b border-border bg-elevated px-3 py-1.5 md:hidden', reportView && 'hidden')}>
        {!reportView && (
          <select className="field h-8 min-w-0 flex-1 text-[13px]" aria-label="Section" value={current} onChange={(e) => pick(e.target.value)}>
            {groups.map(([g, names]) => {
              const items = names.filter((n) => present.has(n) || n === current)
              return items.length ? (
                <optgroup key={g} label={g}>
                  {items.map((n) => (
                    <option key={n} value={n}>
                      {prettySection(n)}
                      {present.has(n) ? ` (${present.get(n)})` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null
            })}
          </select>
        )}
      </div>
      {menu && <MapContextMenu x={menu.x} y={menu.y} items={menuItems(menu.name)} onClose={() => setMenu(null)} />}

      {reportView ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col px-6 py-5 max-md:px-2 max-md:py-2">
          <div className="mb-3 flex justify-end">{viewSwitch}</div>
          {report && rpt.data ? (
            <StatusReportView text={rpt.data.text} fileName={rpt.data.path.split(/[\\/]/).pop() || 'report.rpt'} report={report} onActive={setActiveRpt} />
          ) : rpt.isLoading ? (
            <p className="m-0 text-[13px] text-muted">Loading…</p>
          ) : (
            <div className="m-auto flex max-w-md flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center">
              <FileText className="h-7 w-7 text-ic-report" aria-hidden />
              <p className="m-0 text-[13px] text-fg-soft">
                {rpt.isError && project.data?.has_rpt
                  ? `Couldn’t read the status report: ${(rpt.error as Error).message}`
                  : IS_VIEWER
                    ? 'No status report yet. Run the model, or add the .rpt from a run elsewhere.'
                    : 'No status report yet. Run the model to get one.'}
              </p>
              <Button variant="primary" size="sm" onClick={() => navigate('/runs')}>
                Go to Runs
              </Button>
            </div>
          )}
        </main>
      ) : textView ? (
        <main className="flex min-h-0 min-w-0 flex-1 flex-col px-6 py-5 max-md:px-2 max-md:py-2">
          <EditorPage
            viewSwitch={viewSwitch}
            section={current}
            jumpNonce={jumpNonce}
            onSection={setCurrent}
            onAnalysis={setLive}
            onShowTable={(n) => {
              setView('sections')
              pick(n)
            }}
          />
        </main>
      ) : (
        <main className="flex min-w-0 flex-1 flex-col overflow-auto px-6 py-5 max-md:px-3 max-md:py-3">
          <ViewHeader
            title={`${prettySection(current)}`}
            actions={
              <>
                {viewSwitch}
                <ManualLink href={MANUAL.inputFormat}>Input format</ManualLink>
                {saved.has(current) && (
                  <Button variant="outline" size="sm" onClick={() => setView('text')}>
                    <FileCode2 className="h-3.5 w-3.5" /> Edit as text
                  </Button>
                )}
              </>
            }
          >
            <span className="mr-2 font-mono text-[11.5px]">[{current}]</span>
            {SECTION_INFO[current] ?? ''}
            {!saved.has(current) && current !== 'OPTIONS' && ' Not in the model yet: add rows and save to create it.'}
          </ViewHeader>
          {current === 'OPTIONS' ? (
            <div className="rounded-[var(--radius-panel)] border border-border bg-elevated p-4 text-[13px] text-fg-soft">
              Simulation options have their own page, with plain-language fields and checks on dates and time steps.{' '}
              <Link to="/settings" className="font-medium text-accent-soft hover:underline">
                Open Simulation options
              </Link>
            </div>
          ) : sec.data ? (
            <SectionGrid
              name={current}
              data={sec.data}
              onSaved={(d) => {
                qc.setQueryData(['section', current], { ...d })
                void qc.invalidateQueries({ queryKey: ['sections'] })
              }}
            />
          ) : sec.isError ? (
            <p className="m-0 text-[13px] text-danger">{(sec.error as Error).message}</p>
          ) : (
            <p className="m-0 text-[13px] text-muted">Loading…</p>
          )}
        </main>
      )}
    </div>
  )
}
