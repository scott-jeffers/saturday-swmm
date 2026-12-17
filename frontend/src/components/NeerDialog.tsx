/**
 * Run in NEER: the person's own NEER API key. How to get a free one, how it's kept (in this
 * browser only, never on a Saturday-SWMM server: there is none), and a check that it works.
 */
import { ExternalLink, KeyRound, Loader2, Play, ShieldCheck } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button, Dialog, DialogContent } from './ui'
import { forgetNeerKey, neerKey, neerKeyRemembered, neerMe, NEER_APP, resetNeerRoute, setNeerKey, subscribeNeerKey } from '../lib/neer'
import { setRunPlace } from '../viewer/engine/runComputer'

const field = 'field mt-1 w-full'
const label = 'block text-[12px] font-medium text-fg-soft'
/** The how-to on the Learn page (saturday-swmm.com/learn/#neer-api-key), played here on request. */
const HOWTO_VIDEO = 'https://saturday-swmm.com/media/howto-20-neer-api-key.mp4'
const HOWTO_POSTER = 'https://saturday-swmm.com/media/howto-20-neer-api-key.jpg'

export const useNeerKey = () => useSyncExternalStore(subscribeNeerKey, neerKey)

/** Who a key belongs to, as NEER names them. */
function whoIs(me: Record<string, unknown>): string {
  const pick = (o: unknown, k: string) => (o && typeof o === 'object' && typeof (o as Record<string, unknown>)[k] === 'string' ? ((o as Record<string, unknown>)[k] as string) : '')
  return pick(me, 'name') || pick(me, 'email') || pick(me.user, 'name') || pick(me.user, 'email') || 'your NEER account'
}

