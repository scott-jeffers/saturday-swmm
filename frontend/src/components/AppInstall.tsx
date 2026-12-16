/**
 * Saturday-SWMM Online as an installed app: the Install button and card, the
 * per-browser help when there's no install prompt, the Update button, and the
 * note after an update. The logic is in lib/pwa.ts.
 */

import { MonitorDown, RefreshCw } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { getPwa, install, installHelp, subscribePwa, updateNow } from '../lib/pwa'
import { getPref, setPref } from '../lib/prefs'
import { cn } from '../lib/cn'
import { Button, Dialog, DialogContent, Tooltip, useToast } from './ui'

const CHANGELOG = 'https://github.com/scott-jeffers/saturday-swmm/blob/main/CHANGELOG.md'
const HELP_EVENT = 'saturday-swmm-install-help'

export const usePwa = () => useSyncExternalStore(subscribePwa, getPwa)

/** Install: the browser's own prompt when it has one, else how to do it in this browser. */
export async function startInstall(toast: ReturnType<typeof useToast>['toast']) {
  const r = await install()
  if (r === 'help') window.dispatchEvent(new Event(HELP_EVENT))
  if (r === 'installed') toast({ title: 'Installed', description: 'Open Saturday-SWMM from your Start menu, Dock or app list, or double-click an .inp file.', tone: 'success' })
}

/** Top-bar Install button: on the start page only (with a model open the bar is full; it's in the menu then). */
export function InstallHeaderButton() {
  const pwa = usePwa()
  const { toast } = useToast()
  if (pwa.installed) return null
  return (
    <Tooltip content="Install Saturday-SWMM as an app on this computer" side="bottom">
      <button
        type="button"
        onClick={() => void startInstall(toast)}
        className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md border border-border-strong bg-elevated px-2.5 text-[12px] font-medium text-fg-soft hover:bg-fg/[0.05] hover:text-fg"
      >
        <MonitorDown className="h-3.5 w-3.5" aria-hidden />
        <span className="max-sm:hidden">Install app</span>
      </button>
    </Tooltip>
  )
}

/** Green Update button: a new version is ready. Not "Up to date", which is the Run button's. */
export function UpdateHeaderButton() {
  const pwa = usePwa()
  if (!pwa.updateReady) return null
  return (
    <Tooltip
      side="bottom"
      content={
        <span className="block max-w-[260px]">
          <b className="block">A new version of Saturday-SWMM is ready</b>
          Your model and runs are kept and reopen right where you are. It also updates on its own the next time the app is in the background.
        </span>
      }
    >
      <button
        type="button"
        onClick={() => void updateNow()}
        className="mr-1 inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-success px-2.5 text-[12px] font-semibold text-white shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-success)_20%,transparent)] hover:brightness-95"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden />
        Update
      </button>
    </Tooltip>
  )
}

/** One-time card on the start page: what installing gives you. */
export function InstallCard() {
  const pwa = usePwa()
  const { toast } = useToast()
  const [hidden, setHidden] = useState(() => getPref('install-card-dismissed') === '1')
  // Arriving from the website's "Install the app" button (#/?install=1): show it and point at it.
  const [highlight] = useState(() => /[?&]install=1/.test(window.location.hash))
  if (pwa.installed || (hidden && !highlight)) return null
  return (
    <div
      className={cn(
        'mb-5 flex items-center gap-3.5 rounded-xl border bg-elevated px-4 py-3 shadow-[0_1px_2px_rgba(22,32,42,0.06)] max-sm:flex-wrap',
        highlight ? 'border-accent ring-2 ring-accent/25' : 'border-accent/30',
      )}
      role="region"
      aria-label="Install the app"
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-accent/10 text-accent">
        <MonitorDown className="h-5 w-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold text-fg">Install Saturday-SWMM as an app</div>
        <div className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
          Its own window and Start menu or Dock icon. Double-click an <code>.inp</code> to open it here, keep working offline, and get new versions with one
          click. Same app as this page, no installer or admin rights.
        </div>
      </div>
      <Button variant="primary" onClick={() => void startInstall(toast)}>
        <MonitorDown className="h-4 w-4" /> Install
      </Button>
      <Button
        variant="ghost"
        onClick={() => {
          setPref('install-card-dismissed', '1')
          setHidden(true)
        }}
      >
        Not now
      </Button>
    </div>
  )
}

/** How to install in this browser, for browsers without an install prompt. Mounted once. */
export function InstallHelpDialog() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener(HELP_EVENT, on)
    return () => window.removeEventListener(HELP_EVENT, on)
  }, [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Install Saturday-SWMM">
        {installHelp().map((t) => (
          <p key={t} className="m-0 mb-2 text-[13px] leading-relaxed text-fg-soft">
            {t}
          </p>
        ))}
        <p className="m-0 mt-3 border-t border-border pt-3 text-[12.5px] leading-relaxed text-muted">
          It’s the same app as this page. Your open model and runs carry over, it works offline once loaded (the basemap still needs a connection), and it
          updates itself. In Chrome or Edge the Install button does it in one click.
        </p>
        <div className="mt-4 flex justify-end">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Got it
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** After an update: say so once, with a link to what changed. */
export function useJustUpdatedNotice() {
  const pwa = usePwa()
  const { toast } = useToast()
  useEffect(() => {
    if (!pwa.justUpdated) return
    const { from, to } = pwa.justUpdated
    const t = setTimeout(
      () =>
        toast({
          title: from !== to ? `Updated to Saturday-SWMM ${to}` : 'Saturday-SWMM was updated',
          description: 'Your model and runs are right where you left them.',
          tone: 'success',
          duration: 9000,
          key: 'pwa-updated',
          action: { label: 'What’s new', onClick: () => window.open(CHANGELOG, '_blank', 'noopener') },
        }),
      600,
    )
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pwa.justUpdated])
}
