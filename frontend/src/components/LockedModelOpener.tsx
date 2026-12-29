/**
 * Opens a private model from a `#/?locked=…` link (see lib/lockedModel.ts): a sign-in
 * screen covers the app, the typed username and password unlock the model in this
 * browser, and it opens on the map like any other. Nothing is listed or indexed, and the
 * username and password are never stored or sent anywhere. When the model's owner left a
 * notice, it is on the sign-in screen and the button that opens the model says it was read.
 */
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, Lock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useViewerOpen } from '../hooks/useViewerOpen'
import { setPref } from '../lib/prefs'
import { setCompareTarget } from '../lib/compare'
import { LockedModelError, lockedSite, noticeOf, readLock, unlockModel, type LockCache, type LockedHeader } from '../lib/lockedModel'
import { addGisVectorLayer, addGisWebLayer, getProject, makeCurrent, patchGisLayer, setProjectFiles, setProjectLocked, setResultTwoD, setStormLocally, updateResult } from '../viewer/store'
import { Button, useToast } from './ui'

const field = 'field mt-1 w-full'
const label = 'block text-[12px] font-medium text-fg-soft'

/** The `locked=` value in an address's hash route, if any. */
export function lockedParamOf(hash: string): string | null {
  const q = hash.indexOf('?')
  return q < 0 ? null : new URLSearchParams(hash.slice(q + 1)).get('locked')
}

const atStart = typeof window === 'undefined' ? null : lockedParamOf(window.location.hash)
/** The link the page opened with is read once: the app can remount this component later. */
let startTaken = false

