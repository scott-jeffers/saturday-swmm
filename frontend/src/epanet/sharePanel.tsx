/**
 * The Share popover: what the link opens (the model, this view, scenarios,
 * saved graphs and limits, read only), how big it is, Copy link, a QR code
 * for short links, and an embed snippet.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Code2, Link2, QrCode, X } from 'lucide-react'
import qrcode from 'qrcode-generator'
import { Button } from '../components/ui'
import { cn } from '../lib/cn'
import { MAX_LINK } from './share'

export type ShareOptions = { model: boolean; view: boolean; scenarios: boolean; saved: boolean; layers: boolean; readOnly: boolean }

/** QR codes hold about 2,900 characters at the lowest error correction; phones read shorter ones far better. */
export const QR_MAX = 1800

export function qrSvg(text: string): string | null {
  if (text.length > QR_MAX) return null
  try {
    const q = qrcode(0, 'L')
    q.addData(text)
    q.make()
    return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  } catch {
    return null
  }
}

export function SharePanel(props: {
  build: (o: ShareOptions, embed: boolean) => Promise<string>
  canModel: { edited: boolean; example: boolean }
  view: string
  scenarios: string | null
  saved: string | null
  /** Added layers and styles, described; null when there are none. */
  layers: string | null
  onCopied: (what: string) => void
  onClose: () => void
}) {
  const [o, setO] = useState<ShareOptions>({ model: true, view: true, scenarios: Boolean(props.scenarios), saved: false, layers: Boolean(props.layers), readOnly: false })
  const [url, setUrl] = useState('')
  const [embedUrl, setEmbedUrl] = useState('')
  const [mode, setMode] = useState<'none' | 'qr' | 'embed'>('none')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    void Promise.all([props.build(o, false), props.build(o, true)]).then(([u, e]) => {
      if (!live) return
      setUrl(u)
      setEmbedUrl(e)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o])
  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && props.onClose()
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose()
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const tooBig = url.length > MAX_LINK
  const share = Math.min(1, url.length / MAX_LINK)
  const qr = useMemo(() => (mode === 'qr' ? qrSvg(url) : null), [mode, url])
  const embedCode = (u: string) => `<iframe src="${u.replace(/"/g, '&quot;')}" width="900" height="600" style="border:0" title="EPANET model"></iframe>`
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      window.prompt('Copy this', text)
    }
    props.onCopied(what)
  }
  const check = (k: keyof ShareOptions, label: string, sub: string | null, disabled = false) => (
    <label className={cn('flex items-start gap-2 py-1 text-[13px]', disabled && 'opacity-50')}>
      <input
        type="checkbox"
        checked={o[k]}
        disabled={disabled}
        onChange={(e) => setO((x) => ({ ...x, [k]: e.target.checked }))}
        className="mt-0.5 h-3.5 w-3.5 accent-[var(--color-accent)]"
        aria-label={label}
      />
      <span>
        {label}
        {sub && <span className="block text-[11.5px] text-muted">{sub}</span>}
      </span>
    </label>
  )
  const kb = (n: number) => `${Math.max(1, Math.round(n / 1000))} KB`
  return (
    <div ref={box} className="absolute right-0 top-full z-50 mt-1 w-[370px] rounded-xl border border-border bg-elevated p-3 shadow-lg" role="dialog" aria-label="Share" data-testid="share-panel">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="m-0 text-[14px] font-semibold">Share</h2>
        <button type="button" onClick={props.onClose} aria-label="Close" className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <input readOnly value={url} onFocus={(e) => e.target.select()} className="h-8 w-full rounded-md border border-border-strong bg-surface px-2 font-mono text-[11.5px]" aria-label="Link" />
      <div className="mt-2 flex gap-1.5">
        <Button size="sm" onClick={() => void copy(url, 'Link copied.')} disabled={!url || tooBig}>
          <Link2 className="h-3.5 w-3.5" /> Copy link
        </Button>
        <Button size="sm" variant={mode === 'qr' ? 'primary' : 'outline'} onClick={() => setMode((m) => (m === 'qr' ? 'none' : 'qr'))} aria-pressed={mode === 'qr'}>
          <QrCode className="h-3.5 w-3.5" /> QR code
        </Button>
        <Button size="sm" variant={mode === 'embed' ? 'primary' : 'ghost'} onClick={() => setMode((m) => (m === 'embed' ? 'none' : 'embed'))} aria-pressed={mode === 'embed'}>
          <Code2 className="h-3.5 w-3.5" /> Embed
        </Button>
      </div>
      {mode === 'qr' && (
        <div className="mt-2 rounded-md border border-border p-2 text-[12px] text-fg-soft">
          {qr ? (
            <div className="mx-auto w-[180px] bg-white [&_svg]:h-auto [&_svg]:w-full" data-testid="share-qr" dangerouslySetInnerHTML={{ __html: qr }} />
          ) : (
            <p className="m-0">
              This link is {kb(url.length)}: too long for a QR code. Untick “The model as it is now” to share {props.canModel.example ? 'the example' : 'the view alone'}, or save the whole project and
              send the file.
            </p>
          )}
        </div>
      )}
      {mode === 'embed' && (
        <div className="mt-2 flex flex-col gap-1.5">
          <textarea
            readOnly
            value={embedCode(embedUrl)}
            rows={3}
            className="rounded-md border border-border-strong bg-surface p-2 font-mono text-[11px]"
            aria-label="Embed code"
            onFocus={(e) => e.target.select()}
          />
          <div>
            <Button size="sm" variant="outline" onClick={() => void copy(embedCode(embedUrl), 'Embed code copied.')} disabled={tooBig}>
              Copy embed code
            </Button>
          </div>
          <p className="m-0 text-[11.5px] text-muted">Embedded, it opens read only without the top bar’s tools, for a web page or a report.</p>
        </div>
      )}
      <div className="mt-3 text-[10.5px] font-semibold uppercase tracking-wide text-muted">The link opens</div>
      {check(
        'model',
        props.canModel.edited ? 'The model as it is now' : props.canModel.example ? 'The example' : 'The model',
        props.canModel.edited ? 'all edits are in the link' : props.canModel.example ? 'a short link: the example as it ships' : null,
        true,
      )}
      {check('view', 'This view', props.view)}
      {props.scenarios && check('scenarios', 'Scenarios', props.scenarios)}
      {props.layers && check('layers', 'Added layers and styles', props.layers)}
      {props.saved && check('saved', 'Saved graphs and problem limits', props.saved)}
      {check('readOnly', 'Read only', 'no Edit or Model setup for whoever opens it')}
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-fg/[0.08]" aria-label="Link size">
        <div className={cn('h-full rounded-full', tooBig ? 'bg-danger' : share > 0.7 ? 'bg-amber-500' : 'bg-accent')} style={{ width: `${Math.max(2, share * 100)}%` }} />
      </div>
      <p className="m-0 mt-1 text-[11.5px] text-muted">
        {tooBig
          ? `${kb(url.length)}: too big for a link (${kb(MAX_LINK)} most apps keep). Save the whole project and send the file instead.`
          : `${kb(url.length)} of the ${kb(MAX_LINK)} a link can hold.`}{' '}
        Old links keep opening as they did.
      </p>
    </div>
  )
}
