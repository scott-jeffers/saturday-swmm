/**
 * Type-ahead box for a coordinate system. Type a code ("2272"), a name ("Pennsylvania South ft"),
 * a zone ("UTM 18N") or an area, and matches from the app's offline EPSG list pop up with their
 * code, name, length unit and the area they cover. Works with no network; the list loads on focus.
 *
 * Shared by SWMM and EPANET (epanet/isolation.test.ts): imports only lib/cn and lib/crsCatalog.
 */
import React, { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { COMMON_CRS, epsgNumber, loadCrsCatalog, searchCatalog, toHit, type CrsHit, type CrsRow } from '../../lib/crsCatalog'

/** A row shown in the list besides EPSG matches, e.g. "local" or an online result. */
export type CrsOption = { code: string; name: string; area?: string; units?: string; tag?: string }

type Props = {
  value: string
  /** Every keystroke. */
  onChange: (text: string) => void
  /** A row was chosen (click or Enter), or Enter was pressed on typed text: the code ("EPSG:2272", or an extra's code). */
  onPick?: (code: string) => void
  placeholder?: string
  className?: string
  inputClassName?: string
  'aria-label'?: string
  /** Rows offered before EPSG matches when the text matches them (e.g. "local"). */
  extras?: CrsOption[]
  /** Rows added after EPSG matches (e.g. online registry results); codes already listed are skipped. */
  more?: CrsOption[]
  /** Shown at the foot of the list (e.g. "Searching online…"). */
  footer?: ReactNode
  /** One line under the box naming the chosen system and its unit. */
  describe?: boolean
  autoFocus?: boolean
  onBlur?: () => void
  /**
   * Float the list over everything (fixed position), for boxes inside narrow scrolling panels.
   * Leave off inside dialogs: a transformed dialog would offset it.
   */
  float?: boolean
}

const LIMIT = 30

export function CrsSearch(props: Props) {
  const { value, onChange, onPick } = props
  const listId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [rows, setRows] = useState<CrsRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [hi, setHi] = useState(0)
  const [nav, setNav] = useState(false) // moved through the list with the arrow keys
  const q = useDeferredValue(value)
  const inputRef = useRef<HTMLInputElement>(null)
  const [box, setBox] = useState<React.CSSProperties | null>(null)
  useEffect(() => {
    if (!props.float || !open) return
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect()
      if (!r) return
      const width = Math.max(r.width, 300)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      const below = window.innerHeight - r.bottom
      setBox(below >= 260 || below >= r.top ? { position: 'fixed', left, width, top: r.bottom + 4, maxHeight: Math.min(288, below - 12) } : { position: 'fixed', left, width, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(288, r.top - 12) })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [props.float, open])

  const load = () => {
    if (rows) return
    loadCrsCatalog().then(setRows, () => setFailed(true))
  }
  // The one-line description needs the list too.
  useEffect(() => {
    if (props.describe && epsgNumber(value) != null) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.describe, value])

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  const options = useMemo<CrsOption[]>(() => {
    const s = q.trim().toLowerCase()
    const extras = (props.extras ?? []).filter((x) => !typed || !s || x.code.toLowerCase().startsWith(s) || x.name.toLowerCase().includes(s))
    let hits: CrsHit[] = []
    if (rows) {
      if (!typed || !s) {
        // Before typing: the current choice first, then common ones.
        const byCode = new Map(rows.map((r) => [`EPSG:${r[0]}`, r]))
        const cur = epsgNumber(value)
        const codes = [...(cur != null ? [`EPSG:${cur}`] : []), ...COMMON_CRS.map((c) => c.code)]
        hits = [...new Set(codes)].map((c) => byCode.get(c)).filter((r): r is CrsRow => !!r).map(toHit)
      } else hits = searchCatalog(rows, q, LIMIT)
    }
    const seen = new Set([...extras.map((x) => x.code), ...hits.map((h) => h.code)])
    const more = typed && s ? (props.more ?? []).filter((m) => !seen.has(m.code)) : []
    return [...extras, ...hits, ...more]
  }, [rows, q, typed, value, props.extras, props.more])

  useEffect(() => {
    setHi(0)
    setNav(false)
  }, [q])
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi])

  const choose = (code: string) => {
    onChange(code)
    onPick?.(code)
    setOpen(false)
    setTyped(false)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      load()
      if (!open) setOpen(true)
      else if (!nav && !typed) setNav(true)
      else setHi((h) => Math.min(h + 1, options.length - 1))
      setNav(true)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setNav(true)
      setHi((h) => Math.max(h - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && (typed || nav) && options[hi]) choose(options[hi].code)
      else {
        const n = epsgNumber(value)
        choose(n != null ? `EPSG:${n}` : value.trim())
      }
    } else if (e.key === 'Escape' && open) {
      e.stopPropagation()
      setOpen(false)
    }
  }

  const current = useMemo(() => {
    const n = epsgNumber(value)
    if (n == null) return props.extras?.find((x) => x.code.toLowerCase() === value.trim().toLowerCase()) ?? null
    const r = rows?.find((x) => x[0] === n)
    return r ? toHit(r) : null
  }, [rows, value, props.extras])

  return (
    <div ref={wrapRef} className={cn('relative', props.className)}>
      <input
        ref={inputRef}
        className={cn(
          'w-full min-w-0 rounded-md border border-border-strong bg-elevated px-2 py-1.5 text-[12.5px] text-fg placeholder:text-muted/70 focus:border-accent focus:outline-none',
          props.inputClassName,
        )}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setTyped(true)
          setOpen(true)
          load()
        }}
        onFocus={(e) => {
          load()
          setOpen(true)
          setTyped(false)
          setNav(false)
          e.currentTarget.select()
        }}
        onBlur={props.onBlur}
        onKeyDown={onKey}
        placeholder={props.placeholder ?? 'Code, name, zone or area: 2272, UTM 18N, Pennsylvania South ft'}
        spellCheck={false}
        autoComplete="off"
        autoFocus={props.autoFocus}
        role="combobox"
        aria-label={props['aria-label'] ?? 'Coordinate system'}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && options[hi] ? `${listId}-${hi}` : undefined}
      />
      {props.describe && current && (
        <p className="m-0 mt-1 truncate text-[11px] text-muted" title={current.area}>
          {current.name}
          {current.units ? ` · ${current.units}` : ''}
        </p>
      )}
      {open && (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          style={props.float ? (box ?? { display: 'none' }) : undefined}
          className={cn(
            'z-50 overflow-auto rounded-lg border border-border bg-elevated shadow-[var(--shadow-panel)]',
            !props.float && 'absolute left-0 right-0 mt-1 max-h-72 min-w-[18rem]',
          )}
        >
          {!typed && options.length > 0 && (
            <p className="m-0 px-2.5 pt-1.5 pb-0.5 text-[10.5px] font-medium uppercase tracking-wide text-muted">Common · type to search all EPSG codes</p>
          )}
          {options.map((o, i) => (
            <button
              key={`${o.tag ?? ''}${o.code}`}
              id={`${listId}-${i}`}
              data-i={i}
              type="button"
              role="option"
              aria-selected={i === hi}
              className={cn(
                'flex w-full flex-col gap-0.5 border-b border-border/50 px-2.5 py-1.5 text-left last:border-0',
                i === hi && (typed || nav) ? 'bg-accent/10' : 'hover:bg-fg/[0.05]',
              )}
              onMouseEnter={() => setHi(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(o.code)}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-[12px] font-semibold tabular-nums text-fg">{o.code}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {o.tag && <span className="rounded bg-fg/[0.07] px-1 text-[10px] text-muted">{o.tag}</span>}
                  {o.units && <span className="rounded bg-accent/12 px-1.5 text-[10.5px] text-accent-soft">{o.units}</span>}
                </span>
              </span>
              <span className="text-[12px] leading-snug text-fg-soft">{o.name}</span>
              {o.area && <span className="line-clamp-1 text-[10.5px] text-muted">{o.area}</span>}
            </button>
          ))}
          {!rows && !failed && <p className="m-0 px-2.5 py-2 text-[11.5px] text-muted">Loading coordinate systems…</p>}
          {failed && <p className="m-0 px-2.5 py-2 text-[11.5px] text-warning">Couldn’t load the coordinate system list. Type an EPSG code.</p>}
          {rows && typed && value.trim() && options.length === 0 && (
            <p className="m-0 px-2.5 py-2 text-[11.5px] text-muted">No coordinate system matches “{value.trim()}”.</p>
          )}
          {props.footer}
        </div>
      )}
    </div>
  )
}
