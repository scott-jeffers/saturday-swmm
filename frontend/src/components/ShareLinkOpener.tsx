/**
 * Opens a share link (Saturday-SWMM Online) wherever it lands: `#/map?share=…`, or the
 * older `#/?share=…`. The page under it never shows: a loading screen covers the app
 * until the model is open and its view is back, then the map is there.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useViewerOpen } from '../hooks/useViewerOpen'
import { setCompareTarget } from '../lib/compare'
import { fingerprint } from '../lib/fingerprint'
import { takeLinkExtras } from '../lib/shareExtras'
import { decodeShare, getModelSource, setModelSource, setPendingMapShare, type ShareState } from '../lib/shareLink'
import { EXAMPLES, isExample, openExample } from '../viewer/examples'
import { fetchLibraryFiles } from '../viewer/library'
import { addGisWebLayer, baseInpText, getProject, makeCurrent, patchGisLayer } from '../viewer/store'
import { AlertDialog, useToast } from './ui'

/** The `share=` value in an address's hash route, if any. */
export function shareParamOf(hash: string): string | null {
  const q = hash.indexOf('?')
  return q < 0 ? null : new URLSearchParams(hash.slice(q + 1)).get('share')
}

/** The link the page was opened with, read before any redirect can drop it. */
const atStart = typeof window === 'undefined' ? null : shareParamOf(window.location.hash)
/** The link being opened: React may run an effect twice for one link. */
let handled = ''

const fileName = (s: ShareState) => {
  if ('e' in s.m) return isExample(s.m.e) ? EXAMPLES[s.m.e][0].split('/').pop()! : ''
  return s.m.l.path.split('/').pop()!
}

export function ShareLinkOpener({ onOpen }: { onOpen: (path: string | null) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const openFiles = useViewerOpen(onOpen)
  const [opening, setOpening] = useState<ShareState | null>(null)
  const [confirm, setConfirm] = useState<ShareState | null>(null)
  const [pending, setPending] = useState<string | null>(atStart)
  /** Reading the link (before the model starts to open). */
  const [reading, setReading] = useState(atStart != null)

  // A link pasted into the address bar of an open tab.
  const fromRoute = new URLSearchParams(location.search).get('share')
  useEffect(() => {
    if (fromRoute && fromRoute !== handled) {
      setReading(true)
      setPending(fromRoute)
    }
  }, [fromRoute])

  const openShared = async (s: ShareState) => {
    setOpening(s)
    try {
      const take = (files: File[], crs?: string) => openFiles(files, crs, () => {})
      let ok = false
      if ('e' in s.m) {
        if (!isExample(s.m.e)) {
          toast({ title: 'That example isn’t here any more', description: 'The link names an example this version doesn’t have.', tone: 'danger' })
          navigate('/', { replace: true })
          return
        }
        ok = await openExample(s.m.e, take, qc)
      } else {
        const l = s.m.l
        const files = await fetchLibraryFiles(l.repo, l.branch, { p: l.path, rpt: l.rpt, out: l.out }, (mb) =>
          toast({ title: 'Results left on GitHub', description: `The .out is ${mb.toFixed(0)} MB, too big to load in a browser tab. Opened the model and its report.` }),
        )
        ok = await take(files)
        const p = getProject()
        if (ok && p) setModelSource({ m: s.m, inp: p.inpName, fp: fingerprint(baseInpText() ?? '') }, baseInpText() ?? '')
      }
      const p = getProject()
      if (!ok || !p) return
      // The run shown and the run compared with, by their names.
      const shown = s.r ? p.results.find((r) => r.label === s.r) : undefined
      if (shown) await makeCurrent(shown.id)
      const compared = s.k ? p.results.find((r) => r.label === s.k && r.id !== shown?.id) : undefined
      setCompareTarget(compared?.id ?? null, 'This browser')
      // Background layers: the model's own by name (two can share one: matched in order),
      // web layers the sender added by address.
      const seen = new Map<string, number>()
      for (const g of s.g ?? []) {
        try {
          const nth = seen.get(g.n) ?? 0
          seen.set(g.n, nth + 1)
          const have = getProject()?.gisLayers?.filter((x) => x.name === g.n)[nth]
          if (have) await patchGisLayer(have.id, { visible: g.v, ...(g.o != null ? { opacity: g.o } : {}), ...(g.s ? { style: g.s } : {}) })
          else if (g.w) await addGisWebLayer(g.n, g.w, { visible: g.v, opacity: g.o })
        } catch {
          /* the view still opens without it */
        }
      }
      // The sender's edits, saved graphs and profiles, and Problems limits.
      try {
        const notes = await takeLinkExtras(s, s.x ? baseInpText() : null)
        for (const n of notes) toast({ title: 'Shared model', description: n })
      } catch (e) {
        toast({ title: 'Opened without the sender’s extras', description: (e as Error).message, tone: 'danger' })
      }
      await qc.invalidateQueries()
      // A link with no view of its own opens the way the example does (EXAMPLE_VIEW).
      const view = { c: s.c, p: s.p, s: s.s, h: s.h, f: s.f, sv: s.sv, t: s.t }
      if (Object.values(view).some((v) => v !== undefined)) setPendingMapShare(view)
      navigate('/map', { replace: true })
    } catch (e) {
      toast({ title: 'Couldn’t open the shared model', description: (e as Error).message, tone: 'danger' })
      navigate(getProject() ? '/map' : '/', { replace: true })
    } finally {
      setOpening(null)
    }
  }

  useEffect(() => {
    // Mounted again (the app shell re-mounts while a project restores) with the link already
    // opened: nothing to read, so don't leave the cover up.
    if (pending && pending === handled) {
      setPending(null)
      setReading(false)
      return
    }
    if (!pending) return
    handled = pending
    setPending(null)
    setReading(true)
    void decodeShare(pending).then((s) => {
      setReading(false)
      if (!s) {
        toast({ title: 'Couldn’t read that share link', description: 'It may have been cut short when it was copied. Ask for the link again.', tone: 'danger' })
        navigate(getProject() ? '/map' : '/', { replace: true })
        return
      }
      // Work of their own in this browser (not an untouched example): ask before replacing it.
      const p = getProject()
      const src = getModelSource(p?.inpName)
      if (p && !(src && src.fp === fingerprint(baseInpText() ?? ''))) {
        navigate('/map', { replace: true })
        setConfirm(s)
      } else void openShared(s)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending])

  // Covers the app from the first frame of a link until the map is ready.
  const covering = reading || opening != null
  return (
    <>
      {covering && (
        <div className="fixed inset-0 z-[45] flex items-center justify-center bg-surface" role="status" aria-live="polite">
          <div className="flex flex-col items-center gap-3 text-center">
            <Loader2 className="h-7 w-7 animate-spin text-accent" aria-hidden />
            <p className="m-0 text-[15px] font-semibold text-fg">Opening the shared model</p>
            {opening && fileName(opening) && <p className="m-0 text-[13px] text-muted">{fileName(opening)}</p>}
          </div>
        </div>
      )}
      <AlertDialog
        open={confirm != null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Open the shared model?"
        description={`It takes the place of ${getProject()?.inpName ?? 'the model open'} in this browser. Save that first if you want to keep your changes.`}
        confirmLabel="Open shared model"
        cancelLabel="Keep mine"
        danger={false}
        onConfirm={() => {
          const s = confirm
          setConfirm(null)
          if (s) void openShared(s)
        }}
      />
    </>
  )
}
