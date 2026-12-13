/**
 * The header's Share button (Saturday-SWMM Online): copies a link that opens the
 * same example or library model, with the map as it is now. A model opened from
 * the computer can't be reached by a link, so for it the button is greyed out.
 */
import { Check, Copy, Share2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { cn } from '../lib/cn'
import { fingerprint } from '../lib/fingerprint'
import { getPref } from '../lib/prefs'
import { collectMapShare, encodeShare, getModelSource, shareUrl, useModelSourcePref, type ShareGisLayer, type ShareState } from '../lib/shareLink'
import { baseInpText, getProject, getVersion, subscribe } from '../viewer/store'
import { Button, Dialog, DialogContent, Tooltip, useToast } from './ui'

/** What the button can share now, or why not. */
function shareability() {
  const p = getProject()
  const src = getModelSource(p?.inpName)
  if (!p || !src) return { src: null, edited: false }
  return { src, edited: src.fp !== fingerprint(baseInpText(p) ?? '') }
}

/** Everything a link carries, from the model open now and the map. */
function currentShareState(): ShareState | null {
  const p = getProject()
  const { src } = shareability()
  if (!p || !src) return null
  const state: ShareState = { m: src.m, ...collectMapShare() }
  const shown = p.results[0]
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

const btn = 'inline-flex h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium'

export function ShareButton({ compact = false }: { compact?: boolean }) {
  const { toast } = useToast()
  useSyncExternalStore(subscribe, getVersion)
  useModelSourcePref()
  const { src, edited } = shareability()
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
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

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      toast({ title: 'Couldn’t copy the link', description: 'Select it and copy it by hand.', tone: 'danger' })
    }
  }

  const open = async () => {
    const state = currentShareState()
    if (!state) return
    const url = shareUrl(await encodeShare(state))
    setLink(url)
    setCopied(false)
    void copy(url)
  }

  return (
    <>
      <Tooltip content="Copy a link that opens this model with this map view">
        <button type="button" aria-label="Share" onClick={() => void open()} className={cn(btn, 'text-fg-soft hover:bg-fg/5')}>
          <Share2 className="h-3.5 w-3.5" />
          {!compact && <span className="max-lg:hidden">Share</span>}
        </button>
      </Tooltip>
      <Dialog open={link != null} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent title="Share this view" description="Anyone with the link opens this model with the same layers, styles, view, runs and time step.">
          <div className="flex gap-2">
            <input
              readOnly
              value={link ?? ''}
              onFocus={(e) => e.currentTarget.select()}
              className="field h-8 min-w-0 flex-1 font-mono text-[12px]"
              aria-label="Share link"
            />
            <Button size="sm" variant="primary" onClick={() => link && void copy(link)}>
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          {edited && <p className="mb-0 mt-3 text-[12px] text-warning">Your edits to the model aren’t in the link: it opens the model as published.</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}
