/**
 * Saturday-SWMM Online as an installed app: the Install button, updates that
 * keep the open model, and opening .inp files from the computer. Same approach
 * as ScottPDF and LDGraph. Only the website build (IS_VIEWER) calls startPwa().
 *
 * Updates: a new version is put in on its own when it can't disturb work (in the
 * first seconds after opening, with no model open, or while the app is in the
 * background); otherwise a green Update button shows in the top bar. The open
 * model, its runs and the page come back after the reload (IndexedDB + the hash).
 */

import { flushSave, getProject } from '../viewer/store'
import { browserRunState } from '../viewer/engine/run'

const VERSION = __APP_VERSION__
const BUILD = __BUILD_INFO__.commit ?? ''
const VERSION_KEY = 'ss.pwa.build'
const SW_URL = `${import.meta.env.BASE_URL}sw.js`

// ---- State the UI reads (useSyncExternalStore) -------------------------------------

export type PwaState = {
  /** The browser offers its own install prompt (Chrome, Edge). */
  canPrompt: boolean
  /** Running as the installed app, in its own window. */
  installed: boolean
  /** A new version is downloaded and waiting. */
  updateReady: boolean
  /** Shown once after an update: what changed. */
  justUpdated: { from: string; to: string } | null
}

let state: PwaState = { canPrompt: false, installed: isInstalled(), updateReady: false, justUpdated: null }
const listeners = new Set<() => void>()
function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch }
  listeners.forEach((f) => f())
}
export const getPwa = () => state
export function subscribePwa(f: () => void) {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}

// ---- Install -------------------------------------------------------------------------

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}
let installPrompt: InstallPrompt | null = null

export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
}

/** How this browser installs web apps, for when it offers no install prompt. */
export function installHelp(ua = navigator.userAgent): string[] {
  if (/iPhone|iPad|iPod/.test(ua)) return ['In Safari, tap the Share button, then “Add to Home Screen”.']
  if (/Android/.test(ua)) return ['In Chrome, open the ⋮ menu and choose “Install app”.']
  if (/Edg\//.test(ua)) return ['In Edge, open the … menu, then Apps › “Install Saturday-SWMM”.']
  if (/Chrome\//.test(ua)) return ['In Chrome, click the install icon at the right of the address bar, or open the ⋮ menu › “Cast, save and share” › “Install page as app”.']
  if (/Firefox\//.test(ua)) return ['Firefox doesn’t install web apps. Saturday-SWMM works fully in this tab, and offline once loaded.', 'To install it, open saturday-swmm.com/app in Chrome or Edge.']
  if (/Safari\//.test(ua)) return ['In Safari on a Mac (macOS 14 or later), choose File › “Add to Dock”.', 'On an iPad, tap the Share button, then “Add to Home Screen”.']
  return ['Open saturday-swmm.com/app in Chrome or Edge to install it as an app.']
}

/** The browser's own install prompt when it has one; otherwise 'help' and the caller shows installHelp(). */
export async function install(): Promise<'installed' | 'dismissed' | 'help'> {
  if (!installPrompt) return 'help'
  const p = installPrompt
  installPrompt = null
  set({ canPrompt: false })
  await p.prompt()
  const { outcome } = await p.userChoice
  return outcome === 'accepted' ? 'installed' : 'dismissed'
}

// ---- Updates -------------------------------------------------------------------------

let waiting: ServiceWorker | null = null
let updateWaiting = false
const startedAt = Date.now()

/** Nothing would be lost or interrupted by reloading now. */
function quietMoment(): boolean {
  return browserRunState().status !== 'running'
}

function onNeedRefresh(w: ServiceWorker) {
  waiting = w
  updateWaiting = true
  // Just opened, or no model open: switch straight away.
  if (Date.now() - startedAt < 8000 || !getProject()) {
    if (quietMoment()) {
      void updateNow()
      return
    }
  }
  set({ updateReady: true })
}

/** Save the model, switch to the new version, and come back to the same page. */
export async function updateNow(): Promise<void> {
  if (!waiting) return
  if (browserRunState().status === 'running') return
  try {
    await flushSave()
  } catch {
    // Storage refused: keep the update waiting rather than lose the model.
    set({ updateReady: true })
    return
  }
  updateWaiting = false
  set({ updateReady: false })
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
  // If the switch is slow, reload anyway: the waiting version takes over on reload.
  setTimeout(() => window.location.reload(), 4000)
  waiting.postMessage({ type: 'SKIP_WAITING' })
}

/** Call when nothing is open (back at the start page): a waiting update goes in then. */
export function updateIfIdle(): void {
  if (updateWaiting && !getProject() && quietMoment()) void updateNow()
}

function watch(reg: ServiceWorkerRegistration) {
  const track = (w: ServiceWorker | null) => {
    if (!w) return
    w.addEventListener('statechange', () => {
      // Installed with a page already controlled = an update; without = first install.
      if (w.state === 'installed' && navigator.serviceWorker.controller) onNeedRefresh(w)
    })
  }
  if (reg.waiting && navigator.serviceWorker.controller) onNeedRefresh(reg.waiting)
  track(reg.installing)
  reg.addEventListener('updatefound', () => track(reg.installing))

  // Look for a new version every hour, and on coming back after a while.
  let lastCheck = Date.now()
  const check = () => {
    lastCheck = Date.now()
    void reg.update().catch(() => {})
  }
  setInterval(check, 60 * 60 * 1000)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 10 * 60 * 1000) check()
    // In the background: a good moment to put a waiting update in.
    if (document.visibilityState === 'hidden' && updateWaiting && quietMoment()) void updateNow()
  })
}

// ---- Files opened from the computer ------------------------------------------------------

let pendingFiles: File[] = []
const fileListeners = new Set<() => void>()
/** Files the installed app was asked to open (double-click an .inp, Open with). */
export function takeLaunchFiles(): File[] {
  const f = pendingFiles
  pendingFiles = []
  return f
}
export function hasLaunchFiles() {
  return pendingFiles.length > 0
}
export function onLaunchFiles(f: () => void) {
  fileListeners.add(f)
  return () => {
    fileListeners.delete(f)
  }
}

type LaunchParams = { files?: { getFile(): Promise<File> }[] }
declare global {
  interface Window {
    launchQueue?: { setConsumer(f: (p: LaunchParams) => void): void }
  }
}

// ---- Start-up --------------------------------------------------------------------------

export function startPwa(): void {
  // Say so once after an update.
  try {
    const now = `${VERSION}${BUILD ? `+${BUILD}` : ''}`
    const last = localStorage.getItem(VERSION_KEY)
    localStorage.setItem(VERSION_KEY, now)
    if (last && last !== now) set({ justUpdated: { from: last.split('+')[0], to: VERSION } })
  } catch {
    /* storage blocked */
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    installPrompt = e as InstallPrompt
    set({ canPrompt: true })
  })
  window.addEventListener('appinstalled', () => {
    installPrompt = null
    set({ canPrompt: false, installed: true })
  })
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => set({ installed: isInstalled() }))

  window.launchQueue?.setConsumer(async (params) => {
    const files = await Promise.all((params.files ?? []).map((h) => h.getFile()))
    if (!files.length) return
    pendingFiles = files
    fileListeners.forEach((f) => f())
  })

  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return
  navigator.serviceWorker
    .register(SW_URL, { scope: import.meta.env.BASE_URL })
    .then(watch)
    .catch(() => {
      /* no service worker (private window, blocked): the app still works in the tab */
    })
}
