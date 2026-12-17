/**
 * Results → Problems: each check on the run with its limit, a count, a hint
 * and the elements it flags, worst first. Click one to see it on the map.
 * Limits come in presets, like the EPANET viewer's Problems tab.
 */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight } from 'lucide-react'
import { api, type RptSummary } from '../../api/client'
import { focusOnMap } from '../../lib/mapFocus'
import { setPref, usePref } from '../../lib/prefs'
import { cn } from '../../lib/cn'
import { reportIsUs, SWMM_PRESETS, swmmChecks, swmmPresetLimits, type SwmmLimits, type SwmmPresetId } from '../../lib/swmmProblems'

const PREF = 'swmm-problem-limits'
const SHOW = 25

type Saved = { preset: SwmmPresetId; limits?: SwmmLimits }

export function ProblemsTab({ summary }: { summary: RptSummary }) {
  const navigate = useNavigate()
  const us = reportIsUs(summary)
  const raw = usePref(PREF, '')
  const saved: Saved = useMemo(() => {
    try {
      return raw ? (JSON.parse(raw) as Saved) : { preset: 'typical' }
    } catch {
      return { preset: 'typical' }
    }
  }, [raw])
  const limits = saved.preset === 'custom' && saved.limits ? saved.limits : swmmPresetLimits(saved.preset, us)
  const save = (s: Saved) => setPref(PREF, JSON.stringify(s))

  const network = useQuery({ queryKey: ['network'], queryFn: () => api.getNetwork(), staleTime: 60_000 })
  const forceMains = useMemo(
    () => new Set((network.data?.geojson.features ?? []).filter((f) => String(f.properties?.shape ?? '').toUpperCase() === 'FORCE_MAIN').map((f) => String(f.properties?.id))),
    [network.data],
  )
  const checks = useMemo(() => swmmChecks(summary, limits, forceMains), [summary, limits, forceMains])
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [all, setAll] = useState<Record<string, boolean>>({})
  const total = checks.reduce((n, c) => n + (c.id === 'slow' ? 0 : c.findings.length), 0)

  const len = us ? 'ft' : 'm'
  const vel = us ? 'ft/s' : 'm/s'
  const fields: { key: keyof SwmmLimits; label: string; unit: string; step: number }[] = [
    { key: 'freeboard', label: 'Freeboard under', unit: len, step: 0.1 },
    { key: 'fullHours', label: 'Over capacity longer than', unit: 'h', step: 0.05 },
    { key: 'highVelocity', label: 'Velocity over', unit: vel, step: 0.5 },
    { key: 'lowVelocity', label: 'Velocity never over', unit: vel, step: 0.1 },
    { key: 'continuity', label: 'Continuity error over', unit: '%', step: 0.1 },
  ]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-panel)] border border-border bg-elevated px-4 py-3 text-[12.5px]">
        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-muted">Limits</span>
          <select className="field h-8 w-auto" value={saved.preset} onChange={(e) => save({ preset: e.target.value as SwmmPresetId, limits })} aria-label="Limits preset">
            {SWMM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="custom">Custom</option>
          </select>
        </label>
        {fields.map((f) => (
          <label key={f.key} className="flex flex-col gap-1">
            <span className="text-[11.5px] text-muted">{f.label}</span>
            <span className="inline-flex items-center gap-1">
              <input
                type="number"
                step={f.step}
                min={0}
                className="field h-8 w-20 text-right"
                value={limits[f.key]}
                aria-label={`${f.label} (${f.unit})`}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v)) save({ preset: 'custom', limits: { ...limits, [f.key]: v } })
                }}
              />
              <span className="text-muted">{f.unit}</span>
            </span>
          </label>
        ))}
        <span className="flex-1" />
        <span className={cn('inline-flex items-center gap-1.5 pb-1.5 font-medium', total ? 'text-warning' : 'text-success')}>
          {total ? <AlertTriangle className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
          {total ? `${total} to look at` : 'Nothing over the limits'}
        </span>
      </div>

      {checks.map((c) => {
        const n = c.findings.length
        const isOpen = open[c.id] ?? (n > 0 && c.id !== 'slow' && c.id !== 'warnings')
        const shown = all[c.id] ? c.findings : c.findings.slice(0, SHOW)
        return (
          <section key={c.id} className="rounded-[var(--radius-panel)] border border-border bg-elevated">
            <button type="button" className="flex w-full items-center gap-2 px-4 py-2.5 text-left" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [c.id]: !isOpen }))} disabled={!n}>
              {n ? isOpen ? <ChevronDown className="h-4 w-4 text-muted" /> : <ChevronRight className="h-4 w-4 text-muted" /> : <CheckCircle2 className="h-4 w-4 text-success" />}
              <span className="font-medium text-fg">{c.title}</span>
              <span
                className={cn('rounded-full px-2 py-0.5 text-[11.5px] tabular-nums', n ? (c.id === 'flooding' ? 'bg-danger/12 text-danger' : 'bg-warning/15 text-warning') : 'bg-fg/[0.05] text-muted')}
              >
                {n}
              </span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{c.hint}</span>
            </button>
            {isOpen && n > 0 && (
              <div className="border-t border-border px-2 pb-2 pt-1">
                <table className="w-full text-[12.5px]">
                  <tbody>
                    {shown.map((f) => (
                      <tr
                        key={`${f.kind}-${f.id}`}
                        className={cn(f.kind !== 'none' && 'cursor-pointer hover:bg-fg/[0.04]')}
                        title={f.kind !== 'none' ? 'Show on the map' : undefined}
                        onClick={() => {
                          if (f.kind === 'none') return
                          focusOnMap({ object_type: f.kind, id: f.id })
                          navigate('/map')
                        }}
                      >
                        {c.id !== 'warnings' && <td className="w-40 truncate px-2 py-1 font-medium text-accent-soft">{f.id}</td>}
                        <td className={cn('px-2 py-1 text-fg', c.id !== 'warnings' && 'w-56')}>{f.value}</td>
                        <td className="px-2 py-1 text-muted">{f.detail}</td>
                        <td className="whitespace-nowrap px-2 py-1 text-right text-muted">{f.when}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {n > SHOW && (
                  <button type="button" className="mt-1 px-2 text-[12px] text-accent-soft hover:underline" onClick={() => setAll((a) => ({ ...a, [c.id]: !a[c.id] }))}>
                    {all[c.id] ? `Show the worst ${SHOW}` : `Show all ${n}`}
                  </button>
                )}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
