/**
 * The report's summary tables, sortable, with rows that jump to the object on the map.
 * One table at a time, picked from a list, as in SWMM's own Summary Results window.
 */

import { ArrowDown, ArrowUp, Download } from 'lucide-react'
import { downloadText, safeName, toCsv } from '../lib/exportFiles'
import { useMemo, useState, type ReactNode } from 'react'
import { useVirtualRows } from '../hooks/useVirtualRows'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { cn } from '../lib/cn'
import { sideItemClass } from './AppLifecycle'
import type { RptTable } from '../api/client'
import { focusOnMap } from '../lib/mapFocus'
import { FT3_PER_MGAL, convertTable, showUnit, useUnitSystem } from '../lib/units'
import { sentence } from '../lib/tableResults'
import { setPref } from '../lib/prefs'

function fmt(v: string | number | null, col: string) {
  if (v == null) return ''
  if (typeof v !== 'number') return col === 'Type' ? v.charAt(0) + v.slice(1).toLowerCase() : v
  if (col === 'Days') return String(Math.round(v))
  return Math.abs(v) >= 1000 ? v.toLocaleString('en-US', { maximumFractionDigits: Math.abs(v) >= 10000 ? 0 : 1 }) : String(v)
}

/** Volumes the report prints in Mgal or thousands of ft³, shown in ft³; a Days column that is all 0 left out. */
export function volumesInFt3(raw: RptTable): RptTable {
  const di = raw.columns.indexOf('Days')
  const t = di > 0 && raw.rows.every((r) => !r[di]) ? { ...raw, columns: raw.columns.filter((_, i) => i !== di), units: raw.units.filter((_, i) => i !== di), rows: raw.rows.map((r) => r.filter((_, i) => i !== di)) } : raw
  const f = t.units.map((u) => (u === '10^6 gal' ? FT3_PER_MGAL : u === '1000 ft3' ? 1000 : 0))
  if (!f.some(Boolean)) return t
  return {
    ...t,
    units: t.units.map((u, i) => (f[i] ? 'ft³' : u)),
    rows: t.rows.map((row) => row.map((v, i) => (f[i] && typeof v === 'number' ? Math.round(v * f[i]!) : v))),
  }
}

/** Numbers line up on the right; names and times stay on the left. */
const numericCol = (t: RptTable, ci: number) => ci > 0 && t.rows.some((r) => typeof r[ci] === 'number') && !/time/i.test(t.columns[ci] ?? '')

/** Values a modeller should look at: flooding, surcharge, pipes over capacity. */
function flagReason(table: string, column: string, v: string | number | null): string | null {
  if (typeof v !== 'number') return null
  const t = table.toLowerCase()
  const c = column.toLowerCase()
  if (c.includes('hours flooded') && v > 0) return 'Flooded'
  if (t.includes('flooding') && c.includes('maximum rate') && v > 0) return 'Flooding'
  if (t.includes('flooding') && c.includes('total flood volume') && v > 0) return 'Flood volume'
  if (c.includes('max/full flow') && v > 1) return 'Over capacity'
  if (c.includes('max/full depth') && v >= 1) return 'Full'
  if (t.includes('surcharge') && c.includes('hours') && c.includes('surcharged') && v > 0) return 'Surcharged'
  return null
}


