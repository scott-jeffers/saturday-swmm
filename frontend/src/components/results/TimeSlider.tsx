import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Droplets, Mountain, Pause, Play, Video } from 'lucide-react'
import { Button } from '../ui'
import { cn } from '../../lib/cn'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function parseSim(t: string | null | undefined) {
  const m = t?.match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/)
  if (!m) return null
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) }
}
/** "2024-06-01T00:55:00" → "Jun 1, 00:55". */
export function formatSimTime(t: string | null | undefined) {
  const p = parseSim(t)
  if (!p) return t ?? null
  return `${MONTHS[p.mo - 1]} ${p.d}, ${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}
/** Elapsed since the first period, e.g. "+1:05" or "+2d 3:00". */
export function elapsed(start: string | null | undefined, now: string | null | undefined, second?: string | null) {
  const a = parseSim(start)
  const b = parseSim(now)
  if (!a || !b) return null
  const s2 = parseSim(second)
  const step = s2 ? s2.ms - a.ms : 0
  const mins = Math.round((b.ms - a.ms + step) / 60000)
  if (mins < 0) return null
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  return `+${d ? `${d}d ` : ''}${h}:${String(m).padStart(2, '0')}`
}

/** Playback speeds the speed button steps through. */
export const PLAY_SPEEDS = [0.5, 1, 2, 4] as const
const SPEED_KEY = 'saturday-swmm.playSpeed'
function storedSpeed(): number {
  try {
    const v = Number(localStorage.getItem(SPEED_KEY))
    return (PLAY_SPEEDS as readonly number[]).includes(v) ? v : 1
  } catch {
    return 1
  }
}
/** The speed after `s` (or before it, going back), wrapping round. */
export function nextSpeed(s: number, back = false): number {
  const i = Math.max(0, (PLAY_SPEEDS as readonly number[]).indexOf(s))
  const n = PLAY_SPEEDS.length
  return PLAY_SPEEDS[(i + (back ? n - 1 : 1)) % n]
}
const speedLabel = (s: number) => `${s === 0.5 ? '½' : s}×`

interface TimeSliderProps {
  /** A spill to show or put away (spill tracking), when there is one. */
  spill?: { on: boolean; onToggle: () => void }
  period: number
  periodCount: number
  timeLabel?: string | null
  /** Time of the first period, for showing elapsed time. */
  startTime?: string | null
  /** Time of the second period: the gap is added so the first period reads +1 step. */
  secondTime?: string | null
  onChange: (period: number) => void
  disabled?: boolean
  hasExistingOut?: boolean
  peakPeriod?: number | null
  peakTime?: string | null
  peakDepthMax?: number | null
  /** What Peak jumps to: the largest 2D flooded area ('flood') or the deepest 1D node ('depth'). */
  peakKind?: 'flood' | 'depth'
  /** When true, map shows per-element max-over-time (not a single period). */
  showAllPeaks?: boolean
  onShowAllPeaksChange?: (v: boolean) => void
  /** Auto-advance through periods. */
  playing?: boolean
  onPlayingChange?: (v: boolean) => void
  /** Interval between play steps (ms). */
  playIntervalMs?: number
  /** Record the map while it plays through the run. */
  recording?: boolean
  onRecord?: () => void
}

export function TimeSlider({
  period,
  periodCount,
  timeLabel,
  startTime = null,
  secondTime = null,
  onChange,
  disabled,
  hasExistingOut = false,
  peakPeriod = null,
  peakTime = null,
  peakDepthMax = null,
  peakKind = 'depth',
  showAllPeaks = false,
  onShowAllPeaksChange,
  playing = false,
  onPlayingChange,
  playIntervalMs = 450,
  recording = false,
  onRecord,
  spill,
}: TimeSliderProps) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const periodRef = useRef(period)
  periodRef.current = period
  const periodCountRef = useRef(periodCount)
  periodCountRef.current = periodCount
  const onPlayingChangeRef = useRef(onPlayingChange)
  onPlayingChangeRef.current = onPlayingChange
  // Remembered between sessions; the step interval is divided by it.
  const [speed, setSpeedState] = useState(storedSpeed)
  const setSpeed = (s: number) => {
    setSpeedState(s)
    try {
      localStorage.setItem(SPEED_KEY, String(s))
    } catch {
      /* private mode */
    }
  }
  const stepMs = Math.round(playIntervalMs / speed)

  useEffect(() => {
    if (!playing || disabled || showAllPeaks || periodCount < 1) return
    // Above 1×, a busy page (a big 2D mesh) can't draw every step in time:
    // skip steps by the clock so the chosen speed holds. At 1× and below
    // every step is shown.
    const skip = speed > 1
    let due = performance.now() + stepMs
    const id = window.setInterval(() => {
      let n = 1
      if (skip) {
        const late = performance.now() - due
        n = 1 + Math.max(0, Math.floor(late / stepMs))
        due += n * stepMs
      }
      const next = periodRef.current + n
      if (next >= periodCountRef.current) {
        if (periodRef.current < periodCountRef.current - 1) onChangeRef.current(periodCountRef.current - 1)
        onPlayingChangeRef.current?.(false)
        return
      }
      onChangeRef.current(next)
    }, stepMs)
    return () => window.clearInterval(id)
  }, [playing, disabled, showAllPeaks, periodCount, stepMs, speed])

  if (periodCount < 1) {
    return (
      <div>
        <p className="m-0 text-xs text-muted">
          {hasExistingOut
            ? 'Results file found but periods could not be loaded yet.'
            : 'No output periods. Run a simulation to enable results symbology.'}
        </p>
      </div>
    )
  }

  const scrubDisabled = disabled || showAllPeaks
  const atPeak = !showAllPeaks && peakPeriod != null && period === peakPeriod
  const peakTitle =
    peakPeriod != null
      ? peakKind === 'flood'
        ? `Jump to the flood peak, when the most ground is flooded (period ${peakPeriod + 1}${
            peakTime ? ` · ${peakTime}` : ''
          })`
        : `Jump to peak depth (period ${peakPeriod + 1}${
            peakTime ? ` · ${peakTime}` : ''
          }${peakDepthMax != null ? ` · max ${peakDepthMax.toFixed(3)}` : ''})`
      : 'Peak time unavailable'

  const iconBtn =
    'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-fg-soft hover:bg-fg/[0.06] hover:text-fg disabled:opacity-35 disabled:hover:bg-transparent'
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className={cn(iconBtn, playing && 'bg-accent/15 text-accent-soft')}
          disabled={disabled || showAllPeaks || periodCount < 2}
          title={playing ? 'Pause' : 'Play through time'}
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (playing) {
              onPlayingChange?.(false)
              return
            }
            onShowAllPeaksChange?.(false)
            if (period >= periodCount - 1) onChange(0)
            onPlayingChange?.(true)
          }}
        >
          {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
        </button>
        <button
          type="button"
          className={iconBtn}
          aria-label="Previous time step"
          title="Previous time step"
          disabled={scrubDisabled || period <= 0}
          onClick={() => {
            onPlayingChange?.(false)
            onChange(Math.max(0, period - 1))
          }}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={iconBtn}
          aria-label="Next time step"
          title="Next time step"
          disabled={scrubDisabled || period >= periodCount - 1}
          onClick={() => {
            onPlayingChange?.(false)
            onChange(Math.min(periodCount - 1, period + 1))
          }}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={cn(iconBtn, 'w-auto min-w-7 px-1 text-[12px] font-medium tabular-nums', speed !== 1 && 'text-accent-soft')}
          title={`Playback speed ${speedLabel(speed)}. Click for faster, Shift+click for slower.`}
          aria-label={`Playback speed ${speed} times`}
          disabled={disabled || showAllPeaks || periodCount < 2}
          onClick={(e) => setSpeed(nextSpeed(speed, e.shiftKey))}
          onContextMenu={(e) => {
            e.preventDefault()
            setSpeed(nextSpeed(speed, true))
          }}
        >
          {speedLabel(speed)}
        </button>
      </div>
      <input
        type="range"
        min={0}
        max={Math.max(0, periodCount - 1)}
        value={period}
        disabled={scrubDisabled}
        aria-label="Time step"
        onChange={(e) => {
          onPlayingChange?.(false)
          onChange(Number(e.target.value))
        }}
        className="min-w-40 flex-1"
      />
      <span className="min-w-[13rem] shrink-0 text-[12px] tabular-nums text-fg-soft">
        {showAllPeaks ? (
          'Maximum of each element'
        ) : (
          <>
            {formatSimTime(timeLabel) ?? `Step ${period + 1}`}
            {elapsed(startTime, timeLabel, secondTime) && <span className="ml-1.5 text-muted">{elapsed(startTime, timeLabel, secondTime)}</span>}
            <span className="ml-1.5 text-muted">
              {period + 1}/{periodCount}
            </span>
          </>
        )}
      </span>
      <div className="flex items-center gap-1">
        <div role="radiogroup" aria-label="Show" className="inline-flex shrink-0 rounded-md border border-border-strong p-0.5 text-[12px]" data-testid="swmm-show-mode">
          {([false, true] as const).map((all) => (
            <button
              key={String(all)}
              type="button"
              role="radio"
              aria-checked={showAllPeaks === all}
              disabled={disabled}
              title={all ? "Show each element's maximum over the whole run instead of one time step" : 'Values at the time on the slider'}
              onClick={() => {
                onPlayingChange?.(false)
                onShowAllPeaksChange?.(all)
              }}
              className={cn('rounded px-2 py-0.5 font-medium disabled:opacity-40', showAllPeaks === all ? 'bg-accent-fill text-white' : 'text-fg-soft hover:bg-fg/5')}
            >
              {all ? 'Peak' : 'Now'}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          active={atPeak}
          disabled={disabled || showAllPeaks || peakPeriod == null}
          title={peakTitle}
          onClick={() => {
            onPlayingChange?.(false)
            onShowAllPeaksChange?.(false)
            peakPeriod != null && onChange(peakPeriod)
          }}
        >
          <Mountain className="h-3.5 w-3.5" />
          Peak time
        </Button>
        {spill && (
          <Button
            size="sm"
            variant="ghost"
            active={spill.on}
            aria-pressed={spill.on}
            title={spill.on ? 'Hide the spill' : 'Show the spill'}
            onClick={spill.onToggle}
          >
            <Droplets className="h-3.5 w-3.5" />
            Spill
          </Button>
        )}
        {onRecord && (
          <Button
            size="sm"
            variant="ghost"
            active={recording}
            disabled={disabled || periodCount < 2}
            title={recording ? 'Stop and save the video' : 'Play the run from the start and save it as a video (WebM)'}
            onClick={onRecord}
          >
            <Video className={recording ? 'h-3.5 w-3.5 animate-pulse text-danger' : 'h-3.5 w-3.5'} />
            {recording ? 'Stop' : 'Record'}
          </Button>
        )}
      </div>
    </div>
  )
}
