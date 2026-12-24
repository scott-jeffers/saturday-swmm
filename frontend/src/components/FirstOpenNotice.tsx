/**
 * License and disclaimer: shown once per browser over whatever the app opened with
 * (start page, a share link's model, the EPANET viewer), and kept on the About page.
 *
 * It is a native modal <dialog>, not the Radix one, because a link can open another dialog
 * behind it: the browser keeps this one on top and the only thing that can be clicked.
 */
import { useEffect, useRef, useState } from 'react'
import { isEmbedded } from '../lib/embed'
import { getPref, setPref, usePref } from '../lib/prefs'
import { Button } from './ui'

/** Raise this only when the wording changes enough that everyone should read it again. */
const NOTICE_VERSION = '1'
const PREF = 'notice-read'
const LICENSE_URL = 'https://www.gnu.org/licenses/gpl-3.0.html'

/** The wording follows sections 15 and 16 of the GPL (no warranty, no liability); it adds no terms to the license. */
export function DisclaimerText() {
  return (
    <div className="flex flex-col gap-3 text-sm leading-relaxed text-fg-soft">
      <p className="m-0">
        Saturday-SWMM is free, open source software, licensed under the{' '}
        <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer" className="text-accent-soft underline underline-offset-2">
          GNU General Public License, version 3 or later
        </a>
        . Copyright (C) 2026 Scott Jeffers.
      </p>
      <p className="m-0">
        <strong className="font-medium text-fg">No warranty.</strong> It is provided as is, without warranty of any kind. Models and
        results, including the examples, can be wrong or incomplete. Have a qualified engineer check them before anyone relies on
        them for design, permitting, construction, operations or public safety.
      </p>
      <p className="m-0">
        <strong className="font-medium text-fg">Use it at your own risk.</strong> To the extent the law allows, Scott Jeffers and the
        other contributors are not liable for any loss or damage that comes from using Saturday-SWMM, or being unable to use it, or
        from relying on its results.
      </p>
    </div>
  )
}

export function FirstOpenNotice() {
  const seen = usePref(PREF) === NOTICE_VERSION
  // Where the browser keeps nothing (blocked storage), closing it still has to work.
  const [closed, setClosed] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  // A model embedded in someone else's page stays just the model.
  const show = !seen && !closed && !isEmbedded()

  useEffect(() => {
    const d = ref.current
    if (!show || !d) return
    // It would otherwise start on the license link.
    const open = () => {
      if (!d.open) d.showModal()
      button.current?.focus()
    }
    open()
    // Shortcuts, and dialogs behind that close on an outside click, must not react to this one.
    const keep = (e: Event) => e.stopPropagation()
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      if (e.key === 'Escape') e.preventDefault()
    }
    // Some browsers close a dialog by themselves (a second Escape, Android's back): open it again.
    const onClose = () => {
      if (getPref(PREF) !== NOTICE_VERSION && d.isConnected) open()
    }
    const stop = ['pointerdown', 'mousedown', 'focusin'] as const
    stop.forEach((t) => d.addEventListener(t, keep))
    d.addEventListener('keydown', onKey)
    d.addEventListener('close', onClose)
    return () => {
      stop.forEach((t) => d.removeEventListener(t, keep))
      d.removeEventListener('keydown', onKey)
      d.removeEventListener('close', onClose)
      d.close()
    }
  }, [show])

  if (!show) return null
  return (
    <dialog
      ref={ref}
      aria-labelledby="notice-title"
      onCancel={(e) => e.preventDefault()}
      className="pointer-events-auto m-auto max-h-[calc(100dvh-2rem)] w-[min(500px,calc(100vw-2rem))] overflow-auto rounded-xl border border-border bg-elevated p-5 text-fg shadow-[var(--shadow-panel)] backdrop:bg-black/60"
    >
      <h2 id="notice-title" className="m-0 mb-3 text-base font-semibold text-fg">
        License and disclaimer
      </h2>
      <DisclaimerText />
      <div className="mt-5 flex justify-end">
        <Button
          ref={button}
          variant="primary"
          onClick={() => {
            setPref(PREF, NOTICE_VERSION)
            setClosed(true)
          }}
        >
          I understand
        </Button>
      </div>
    </dialog>
  )
}
