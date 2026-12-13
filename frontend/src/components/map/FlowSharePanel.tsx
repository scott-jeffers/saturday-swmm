/**
 * Flow share and travel time card: where the flow at a node comes from (or where
 * the flow leaving it goes), and how long the water takes, averaged over the run.
 * The map draws the links in proportion to their share and coloured by time.
 */

import { GitMerge, Loader2, X } from 'lucide-react'
import { fmtMinutes, type FlowShareResult } from '../../lib/flowShare'

export type FlowShareColour = 'time' | 'share'

/** Blue (quick) → yellow → red (slow), for travel time on the map and the key. */
export const FLOW_TIME_RAMP = ['#2563eb', '#06b6d4', '#22c55e', '#eab308', '#f97316', '#dc2626']
export const FLOW_SHARE_RAMP = ['#bfdbfe', '#60a5fa', '#2563eb', '#1e3a8a']

const pct = (x: number) => (x >= 0.995 ? '100%' : x < 0.001 ? '<0.1%' : x < 0.1 ? `${(x * 100).toFixed(1)}%` : `${Math.round(x * 100)}%`)
const fmtFlow = (q: number) => (Math.abs(q) >= 100 ? Math.round(q).toLocaleString() : Math.abs(q) >= 1 ? q.toFixed(2) : q.toPrecision(2))

export function FlowSharePanel({
  result,
  loading,
  error,
  flowUnit,
  colour,
  onColour,
  onDirection,
  onPickNode,
  onClose,
}: {
  result: FlowShareResult | null
  loading: boolean
  error: string | null
  flowUnit: string
  colour: FlowShareColour
  onColour: (c: FlowShareColour) => void
  onDirection: (d: 'up' | 'down') => void
  onPickNode: (id: string) => void
  onClose: () => void
}) {
  const up = result?.dir !== 'down'
  return (
    <div className="map-overlay pointer-events-auto absolute right-inset-3 top-16 z-30 w-[20rem] p-4 text-[13px]" role="region" aria-label="Flow share and travel time">
      <div className="mb-2 flex items-center gap-2">
        <GitMerge className="h-4 w-4 text-sky-400" />
        <span className="flex-1 text-sm font-semibold text-fg">{up ? 'Where the flow comes from' : 'Where the flow goes'}</span>
        <button type="button" aria-label="Close flow share" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {loading && (
        <div className="flex items-center gap-2 text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Averaging the run…
        </div>
      )}
      {error && <div className="text-danger">{error}</div>}
      {result && (
        <>
          <div className="mb-2 text-fg-soft">
            {up ? (
              <>
                Into <b className="text-fg">{result.node}</b>: {fmtFlow(result.total)} {flowUnit} on average over the run ({result.durationHours.toFixed(result.durationHours < 10 ? 1 : 0)} h), from{' '}
                {result.links.size} links upstream.
              </>
            ) : (
              <>
                Out of <b className="text-fg">{result.node}</b>: {fmtFlow(result.total)} {flowUnit} on average over the run, through {result.links.size} links downstream.
              </>
            )}
          </div>
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-fg/5 p-1" role="radiogroup" aria-label="Direction">
            {(['up', 'down'] as const).map((d) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={result.dir === d}
                onClick={() => onDirection(d)}
                className={`rounded-md px-2 py-1 text-xs ${result.dir === d ? 'bg-elevated text-fg shadow-sm' : 'text-muted hover:text-fg'}`}
              >
                {d === 'up' ? 'Comes from' : 'Goes to'}
              </button>
            ))}
          </div>
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">{up ? 'Biggest sources' : 'Where it leaves'}</div>
          {result.ends.length ? (
            <ul className="mb-3 max-h-40 space-y-0.5 overflow-y-auto">
              {result.ends.slice(0, 12).map((e) => (
                <li key={`${e.kind}:${e.node}`}>
                  <button type="button" onClick={() => onPickNode(e.node)} className="flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left hover:bg-fg/5">
                    <span className="min-w-0 flex-1 truncate text-fg">{e.node}</span>
                    <span className="text-[11px] text-muted">{e.kind}</span>
                    <span className="w-12 text-right tabular-nums text-fg-soft">{pct(e.share)}</span>
                    <span className="w-14 text-right tabular-nums text-muted">{fmtMinutes(result.nodes.get(e.node)?.minutes)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mb-3 text-muted">{up ? 'No inflow reaches this node on average.' : 'No flow leaves this node on average.'}</div>
          )}
          <div className="mb-1 flex items-center gap-2 text-[11px] text-muted">
            <span className="flex-1">Colour the links by</span>
            {(['time', 'share'] as const).map((c) => (
              <button key={c} type="button" onClick={() => onColour(c)} className={`rounded px-1.5 py-0.5 ${colour === c ? 'bg-fg/10 text-fg' : 'hover:text-fg'}`}>
                {c === 'time' ? 'Travel time' : 'Share'}
              </button>
            ))}
          </div>
          <div className="h-2 rounded" style={{ background: `linear-gradient(90deg, ${(colour === 'time' ? FLOW_TIME_RAMP : FLOW_SHARE_RAMP).join(',')})` }} />
          <div className="mt-0.5 flex justify-between text-[11px] tabular-nums text-muted">
            <span>{colour === 'time' ? '0' : '0%'}</span>
            <span>{colour === 'time' ? `${fmtMinutes(result.scaleMinutes)}+` : '100%'}</span>
          </div>
          <p className="mt-2 text-[11px] leading-snug text-muted">
            Line width is the share of the flow. {up ? 'Times run from each pipe to this node' : 'Times run from this node to each pipe'}, at each pipe's flow-weighted mean speed
            {result.timeCoverage < 0.99 ? `; ${pct(1 - result.timeCoverage)} of the flow passes pipes too still to time` : ''}.
            {colour === 'time' && result.maxMinutes > result.scaleMinutes * 1.2
              ? result.maxMinutes / 60 > result.durationHours
                ? ' Some water sits in storage units for longer than the run lasts; the scale stops where 95% of the flow has arrived.'
                : ` The slowest water takes ${fmtMinutes(result.maxMinutes)}; the scale stops where 95% of the flow has arrived.`
              : ''}
            {result.reversing > 0 ? ` ${result.reversing} link${result.reversing === 1 ? '' : 's'} ran backwards for part of the run, so read this as a rough guide there.` : ''} Averages over the whole run, not a moment in time.
          </p>
        </>
      )}
    </div>
  )
}
