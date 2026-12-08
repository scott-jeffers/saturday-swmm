/**
 * The rest of SWMM's status report, below the headline numbers: each
 * continuity balance in full, and the routing notes (time-step critical
 * elements, unstable links, non-converging nodes, time steps taken).
 */

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { RptSummary } from '../../api/client'

const fmt = (v: string | number | null | undefined) => (v == null ? '' : typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 3 }) : v)

function ContinuityTable({ t }: { t: NonNullable<RptSummary['continuity']>[number] }) {
  // Flow routing gives one volume in two units: head those columns by unit alone.
  const sameName = t.columns.length > 1 && t.columns.every((c) => c === t.columns[0])
  const cols = t.columns.map((_, i) => i)
  return (
    <section className="min-w-0">
      <h3 className="m-0 mb-1.5 text-[12px] font-semibold text-fg-soft">{t.title}</h3>
      <table className="w-full text-[12px] tabular-nums">
        <thead>
          <tr className="text-muted">
            <th className="py-1 text-left font-normal" />
            {cols.map((i) => (
              <th key={i} className="py-1 pl-3 text-right font-normal">
                {sameName ? t.units[i] : [t.columns[i], t.units[i] && `(${t.units[i]})`].filter(Boolean).join(' ')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r, k) => {
            const error = String(r[0]).startsWith('Continuity Error')
            return (
              <tr key={k} className={error ? 'border-t border-border font-medium text-fg' : 'text-fg-soft'}>
                <td className="py-0.5 pr-3">{r[0]}</td>
                {cols.map((i) => (
                  <td key={i} className="py-0.5 pl-3 text-right">
                    {fmt(r[i + 1])}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

/** A fold under the run summary: closed by default, since a clean run needs none of it. */
export function StatusDetails({ s }: { s: RptSummary }) {
  const [open, setOpen] = useState(false)
  const continuity = s.continuity ?? []
  const notes = s.diagnostics ?? []
  if (!continuity.length && !notes.length) return null
  return (
    <div className="mt-3 border-t border-border pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-fg"
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
        Continuity and routing details
      </button>
      {open && (
        <div className="mt-3 space-y-4">
          {continuity.length > 0 && (
            <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
              {continuity.map((t) => (
                <ContinuityTable key={t.title} t={t} />
              ))}
            </div>
          )}
          {notes.length > 0 && (
            <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
              {notes.map((n) => (
                <section key={n.title} className="min-w-0">
                  <h3 className="m-0 mb-1.5 text-[12px] font-semibold text-fg-soft">{n.title}</h3>
                  <pre className="m-0 whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed text-fg-soft">{n.lines.join('\n')}</pre>
                </section>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