function Table({ t, flaggedOnly = false, tools }: { t: RptTable; flaggedOnly?: boolean; tools?: ReactNode }) {
  const navigate = useNavigate()
  const [sort, setSort] = useState<{ col: number; desc: boolean } | null>(null)
  const [filter, setFilter] = useState('')
  const rows = useMemo(() => {
    let r = t.rows
    const q = filter.toLowerCase()
    if (q) r = r.filter((row) => String(row[0]).toLowerCase().includes(q))
    if (flaggedOnly) r = r.filter((row) => row.some((v, ci) => flagReason(t.title, t.columns[ci], v)))
    if (sort) {
      r = [...r].sort((a, b) => {
        const x = a[sort.col], y = b[sort.col]
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true })
        return sort.desc ? -c : c
      })
    }
    return r
  }, [t.rows, sort, filter, flaggedOnly, t.title, t.columns])
  // Long tables (thousands of elements) only put the rows in view on the page.
  const { ref: scrollRef, virtual, first, last, padTop, padBottom } = useVirtualRows(rows.length, 29)
  /** Each column as wide as its longest value, so columns don't shift while scrolling. */
  const colCh = useMemo(() => {
    if (!virtual) return null
    const out = t.columns.map(() => 0)
    for (const row of t.rows) row.forEach((v, ci) => (out[ci] = Math.max(out[ci] ?? 0, fmt(v, t.columns[ci]!).length)))
    return out
  }, [virtual, t.rows, t.columns])

  return (
    <section className="rounded-[var(--radius-panel)] border border-border bg-elevated">
      <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5">
        <h3 className="m-0 flex-1 text-sm font-semibold text-fg">
          {sentence(short(t.title))} <span className="font-normal text-muted">· {rows.length === t.rows.length ? t.rows.length : `${rows.length} of ${t.rows.length}`}</span>
        </h3>
        {tools}
        {t.rows.length > 8 && (
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by ID"
            aria-label={`Filter ${t.title} by ID`}
            className="field h-7 w-40 text-[12px]"
          />
        )}
        <button
          type="button"
          title={`Download ${t.title} as CSV`}
          aria-label={`Download ${t.title} as CSV`}
          onClick={() =>
            downloadText(
              `${safeName(t.title)}.csv`,
              toCsv(
                t.columns.map((c, i) => (t.units?.[i] ? `${c} (${t.units[i]})` : c)),
                rows,
              ),
            )
          }
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted hover:bg-fg/5 hover:text-fg"
        >
          <Download className="h-3.5 w-3.5" /> CSV
        </button>
      </header>
      <div ref={scrollRef} className="max-h-[68vh] overflow-auto">
        <table className="w-full border-collapse text-xs tabular-nums">
          <thead className="sticky top-0 bg-elevated">
            <tr>
              {t.columns.map((c, i) => (
                <th
                  key={c + i}
                  aria-sort={sort?.col === i ? (sort.desc ? 'descending' : 'ascending') : undefined}
                  className={cn('whitespace-nowrap px-3 py-2 align-bottom font-medium text-fg-soft', numericCol(t, i) ? 'text-right' : 'text-left')}
                  style={colCh ? { minWidth: `calc(${colCh[i]}ch + 1.5rem)` } : undefined}
                >
                  <button
                    type="button"
                    className={cn('inline-flex items-end gap-1 hover:text-fg', numericCol(t, i) && 'flex-row-reverse')}
                    onClick={() => setSort((s) => (s?.col === i ? { col: i, desc: !s.desc } : { col: i, desc: i > 0 }))}
                  >
                    <span className={cn('flex flex-col', numericCol(t, i) ? 'items-end' : 'items-start')}>
                      <span>{sentence(c)}</span>
                      <span className="text-[10.5px] font-normal text-muted">{t.units[i] ? showUnit(t.units[i]!) : '\u00a0'}</span>
                    </span>
                    {sort?.col === i && (sort.desc ? <ArrowDown className="mb-0.5 h-3 w-3" /> : <ArrowUp className="mb-0.5 h-3 w-3" />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {padTop > 0 && (
              <tr aria-hidden style={{ height: padTop }}>
                <td colSpan={t.columns.length} className="p-0" />
              </tr>
            )}
            {(virtual ? rows.slice(first, last) : rows).map((row, i) => (
              <tr key={first + i} data-vrow className="border-t border-border/60 hover:bg-fg/5">
                {row.map((v, ci) => (
                  <td
                    key={ci}
                    title={flagReason(t.title, t.columns[ci], v) ?? undefined}
                    className={cn('whitespace-nowrap px-3 py-1.5', numericCol(t, ci) && 'text-right', ci === 0 ? '' : flagReason(t.title, t.columns[ci], v) ? 'font-medium text-warning' : 'text-fg-soft')}
                  >
                    {ci === 0 && t.object ? (
                      <button
                        type="button"
                        title="Show on map"
                        className="font-medium text-accent-soft hover:underline"
                        onClick={() => {
                          focusOnMap({ object_type: t.object!, id: String(v) })
                          navigate('/map')
                        }}
                      >
                        {fmt(v, t.columns[ci])}
                      </button>
                    ) : (
                      fmt(v, t.columns[ci])
                    )}
                  </td>
                ))}
              </tr>
            ))}
            {padBottom > 0 && (
              <tr aria-hidden style={{ height: padBottom }}>
                <td colSpan={t.columns.length} className="p-0" />
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  )
}

/** Report order, grouped the way SWMM's Summary Results window lists them. */
const GROUPS: { kind: RptTable['object']; label: string }[] = [
  { kind: 'subcatchment', label: 'Subcatchments' },
  { kind: 'node', label: 'Nodes' },
  { kind: 'link', label: 'Links' },
  { kind: null, label: 'Other' },
]

const short = (title: string) => title.replace(/ Summary$/, '')

/** SWMM's summary tables, one at a time: a list of them on the left, the chosen one on the right. */
export function ReportTables({ tables: raw }: { tables: RptTable[] }) {
  const system = useUnitSystem()
  const tables = useMemo(() => raw.map((t) => volumesInFt3(convertTable(t, system))), [raw, system])
  const [params, setParams] = useSearchParams()
  const [flagged, setFlagged] = useState(false)
  // Worked out once per report, not on every render: big models have thousands of rows per table.
  const flaggedTables = useMemo(() => new Set(tables.filter((t) => t.rows.some((r) => r.some((v, ci) => flagReason(t.title, t.columns[ci]!, v)))).map((t) => t.title)), [tables])
  const hasFlags = (t: RptTable) => flaggedTables.has(t.title)
  if (!tables.length)
    return (
      <div className="rounded-[var(--radius-panel)] border border-dashed border-border px-6 py-10 text-center text-[13px] text-muted">
        This report has no summary tables.
      </div>
    )
  const current = tables.find((t) => t.title === params.get('table')) ?? tables[0]
  const pick = (title: string) => setParams((p) => (p.set('table', title), p), { replace: true })
  const item = (t: RptTable, compact = false) => {
    const on = t === current
    return (
      <button
        key={t.title}
        type="button"
        aria-current={on ? 'page' : undefined}
        onClick={() => pick(t.title)}
        title={t.title}
        className={cn(sideItemClass(true, on), compact && 'w-auto shrink-0')}
      >
        {on && !compact && <span className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r bg-accent" aria-hidden />}
        <span className="min-w-0 flex-1 truncate text-left">{sentence(short(t.title))}</span>
        {hasFlags(t) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-label="has flooding, surcharge or over-capacity rows" />}
        <span className="text-[11.5px] tabular-nums text-muted">{t.rows.length}</span>
      </button>
    )
  }
  return (
    <div className="grid items-start gap-4 md:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Summary tables" className="hidden flex-col gap-0.5 rounded-[var(--radius-panel)] border border-border bg-elevated px-2 py-3 md:sticky md:top-0 md:flex">
        {GROUPS.map((g) => {
          const list = tables.filter((t) => t.object === g.kind)
          if (!list.length) return null
          return (
            <div key={g.label} className="flex flex-col gap-0.5 pb-3 last:pb-0">
              <div className="px-2.5 pb-1 text-[11px] font-medium text-muted">{g.label}</div>
              {list.map((t) => item(t))}
            </div>
          )
        })}
      </nav>
      <nav aria-label="Summary tables" className="flex gap-1 overflow-x-auto md:hidden">
        {tables.map((t) => item(t, true))}
      </nav>
      <div className="min-w-0">
        <Table
          key={current.title}
          t={current}
          flaggedOnly={flagged}
          tools={
            <>
              <label className="inline-flex items-center gap-1.5 text-[12px] text-fg-soft" title="Flooding, surcharge and pipes over capacity">
                <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
                Only problem rows
              </label>
              <select className="field h-7 w-36 text-[12px]" value={system} onChange={(e) => setPref('display-units', e.target.value)} aria-label="Display units">
                <option value="model">Model units</option>
                <option value="us">US customary</option>
                <option value="si">SI (metric)</option>
              </select>
            </>
          }
        />
      </div>
    </div>
  )
}
