/**
 * The header's Share button (Saturday-SWMM Online): copies a link that opens the
 * same example or library model, with the map as it is now. Like EPANET's Share it
 * can also carry the sender's edits (as line changes on the published model), their
 * saved graphs and profiles and their Problems limits, and shows how long the link is.
 * A model opened from the computer can't be reached by a link, so for it the button
 * is greyed out.
 */
import { Check, Code2, Copy, QrCode, Share2 } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { embedSnippet } from '../lib/embed'
import { cn } from '../lib/cn'
import { fingerprint } from '../lib/fingerprint'
import { getPref } from '../lib/prefs'
import { collectMapShare, encodeShare, getModelSource, getSourceText, MAX_LINK, shareUrl, useModelSourcePref, type ModelSource, type ShareGisLayer, type ShareState } from '../lib/shareLink'
import { editsForLink, graphForLink, LIMITS_PREF } from '../lib/shareExtras'
import { parseSaved } from '../lib/graphs'
import { parseSavedProfiles } from '../lib/savedProfiles'
import { api } from '../api/client'
import { EXAMPLES, fetchExampleFile, isExample } from '../viewer/examples'
import { rawUrl } from '../viewer/library'
import { baseInpText, getProject, getVersion, shownResult, subscribe } from '../viewer/store'
import { Button, Dialog, DialogContent, Tooltip, useToast } from './ui'

/** What the button can share now, or why not. */
function shareability() {
  const p = getProject()
  const src = getModelSource(p?.inpName)
  if (!p || !src) return { src: null, edited: false }
  return { src, edited: src.fp !== fingerprint(baseInpText(p) ?? '') }
}

/** The model's text as published, to put edits in a link: kept from when it opened, else fetched again. */
async function publishedText(src: ModelSource): Promise<string | null> {
  const kept = getSourceText(src.fp)
  if (kept != null) return kept
  try {
    let text: string
    if ('e' in src.m) {
      if (!isExample(src.m.e)) return null
      const path = EXAMPLES[src.m.e][0]
      text = await (await fetchExampleFile(`${import.meta.env.BASE_URL}examples/${path}`, path)).text()
    } else {
      const r = await fetch(rawUrl(src.m.l.repo, src.m.l.branch, src.m.l.path))
      if (!r.ok) return null
      text = await r.text()
    }
    for (const t of [text, text.replace(/\r\n/g, '\n')]) if (fingerprint(t) === src.fp) return t
  } catch {
    /* offline, or moved: the link can't carry edits */
  }
  return null
}

type Extras = { x: ShareState['x'] | null; xLines: number; sg: unknown[]; sp: unknown[]; pl: string }

/** Edits, saved graphs and profiles, and limits: what the extra boxes can add. */
async function collectExtras(): Promise<Extras> {
  const p = getProject()
  const { src, edited } = shareability()
  let x: ShareState['x'] | null = null
  if (src && edited) {
    const pub = await publishedText(src)
    const now = baseInpText(p) ?? ''
    x = pub != null ? editsForLink(pub, now) : null
  }
  const sg = parseSaved((await api.getGraphs().catch(() => ({ graphs: [] }))).graphs).map(graphForLink)
  const sp = parseSavedProfiles((await api.getProfiles().catch(() => ({ profiles: [] }))).profiles)
  return { x, xLines: x ? x.d.reduce((n, h) => n + Math.max(h[1], h.length - 2), 0) : 0, sg, sp, pl: getPref(LIMITS_PREF, '') }
}

/** Everything a link carries, from the model open now and the map. */
function currentShareState(): ShareState | null {
  const p = getProject()
  const { src } = shareability()
  if (!p || !src) return null
  const state: ShareState = { m: src.m, ...collectMapShare() }
  const shown = shownResult(p)
  if (shown?.label) state.r = shown.label
  const cmpId = getPref('compare-target:This browser')
  const compared = cmpId ? p.results.find((r) => r.id === cmpId && r.id !== shown?.id) : undefined
  if (compared?.label) state.k = compared.label
  const g: ShareGisLayer[] = []
  for (const l of p.gisLayers ?? []) {
    const x: ShareGisLayer = { n: l.name, v: l.visible }
    if (l.opacity != null) x.o = Math.round(l.opacity * 100) / 100
    // Graduated colours keep their computed classes, so the recipient doesn't need the data to work them out.
    if (l.style && Object.keys(l.style).length) x.s = l.style
    if (l.web) x.w = l.web
    g.push(x)
  }
  if (g.length) state.g = g
  return state
}

