/** What differs between two scenarios' models: a plan of the changed elements and a list by section. */
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type ModelNetwork } from '../../api/client'
import { NetworkPlan } from '../NetworkPlan'

const CHANGE_COLOR = { added: '#22c55e', removed: '#ef4444', modified: '#f59e0b' } as const
const sectionLabel = (sec: string) => sec.charAt(0) + sec.slice(1).toLowerCase().replace(/_/g, ' ')

export function Differences({ a, b, names }: { a: string; b: string; names: (id: string) => string }) {
  const network = useQuery<ModelNetwork>({ queryKey: ['network'], queryFn: () => api.getNetwork() })
  const cmp = useQuery({ queryKey: ['scenario-compare', a, b], queryFn: () => api.compareScenarios(a, b), enabled: Boolean(a && b && a !== b), retry: false })
  const changes = useMemo(() => cmp.data?.changes ?? [], [cmp.data])
  const colourById = useMemo(() => {
    const m = new Map<string, string>()
    for (const c of changes) if (c.object) m.set(`${c.object}:${c.id}`, CHANGE_COLOR[c.change])
    return m
  }, [changes])
  const bySection = useMemo(() => {
    const m = new Map<string, typeof changes>()
    for (const c of changes) m.set(c.section, [...(m.get(c.section) ?? []), c])
    return m
  }, [changes])

  if (!a || !b || a === b) return <p className="m-0 text-[12.5px] text-muted">Pick two different scenarios.</p>
  if (cmp.isLoading) return <p className="m-0 text-[12.5px] text-muted">Comparing…</p>
  if (cmp.isError) return <p className="m-0 text-[12.5px] text-danger">Couldn’t compare: {(cmp.error as Error).message}</p>
  if (!changes.length)
    return (
      <p className="m-0 text-[12.5px] text-muted">
        {names(b)} and {names(a)} are the same model.
      </p>
    )
  return (
    <>
      <p className="m-0 mb-3 text-[12.5px] text-fg-soft">
        {changes.length} difference{changes.length === 1 ? '' : 's'}: {[...bySection].map(([sec, items]) => `${sectionLabel(sec)} (${items.length})`).join(', ')}.
      </p>
      {network.data && colourById.size > 0 && (
        <div className="mb-3 rounded-md bg-surface">
          <NetworkPlan network={network.data} className="h-auto w-full" height={280} colorFor={(k, id) => colourById.get(`${k}:${id}`) ?? null} />
          <div className="flex gap-4 px-3 pb-2 text-[11px] text-muted">
            {Object.entries(CHANGE_COLOR).map(([k, c]) => (
              <span key={k} className="inline-flex items-center gap-1.5 capitalize">
                <span className="h-1 w-4 rounded" style={{ background: c }} />
                {k} in {names(b)}
              </span>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-3">
        {[...bySection].map(([sec, items]) => (
          <details key={sec} open={bySection.size <= 3}>
            <summary className="cursor-pointer text-[12px] font-medium text-fg-soft">
              {sectionLabel(sec)} · {items.length}
            </summary>
            <table className="mt-1 w-full border-collapse text-[12px]">
              <tbody>
                {items.map((c) => (
                  <tr key={`${c.id}-${c.change}`} className="border-t border-border/60 align-top">
                    <td className="w-28 py-1 pr-2 font-medium text-fg">{c.id}</td>
                    <td className="w-20 py-1 pr-2 capitalize" style={{ color: CHANGE_COLOR[c.change] }}>
                      {c.change}
                    </td>
                    <td className="py-1 font-mono text-[11px] text-muted">
                      {c.a.length > 0 && <div className="line-through decoration-danger/60">{c.a.join(' ⏎ ')}</div>}
                      {c.b.length > 0 && <div className="text-fg-soft">{c.b.join(' ⏎ ')}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ))}
      </div>
    </>
  )
}
