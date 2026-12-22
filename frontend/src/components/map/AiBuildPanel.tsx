/**
 * Beside the map when the open project came from an AI (ai-build.json): what it
 * found, estimated or couldn't get, the person's verdict on each layer, and the
 * review as text to paste back to the AI.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Check, ChevronDown, ClipboardCopy, Eye, EyeOff, ListChecks, X } from 'lucide-react'
import { Button, useToast } from '../ui'
import { cn } from '../../lib/cn'
import { BUILD_FILE, readBuild, readReview, REVIEW_FILE, reviewable, reviewProgress, reviewText, type AiReview, type BuildStatus, type Verdict } from '../../lib/aiRequest/build'
import { getProject, getVersion, patchGisLayer, setProjectFile, subscribe } from '../../viewer/store'

const dec = new TextDecoder()
const STATUS: Record<BuildStatus, { label: string; cls: string }> = {
  found: { label: 'Found', cls: 'text-success' },
  estimated: { label: 'Estimated', cls: 'text-warning' },
  missing: { label: 'Missing', cls: 'text-danger' },
  skipped: { label: 'Skipped', cls: 'text-muted' },
}

/** On a phone the panel would cover the map it is about. */
const wide = () => window.innerWidth >= 768

export function AiBuildPanel({ onLayersChanged }: { onLayersChanged: () => void }) {
  useSyncExternalStore(subscribe, getVersion)
  const files = getProject()?.projectFiles
  const raw = files?.[BUILD_FILE]
  const build = useMemo(() => (raw ? readBuild(dec.decode(raw)) : null), [raw])
  const [review, setReview] = useState<AiReview>(() => readReview(null))
  const [open, setOpen] = useState(wide)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const { toast } = useToast()

  // A new project from the AI starts with its own saved review, or none.
  useEffect(() => {
    const saved = getProject()?.projectFiles?.[REVIEW_FILE]
    setReview(readReview(saved ? dec.decode(saved) : null))
    setOpen(wide())
    setExpanded(null)
    setCopied(false)
  }, [raw])

  const timer = useRef(0)
  const pending = useRef<AiReview | null>(null)
  const flush = () => {
    clearTimeout(timer.current)
    if (pending.current && getProject()?.projectFiles?.[BUILD_FILE]) void setProjectFile(REVIEW_FILE, new TextEncoder().encode(JSON.stringify(pending.current, null, 1)))
    pending.current = null
  }
  useEffect(() => flush, [])
  const change = (next: AiReview) => {
    setReview(next)
    setCopied(false)
    pending.current = next
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 500)
  }
  if (!build) return null

  const { done, total, fixes } = reviewProgress(build, review)
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="map-overlay pointer-events-auto absolute right-inset-3 top-16 z-30 flex items-center gap-1.5 px-3 py-1.5 text-[12.5px] text-fg">
        <ListChecks className="h-4 w-4 text-accent" aria-hidden /> AI review {done}/{total}
      </button>
    )

  const verdict = (id: string, v: Verdict) => {
    const had = review.layers[id]
    change({ ...review, layers: { ...review.layers, [id]: { ...had, verdict: had?.verdict === v ? undefined : v } } })
    if (v === 'fix') setExpanded(id)
  }
  const layers = getProject()?.gisLayers ?? []
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reviewText(build, review))
      setCopied(true)
    } catch {
      toast({ title: 'Couldn’t copy', description: 'Your browser blocked the clipboard. Allow it for this site and try again.', tone: 'danger' })
    }
  }
  const skipped = build.layers.filter((l) => l.status === 'skipped')

  return (
    <div className="map-overlay pointer-events-auto absolute right-inset-3 top-16 z-30 flex max-h-[calc(100%-9rem)] w-[21rem] max-w-[calc(100%-1.5rem)] flex-col p-0 text-[13px]" role="region" aria-label="AI review">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <ListChecks className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-sm font-semibold text-fg">{build.stage === 'layers' ? 'Check the layers' : 'Check the model'}</h2>
          <p className="m-0 text-[11.5px] text-muted">
            {done} of {total} checked{fixes ? `, ${fixes} to fix` : ''}. {build.stage === 'layers' ? 'Nothing to run yet.' : ''}
          </p>
        </div>
        <button type="button" aria-label="Hide the AI review" onClick={() => setOpen(false)} className="rounded p-0.5 text-muted hover:text-fg">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4">
        <ul className="m-0 list-none p-0">
          {reviewable(build).map((l) => {
            const v = review.layers[l.id]
            const gis = l.gisLayer ? layers.find((g) => g.id === l.gisLayer) : undefined
            const isOpen = expanded === l.id
            return (
              <li key={l.id} className="border-b border-border py-2.5 last:border-b-0">
                <div className="flex items-start gap-2">
                  <button type="button" aria-expanded={isOpen} onClick={() => setExpanded(isOpen ? null : l.id)} className="min-w-0 flex-1 text-left">
                    <span className="flex items-center gap-1 text-[13px] font-medium text-fg">
                      <span className="truncate">{l.label}</span>
                      <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-muted transition-transform', isOpen && 'rotate-180')} aria-hidden />
                    </span>
                    <span className="block text-[11.5px] text-muted">
                      <span className={cn('font-medium', STATUS[l.status].cls)}>{STATUS[l.status].label}</span>
                      {l.count !== undefined && `, ${l.count.toLocaleString()}`}
                      {l.estimated ? `, ${l.estimated.toLocaleString()} with estimates` : ''}
                    </span>
                  </button>
                  {gis && (
                    <button
                      type="button"
                      aria-label={`${gis.visible ? 'Hide' : 'Show'} ${l.label} on the map`}
                      onClick={() => void patchGisLayer(gis.id, { visible: !gis.visible }).then(onLayersChanged)}
                      className="rounded p-1 text-muted hover:bg-fg/[0.06] hover:text-fg"
                    >
                      {gis.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                    </button>
                  )}
                </div>
                {isOpen && (
                  <div className="mt-1.5 space-y-1 text-[12px] leading-relaxed text-fg-soft">
                    {l.source && (
                      <p className="m-0 break-words">
                        {l.url ? (
                          <a href={l.url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent hover:underline">{l.source}</a>
                        ) : l.source}
                      </p>
                    )}
                    {l.note && <p className="m-0 break-words">{l.note}</p>}
                    <textarea
                      className="field mt-1 min-h-14 w-full py-1.5 text-[12px]"
                      aria-label={`Note about ${l.label}`}
                      placeholder="What should change?"
                      value={v?.note ?? ''}
                      onChange={(e) => change({ ...review, layers: { ...review.layers, [l.id]: { ...v, note: e.target.value } } })}
                    />
                  </div>
                )}
                <div className="mt-1.5 flex gap-1.5" role="group" aria-label={`Verdict on ${l.label}`}>
                  {([['ok', l.status === 'missing' ? 'Go without it' : 'Looks right'], ['fix', 'Needs a fix']] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={v?.verdict === id}
                      onClick={() => verdict(l.id, id)}
                      className={cn(
                        'h-6 rounded-md border px-2 text-[11.5px]',
                        v?.verdict === id ? (id === 'ok' ? 'border-success bg-success/10 font-medium text-success' : 'border-warning bg-warning/10 font-medium text-warning') : 'border-border text-fg-soft hover:text-fg',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </li>
            )
          })}
        </ul>
        {build.questions.length > 0 && (
          <section className="border-t border-border py-3">
            <h3 className="m-0 mb-1.5 text-[12px] font-semibold text-fg">The AI asks</h3>
            {build.questions.map((q) => (
              <label key={q.id} className="mb-2 block text-[12px] text-fg-soft">
                {q.text}
                <input className="field mt-1 h-7 w-full text-[12px]" value={review.answers[q.id] ?? ''} onChange={(e) => change({ ...review, answers: { ...review.answers, [q.id]: e.target.value } })} />
              </label>
            ))}
          </section>
        )}
        {build.assumptions.length > 0 && (
          <section className="border-t border-border py-3">
            <h3 className="m-0 mb-1 text-[12px] font-semibold text-fg">Assumed</h3>
            <ul className="m-0 list-disc pl-4 text-[12px] leading-relaxed text-fg-soft">{build.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </section>
        )}
        {build.notes && <p className="m-0 whitespace-pre-wrap border-t border-border py-3 text-[12px] leading-relaxed text-fg-soft">{build.notes}</p>}
        {skipped.length > 0 && <p className="m-0 border-t border-border py-3 text-[11.5px] text-muted">Left out: {skipped.map((l) => l.label.toLowerCase()).join(', ')}.</p>}
        <textarea
          className="field mb-3 min-h-14 w-full py-1.5 text-[12px]"
          aria-label="Anything else for the AI"
          placeholder="Anything else for the AI"
          value={review.comments}
          onChange={(e) => change({ ...review, comments: e.target.value })}
        />
      </div>
      <div className="border-t border-border px-4 py-3">
        <Button variant="primary" className="w-full justify-center" onClick={() => void copy()}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <ClipboardCopy className="h-4 w-4" aria-hidden />} {copied ? 'Copied' : 'Copy review'}
        </Button>
        <p className="m-0 mt-1 text-[11.5px] text-muted">{copied ? 'Paste it into the same conversation with your AI.' : 'Paste it back to your AI when you’re done.'}</p>
      </div>
    </div>
  )
}