export function NeerDialog({ open, onOpenChange, onSetUpRunner }: { open: boolean; onOpenChange: (o: boolean) => void; onSetUpRunner: () => void }) {
  const key = useNeerKey()
  const [value, setValue] = useState('')
  const [remember, setRemember] = useState(false)
  const [checking, setChecking] = useState(false)
  const [err, setErr] = useState<{ text: string; runner: boolean } | null>(null)
  const [ok, setOk] = useState<string | null>(null)
  const [video, setVideo] = useState(false)

  useEffect(() => {
    if (!open) return
    setValue('')
    setErr(null)
    setOk(null)
    setRemember(neerKeyRemembered())
    setVideo(false)
  }, [open])

  const check = async (k: string) => {
    setChecking(true)
    setErr(null)
    setOk(null)
    resetNeerRoute()
    try {
      const me = await neerMe(k)
      setNeerKey(k, remember)
      setRunPlace('neer')
      setValue('')
      setOk(`Key works: runs go to ${whoIs(me)}.`)
    } catch (e) {
      const text = (e as Error).message
      setErr({ text, runner: /Runner/.test(text) })
    } finally {
      setChecking(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="w-[min(600px,calc(100vw-2rem))]"
        title="Run in NEER"
        description="NEER runs SWMM models on its own servers, so big models and power runs don’t tie up your computer. It uses your own NEER API key."
      >
        <div className="flex flex-col gap-4 text-[13px]">
          <section>
            <p className="m-0 mb-1.5 font-medium text-fg">Get a free API key</p>
            <div className="flex items-start gap-4">
              <ol className="m-0 flex min-w-0 flex-1 list-decimal flex-col gap-1 pl-5 text-fg-soft">
                <li>
                  Make a free account at{' '}
                  <a href={NEER_APP} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent-soft hover:underline">
                    app.neer.ai <ExternalLink className="h-3 w-3" />
                  </a>
                  , or sign in if you have one. A free account comes with about 5 hours of simulation a month.
                </li>
                <li>
                  In NEER, open the workspace menu (top left) › <b>Workspace settings</b> › <b>API keys</b> › <b>New key</b>. Name it <code>Saturday-SWMM</code> so you know what it’s for, and click <b>Create key</b>.
                </li>
                <li>Copy the key straight away (NEER shows it only once) and paste it below.</li>
              </ol>
              {!video && (
                <button
                  type="button"
                  onClick={() => setVideo(true)}
                  aria-label="Watch how to create a NEER API key (37 seconds)"
                  className="group relative shrink-0 overflow-hidden rounded-md border border-border"
                >
                  <img src={HOWTO_POSTER} alt="" width={160} height={100} className="block h-[100px] w-[160px] object-cover" />
                  <span className="absolute inset-0 flex items-center justify-center bg-black/10 group-hover:bg-black/20">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-black shadow">
                      <Play className="ml-0.5 h-4 w-4 fill-current" />
                    </span>
                  </span>
                  <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 text-[10.5px] text-white">Watch · 0:37</span>
                </button>
              )}
            </div>
            {video && (
              <div className="mt-2">
                <video src={HOWTO_VIDEO} poster={HOWTO_POSTER} controls autoPlay muted playsInline className="block w-full rounded-md border border-border" />
                <button type="button" onClick={() => setVideo(false)} className="mt-1 text-[12px] text-muted hover:text-fg">
                  Hide video
                </button>
              </div>
            )}
          </section>

          {key ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
              <span className="text-fg-soft">
                A key is set {neerKeyRemembered() ? 'and remembered on this device' : 'for this tab (it goes when you close it)'}.
              </span>
              <span className="flex shrink-0 gap-2">
                <Button size="sm" disabled={checking} onClick={() => void check(key)}>
                  {checking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Check it
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    forgetNeerKey()
                    setOk(null)
                    setErr(null)
                  }}
                >
                  Forget key
                </Button>
              </span>
            </div>
          ) : null}

          <div>
            <label className={label}>
              {key ? 'Use a different key' : 'NEER API key'}
              <input
                className={field}
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your NEER API key"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && value.trim() && void check(value.trim())}
              />
            </label>
            <label className="mt-2 flex items-center gap-2 text-[12.5px] text-fg-soft">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              Remember on this device (otherwise it’s forgotten when you close this tab)
            </label>
            {err && (
              <div className="mt-2 text-[12px] text-danger">
                <p className="m-0">{err.text}</p>
                {err.runner && (
                  <Button size="sm" className="mt-1.5" onClick={onSetUpRunner}>
                    Set up the Runner
                  </Button>
                )}
              </div>
            )}
            {ok && (
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="m-0 text-[12px] text-success">{ok} Run now runs on NEER.</p>
                <Button
                  variant="primary"
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    onOpenChange(false)
                    window.dispatchEvent(new Event('saturday-swmm-run'))
                  }}
                >
                  Run now
                </Button>
              </div>
            )}
            {!ok && (
              <div className="mt-3 flex justify-end">
                <Button variant="primary" disabled={!value.trim() || checking} onClick={() => void check(value.trim())}>
                  {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Check and use this key
                </Button>
              </div>
            )}
          </div>

          <section className="rounded-lg border border-border bg-fg/[0.02] p-3">
            <p className="m-0 mb-1.5 flex items-center gap-1.5 font-medium text-fg">
              <ShieldCheck className="h-4 w-4 text-success" /> Keeping your key safe
            </p>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-[12.5px] leading-snug text-fg-soft">
              <li>
                <b>We never see or store your key.</b> Saturday-SWMM has no server. The key stays in this browser: for this tab only, or on this device if you tick Remember.
              </li>
              <li>
                It’s sent only to NEER. For now NEER only takes requests from its own website, so Saturday-SWMM sends them through the free Runner on your own computer, which passes the key to NEER and keeps nothing.
              </li>
              <li>It’s never put in a saved project, a share link or a GitHub save.</li>
              <li>
                Treat it like a password: don’t paste it into emails or chats. Anyone who has it can run models on your NEER account (it can’t change your account or billing). If it gets out, switch it off or delete it in NEER (Workspace settings › API keys) and make a new one.
              </li>
              <li>On a shared computer, don’t tick Remember, and use Forget key when you’re done.</li>
              <li>Runs use your NEER account’s simulation time, and the model you run is uploaded to your NEER account.</li>
            </ul>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