export function LockedModelOpener({ onOpen }: { onOpen: (path: string | null) => void }) {
  const qc = useQueryClient()
  const { toast } = useToast()
  const navigate = useNavigate()
  const location = useLocation()
  const openFiles = useViewerOpen(onOpen)
  const fromRoute = new URLSearchParams(location.search).get('locked')
  const [param, setParam] = useState<string | null>(() => {
    if (startTaken) return null
    startTaken = true
    return atStart
  })
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const cache = useRef<LockCache & { site?: string }>({})
  const [notice, setNotice] = useState<{ site: string; text: string[] } | null>(null)

  useEffect(() => {
    if (fromRoute) setParam(fromRoute)
  }, [fromRoute])

  const site = lockedSite(param)
  useEffect(() => {
    if (param && !site) {
      toast({ title: 'Couldn’t read that private link', description: 'It may have been cut short when it was copied. Ask for the link again.', tone: 'danger' })
      setParam(null)
      navigate(getProject() ? '/map' : '/', { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [param, site])
  // The owner's notice shows with the form. If it can't be read yet, opening the model tries again.
  useEffect(() => {
    if (!site) return
    let on = true
    const c: LockCache & { site?: string } = cache.current.site === site ? cache.current : (cache.current = { site })
    readLock(site, c).then(
      (lock) => on && setNotice({ site, text: noticeOf(lock) }),
      () => {},
    )
    return () => {
      on = false
    }
  }, [site])
  if (!param || !site) return null

  const noticeText = notice?.site === site ? notice.text : null

  const close = () => {
    setParam(null)
    setPassword('')
    navigate(getProject() ? '/map' : '/', { replace: true })
  }

  const open = async () => {
    if (!user || !password || busy) return
    setErr(null)
    if (cache.current.site !== site) cache.current = { site }
    try {
      if (!noticeText) {
        const text = noticeOf(await readLock(site, cache.current))
        setNotice({ site, text })
        if (text.length) return // the notice is on screen now; the next press opens the model
      }
      setBusy('Downloading the encrypted model')
      const pkg = await unlockModel(site, user.trim(), password, cache.current, (mb) => setBusy(`Downloading the encrypted model (${mb.toFixed(0)} MB)`))
      setBusy('Opening the model')
      const h: LockedHeader = pkg.header
      const file = (name: string) => new File([pkg.files.get(name)!], name)
      const first = [h.inp, ...h.runs.flatMap((r) => [r.rpt, r.out].filter((x): x is string => !!x)), ...(h.ss2d ? [h.ss2d] : [])]
      const ok = await openFiles(first.map(file), h.crs, () => {})
      const p = getProject()
      if (!ok || !p) throw new LockedModelError('The model opened with errors. Ask for a new link.')
      // The storm library (storms/…), so each run sits in its own storm column of Runs.
      const library: Record<string, Uint8Array> = {}
      for (const [name, bytes] of pkg.files) if (name.startsWith('storms/')) library[name] = bytes
      if (Object.keys(library).length) {
        await setProjectFiles(library)
        ;(await import('../viewer/py/backend')).forgetSync()
      }
      // Each run by its storm, with its own 2D results, the first one shown.
      let shown: string | undefined
      let shownStorm: { id: string; name: string } | undefined
      for (const r of h.runs) {
        const set = p.results.find((x) => x.rptName === r.rpt)
        if (!set) continue
        await updateResult(set.id, { label: r.label, scenarioId: 'base', scenarioName: 'Base', ...(r.storm ? { stormId: r.storm, stormName: r.storm_name ?? r.label } : {}) })
        if (r.ss2d && pkg.files.has(r.ss2d)) await setResultTwoD(set.id, file(r.ss2d))
        if (!shown && r.storm) shownStorm = { id: r.storm, name: r.storm_name ?? r.label }
        shown ??= set.id
      }
      if (shown) await makeCurrent(shown)
      // The storm list's tick follows the run on show.
      if (shownStorm && library['storms/storms.json']) await setStormLocally(shownStorm)
      await setProjectLocked({ title: h.title, subtitle: h.subtitle, site })
      // Background layers, bottom first. One that won't read is skipped; the model still opens.
      let skipped = 0
      if (h.layers?.length) setBusy('Adding map layers')
      for (const g of h.layers ?? []) {
        try {
          if (g.web) await addGisWebLayer(g.name, g.web, { visible: g.visible ?? true, opacity: g.opacity, group: g.group })
          else if (g.file && pkg.files.has(g.file)) {
            const fc = JSON.parse(new TextDecoder().decode(pkg.files.get(g.file)!))
            const layer = await addGisVectorLayer(g.name, fc, { visible: g.visible ?? true, style: g.style, group: g.group })
            if (g.opacity != null) await patchGisLayer(layer.id, { opacity: g.opacity })
          } else skipped++
        } catch {
          skipped++
        }
      }
      // The basemap the package asks for, taken by the map when it opens this model.
      if (h.basemap) setPref('map-open-basemap', h.basemap)
      setCompareTarget(null, 'This browser')
      await qc.invalidateQueries()
      cache.current = {}
      setParam(null)
      setPassword('')
      toast({ title: h.title, description: h.subtitle ?? 'Private model, opened in this browser only.' })
      if (skipped) toast({ title: `${skipped} map ${skipped === 1 ? 'layer' : 'layers'} couldn’t be read`, description: 'The model opened without them.', tone: 'danger' })
      navigate('/map', { replace: true })
    } catch (e) {
      setErr(e instanceof LockedModelError ? e.message : `Couldn’t open the model: ${(e as Error).message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="fixed inset-0 z-[45] flex items-center justify-center bg-surface p-4" role="dialog" aria-modal="true" aria-labelledby="locked-title">
      <form
        className={`max-h-full w-full overflow-y-auto ${noticeText?.length ? 'max-w-[460px]' : 'max-w-[360px]'}`}
        onSubmit={(e) => {
          e.preventDefault()
          void open()
        }}
      >
        <div className="mb-3 flex items-center gap-2">
          <Lock className="h-4 w-4 text-accent" aria-hidden />
          <h1 id="locked-title" className="m-0 text-[17px] font-semibold text-fg">Private model</h1>
        </div>
        <p className="m-0 mb-4 text-[13px] leading-snug text-muted">
          Sign in to open it. The model is encrypted and opens in this browser only with the right username and password.
        </p>
        {!!noticeText?.length && (
          <section aria-label="Notice from the model’s owner" className="mb-4 flex flex-col gap-2 rounded-lg border border-border bg-elevated p-3 text-[13px] leading-relaxed text-fg-soft">
            {noticeText.map((p) => (
              <p key={p} className="m-0">
                {p}
              </p>
            ))}
          </section>
        )}
        <label className={label}>
          Username
          <input className={field} autoComplete="username" spellCheck={false} value={user} onChange={(e) => setUser(e.target.value)} disabled={!!busy} autoFocus />
        </label>
        <label className={`${label} mt-3`}>
          Password
          <input className={field} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!!busy} />
        </label>
        {err && (
          <p className="m-0 mt-3 text-[12px] text-danger" role="alert">
            {err}
          </p>
        )}
        {busy && (
          <p className="m-0 mt-3 flex items-center gap-2 text-[12px] text-muted" role="status" aria-live="polite">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            {busy}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={close} disabled={!!busy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={!user || !password || !!busy}>
            {noticeText?.length ? 'I understand, open model' : 'Open model'}
          </Button>
        </div>
      </form>
    </div>
  )
}
