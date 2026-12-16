/**
 * Saturday-SWMM Online: where Run runs. This browser (EPA SWMM 5.2, 1D), this computer
 * (the Saturday-SWMM Runner: OpenSWMM 6 with 2D, models stay on the computer), or NEER's
 * servers with the person's own API key (NeerDialog). The Runner dialog walks through installing, starting and pairing it.
 */
import * as DM from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, Cloud, Copy, Globe, Laptop, Loader2, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '../lib/cn'
import { Button, Dialog, DialogContent } from './ui'
import { findRunner, requestPairing, runnerEngineLabel, waitForPairing, type RunnerHello } from '../lib/runner'
import { cancelComputerRun, computerRunActive, runPlace, setRunPlace, subscribeRunPlace, type RunPlace } from '../viewer/engine/runComputer'
import { meshPlace } from '../viewer/meshFile'
import { cancelOnNeer, neerRunActive } from '../viewer/engine/runNeer'
import { NeerDialog, useNeerKey } from './NeerDialog'
import { getProject, getVersion, subscribe } from '../viewer/store'

const menuItem = 'flex cursor-default items-start gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-[highlighted]:bg-fg/[0.06] data-[disabled]:opacity-50'
const RELEASES = 'https://github.com/scott-jeffers/saturday-swmm/releases/latest'
const PIPX = 'pipx install "git+https://github.com/scott-jeffers/saturday-swmm#subdirectory=backend"\nsaturday-swmm-runner'

export const useRunPlace = () => useSyncExternalStore(subscribeRunPlace, runPlace)

/** The Runner on this computer, checked when asked (and every few seconds while `watch`). */
function useRunner(watch: boolean) {
  const [hello, setHello] = useState<RunnerHello | null | undefined>(undefined)
  const check = useCallback(async () => {
    const h = await findRunner()
    setHello(h)
    return h
  }, [])
  useEffect(() => {
    if (!watch) return
    void check()
    const t = setInterval(() => void check(), 3000)
    return () => clearInterval(t)
  }, [watch, check])
  return { hello, check }
}

function has2D(): boolean {
  getVersion()
  return meshPlace(getProject()) !== null
}

export function RunPlaceMenu({ busy }: { busy?: boolean }) {
  const place = useRunPlace()
  const twoD = useSyncExternalStore(subscribe, has2D)
  const [open, setOpen] = useState(false)
  const [setup, setSetup] = useState(false)
  const [neer, setNeer] = useState(false)
  const [setupForNeer, setSetupForNeer] = useState(false)
  const key = useNeerKey()
  const { hello, check } = useRunner(open)
  const ready = Boolean(hello?.paired)

  // Run pressed while set to NEER with no key: ask for one.
  useEffect(() => {
    const ask = () => setNeer(true)
    window.addEventListener('saturday-swmm-neer-key', ask)
    return () => window.removeEventListener('saturday-swmm-neer-key', ask)
  }, [])

  const choose = (p: RunPlace) => {
    if (p === 'computer' && !ready) {
      setSetup(true)
      return
    }
    if (p === 'neer' && !key) {
      setNeer(true)
      return
    }
    setRunPlace(p)
  }

  return (
    <>
      <DM.Root open={open} onOpenChange={setOpen}>
        <DM.Trigger asChild>
          <button
            type="button"
            aria-label="Where to run"
            className="inline-flex h-[26px] items-center gap-1 rounded-md border border-border px-1.5 text-[12px] text-fg-soft hover:bg-fg/5 hover:text-fg"
          >
            {place === 'computer' ? <Laptop className="h-3.5 w-3.5" /> : place === 'neer' ? <Cloud className="h-3.5 w-3.5" /> : <Globe className="h-3.5 w-3.5" />}
            <ChevronDown className="h-3 w-3 text-muted" />
          </button>
        </DM.Trigger>
        <DM.Portal>
          <DM.Content align="end" sideOffset={4} className="z-50 w-80 rounded-lg border border-border bg-elevated p-1 shadow-[var(--shadow-panel)]">
            <p className="m-0 px-2 py-1.5 text-[11.5px] font-medium uppercase tracking-wide text-muted">Where to run</p>
            {busy && (computerRunActive() || neerRunActive()) && (
              <>
                <DM.Item
                  className={cn(menuItem, 'items-center text-danger')}
                  onSelect={() => void (neerRunActive() ? cancelOnNeer() : cancelComputerRun())}
                >
                  <Square className="h-3.5 w-3.5 fill-current" /> {neerRunActive() ? 'Stop the run on NEER' : 'Stop the run on this computer'}
                </DM.Item>
                <DM.Separator className="my-1 h-px bg-border" />
              </>
            )}
            <DM.Item className={menuItem} disabled={busy} onSelect={() => choose('browser')}>
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-fg">This browser</span>
                <span className="block text-[11.5px] leading-snug text-muted">
                  EPA SWMM 5.2, nothing to install.{twoD ? ' Runs the pipes only: the 2D surface needs this computer.' : ''}
                </span>
              </span>
              {place === 'browser' && <Check className="mt-0.5 h-4 w-4 text-accent" />}
            </DM.Item>
            <DM.Item className={menuItem} disabled={busy} onSelect={() => choose('computer')}>
              <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-fg">This computer</span>
                <span className="block text-[11.5px] leading-snug text-muted">
                  {hello === undefined
                    ? 'Looking for the Runner…'
                    : !hello
                      ? 'OpenSWMM 6 with 2D, on your own cores. Needs the free Runner: set it up once.'
                      : hello.paired
                        ? `Runner ready · ${runnerEngineLabel(hello)} · ${hello.cores} cores`
                        : 'Runner found. Pair this page with it once.'}
                </span>
              </span>
              {place === 'computer' && <Check className="mt-0.5 h-4 w-4 text-accent" />}
            </DM.Item>
            <DM.Item className={menuItem} disabled={busy} onSelect={() => choose('neer')}>
              <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block text-fg">Run in NEER</span>
                <span className="block text-[11.5px] leading-snug text-muted">
                  {key ? 'Big runs on NEER’s servers, with your NEER API key.' : 'Big runs on NEER’s servers. Needs a free NEER API key.'}
                </span>
              </span>
              {place === 'neer' && <Check className="mt-0.5 h-4 w-4 text-accent" />}
            </DM.Item>
            <DM.Separator className="my-1 h-px bg-border" />
            <DM.Item className={cn(menuItem, 'items-center')} onSelect={() => setSetup(true)}>
              <span className="pl-6 text-[12.5px] text-fg-soft">Set up the Runner on this computer…</span>
            </DM.Item>
            <DM.Item className={cn(menuItem, 'items-center')} onSelect={() => setNeer(true)}>
              <span className="pl-6 text-[12.5px] text-fg-soft">{key ? 'NEER API key…' : 'Add your NEER API key…'}</span>
            </DM.Item>
          </DM.Content>
        </DM.Portal>
      </DM.Root>
      <RunnerDialog
        open={setup}
        onOpenChange={(o) => {
          setSetup(o)
          if (!o) setSetupForNeer(false)
        }}
        recheck={check}
        forNeer={setupForNeer}
      />
      <NeerDialog
        open={neer}
        onOpenChange={setNeer}
        onSetUpRunner={() => {
          setNeer(false)
          setSetupForNeer(true)
          setSetup(true)
        }}
      />
    </>
  )
}

