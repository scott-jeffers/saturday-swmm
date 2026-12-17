/**
 * A text box that suggests names as you type: nodes, rain gages, curves, time series…
 * The list floats over the page (portal), so it isn't clipped by scrolling panels.
 * Typing anything else is still allowed; `unknown` can flag a name that matches nothing.
 *
 * Don't use it inside a Radix dialog: a click in the portal counts as outside the dialog.
 */
import { forwardRef, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../../lib/cn'

export type Suggestion = { value: string; detail?: string }

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string
  onChange: (text: string) => void
  /** A suggestion was chosen (click, or arrow keys + Enter). */
  onPick: (value: string) => void
  /** null while loading. */
  suggestions: Suggestion[] | null
  /** Called the first time the box is focused, so lists can load lazily. */
  onWant?: () => void
  /** Noun for the "no such …" note under the box (e.g. "node"); leave unset to allow anything. */
  unknown?: string
  wrapClassName?: string
}

const SHOW = 60

export const SuggestInput = forwardRef<HTMLInputElement, Props>(function SuggestInput(
  { value, onChange, onPick, suggestions, onWant, unknown, wrapClassName, onKeyDown, onFocus, onBlur, className, ...rest },
  outerRef,
) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(false)
  const [nav, setNav] = useState(false)
  const [hi, setHi] = useState(0)
  const [box, setBox] = useState<CSSProperties | null>(null)

  const s = value.trim().toLowerCase()
  const { shown, total } = useMemo(() => {
    const all = suggestions ?? []
    if (!typed || !s) return { shown: all.slice(0, SHOW), total: all.length }
    const starts: Suggestion[] = []
    const has: Suggestion[] = []
    for (const x of all) {
      const v = x.value.toLowerCase()
      if (v.startsWith(s)) starts.push(x)
      else if (v.includes(s) || x.detail?.toLowerCase().includes(s)) has.push(x)
    }
    const m = [...starts, ...has]
    return { shown: m.slice(0, SHOW), total: m.length }
  }, [suggestions, typed, s])

  useEffect(() => {
    setHi(0)
    setNav(false)
  }, [s])
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [hi])

  useEffect(() => {
    if (!open) return
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect()
      if (!r) return
      const width = Math.max(r.width, 220)
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
      const below = window.innerHeight - r.bottom
      setBox(
        below >= 220 || below >= r.top
          ? { position: 'fixed', left, width, top: r.bottom + 3, maxHeight: Math.min(260, below - 10) }
          : { position: 'fixed', left, width, bottom: window.innerHeight - r.top + 3, maxHeight: Math.min(260, r.top - 10) },
      )
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  const choose = (v: string) => {
    onChange(v)
    onPick(v)
    setOpen(false)
    setTyped(false)
  }

  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!rest.readOnly) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (!open) setOpen(true)
        else if (nav || typed) setHi((h) => Math.min(h + 1, shown.length - 1))
        setNav(true)
        return
      }
      if (e.key === 'ArrowUp' && open) {
        e.preventDefault()
        setNav(true)
        setHi((h) => Math.max(h - 1, 0))
        return
      }
      if (e.key === 'Enter' && open && (nav || (typed && s)) && shown[hi]) {
        e.preventDefault()
        choose(shown[hi].value)
        return
      }
      if (e.key === 'Escape' && open) {
        setOpen(false)
      }
    }
    onKeyDown?.(e)
  }

  const known = suggestions && s ? suggestions.some((x) => x.value.toLowerCase() === s) : true

  return (
    <span className={cn('relative block min-w-0', wrapClassName)}>
      <input
        {...rest}
        ref={(el) => {
          inputRef.current = el
          if (typeof outerRef === 'function') outerRef(el)
          else if (outerRef) outerRef.current = el
        }}
        value={value}
        className={className}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && (nav || typed) && shown[hi] ? `${listId}-${hi}` : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          setTyped(true)
          setOpen(true)
        }}
        onFocus={(e) => {
          onWant?.()
          if (!rest.readOnly) setOpen(true)
          setTyped(false)
          setNav(false)
          onFocus?.(e)
        }}
        onBlur={(e) => {
          setOpen(false)
          onBlur?.(e)
        }}
        onKeyDown={key}
      />
      {unknown && !known && !open && (
        <span className="mt-0.5 block text-right text-[10.5px] text-warning">No {unknown} named “{value.trim()}”</span>
      )}
      {open &&
        box &&
        createPortal(
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            style={box}
            className="z-[60] overflow-auto rounded-lg border border-border bg-elevated py-0.5 text-left shadow-[var(--shadow-panel)]"
          >
            {suggestions == null && <p className="m-0 px-2.5 py-1.5 text-[11.5px] text-muted">Loading…</p>}
            {suggestions && shown.length === 0 && (
              <p className="m-0 px-2.5 py-1.5 text-[11.5px] text-muted">{suggestions.length ? `Nothing matches “${value.trim()}”` : 'None in this model yet'}</p>
            )}
            {shown.map((x, i) => (
              <button
                key={x.value}
                id={`${listId}-${i}`}
                data-i={i}
                type="button"
                role="option"
                aria-selected={i === hi && (nav || typed)}
                className={cn(
                  'flex w-full items-baseline justify-between gap-3 px-2.5 py-1 text-left',
                  i === hi && (nav || typed) ? 'bg-accent/10' : 'hover:bg-fg/[0.05]',
                  x.value === value && 'font-semibold',
                )}
                onMouseEnter={() => setHi(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(x.value)}
              >
                <span className="min-w-0 truncate font-mono text-[12px] text-fg">{x.value}</span>
                {x.detail && <span className="shrink-0 text-[10.5px] text-muted">{x.detail}</span>}
              </button>
            ))}
            {total > shown.length && (
              <p className="m-0 border-t border-border/60 px-2.5 py-1 text-[10.5px] text-muted">{total - shown.length} more · keep typing</p>
            )}
          </div>,
          document.body,
        )}
    </span>
  )
})
