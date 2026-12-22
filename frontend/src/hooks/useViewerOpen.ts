/**
 * Open files in the browser viewer: a model, its results, or a review package
 * (.zip). Shared by the start page and the model library.
 */
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useToast } from '../components/ui'
import { noteModelOpened } from '../lib/modelOpen'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { unzip } from '../lib/unzip'
import { lookupCrs } from '../viewer/router'
import { setPref } from '../lib/prefs'
import { setModelSource, setPendingMapShare } from '../lib/shareLink'
import { setCompareTarget } from '../lib/compare'
import { LEGACY_SETTINGS, MANIFEST, MAP_STYLE_PREF, markProjectSaved, readSavedRuns, readView, reportPrint, VIEW_FILE, type ProjectView } from '../viewer/projectZip'
import { EPANET_PATH, epanetFilesIn, handOffToEpanet } from '../epanet/entry'
import { addFiles, addResultSets, adoptGisLayer, unshadedDems, getProject, RAIN_FILE, setCrs, setGisLayersFromFolder, setProjectFiles, ViewerFileError, type ResultSet } from '../viewer/store'

export function useViewerOpen(onOpen: (path: string | null) => void) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()

  return async (incoming: File[], crs: string | undefined, setBusy: (b: boolean) => void): Promise<boolean> => {
    if (!incoming.length) return false
    setBusy(true)
    // A review package (.zip from the desktop app) holds the model, its results and the CRS.
    const files: File[] = []
    // A whole project folder (.zip from the desktop's History, or from Save here): scenarios, storms, versions.
    const folder: Record<string, Uint8Array> = {}
    // Background GIS layers saved with the project (gis/layers.json and their features).
    const gis: Record<string, Uint8Array> = {}
    // A saved project's results (runs/) and the map as it was left (view.json).
    let savedRuns: ResultSet[] = []
    let view: ProjectView | null = null
    for (const f of incoming) {
      if (!/\.zip$/i.test(f.name)) {
        files.push(f)
        continue
      }
      try {
        const entries = (await unzip(await f.arrayBuffer())).filter((e) => !e.name.endsWith('/'))
        // Drop one top folder that holds everything ("Drexel_Campus/…").
        const tops = new Set(entries.map((e) => (e.name.includes('/') ? e.name.split('/')[0] : '')))
        const strip = tops.size === 1 && !tops.has('') ? `${[...tops][0]}/` : ''
        const named = entries.map((e) => ({ ...e, name: e.name.slice(strip.length) }))
        const viewEntry = named.find((e) => e.name === VIEW_FILE)
        if (viewEntry) view = readView(viewEntry.data)
        const runs = readSavedRuns(named, view)
        // Results next to the base model that are also a saved run come in once, as that run.
        const runPrints = new Set(runs.flatMap((r) => (r.rptText != null ? [reportPrint(new TextEncoder().encode(r.rptText))] : [])))
        const dupStems = new Set(
          named.filter((e) => !e.name.includes('/') && /\.rpt$/i.test(e.name) && runPrints.has(reportPrint(e.data))).map((e) => e.name.replace(/\.rpt$/i, '').toLowerCase()),
        )
        savedRuns = [...savedRuns, ...runs]
        for (const e0 of entries) {
          const e = { ...e0, name: e0.name.slice(strip.length) }
          const base = e.name.split('/').pop() ?? e.name
          if (!e.name.includes('/') && /\.(rpt|out)$/i.test(base) && dupStems.has(base.replace(/\.[^.]+$/, '').toLowerCase())) continue
          if (!e.name.includes('/') && /\.ss2d(\.gz)?$/i.test(base)) {
            files.push(new File([e.data as BlobPart], base))
            continue
          }
          if (e.name.includes('/') || (!/\.(inp|rpt|out)$/i.test(base) && !RAIN_FILE.test(base) && base !== 'saturday-swmm-review.json')) {
            // Kept with the project: scenarios, storms, versions, notes, settings. Results, LID reports
            // and other hidden run folders, GIS and source data stay out (GIS layers are added on the map).
            const dirs = e.name.split('/').slice(0, -1)
            if (dirs[0] === 'gis' && /\.(json|geojson|png|tiff?)$/i.test(base)) gis[e.name.slice(4)] = e.data
            if (!/\.(out|rpt)$/i.test(base) && !dirs.some((d) => d.startsWith('.') || d === 'storm-runs') && !['gis', 'source', 'runs'].includes(dirs[0] ?? '')) folder[e.name] = e.data
            continue
          }
          if (base === 'saturday-swmm-review.json') {
            try {
              const m = JSON.parse(new TextDecoder().decode(e.data)) as { crs?: string }
              if (m.crs && !crs) crs = m.crs
            } catch {
              /* ignore a damaged manifest */
            }
          } else if (/\.(inp|rpt|out)$/i.test(base) || RAIN_FILE.test(base)) files.push(new File([e.data as BlobPart], base))
        }
      } catch (err) {
        toast({ title: `Couldn’t read ${f.name}`, description: (err as Error).message, tone: 'danger' })
      }
    }
    if (!files.length) {
      setBusy(false)
      return false
    }
    // An EPANET model opens in the EPANET viewer, never in the SWMM project.
    const epanet = await epanetFilesIn(files)
    if (epanet) {
      handOffToEpanet(epanet)
      setBusy(false)
      navigate(EPANET_PATH)
      return true
    }
    const hadModel = Boolean(getProject())
    let rawDems: { id: string; name: string; file: File }[] = []
    try {
      const { added, ignored } = await addFiles(files)
      if (Object.keys(folder).length && added.some((n) => /\.inp$/i.test(n))) {
        // Open on Base: the editor switches to a scenario when asked.
        // The settings travel in the project manifest; projects saved before December 2026 also
        // (or only) have the hidden .saturday-swmm.json. The manifest wins where both name a key.
        const legacy = folder[LEGACY_SETTINGS]
        const st = folder[MANIFEST]
        delete folder[LEGACY_SETTINGS]
        delete folder[MANIFEST]
        if (st || legacy) {
          try {
            const read = (b: Uint8Array | undefined) => (b ? (JSON.parse(new TextDecoder().decode(b)) as Record<string, unknown>) : {})
            const j = { ...read(legacy), ...read(st) }
            // The project's CRS and map style travel in its settings.
            if (typeof j.crs === 'string' && j.crs && !crs) crs = j.crs
            setPref(MAP_STYLE_PREF, j.map_style && typeof j.map_style === 'object' ? JSON.stringify(j.map_style) : '{}')
            j.active_scenario = 'base'
            folder[MANIFEST] = new TextEncoder().encode(JSON.stringify(j, null, 1))
          } catch {
            /* a damaged settings file is dropped */
          }
        }
        await setProjectFiles(folder)
        // The results it was saved with, and the map as it was left.
        if (savedRuns.length) await addResultSets(savedRuns)
        if (view) {
          const { run: _r, compare, ...map } = view
          void _r
          const p = getProject()
          setCompareTarget(compare && p?.results.some((r) => r.id === compare) ? compare : null, 'This browser')
          if (Object.keys(map).length) setPendingMapShare(map)
        }
        if (gis['layers.json']) {
          try {
            const manifest = JSON.parse(new TextDecoder().decode(gis['layers.json'])) as unknown
            // Terrain that comes as a GeoTIFF only (a project an AI made): shaded below, once the CRS is set.
            rawDems = unshadedDems(manifest, gis)
            const shadeLater = new Set(rawDems.map((d) => d.name))
            const skipped = (await setGisLayersFromFolder(manifest, (rel) => gis[rel])).filter((n) => !shadeLater.has(n))
            if (skipped.length) toast({ title: 'Some background layers stay out', description: `${skipped.join(', ')}: their files aren’t in the project.` })
          } catch {
            /* a damaged layer list: open the model without its layers */
          }
        }
        // Opened from a .zip on the computer: that file is what's saved.
        markProjectSaved()
      }
      if (ignored.length) toast({ title: 'Skipped files', description: `${ignored.join(', ')}: Saturday-SWMM Online reads .inp, .rpt and .out files, 2D mesh files (.2dm) and rain files (.dat).`, tone: 'danger' })
      if (!added.length) return false
      if (crs) {
        const row = await lookupCrs(crs).catch(() => null)
        if (row) await setCrs(`EPSG:${row[0]}`, row[3])
      }
      for (const d of rawDems) {
        try {
          const { addDemFile } = await import('../viewer/siteData')
          const layer = await addDemFile(d.file)
          // Under the other layers, by the name and id its maker gave it.
          await adoptGisLayer(layer.id, d.id, { name: d.name, z_order: -1 })
        } catch (e) {
          toast({ title: `${d.name} stays off the map`, description: (e as Error).message })
        }
      }
      const newModel = files.some((f) => /\.inp$/i.test(f.name))
      if (newModel) {
        noteModelOpened()
        // A model from the computer: no link can reach it. An example or library model notes itself after.
        setModelSource(null)
      }
      onOpen('browser')
      invalidateProjectQueries(qc)
      void qc.invalidateQueries()
      const p = getProject()!
      toast({
        title: newModel ? `Opened ${p.inpName}` : `Added ${added.join(', ')}`,
        description: !newModel && added.every((n) => RAIN_FILE.test(n)) ? 'Rain gages that read it now show its rainfall.' : p.results[0]?.outName ? 'Results loaded: colours on the map show peak depth and flow.' : 'Add the .rpt and .out from a run to see results.',
        tone: 'success',
      })
      if (newModel || !hadModel) navigate('/map')
      return true
    } catch (e) {
      toast({ title: 'Couldn’t open those files', description: e instanceof ViewerFileError ? e.message : (e as Error).message, tone: 'danger' })
      return false
    } finally {
      setBusy(false)
    }
  }
}