/** A QR code as SVG markup, or null when the link is too long for a phone to read. */
function qrSvg(text: string): string | null {
  if (text.length > 1800) return null
  try {
    const q = qrcode(0, 'L')
    q.addData(text)
    q.make()
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  } catch {
    return null
  }
}

const btn = 'inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium'

export function ShareButton({ compact = false }: { compact?: boolean }) {
  const { toast } = useToast()
  useSyncExternalStore(subscribe, getVersion)
  useModelSourcePref()
  const { src, edited } = shareability()
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState<'link' | 'embed' | null>(null)
  /** Share the map as it is (layers, view, run, time), or just the model. */
  const [withView, setWithView] = useState(true)
  const [extra, setExtra] = useState<'qr' | 'embed' | null>(null)
  const [full, setFull] = useState<ShareState | null>(null)
  const [extras, setExtras] = useState<Extras | null>(null)
  const [withEdits, setWithEdits] = useState(true)
  const [withSaved, setWithSaved] = useState(true)
  const [withLimits, setWithLimits] = useState(true)
  // Rebuild the link when a box is switched.
  useEffect(() => {
    if (!full) return
    let live = true
    const state: ShareState = withView ? { ...full } : { m: full.m, ...(full.r ? { r: full.r } : {}) }
    if (extras?.x && withEdits) state.x = extras.x
    if (extras && withSaved && extras.sg.length) state.sg = extras.sg
    if (extras && withSaved && extras.sp.length) state.sp = extras.sp
    if (extras?.pl && withLimits) state.pl = extras.pl
    void encodeShare(state).then((v) => live && setLink(shareUrl(v)))
    return () => {
      live = false
    }
  }, [withView, full, extras, withEdits, withSaved, withLimits])
  if (!getProject()) return null

  if (!src) {
    return (
      <Tooltip content="Feature pending: share links work for examples and library models. A model opened from your computer isn’t online for a link to open.">
        <button type="button" aria-label="Share" aria-disabled="true" onClick={(e) => e.preventDefault()} className={cn(btn, 'cursor-not-allowed text-muted opacity-60')}>
          <Share2 className="h-3.5 w-3.5" />
          {!compact && <span className="max-lg:hidden">Share</span>}
        </button>
      </Tooltip>
    )
  }

  const copy = async (url: string, what: 'link' | 'embed' = 'link') => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(what)
      window.setTimeout(() => setCopied(null), 1800)
    } catch {
      toast({ title: 'Couldn’t copy the link', description: 'Select it and copy it by hand.', tone: 'danger' })
    }
  }

  const open = async () => {
    const state = currentShareState()
    if (!state) return
    const ex = await collectExtras()
    const first: ShareState = { ...state }
    if (ex.x) first.x = ex.x
    if (ex.sg.length) first.sg = ex.sg
    if (ex.sp.length) first.sp = ex.sp
    if (ex.pl) first.pl = ex.pl
    const url = shareUrl(await encodeShare(first))
    setFull(state)
    setExtras(ex)
    setWithView(true)
    setWithEdits(true)
    setWithSaved(true)
    setWithLimits(true)
    setLink(url)
    setCopied(null)
    if (url.length <= MAX_LINK) void copy(url)
  }

  return (
    <>
      <Tooltip content="Copy a link that opens this model with this map view">
        <button type="button" aria-label="Share" onClick={() => void open()} className={cn(btn, 'text-fg-soft hover:bg-fg/5')}>
          <Share2 className="h-3.5 w-3.5" />
          {!compact && <span className="max-lg:hidden">Share</span>}
        </button>
      </Tooltip>
      <Dialog
        open={link != null}
        onOpenChange={(o) => {
          if (!o) {
            setLink(null)
            setFull(null)
            setExtras(null)
            setExtra(null)
          }
        }}
      >
        <DialogContent
          title="Share this view"
          description={withView ? 'Anyone with the link opens this model with the same layers, styles, view, runs and time step.' : 'Anyone with the link opens this model as published, with its usual map.'}
        >
          <div className="flex gap-2">
            <input
              readOnly
              value={link ?? ''}
              onFocus={(e) => e.currentTarget.select()}
              className="field h-8 min-w-0 flex-1 font-mono text-[12px]"
              aria-label="Share link"
            />
            <Button size="sm" variant="primary" onClick={() => link && void copy(link)}>
              {copied === 'link' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied === 'link' ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
            <label className="inline-flex items-center gap-1.5">
              <input type="checkbox" className="accent-[var(--color-accent)]" checked={withView} onChange={(e) => setWithView(e.target.checked)} />
              This view (layers, styles, camera, run, time)
            </label>
          </div>
          <div className="mt-2 flex flex-col gap-1.5 text-[12.5px]" data-testid="share-extras">
            {edited && (
              <label className={cn('inline-flex items-center gap-1.5', !extras?.x && 'opacity-60')}>
                <input type="checkbox" className="accent-[var(--color-accent)]" checked={withEdits && Boolean(extras?.x)} disabled={!extras?.x} onChange={(e) => setWithEdits(e.target.checked)} />
                {extras?.x ? `My edits to the model (${extras.xLines.toLocaleString()} line${extras.xLines === 1 ? '' : 's'} changed)` : 'My edits (can’t reach the published model to compare with)'}
              </label>
            )}
            {extras && extras.sg.length + extras.sp.length > 0 && (
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" className="accent-[var(--color-accent)]" checked={withSaved} onChange={(e) => setWithSaved(e.target.checked)} />
                Saved graphs and profiles ({extras.sg.length} graph{extras.sg.length === 1 ? '' : 's'}, {extras.sp.length} profile{extras.sp.length === 1 ? '' : 's'})
              </label>
            )}
            {extras?.pl && (
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" className="accent-[var(--color-accent)]" checked={withLimits} onChange={(e) => setWithLimits(e.target.checked)} />
                My Problems limits
              </label>
            )}
            {link && <LinkSize length={link.length} />}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
            <span className="flex-1" />
            <Button size="sm" variant={extra === 'qr' ? 'primary' : 'outline'} aria-pressed={extra === 'qr'} onClick={() => setExtra((x) => (x === 'qr' ? null : 'qr'))}>
              <QrCode className="h-3.5 w-3.5" /> QR code
            </Button>
            <Button size="sm" variant={extra === 'embed' ? 'primary' : 'outline'} aria-pressed={extra === 'embed'} onClick={() => setExtra((x) => (x === 'embed' ? null : 'embed'))}>
              <Code2 className="h-3.5 w-3.5" /> Embed
            </Button>
          </div>
          {extra === 'qr' &&
            link &&
            (qrSvg(link) ? (
              <div className="mt-3 flex items-center gap-4">
                <div className="h-40 w-40 shrink-0 rounded-md border border-border bg-white p-1" dangerouslySetInnerHTML={{ __html: qrSvg(link)! }} aria-label="QR code of the link" role="img" />
                <p className="m-0 text-[12px] text-muted">Point a phone camera at it to open the model there. Handy on a slide or a printed plan.</p>
              </div>
            ) : (
              <p className="mb-0 mt-3 text-[12px] text-muted">This link is too long for a QR code. Untick “This view” for a shorter one.</p>
            ))}
          {extra === 'embed' && link && (
            <div className="mt-3">
              <p className="m-0 mb-1.5 text-[12px] text-muted">Paste into a web page: the map opens without the app’s bars, with a link to open it in full.</p>
              <div className="flex gap-2">
                <textarea readOnly value={embedSnippet(link)} onFocus={(e) => e.currentTarget.select()} rows={3} className="field min-w-0 flex-1 resize-none py-1.5 font-mono text-[11.5px]" aria-label="Embed code" />
                <Button size="sm" variant="outline" onClick={() => void copy(embedSnippet(link), 'embed')}>
                  {copied === 'embed' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied === 'embed' ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
          )}
          {edited && !(extras?.x && withEdits) && <p className="mb-0 mt-3 text-[12px] text-warning">Your edits to the model aren’t in the link: it opens the model as published.</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** How long the link is, against what browsers and chat apps keep. */
function LinkSize({ length }: { length: number }) {
  const share = Math.min(1, length / MAX_LINK)
  const over = length > MAX_LINK
  return (
    <div className="mt-1 flex items-center gap-2 text-[11.5px] text-muted" data-testid="share-size">
      <span className="h-1.5 w-32 overflow-hidden rounded-full bg-fg/10">
        <span className={cn('block h-full rounded-full', over ? 'bg-danger' : share > 0.6 ? 'bg-warning' : 'bg-accent')} style={{ width: `${Math.max(2, share * 100)}%` }} />
      </span>
      {length.toLocaleString()} characters
      {over ? ': too long for many apps. Untick something to shorten it.' : length > 1800 ? ' (too long for a QR code)' : ''}
    </div>
  )
}
