/**
 * Spill tracking card on the map: set up a release at the right-clicked spot,
 * run it on the saved 2D results, and read where the spill has gone at the
 * time on the slider.
 */

import { Droplets, Loader2, X } from 'lucide-react'
import { useState } from 'react'
import type { SpillTraceSummary } from '../../api/client'
import { formatDuration, SPILL_AGE_RAMPS, spillAgeRamp, spillShares, type SpillGroup, type SpillRampId } from '../../lib/spill'
import { Button } from '../ui/Button'
import { Switch } from '../ui/Switch'

export type SpillSettings = { particles: number; durationSec: number; spread: boolean }

const PARTICLE_CHOICES = [500, 1000, 2000, 5000]
const DURATION_CHOICES: [number, string][] = [
  [0, 'All at once'],
  [600, 'Over 10 min'],
  [1800, 'Over 30 min'],
  [3600, 'Over 1 hour'],
]

const pct = (x: number) => `${Math.round(x * 100)}%`

export function SpillPanel({
  startLabel,
  nodeId,
  saved,
  hiddenGroups,
  onToggleGroup,
  color = 'where',
  onColorChange,
  trail = 'full',
  onTrailChange,
  ramp = 'amber',
  onRampChange,
  running,
  error,
  summary,
  frame,
  frameLabel,
  onRun,
  onClose,
}: {
  /** Time on the slider when the spill was set up: when it's released. */
  startLabel: string
  /** Released into this manhole or inlet instead of onto the surface. */
  nodeId?: string | null
  /** A spill tracked on the desktop and shipped with a web example: shown, not re-run. */
  saved?: { title: string; note?: string } | null
  /** Groups left off the map; clicking a legend dot toggles one. */
  hiddenGroups?: ReadonlySet<SpillGroup>
  onToggleGroup?: (g: SpillGroup) => void
  color?: 'where' | 'age'
  onColorChange?: (c: 'where' | 'age') => void
  /** Trails the whole way, or only the recent part while it plays (the whole way at the end). */
  trail?: 'full' | 'recent'
  onTrailChange?: (t: 'full' | 'recent') => void
  /** The gradient for time since release, shared by the paths and the particles. */
  ramp?: SpillRampId
  onRampChange?: (r: SpillRampId) => void
  running: boolean
  error: string | null
  summary: SpillTraceSummary | null
  /** The 2D frame on the slider now. */
  frame: number
  frameLabel: string
  onRun: (s: SpillSettings) => void
  onClose: () => void
}) {
  const [particles, setParticles] = useState(1000)
  const [durationSec, setDurationSec] = useState(0)
  const [spread, setSpread] = useState(true)
  const shares = summary ? spillShares(summary.counts, frame, summary.particle_count) : null
  const times = summary?.times_sec ?? []
  const span = times.length > 1 ? times[times.length - 1]! - times[0]! : 0
  const notYet = summary != null && shares != null && shares.released === 0
  const rampStops = spillAgeRamp(ramp)

  return (
    <div className="map-overlay pointer-events-auto absolute right-inset-3 top-16 z-30 w-[20rem] p-4 text-[13px]" role="region" aria-label="Spill tracking">
      <div className="mb-3 flex items-center gap-2">
        <Droplets className="h-4 w-4 text-orange-400" />
        <span className="flex-1 text-sm font-semibold text-fg">Spill tracking</span>
        <button type="button" aria-label="Close spill tracking" onClick={onClose} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      {saved ? (
        <>
          <p className="mb-1 text-xs font-medium text-fg-soft">{saved.title}</p>
          <p className="mb-0 text-xs text-muted">
            {nodeId ? (
              <>
                Released into <span className="text-fg-soft">{nodeId}</span>
              </>
            ) : (
              'Released at the red ring'
            )}{' '}
            at <span className="text-fg-soft">{startLabel}</span>. {saved.note ?? ''}
          </p>
        </>
      ) : (
        <>
      <p className="mb-3 text-xs text-muted">
          {nodeId ? (
            <>
              Released into <span className="text-fg-soft">{nodeId}</span> at <span className="text-fg-soft">{startLabel}</span>, then carried
              by the saved pipe and 2D flows.
            </>
          ) : (
            <>
              Released at the red ring at <span className="text-fg-soft">{startLabel}</span>, then carried by the saved 2D flow.
            </>
          )}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-muted">
            Particles
            <select
              className="mt-0.5 block h-7 w-full rounded-md border border-border-strong bg-elevated px-1.5 text-xs text-fg"
              value={particles}
              onChange={(e) => setParticles(Number(e.target.value))}
            >
              {PARTICLE_CHOICES.map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[11px] text-muted">
            Release
            <select
              className="mt-0.5 block h-7 w-full rounded-md border border-border-strong bg-elevated px-1.5 text-xs text-fg"
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
            >
              {DURATION_CHOICES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="mt-2.5 flex items-center gap-2 text-xs text-fg-soft">
          <Switch checked={spread} onCheckedChange={setSpread} />
          Spread with turbulence
        </label>
        <p className="mb-0 mt-1 text-[11px] text-muted">
          {spread
            ? 'Random-walk mixing scaled by depth, speed and roughness (Elder on the surface, Taylor in the pipes).'
            : 'Particles follow the flow exactly.'}
        </p>
        <Button
          variant="primary"
          size="sm"
          className="mt-3 w-full justify-center"
          disabled={running}
          onClick={() => onRun({ particles, durationSec, spread })}
        >
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          {running ? 'Tracking…' : summary ? 'Track again' : 'Track the spill'}
        </Button>
        </>
      )}
      {error && <p className="mb-0 mt-2 text-xs text-danger">{error}</p>}
      {summary && shares && (
        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-1.5 text-[11px] text-muted">At {frameLabel}</div>
          {notYet ? (
            <p className="m-0 text-xs text-fg-soft">Not released yet. Move the time slider past {startLabel}.</p>
          ) : (
            <dl className="m-0 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs">
<dt className="m-0">
                <GroupToggle group="water" hidden={hiddenGroups} onToggle={onToggleGroup} dot="bg-orange-500" label="On the water" />
              </dt>
              <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.onWater)}</dd>
<dt className="m-0">
                <GroupToggle group="stranded" hidden={hiddenGroups} onToggle={onToggleGroup} dot="bg-amber-800" label="Stranded on dry ground" />
              </dt>
              <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.stranded)}</dd>
              <dt className="text-fg-soft">Left the model edge</dt>
              <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.leftEdge)}</dd>
              {summary.tracks_pipes && (
                <>
<dt className="m-0">
                    <GroupToggle group="pipes" hidden={hiddenGroups} onToggle={onToggleGroup} dot="bg-violet-500" label="In the pipes" />
                  </dt>
                  <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.inPipes)}</dd>
                  <dt className="text-fg-soft">Left through an outfall</dt>
                  <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.leftOutfall)}</dd>
                </>
              )}
              {shares.intoPipes > 0 && (
                <>
                  <dt className="text-fg-soft">{summary.tracks_pipes ? 'Drained where no pipe is known' : 'Drained into the pipes'}</dt>
                  <dd className="m-0 text-right tabular-nums text-fg">{pct(shares.intoPipes)}</dd>
                </>
              )}
            </dl>
          )}
          {summary.first_exit_sec != null && (
            <p className="mb-0 mt-2 text-[11px] text-muted">
              First particle left the model {formatDuration(summary.first_exit_sec)} after release; half of those that left took{' '}
              {formatDuration(summary.median_exit_sec)}.
            </p>
          )}
          {summary.tracks_pipes && (summary.outfalls?.length ?? 0) > 0 && (
            <p className="mb-0 mt-2 text-[11px] text-muted">
              By the end, outfalls reached:{' '}
              {summary.outfalls!.slice(0, 3).map((o, i) => (
                <span key={o.id}>
                  {i > 0 ? ', ' : ''}
                  <span className="text-fg-soft">{o.id}</span> {pct(o.particles / Math.max(1, summary.particle_count))}
                </span>
              ))}
              {summary.outfalls!.length > 3 ? `, and ${summary.outfalls!.length - 3} more` : ''}.
            </p>
          )}
          {!summary.tracks_pipes && (
            <p className="mb-0 mt-2 text-[11px] text-muted">
              Particles stay on the surface: {summary.pipes_note || "this run didn't save the flow into the pipes"}.
            </p>
          )}
          <div className="mt-2.5 flex items-center gap-2 text-[11px] text-muted">
            <GroupToggle group="paths" hidden={hiddenGroups} onToggle={onToggleGroup} dot="line" ramp={rampStops} label="Paths" />
            <span className="flex-1" />
            <select
              aria-label="Show paths"
              className="h-6 rounded-md border border-border-strong bg-elevated px-1 text-[11px] text-fg"
              value={trail}
              disabled={hiddenGroups?.has('paths')}
              onChange={(e) => onTrailChange?.(e.target.value === 'recent' ? 'recent' : 'full')}
            >
              <option value="full">the whole way</option>
              <option value="recent">recent only, while playing</option>
            </select>
          </div>
          <div className="mt-2.5 flex items-center gap-2 text-[11px] text-muted">
            <span className="text-fg-soft">Particles</span>
            <span className="flex-1" />
            Colour
            <select
              aria-label="Colour particles by"
              className="h-6 rounded-md border border-border-strong bg-elevated px-1 text-[11px] text-fg"
              value={color}
              onChange={(e) => onColorChange?.(e.target.value === 'age' ? 'age' : 'where')}
            >
              <option value="where">by where it is</option>
              <option value="age">by time since release</option>
            </select>
          </div>
          {(() => {
            // One bar for time since release, shared by the paths and the particles.
            const paths = !hiddenGroups?.has('paths')
            const particles = color === 'age'
            if (!paths && !particles) return null
            const what = paths && particles ? 'Paths and particles' : paths ? 'Paths' : 'Particles'
            // The label is short so the gradient picker fits beside it; the full wording is its tooltip.
            return (
              <AgeRamp colors={rampStops} label="Time since release" title={`${what}, by time since release`} span={span}>
                <select
                  aria-label="Time since release colours"
                  className="h-6 rounded-md border border-border-strong bg-elevated px-1 text-[11px] text-fg"
                  value={ramp}
                  onChange={(e) => onRampChange?.(e.target.value as SpillRampId)}
                >
                  {SPILL_AGE_RAMPS.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </AgeRamp>
            )
          })()}
          <p className="mb-0 mt-2 text-[11px] text-muted">Play or scrub the time slider to watch it move. Click a dot to hide or show that group.</p>
        </div>
      )}
    </div>
  )
}