type OS = 'windows' | 'mac' | 'linux'
const guessOS = (): OS => (/Win/i.test(navigator.userAgent) ? 'windows' : /Mac/i.test(navigator.userAgent) ? 'mac' : 'linux')

export function RunnerDialog({ open, onOpenChange, recheck, forNeer }: { open: boolean; onOpenChange: (o: boolean) => void; recheck: () => Promise<RunnerHello | null>; /** Set up to carry NEER requests: Run stays on NEER. */ forNeer?: boolean }) {
  const after: RunPlace = forNeer ? 'neer' : 'computer'
  const [os, setOs] = useState<OS>(guessOS)
  const [hello, setHello] = useState<RunnerHello | null | undefined>(undefined)
  const [pair, setPair] = useState<{ code: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const abort = useRef<AbortController | null>(null)

  // While open: look for the Runner every 2 s until it answers.
  useEffect(() => {
    if (!open) return
    let stop = false
    const tick = async () => {
      const h = await recheck()
      if (!stop) setHello(h)
    }
    void tick()
    const t = setInterval(() => void tick(), 2000)
    return () => {
      stop = true
      clearInterval(t)
      abort.current?.abort()
      setPair(null)
      setError(null)
    }
  }, [open, recheck])

  const startPairing = async () => {
    if (!hello) return
    setError(null)
    try {
      const r = await requestPairing(hello.port)
      setPair({ code: r.code })
      abort.current = new AbortController()
      const answer = await waitForPairing(hello.port, r.id, abort.current.signal)
      setPair(null)
      if (answer === 'approved') {
        setRunPlace(after)
        setHello(await recheck())
      } else setError(answer === 'denied' ? 'The Runner said no. Try again, and press Allow on the Runner’s page.' : 'The code expired. Try again.')
    } catch (e) {
      setPair(null)
      setError((e as Error).message)
    }
  }

  const step = !hello ? 1 : !hello.paired ? 2 : 3
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[min(560px,calc(100vw-2rem))]"
        title="Run on this computer"
        description="The free Saturday-SWMM Runner runs OpenSWMM 6, 2D included, on your own computer. Your models and results stay there and in this browser."
      >
        <ol className="m-0 flex list-none flex-col gap-3 p-0 text-[13px]">
          <Step n={1} done={step > 1} title="Install and start the Runner">
            <div className="mb-2 flex gap-1">
              {(['windows', 'mac', 'linux'] as OS[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOs(o)}
                  className={cn('rounded-md border px-2 py-0.5 text-[12px]', os === o ? 'border-accent bg-accent/10 text-accent-soft' : 'border-border text-muted hover:bg-fg/5')}
                >
                  {o === 'windows' ? 'Windows' : o === 'mac' ? 'Mac' : 'Linux'}
                </button>
              ))}
            </div>
            {os === 'windows' ? (
              <p className="m-0 text-fg-soft">
                <a href={RELEASES} target="_blank" rel="noreferrer" className="text-accent underline">
                  Download Saturday-SWMM for Windows
                </a>{' '}
                (a portable .zip), unzip it, and double-click <b>Saturday-SWMM Runner</b>. Already have Saturday-SWMM Desktop? The Runner is in the same folder.
              </p>
            ) : (
              <>
                <p className="m-0 mb-1.5 text-fg-soft">In a terminal (needs Python 3.10 or newer and pipx):</p>
                <div className="relative">
                  <pre className="m-0 overflow-x-auto rounded-md border border-border bg-fg/[0.03] p-2 pr-9 text-[11.5px] leading-relaxed">{PIPX}</pre>
                  <button
                    type="button"
                    aria-label="Copy"
                    className="absolute right-1.5 top-1.5 rounded p-1 text-muted hover:bg-fg/5"
                    onClick={() => {
                      void navigator.clipboard?.writeText(PIPX)
                      setCopied(true)
                      setTimeout(() => setCopied(false), 1500)
                    }}
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </>
            )}
            {step === 1 && (
              <p className="m-0 mt-2 flex items-center gap-1.5 text-[12px] text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Waiting for the Runner to start…
              </p>
            )}
            {step > 1 && hello && (
              <p className="m-0 mt-2 text-[12px] text-success">
                Found it: {runnerEngineLabel(hello)}, {hello.cores} cores.
              </p>
            )}
          </Step>
          <Step n={2} done={step > 2} title="Pair this page with it" active={step === 2}>
            {step < 2 ? (
              <p className="m-0 text-muted">Once the Runner is running.</p>
            ) : step === 3 ? (
              <p className="m-0 text-success">Paired. This page can send models to the Runner.</p>
            ) : pair ? (
              <div className="flex items-center gap-3">
                <span className="rounded-md border border-border bg-fg/[0.03] px-3 py-1 font-mono text-lg font-semibold tracking-[3px]">{pair.code}</span>
                <span className="text-fg-soft">Press <b>Allow</b> on the Runner’s page when it shows this code.</span>
              </div>
            ) : (
              <>
                <p className="m-0 mb-2 text-fg-soft">The Runner asks you to allow this website once, so no other website can use it.</p>
                <Button variant="primary" size="sm" onClick={() => void startPairing()}>
                  Pair
                </Button>
              </>
            )}
            {error && <p className="m-0 mt-2 text-[12px] text-danger">{error}</p>}
          </Step>
          <Step n={3} done={false} title="Run" active={step === 3}>
            {step === 3 ? (
              <div className="flex items-center justify-between gap-3">
                <span className="text-fg-soft">
                  {forNeer ? 'Runs now go to NEER through the Runner. It passes your key on and keeps nothing.' : 'Run now runs on this computer. Change it any time under the arrow next to Run.'}
                </span>
                <Button
                  variant="primary"
                  size="sm"
                  className="shrink-0 whitespace-nowrap"
                  onClick={() => {
                    setRunPlace(after)
                    onOpenChange(false)
                    window.dispatchEvent(new Event('saturday-swmm-run'))
                  }}
                >
                  Run now
                </Button>
              </div>
            ) : (
              <p className="m-0 text-muted">Press Run as usual. Results come back here, 2D included.</p>
            )}
          </Step>
        </ol>
        <p className="m-0 mt-4 text-[11.5px] leading-snug text-muted">
          Chrome may ask to let this site reach devices on your local network: allow it, as that is how the page talks to the Runner on 127.0.0.1.
        </p>
      </DialogContent>
    </Dialog>
  )
}

function Step({ n, title, done, active, children }: { n: number; title: string; done: boolean; active?: boolean; children: React.ReactNode }) {
  return (
    <li className={cn('flex gap-3 rounded-lg border p-3', active || (!done && n === 1) ? 'border-accent/40' : 'border-border')}>
      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold', done ? 'bg-success text-white' : 'bg-fg/[0.07] text-fg-soft')}>
        {done ? <Check className="h-3.5 w-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 mb-1 font-medium text-fg">{title}</p>
        {children}
      </div>
    </li>
  )
}