/** A colour ramp for time since release, with its ends labelled. */
function AgeRamp({ colors, label, title, span, children }: { colors: readonly string[]; label?: string; title?: string; span: number; children?: React.ReactNode }) {
  return (
    <div className="mt-1.5 text-[11px] text-muted" title={title}>
      {(label || children) && (
        <div className="mb-1 flex items-center gap-2">
          <span className="flex-1">{label}</span>
          {children}
        </div>
      )}
      <div className="h-2 rounded-sm" style={{ background: `linear-gradient(to right, ${colors.join(', ')})` }} />
      <div className="mt-0.5 flex justify-between">
        <span>Just released</span>
        <span>{formatDuration(span)}</span>
      </div>
    </div>
  )
}

/** A legend row that hides or shows its group on the map. */
function GroupToggle({
  group,
  hidden,
  onToggle,
  dot,
  ramp,
  label,
}: {
  group: SpillGroup
  hidden?: ReadonlySet<SpillGroup>
  onToggle?: (g: SpillGroup) => void
  /** A Tailwind background class for a dot, or 'line' for the paths swatch. */
  dot: string
  /** The paths' gradient, for the 'line' swatch. */
  ramp?: readonly string[]
  label: string
}) {
  const off = hidden?.has(group) ?? false
  return (
    <button
      type="button"
      aria-pressed={!off}
      title={off ? `Show ${label.toLowerCase()}` : `Hide ${label.toLowerCase()}`}
      onClick={() => onToggle?.(group)}
      className={`flex items-center gap-1.5 rounded px-0.5 text-left hover:text-fg ${off ? 'text-muted line-through opacity-60' : 'text-fg-soft'}`}
    >
      {dot === 'line' ? (
        <span
          className={`inline-block h-0.5 w-3 rounded ${off ? 'bg-muted' : ''}`}
          style={off ? undefined : { background: `linear-gradient(to right, ${(ramp ?? []).join(', ')})` }}
        />
      ) : (
        <span className={`inline-block h-2 w-2 rounded-full ${off ? 'border border-muted bg-transparent' : dot}`} />
      )}
      {label}
    </button>
  )
}
