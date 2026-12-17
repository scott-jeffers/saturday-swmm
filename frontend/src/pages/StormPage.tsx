import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, CloudRain, Play } from 'lucide-react'
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '../api/client'
import { ensureCrs, projectToWgs84 } from '../lib/projection'
import { noaaDepth, useAddDesignStorms, type DesignSettings } from '../components/StormLibraryPanel'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { ClimatePanel, type AdjustmentRow, type ModelAdjustment } from '../components/storm/ClimatePanel'
import { LocationPicker } from '../components/storm/LocationPicker'
import { Button, Panel, Switch, useToast } from '../components/ui'
import type { GageRain } from '../lib/gageRain'
import { DEFAULT_RAIN_VIEW, FormSection, GagesChart, guessInterval, Hyetograph, RainNav, rainSummary, rainViewOf, StormsView, toRainPoints, TwoPane, ViewHeader, type RainPoint, type RainView } from '../components/storm/RainParts'
import { cn } from '../lib/cn'
import { ManualLink } from '../components/ManualLink'
import { MANUAL } from '../lib/manual'
import { GageStrip, RainGageList, type GageInfo, type GageSave } from '../components/storm/RainGageList'
import { SaveToModel } from '../components/storm/SaveToModel'
import {
  builtInCurve,
  buildClimateDatBody,
  calculateHyetograph,
  chicagoError,
  DEFAULT_CHICAGO,
  type ChicagoParams,
  type StormCategory,
  defaultSimulationYear,
  hourlyToStormSteps,
  listStormSubTypes,
  minutesToSwmmInterval,
  parseNoaaPfds,
  parseOpenMeteoResponse,
  parseSwmmDatFile,
  resolveDateRange,
  suggestedOpenMeteoFilename,
  toSwmmDatFile,
  type CalculationResult,
  type NoaaReturnPeriodData,
  type OpenMeteoHourlyJson,
  type ParsedOpenMeteoClimate,
} from '../lib/storm'

export function StormPage({ projectPath }: { projectPath: string }) {
  const { toast } = useToast()
  const queryClient = useQueryClient()

  // ?tab=gages|design|record|climate opens that view (links from Simulation options → Climate); no tab is Storms.
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const tabParam = searchParams.get('tab')
  const view = rainViewOf(tabParam)
  const setView = (v: RainView) => {
    const next = new URLSearchParams(searchParams)
    if (v === DEFAULT_RAIN_VIEW) next.delete('tab')
    else next.set('tab', v)
    next.delete('storm')
    setSearchParams(next, { replace: true })
  }
  /** Storms, with one storm picked (after adding it). */
  const showStorm = (id: string) => {
    const next = new URLSearchParams(searchParams)
    next.delete('tab')
    next.set('storm', id)
    setSearchParams(next, { replace: true })
  }

  const [lat, setLat] = useState(39.0)
  const [lon, setLon] = useState(-77.0)
  // Start at the model's own location: NOAA depths for the wrong place are a
  // silent design error, so never default to a fixed city.
  const locatedRef = useRef(false)
  const project = useQuery({ queryKey: ['project'], queryFn: api.currentProject })
  const stormNetwork = useQuery({
    queryKey: ['network', projectPath, project.data?.crs ?? ''],
    queryFn: () => api.getNetwork(project.data?.crs ?? undefined),
    enabled: Boolean(project.data?.crs),
  })
  useEffect(() => {
    if (locatedRef.current) return
    const crs = project.data?.crs
    const b = stormNetwork.data?.bounds
    // A guessed coordinate system can put the model on another continent.
    if (project.data && !project.data.crs_confirmed) return
    if (!crs || !b || !Number.isFinite(b.minx) || !Number.isFinite(b.maxx)) return
    try {
      ensureCrs(crs, project.data?.crs_proj4)
      const [lng, la] = projectToWgs84((b.minx + b.maxx) / 2, (b.miny + b.maxy) / 2, crs)
      if (Number.isFinite(lng) && Number.isFinite(la) && Math.abs(la) <= 90 && Math.abs(lng) <= 180) {
        locatedRef.current = true
        setLat(Number(la.toFixed(5)))
        setLon(Number(lng.toFixed(5)))
      }
    } catch {
      /* unknown CRS: keep the default and let the user move the pin */
    }
  }, [project.data, project.data?.crs, project.data?.crs_proj4, stormNetwork.data?.bounds])
  const [noaaLoading, setNoaaLoading] = useState(false)
  const [noaaError, setNoaaError] = useState<string | null>(null)
  const [noaaData, setNoaaData] = useState<NoaaReturnPeriodData[] | null>(null)
  const [noaaSeries, setNoaaSeries] = useState<'pds' | 'ams'>('pds')
  /** Return periods to add, and the one on show (null: the typed depth). */
  const [chosen, setChosen] = useState<number[]>([2, 10, 100])
  const [focusRp, setFocusRp] = useState<number | null>(10)
  const [afterHours, setAfterHours] = useState(12)

  const [category, setCategory] = useState<StormCategory>('SCS')
  const subTypes = listStormSubTypes[category]
  // Type II covers most of the US, so it is the usual SCS choice.
  const [subType, setSubType] = useState(subTypes.includes('Type II') ? 'Type II' : (subTypes[0] ?? ''))
  const [durationHr, setDurationHr] = useState(24)
  /** IDF inputs for a Chicago storm (Purple-Roof's defaults). */
  const [chicago, setChicago] = useState<ChicagoParams>(DEFAULT_CHICAGO)
  const [timeStepMin, setTimeStepMin] = useState(5)
  const [depthUnits, setDepthUnits] = useState<'us' | 'metric'>('us')
  const [totalDepth, setTotalDepth] = useState(3.0)
  /** Climate change uplift on rainfall depth, in percent. */
  const [uplift, setUplift] = useState(0)
  const [startLocal, setStartLocal] = useState('2024-01-01T00:00')

  const [filename, setFilename] = useState('design_storm.dat')
  const [gageName, setGageName] = useState('RG1')
  const [applyAll, setApplyAll] = useState(true)
  const [syncTimes, setSyncTimes] = useState(true)
  const [result, setResult] = useState<CalculationResult | null>(null)
  const [previewName, setPreviewName] = useState<string | null>(null)
  const [previewText, setPreviewText] = useState<string | null>(null)
  /** The rain on show below the gages: as a rate, with the running total. */
  const [previewPoints, setPreviewPoints] = useState<RainPoint[]>([])
  const [previewStats, setPreviewStats] = useState<{ station: string | null; unit: string; note?: string } | null>(null)

  // Continuous / Open-Meteo
  const [periodMode, setPeriodMode] = useState<'year' | 'custom' | 'forecast'>('year')
  const [climateYear, setClimateYear] = useState(defaultSimulationYear())
  const [customStart, setCustomStart] = useState(`${defaultSimulationYear()}-01-01`)
  const [customEnd, setCustomEnd] = useState(`${defaultSimulationYear()}-12-31`)
  const [climateLoading, setClimateLoading] = useState(false)
  const [climateError, setClimateError] = useState<string | null>(null)
  const [climate, setClimate] = useState<ParsedOpenMeteoClimate | null>(null)
  const [contUnits, setContUnits] = useState<'us' | 'metric'>('metric')
  const [contFilename, setContFilename] = useState(
    `openmeteo_${defaultSimulationYear()}.dat`,
  )
  const [contGageName, setContGageName] = useState('OpenMeteo')
  const [contDryOnly, setContDryOnly] = useState(true)
  const [contUseTemp, setContUseTemp] = useState(true)
  const [contApplyAll, setContApplyAll] = useState(true)

  const ensureProjectOpen = async () => {
    await api.openProject(projectPath)
  }

  const simOptions = useQuery({ queryKey: ['sim-options', projectPath], queryFn: api.getSimOptions })
  // The storm starts when the model does, so a saved storm falls inside the
  // simulation window without a second step (until you pick a start yourself).
  const startTouched = useRef(false)
  useEffect(() => {
    if (startTouched.current || !simOptions.data) return
    const opt = (k: string) => simOptions.data!.groups.flatMap((g) => g.options).find((o) => o.key === k)?.value || simOptions.data!.other[k]
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(opt('START_DATE') ?? '').trim())
    if (!m) return
    const t = /^(\d{1,2}):(\d{2})/.exec(String(opt('START_TIME') ?? '0:00').trim())
    const pad = (n: string | number) => String(n).padStart(2, '0')
    setStartLocal(`${m[3]}-${pad(m[1]!)}-${pad(m[2]!)}T${pad(t?.[1] ?? 0)}:${pad(t?.[2] ?? 0)}`)
  }, [simOptions.data])
  const flowUnits =
    simOptions.data?.groups.flatMap((g) => g.options).find((o) => o.key === 'FLOW_UNITS')?.value ||
    simOptions.data?.other.FLOW_UNITS ||
    'CFS'
  // A time series is in the model's units: in/hr for US flow units, mm/hr for SI.
  const gageRate = ['CFS', 'GPM', 'MGD'].includes(String(flowUnits).toUpperCase()) ? 'in/hr' : 'mm/hr'

  const adjustments = useQuery({
    queryKey: ['section', 'ADJUSTMENTS', projectPath],
    queryFn: async () => {
      await ensureProjectOpen()
      return api.getSection('ADJUSTMENTS').catch(() => null)
    },
    enabled: Boolean(projectPath),
    retry: false,
  })
  /** The model's monthly adjustment rows (kind + 12 values); per-subcatchment pattern rows are left out. */
  const modelAdjustments = useMemo<ModelAdjustment[]>(
    () =>
      (adjustments.data?.rows ?? [])
        .filter((r) => r.values.filter((v) => v !== '').length >= 13 && r.values.slice(1, 13).every((v) => Number.isFinite(Number(v))))
        .map((r) => ({ kind: (r.values[0] ?? '').toUpperCase(), values: r.values.slice(1, 13).map(Number), comment: r.comment || undefined })),
    [adjustments.data],
  )
  const clearAdjustments = async () => {
    try {
      await ensureProjectOpen()
      const sec = await api.getSection('ADJUSTMENTS').catch(() => null)
      const monthly = new Set(['TEMPERATURE', 'EVAPORATION', 'RAINFALL', 'CONDUCTIVITY'])
      await api.putSection('ADJUSTMENTS', { rows: (sec?.rows ?? []).filter((r) => !monthly.has((r.values[0] ?? '').toUpperCase())) })
      for (const k of ['section', 'network', 'object', 'inp', 'project', 'model-check']) void queryClient.invalidateQueries({ queryKey: [k] })
      toast({ tone: 'success', title: 'Climate adjustments removed', description: 'The model runs on today’s climate again. Undo brings them back.' })
    } catch (e) {
      toast({ title: 'Could not remove the adjustments', description: e instanceof Error ? e.message : String(e), tone: 'danger' })
    }
  }

  // SWMM-CAT: replace the TEMPERATURE / EVAPORATION / RAINFALL rows of
  // [ADJUSTMENTS], keeping any others (conductivity, pattern rows).
  const writeAdjustments = async (rows: AdjustmentRow[], summary: string) => {
    const sec = await api.getSection('ADJUSTMENTS').catch(() => null)
    const kinds = new Set(rows.map((r) => r.kind))
    const kept = (sec?.rows ?? []).filter((r) => !kinds.has((r.values[0] ?? '').toUpperCase() as AdjustmentRow['kind']))
    await api.putSection('ADJUSTMENTS', {
      rows: [...kept, ...rows.map((r, i) => ({ values: [r.kind, ...r.values.map(String)], comment: i === 0 ? `SWMM-CAT ${summary}` : '' }))],
    })
  }

  /** A child of the scenario being edited, with the adjustments in it; the edited scenario stays active. */
  const createClimateScenario = async (rows: AdjustmentRow[], summary: string, name: string) => {
    try {
      await ensureProjectOpen()
      const before = await api.listScenarios()
      const taken = new Set(before.scenarios.map((x) => x.name.toLowerCase()))
      let unique = name
      for (let n = 2; taken.has(unique.toLowerCase()); n++) unique = `${name} (${n})`
      const parent = before.scenarios.find((x) => x.id === before.active)
      await api.createScenario(unique, before.active, `Climate adjustments from SWMM-CAT: ${summary}`)
      try {
        await writeAdjustments(rows, summary)
      } finally {
        await api.setActiveScenario(before.active)
      }
      invalidateProjectQueries(queryClient)
      for (const k of ['scenarios', 'run-matrix', 'section', 'inp', 'project']) void queryClient.invalidateQueries({ queryKey: [k] })
      toast({ tone: 'success', title: `Created ${unique}`, description: `Under ${parent?.name ?? 'the current scenario'}. Run it under any storm in Runs.` })
    } catch (e) {
      toast({ title: 'Could not create the climate scenario', description: e instanceof Error ? e.message : String(e), tone: 'danger' })
    }
  }

  /** Projected 24-hour depths as storms, shaped like the page's design storms. */
  const addClimateStorms = async (items: { rp: number; mm: number; name: string; note: string }[]) => {
    const metric = depthUnits === 'metric'
    await climateStorms.add({ depths: items.map((x) => ({ depth: metric ? x.mm : x.mm / 25.4, name: x.name, rp: x.rp })) }, false)
  }

  const applyAdjustments = async (rows: AdjustmentRow[], summary: string) => {
    try {
      await ensureProjectOpen()
      const sec = await api.getSection('ADJUSTMENTS').catch(() => null)
      const kinds = new Set(rows.map((r) => r.kind))
      const kept = (sec?.rows ?? []).filter((r) => !kinds.has((r.values[0] ?? '').toUpperCase() as AdjustmentRow['kind']))
      await api.putSection('ADJUSTMENTS', {
        rows: [
          ...kept,
          ...rows.map((r, i) => ({
            values: [r.kind, ...r.values.map(String)],
            comment: i === 0 ? `SWMM-CAT ${summary}` : '',
          })),
        ],
      })
      for (const k of ['section', 'network', 'object', 'inp', 'project', 'model-check']) void queryClient.invalidateQueries({ queryKey: [k] })
      toast({ tone: 'success', title: 'Climate adjustments written', description: `${rows.map((r) => r.kind.toLowerCase()).join(', ')} · ${summary}` })
    } catch (e) {
      toast({ title: 'Could not write adjustments', description: e instanceof ApiError || e instanceof Error ? e.message : String(e), tone: 'danger' })
    }
  }

  const datFiles = useQuery({
    queryKey: ['project-dat-files', projectPath],
    queryFn: async () => {
      await ensureProjectOpen()
      return api.listDatFiles()
    },
    enabled: Boolean(projectPath),
    retry: false,
  })

  const raingages = useQuery({
    queryKey: ['raingages', projectPath],
    queryFn: async () => {
      await ensureProjectOpen()
      return api.listRaingages()
    },
    enabled: Boolean(projectPath),
    retry: false,
  })
  const gageNames = useMemo(() => (raingages.data ?? []).map((g) => g.name), [raingages.data])
  const timeseriesSection = useQuery({
    queryKey: ['section', 'TIMESERIES', projectPath],
    queryFn: async () => {
      await ensureProjectOpen()
      return api.getSection('TIMESERIES').catch(() => null)
    },
    enabled: Boolean(projectPath),
    retry: false,
  })
  const timeseriesNames = useMemo(() => {
    const names = new Set<string>()
    for (const r of timeseriesSection.data?.rows ?? []) if (r.values[0]) names.add(r.values[0])
    return [...names]
  }, [timeseriesSection.data])
  const saveGageMutation = useMutation({
    mutationFn: async ({ name, body }: { name: string; body: GageSave }) => {
      await ensureProjectOpen()
      return api.saveRaingage(name, body)
    },
    onSuccess: (res, { name, body }) => {
      refreshStormLists()
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      if (res.created) toast({ title: `Added rain gage ${res.name}`, description: `Reading ${body.source === 'FILE' ? body.filename : body.timeseries}. Choose which subcatchments use it.`, tone: 'success' })
      else if (res.name !== name) toast({ title: `Renamed ${name} to ${res.name}`, description: res.subcatchments_renamed ? `${res.subcatchments_renamed} subcatchment${res.subcatchments_renamed === 1 ? '' : 's'} updated to match.` : undefined, tone: 'success' })
    },
    onError: (err) => toast({ title: 'Couldn’t save the rain gage', description: (err as Error).message, tone: 'danger' }),
  })

  const refreshStormLists = () => {
    void queryClient.invalidateQueries({ queryKey: ['project-dat-files'] })
    void queryClient.invalidateQueries({ queryKey: ['raingages'] })
    void queryClient.invalidateQueries({ queryKey: ['project'] })
    void queryClient.invalidateQueries({ queryKey: ['inp'] })
    void queryClient.invalidateQueries({ queryKey: ['network'] })
  }

  useEffect(() => {
    const next = listStormSubTypes[category]
    setSubType((prev) => (next.includes(prev) ? prev : next[0] ?? ''))
    if (category === 'Chicago') setDurationHr(2)
    else if (category !== 'SCS') setDurationHr(24)
  }, [category])

  // City and Bui storms have a set length.
  useEffect(() => {
    if (category !== 'City' && category !== 'Bui') return
    const own = builtInCurve(category, subType, 24)?.durationHr
    if (own) setDurationHr(own)
  }, [category, subType])

  useEffect(() => {
    void ensureProjectOpen().catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectPath])

  const fetchNoaa = async () => {
    setNoaaLoading(true)
    setNoaaError(null)
    try {
      const csv = await api.getNoaaPfds(lat, lon, noaaSeries)
      const parsed = parseNoaaPfds(csv)
      if (!parsed?.length) {
        setNoaaData(null)
        setNoaaError('Could not parse NOAA response for this location.')
        return
      }
      setNoaaData(parsed)
      const have = new Set(parsed.map((p) => p.returnPeriod))
      setChosen((c) => c.filter((rp) => have.has(rp)))
      setFocusRp((f) => (f == null || have.has(f) ? f : (parsed[0]?.returnPeriod ?? null)))
    } catch (err) {
      setNoaaData(null)
      setNoaaError((err as Error).message)
    } finally {
      setNoaaLoading(false)
    }
  }

  const design: DesignSettings = { noaa: noaaData, durationHr, category, subType, timeStepMin, depthUnits, startLocal, uplift, afterHours, chicago }
  /** Chicago, Bui and the PWD Water Quality storm set their own depth (storm units, no uplift). */
  const fixedDepthIn = builtInCurve(category, subType, durationHr, chicago)?.fixedDepthIn ?? null
  const fixedDepth = fixedDepthIn == null ? null : depthUnits === 'metric' ? fixedDepthIn * 25.4 : fixedDepthIn
  const chicagoProblem = category === 'Chicago' ? chicagoError(chicago) : null
  const fixedName = category === 'Chicago' ? `Chicago ${durationHr}-hour` : subType
  const adding = useAddDesignStorms(design, showStorm)
  const climateStorms = useAddDesignStorms({ ...design, durationHr: 24, uplift: 0 })
  const scenarios = useQuery({ queryKey: ['scenarios'], queryFn: api.listScenarios, enabled: Boolean(projectPath), retry: false })
  const activeScenarioName = scenarios.data?.scenarios.find((x) => x.id === scenarios.data?.active)?.name
  // The storm on show: the return period last picked, or the typed depth.
  const previewDepth = fixedDepth ?? (focusRp != null ? noaaDepth(design, focusRp) : null) ?? totalDepth
  const previewTitle =
    fixedDepth != null
      ? `${fixedName}: ${fixedDepth.toFixed(depthUnits === 'metric' ? 1 : 2)} ${depthUnits === 'metric' ? 'mm' : 'in'}`
      : focusRp != null && noaaData
        ? `${focusRp}-year ${durationHr}-hour storm`
        : `${Number(totalDepth.toFixed(2))} ${depthUnits === 'metric' ? 'mm' : 'in'} ${durationHr}-hour storm`

  // The hyetograph follows the parameters as they change.
  useEffect(() => {
    const calc = calculateHyetograph({
      totalDepthInput: previewDepth * (1 + uplift / 100),
      durationInput: durationHr,
      stormCategory: category,
      stormSubType: subType,
      chicago,
      timeStepMinutes: timeStepMin,
      depthUnit: depthUnits,
      durationUnit: 'hours',
    })
    setResult(calc.detailedData.length ? calc : null)
  }, [previewDepth, uplift, durationHr, category, subType, timeStepMin, depthUnits, chicago])

  // Depths load by themselves on Design storm, once the pin is at the model (or the model has no location).
  const autoFetched = useRef(false)
  useEffect(() => {
    if (autoFetched.current || view !== 'design' || noaaData || noaaLoading || !project.data) return
    if (!locatedRef.current && project.data.crs_confirmed && stormNetwork.isFetching) return
    autoFetched.current = true
    void fetchNoaa()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, project.data, stormNetwork.isFetching, lat, lon])

  // NOAA depths follow the pin: fetch shortly after the location stops changing.
  const pinMoved = useRef(false)
  useEffect(() => {
    if (!pinMoved.current) return
    const t = window.setTimeout(() => void fetchNoaa(), 700)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon])

  const chartData = useMemo<RainPoint[]>(
    () =>
      result?.detailedData.map((s, i, all) => ({
        timeHr: Number((s.timeStart / 60).toFixed(3)),
        value: Number(s.intensity.toFixed(4)),
        // Rain fallen by the start of this step.
        cumulative: Number((i ? all[i - 1]!.cumulativeDepth : 0).toFixed(4)),
      })).concat(
        // Close the last step at the storm's end, so short storms show their last block and full depth.
        result.detailedData.length
          ? [{ timeHr: Number((result.detailedData[result.detailedData.length - 1]!.timeEnd / 60).toFixed(3)), value: 0, cumulative: Number(result.detailedData[result.detailedData.length - 1]!.cumulativeDepth.toFixed(4)) }]
          : [],
      ) ?? [],
    [result],
  )

  const syncWindowTo = async (name: string) => {
    const span = await api.getRainFileSpan(name)
    if (!span.start_date || !span.end_date || !span.start_time || !span.end_time) {
      throw new Error('Could not read start/end times from rain file')
    }
    return api.setSimulationWindow({
      start_date: span.start_date,
      start_time: span.start_time,
      end_date: span.end_date,
      end_time: span.end_time,
      sync_report_start: true,
    })
  }

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!result?.detailedData.length) throw new Error('Calculate a hyetograph first')
      const start = new Date(startLocal)
      if (Number.isNaN(start.getTime())) throw new Error('Invalid storm start date/time')
      await ensureProjectOpen()
      const name = filename.trim().endsWith('.dat')
        ? filename.trim()
        : `${filename.trim()}.dat`
      const content = toSwmmDatFile(result.detailedData, {
        start,
        stationId: gageName.trim() || 'RG1',
        // OpenSWMM under-reads INTENSITY FILE rain; VOLUME (depth/interval) is correct.
        valueKind: 'depth',
        comment: `Design storm ${category} ${subType} ${durationHr}hr · ${(totalDepth * (1 + uplift / 100)).toFixed(3)} ${result.depthUnit}${uplift ? ` (includes +${uplift} % climate uplift)` : ''}`,
      })
      await api.writeProjectFile(name, content)
      await api.upsertFileRaingage({
        name: gageName.trim() || 'RG1',
        filename: name,
        format: 'VOLUME',
        interval: minutesToSwmmInterval(timeStepMin),
        units: depthUnits === 'metric' ? 'MM' : 'IN',
      })
      const gage = gageName.trim() || 'RG1'
      const applied = applyAll ? (await api.applyRaingageToAll(gage)).updated : null
      if (syncTimes) await syncWindowTo(name)
      return { name, gage, applied }
    },
    onSuccess: ({ name, gage, applied }) => {
      refreshStormLists()
      void queryClient.invalidateQueries({ queryKey: ['simulation-window'] })
      void queryClient.invalidateQueries({ queryKey: ['sim-options'] })
      const bits = [`${gage} reads ${name}`]
      if (applied != null) bits.push(`used by ${applied} subcatchment${applied === 1 ? '' : 's'}`)
      if (syncTimes) bits.push('simulation dates matched')
      toast({ title: 'Saved the storm to the model', description: bits.join(', ') + '.', tone: 'success' })
    },
    onError: (err) =>
      toast({
        title: 'Save failed',
        description: err instanceof ApiError ? err.message : (err as Error).message,
        tone: 'danger',
      }),
  })

  const applyAllMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureProjectOpen()
      return api.applyRaingageToAll(name)
    },
    onSuccess: (res) => {
      refreshStormLists()
      toast({
        title: 'Raingage applied',
        description: `Set ${res.raingage} on ${res.updated} subcatchment(s)`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({
        title: 'Apply failed',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const snapToMeshMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureProjectOpen()
      return api.snapRaingageToMesh(name)
    },
    onSuccess: (res) => {
      refreshStormLists()
      const fix = res.rain_fix
      const fixNote =
        fix?.converted
          ? ` · converted rain FILE to VOLUME (${fix.records ?? 0} records)`
          : ''
      const removed =
        res.removed_orphan_symbols.length > 0
          ? ` · removed orphan symbols ${res.removed_orphan_symbols.join(', ')}`
          : ''
      toast({
        title: 'Raingage snapped to 2D mesh',
        description: `${res.raingage} @ (${res.x.toFixed(1)}, ${res.y.toFixed(1)})${fixNote}${removed}`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({
        title: 'Snap to mesh failed',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const syncWindowMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureProjectOpen()
      return syncWindowTo(name)
    },
    onSuccess: (win, name) => {
      void queryClient.invalidateQueries({ queryKey: ['simulation-window'] })
      void queryClient.invalidateQueries({ queryKey: ['inp'] })
      toast({
        title: 'Simulation window updated',
        description: `${name}: ${win.start} → ${win.end}`,
        tone: 'success',
      })
    },
    onError: (err) =>
      toast({
        title: 'Could not set times',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  useEffect(() => {
    if (periodMode === 'year') {
      setContFilename(`openmeteo_${climateYear}.dat`)
    }
  }, [climateYear, periodMode])

  const climateDateOpts = useMemo(
    () =>
      periodMode === 'year'
        ? { year: climateYear }
        : { startDate: customStart, endDate: customEnd },
    [periodMode, climateYear, customStart, customEnd],
  )

  const climateChartData = useMemo(() => {
    if (!climate) return []
    const n = climate.times.length
    const stride = Math.max(1, Math.ceil(n / 1500))
    const out: { timeHr: number; precip: number; temp: number; label: string }[] = []
    const t0 = climate.firstTime.getTime()
    for (let i = 0; i < n; i += stride) {
      const mm = climate.precipitationMm[i]!
      const c = climate.temperatureCelsius[i]!
      const precip = contUnits === 'us' ? mm / 25.4 : mm
      const temp = contUnits === 'us' ? (c * 9) / 5 + 32 : c
      const iso = climate.times[i]!
      const t = new Date(iso.includes('T') ? iso : `${iso}T00:00`)
      out.push({
        timeHr: Number(((t.getTime() - t0) / 3_600_000).toFixed(2)),
        precip: Number(precip.toFixed(4)),
        temp: Number(temp.toFixed(2)),
        label: iso,
      })
    }
    return out
  }, [climate, contUnits])

  const loadClimate = async () => {
    setClimateLoading(true)
    setClimateError(null)
    try {
      if (periodMode === 'forecast') {
        const raw = await api.fetchOpenMeteoForecast({ lat, lon })
        const meta = (raw as { _saturday_swmm?: { start_date: string; end_date: string } })._saturday_swmm
        const opts = { startDate: meta?.start_date ?? '', endDate: meta?.end_date ?? '' }
        const parsed = parseOpenMeteoResponse(raw as OpenMeteoHourlyJson, opts)
        setClimate(parsed)
        setContFilename(`openmeteo_forecast_${opts.startDate}.dat`)
        toast({ title: 'Forecast loaded', description: `${parsed.times.length} hours · ${parsed.totalPrecipMm.toFixed(1)} mm forecast`, tone: 'success' })
        return
      }
      const range = resolveDateRange(climateDateOpts)
      const raw = await api.fetchOpenMeteoArchive({
        lat,
        lon,
        ...(periodMode === 'year'
          ? { year: climateYear }
          : { startDate: customStart, endDate: customEnd }),
      })
      const parsed = parseOpenMeteoResponse(raw as OpenMeteoHourlyJson, climateDateOpts)
      setClimate(parsed)
      setContFilename(suggestedOpenMeteoFilename(range))
      toast({
        title: 'Climate loaded',
        description: `${parsed.times.length.toLocaleString()} hours · ${parsed.totalPrecipMm.toFixed(1)} mm total`,
        tone: 'success',
      })
    } catch (err) {
      setClimate(null)
      setClimateError((err as Error).message)
      toast({
        title: 'Open-Meteo fetch failed',
        description: (err as Error).message,
        tone: 'danger',
      })
    } finally {
      setClimateLoading(false)
    }
  }

  const saveContinuousMutation = useMutation({
    mutationFn: async () => {
      if (!climate) throw new Error('Load climate first')
      await ensureProjectOpen()
      const rainName = contFilename.trim().endsWith('.dat')
        ? contFilename.trim()
        : `${contFilename.trim()}.dat`
      const gage = contGageName.trim() || 'OpenMeteo'
      const steps = hourlyToStormSteps(climate, contUnits)
      const rainContent = toSwmmDatFile(steps, {
        start: climate.firstTime,
        stationId: gage,
        valueKind: 'depth',
        comment: `Open-Meteo ERA5-Land continuous · ${climate.range.labelStart} → ${climate.range.labelEnd} · lat ${lat} lon ${lon}`,
      })
      await api.writeProjectFile(rainName, rainContent)
      await api.upsertFileRaingage({
        name: gage,
        filename: rainName,
        format: 'VOLUME',
        interval: '1:00',
        units: contUnits === 'metric' ? 'MM' : 'IN',
      })
      if (contUseTemp) {
        const climateBody = buildClimateDatBody(climate.dailyTemperatureByDate, contUnits)
        await api.writeProjectFile('climate.dat', climateBody)
        await api.applyClimateTemperature({ filename: 'climate.dat', dry_only: contDryOnly, latitude: lat })
      }
      const span = await api.getRainFileSpan(rainName)
      if (span.start_date && span.end_date && span.start_time && span.end_time) {
        await api.setSimulationWindow({
          start_date: span.start_date,
          start_time: span.start_time,
          end_date: span.end_date,
          end_time: span.end_time,
          sync_report_start: true,
        })
      }
      const applied = contApplyAll ? (await api.applyRaingageToAll(gage)).updated : null
      return { rainName, gage, applied }
    },
    onSuccess: ({ rainName, gage, applied }) => {
      refreshStormLists()
      void queryClient.invalidateQueries({ queryKey: ['simulation-window'] })
      void queryClient.invalidateQueries({ queryKey: ['sim-options'] })
      const bits = [`${gage} reads ${rainName}`, ...(contUseTemp ? ['evaporation from its temperatures'] : [])]
      if (applied != null) bits.push(`used by ${applied} subcatchment${applied === 1 ? '' : 's'}`)
      bits.push('simulation dates matched')
      toast({ title: 'Saved the record to the model', description: bits.join(', ') + '.', tone: 'success' })
    },
    onError: (err) =>
      toast({
        title: 'Save failed',
        description: err instanceof ApiError ? err.message : (err as Error).message,
        tone: 'danger',
      }),
  })

  /** The record's daily temperatures → climate.dat, read by [TEMPERATURE], with evaporation from temperature. */
  const applyTempMutation = useMutation({
    mutationFn: async () => {
      if (!climate) throw new Error('Load a record first')
      await ensureProjectOpen()
      await api.writeProjectFile('climate.dat', buildClimateDatBody(climate.dailyTemperatureByDate, contUnits))
      return api.applyClimateTemperature({ filename: 'climate.dat', dry_only: contDryOnly, latitude: lat })
    },
    onSuccess: () => {
      for (const k of ['section', 'inp', 'project-dat-files', 'model-check']) void queryClient.invalidateQueries({ queryKey: [k] })
      toast({
        title: 'Temperatures set for evaporation',
        description: `climate.dat holds the record’s daily highs and lows; evaporation is computed from them${contDryOnly ? ', in dry periods only' : ''}.`,
        tone: 'success',
        action: { label: 'Open settings', onClick: () => navigate('/settings#s-climate') },
      })
    },
    onError: (err) => toast({ title: 'Couldn’t set the temperatures', description: (err as Error).message, tone: 'danger' }),
  })

  const addRecordStorm = useMutation({
    mutationFn: async () => {
      if (!climate) throw new Error('Load climate first')
      await ensureProjectOpen()
      const steps = hourlyToStormSteps(climate, contUnits)
      const text = toSwmmDatFile(steps, {
        start: climate.firstTime,
        stationId: 'STORM',
        valueKind: 'depth',
        comment: `Open-Meteo ERA5-Land · ${climate.range.labelStart} → ${climate.range.labelEnd} · lat ${lat} lon ${lon}`,
      })
      return api.createStorm({
        name: `Record ${climate.range.labelStart} to ${climate.range.labelEnd}`,
        text,
        format: 'VOLUME',
        interval: '1:00',
        units: contUnits === 'metric' ? 'MM' : 'IN',
        after_hours: 0,
        kind: 'record',
        note: `Open-Meteo ERA5-Land at ${lat}, ${lon}`,
      })
    },
    onSuccess: (s) => {
      invalidateProjectQueries(queryClient)
      toast({ title: `Added “${s.name}”`, description: 'Run every scenario under it with Run scenarios × storms.', tone: 'success' })
      showStorm(s.id)
    },
    onError: (err) => toast({ title: 'Couldn’t add the record', description: (err as Error).message, tone: 'danger' }),
  })

  const clearPreview = () => {
    setPreviewName(null)
    setPreviewText(null)
    setPreviewPoints([])
    setPreviewStats(null)
  }

  const deleteDatMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureProjectOpen()
      return api.deleteProjectFile(name)
    },
    onSuccess: (_info, name) => {
      if (previewName === name) clearPreview()
      refreshStormLists()
      toast({ title: 'Deleted file', description: name, tone: 'success' })
    },
    onError: (err) =>
      toast({
        title: 'Delete failed',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const deleteGageMutation = useMutation({
    mutationFn: async (name: string) => {
      await ensureProjectOpen()
      return api.deleteRaingage(name)
    },
    onSuccess: (_res, name) => {
      refreshStormLists()
      toast({ title: 'Removed raingage', description: name, tone: 'success' })
    },
    onError: (err) =>
      toast({
        title: 'Remove failed',
        description: (err as Error).message,
        tone: 'danger',
      }),
  })

  const viewDat = async (name: string) => {
    setAllGages(null)
    try {
      await ensureProjectOpen()
      const file = await api.readProjectFile(name)
      const content = file.content
      setPreviewName(file.filename)
      setPreviewText(
        file.truncated
          ? `${content}\n\n… truncated (${file.size_bytes} bytes total)`
          : content,
      )
      const parsed = parseSwmmDatFile(content)
      const gage = (raingages.data ?? []).find(
        (g) => g.filename && g.filename.replace(/^.*[\\/]/, '') === name,
      )
      // A file can hold several stations: show the one the gage reads.
      const stations = [...new Set(parsed.records.map((r) => r.station).filter(Boolean))]
      const station = gage?.station && stations.includes(gage.station) ? gage.station : (parsed.stationId ?? null)
      const records = station ? parsed.records.filter((r) => !r.station || r.station === station) : parsed.records
      // Files the app writes hold depth per step; a gage reading the file says how to read it.
      const fmt = gage?.format ?? 'VOLUME'
      setPreviewPoints(toRainPoints(records, fmt, gage?.interval ?? guessInterval(records)))
      setPreviewStats({
        station,
        unit: `${(gage?.units ?? 'IN').toLowerCase()}/hr`,
        note: [stations.length > 1 ? `${stations.length} stations in the file` : null, gage ? null : 'read as depth per step'].filter(Boolean).join(' · ') || undefined,
      })
    } catch (err) {
      toast({
        title: 'Could not read file',
        description: (err as Error).message,
        tone: 'danger',
      })
    }
  }

  /** Rain a gage reads from a [TIMESERIES] in the model, as a rate. */
  /** The rain a time series holds, read as a gage reads it, and when it starts. */
  const timeseriesRain = (name: string, gage: GageInfo) => {
    const rows = (timeseriesSection.data?.rows ?? []).filter((r) => r.values[0] === name)
    const pts: { t: number; v: number; date: string }[] = []
    let date = ''
    for (const r of rows) {
      const toks = r.values.slice(1).filter(Boolean)
      if (toks[0]?.toUpperCase() === 'FILE') continue
      for (let i = 0; i < toks.length; ) {
        if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(toks[i])) {
          date = toks[i++]
          continue
        }
        const tok = toks[i]
        const hr = tok.includes(':') ? tok.split(':').map(Number).reduce((a, b, k) => a + b / 60 ** k, 0) : Number(tok)
        const v = Number(toks[i + 1])
        i += 2
        const day = date ? new Date(date).getTime() : 0
        if (Number.isFinite(hr) && Number.isFinite(v)) pts.push({ t: (Number.isFinite(day) ? day : 0) / 3_600_000 + hr, v, date })
      }
    }
    const t0 = pts[0]?.t ?? 0
    const records = pts.map((p) => ({ time: new Date((p.t - t0) * 3_600_000), value: p.v, station: '' }))
    return { pts: toRainPoints(records, gage.format, gage.interval), startMs: t0 * 3_600_000 }
  }

  const viewTimeseries = (name: string, gage: GageInfo) => {
    setAllGages(null)
    setPreviewName(name)
    setPreviewText(null)
    setPreviewPoints(timeseriesRain(name, gage).pts)
    setPreviewStats({ station: null, unit: gageRate })
  }

  // Every gage's rain on one chart.
  const [allGages, setAllGages] = useState<GageRain[] | null>(null)
  const [allGagesBusy, setAllGagesBusy] = useState(false)
  const showAllGages = async () => {
    setAllGagesBusy(true)
    try {
      await ensureProjectOpen()
      const out: GageRain[] = []
      const files = new Map<string, string>()
      for (const g of raingages.data ?? []) {
        if (g.source.toUpperCase() === 'TIMESERIES' && g.timeseries) {
          out.push({ name: g.name, ...timeseriesRain(g.timeseries, g) })
        } else if (g.filename) {
          const fname = g.filename.replace(/^.*[\\/]/, '')
          if (!files.has(fname)) files.set(fname, (await api.readProjectFile(fname)).content)
          const parsed = parseSwmmDatFile(files.get(fname)!)
          const recs = g.station ? parsed.records.filter((r) => !r.station || r.station === g.station) : parsed.records
          out.push({ name: g.name, pts: toRainPoints(recs, g.format, g.interval || guessInterval(recs)), startMs: recs[0]?.time.getTime() ?? 0 })
        }
      }
      clearPreview()
      setAllGages(out)
    } catch (err) {
      toast({ title: 'Could not read the gages’ rain', description: (err as Error).message, tone: 'danger' })
    } finally {
      setAllGagesBusy(false)
    }
  }

  const storms = useQuery({ queryKey: ['storms'], queryFn: api.listStorms, retry: false })

  // Rain gages opens with the first gage's rain on show.
  const autoPreviewed = useRef(false)
  useEffect(() => {
    if (autoPreviewed.current || (view !== 'gages' && view !== 'storms') || previewName) return
    const g = raingages.data?.[0]
    if (!g || (g.source === 'FILE' ? !datFiles.data : !timeseriesSection.data)) return
    autoPreviewed.current = true
    if (g.source === 'FILE') {
      const f = (g.filename ?? '').replace(/^.*[\\/]/, '')
      if ((datFiles.data ?? []).some((d) => d.filename === f)) void viewDat(f)
    } else if (g.timeseries && timeseriesNames.includes(g.timeseries)) viewTimeseries(g.timeseries, g)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, raingages.data, timeseriesSection.data, datFiles.data])

  const durationOptions =
    category === 'SCS' ? [6, 12, 24] : category === 'Chicago' ? [1, 2, 3, 6, 12, 24] : category === 'City' || category === 'Bui' ? [durationHr] : [24]
  const yearOptions = useMemo(() => {
    const y = new Date().getFullYear() - 1
    return Array.from({ length: 15 }, (_, i) => y - i)
  }, [])

  const locationBlock = (
    <>
      <LocationPicker
        className="h-40"
        lat={lat}
        lon={lon}
        onChange={(la, lo) => {
          pinMoved.current = true
          setLat(Number(la.toFixed(5)))
          setLon(Number(lo.toFixed(5)))
        }}
      />
      <div className="mt-2.5 grid grid-cols-2 gap-2">
        <label className={labelCls}>
          Latitude
          <input
            type="number"
            step="0.0001"
            className={fieldCls}
            value={lat}
            onChange={(e) => {
              pinMoved.current = true
              setLat(Number(e.target.value))
            }}
          />
        </label>
        <label className={labelCls}>
          Longitude
          <input
            type="number"
            step="0.0001"
            className={fieldCls}
            value={lon}
            onChange={(e) => {
              pinMoved.current = true
              setLon(Number(e.target.value))
            }}
          />
        </label>
      </div>
      {project.data && !project.data.crs_confirmed && !pinMoved.current ? (
        <p className="m-0 mt-2 text-[12px] text-warning">This model has no coordinate system, so the pin isn’t at the model. Click its location on the map.</p>
      ) : null}
    </>
  )

  const previewUnit = previewStats?.unit ?? 'in/hr'
  const previewDepthUnit = previewUnit.replace('/hr', '')

  const toStorms = { label: 'Storms', on: () => setView('storms') }
  // What the model's own rain looks like: the first gage's data, shown under the model's row on Storms.
  const modelPreview = previewName ? (
    <>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-fg-soft">
          {(raingages.data?.[0]?.name ?? 'The gage')} reads {previewName}
        </span>
        <span className="shrink-0 text-[11.5px] tabular-nums text-muted">{rainSummary(previewPoints, previewUnit, previewDepthUnit)}</span>
      </div>
      {previewPoints.length > 0 ? <Hyetograph data={previewPoints} rateUnit={previewUnit} depthUnit={previewDepthUnit} /> : <p className="m-0 text-[12px] text-muted">No rain values found to plot.</p>}
    </>
  ) : null

  const views: Record<RainView, ReactNode> = {
    gages: (
      <>
        <ViewHeader
          title={(raingages.data?.length ?? 0) > 1 ? 'Rain gages' : 'Rain gage'}
          actions={
            <>
              {(raingages.data?.length ?? 0) > 1 && (
                <Button size="sm" variant="outline" disabled={allGagesBusy} onClick={() => void showAllGages()}>
                  All gages on one chart
                </Button>
              )}
              <ManualLink href={MANUAL.rainGages}>In the manual</ManualLink>
            </>
          }
        >
          Where the .inp reads rain. Storms you run swap in their own rain for you.
        </ViewHeader>
        <RainGageList
          gages={raingages.data ?? []}
          files={datFiles.data ?? []}
          timeseries={timeseriesNames}
          loading={raingages.isLoading}
          busy={applyAllMutation.isPending || saveGageMutation.isPending}
          onSave={(name, body) => saveGageMutation.mutate({ name, body })}
          onApplyAll={(n) => applyAllMutation.mutate(n)}
          onSnap={(n) => snapToMeshMutation.mutate(n)}
          onSyncTimes={(f) => syncWindowMutation.mutate(f)}
          onRemove={(n) => deleteGageMutation.mutate(n)}
          onView={(w) => ('file' in w ? void viewDat(w.file) : viewTimeseries(w.timeseries, w.gage))}
          onDeleteFile={(f) => deleteDatMutation.mutate(f)}
          onMake={setView}
          preview={
            allGages ? (
              <div className="rounded-[var(--radius-panel)] border border-border bg-elevated p-4">
                <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                  <h3 className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold text-fg">All rain gages</h3>
                  <span className="shrink-0 text-[11.5px] text-muted">Lined up on real time; click a gage to hide it</span>
                  <button type="button" className="shrink-0 text-[12px] text-muted hover:text-fg" onClick={() => setAllGages(null)}>
                    Close
                  </button>
                </div>
                <GagesChart gages={allGages} rateUnit={gageRate} depthUnit={gageRate.replace('/hr', '')} />
              </div>
            ) : previewName ? (
              <div className="rounded-[var(--radius-panel)] border border-border bg-elevated p-4">
                <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                  <h3 className="m-0 min-w-0 flex-1 truncate text-[13px] font-semibold text-fg">{previewName}</h3>
                  {previewStats && (
                    <span className="shrink-0 text-[11.5px] tabular-nums text-muted">
                      {rainSummary(previewPoints, previewUnit, previewDepthUnit) || 'No values'}
                      {previewStats.station ? ` · station ${previewStats.station}` : ''}
                      {previewStats.note ? ` · ${previewStats.note}` : ''}
                    </span>
                  )}
                  <button type="button" className="shrink-0 text-[12px] text-muted hover:text-fg" onClick={clearPreview}>
                    Close
                  </button>
                </div>
                {previewPoints.length > 0 ? (
                  <Hyetograph data={previewPoints} rateUnit={previewUnit} depthUnit={previewDepthUnit} height={240} />
                ) : (
                  <p className="m-0 text-[12px] text-muted">No rain values found to plot.</p>
                )}
                {previewText != null && (
                  <details className="mt-2 text-[12px] text-muted">
                    <summary className="cursor-pointer select-none hover:text-fg">File text</summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-border bg-surface p-2 text-[11px] leading-relaxed text-fg-soft">{previewText}</pre>
                  </details>
                )}
              </div>
            ) : null
          }
        />
      </>
    ),

    storms: (
      <StormsView
        onMake={setView}
        select={searchParams.get('storm')}
        gage={<GageStrip gages={raingages.data ?? []} loading={raingages.isLoading} onEdit={() => setView('gages')} />}
        modelPreview={modelPreview}
      />
    ),

    design: (
      <>
        <ViewHeader title="Design storm" back={toStorms} actions={<ManualLink href={MANUAL.rainfall}>In the manual</ManualLink>}>
          NOAA Atlas 14 storms at the pin, shaped by an SCS, NRCS, Huff or city distribution, or a Chicago or Bui storm.
        </ViewHeader>
        <TwoPane
          form={
            <>
              <FormSection title="1 · Where">
                {locationBlock}
                <label className={cn(labelCls, 'mt-2.5')}>
                  NOAA Atlas 14 series
                  <select
                    className={fieldCls}
                    value={noaaSeries}
                    onChange={(e) => {
                      setNoaaSeries(e.target.value as 'pds' | 'ams')
                      setNoaaData(null)
                      autoFetched.current = false
                    }}
                  >
                    <option value="pds">Partial duration</option>
                    <option value="ams">Annual maximum</option>
                  </select>
                </label>
              </FormSection>
              <FormSection title={fixedDepth != null ? '2 · Depth' : '2 · Return periods'}>
            {fixedDepth != null ? (
              <p className="m-0 text-[12.5px] text-muted">
                {category === 'Chicago'
                  ? 'A Chicago storm takes its depth from the IDF curve below, not from NOAA Atlas 14: '
                  : 'This storm sets its own depth: '}
                <span className="tabular-nums text-fg">
                  {(fixedDepth * (1 + uplift / 100)).toFixed(depthUnits === 'metric' ? 1 : 2)} {depthUnits === 'metric' ? 'mm' : 'in'}
                </span>
                {uplift ? ` (with +${uplift} % uplift)` : ''}.
              </p>
            ) : noaaLoading ? (
              <p className="m-0 text-[13px] text-muted">Loading NOAA Atlas 14 depths for the model’s location…</p>
            ) : noaaError || !noaaData ? (
              <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                {noaaError ? <span className="text-danger">Couldn’t load NOAA depths: {noaaError}</span> : <span className="text-muted">NOAA depths aren’t loaded.</span>}
                <Button size="sm" variant="outline" onClick={() => void fetchNoaa()}>Try again</Button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Return periods to add">
                {noaaData.map((p) => {
                  const d = noaaDepth(design, p.returnPeriod)
                  const on = chosen.includes(p.returnPeriod)
                  return (
                    <button
                      key={p.returnPeriod}
                      type="button"
                      aria-pressed={on}
                      disabled={d == null}
                      onClick={() => {
                        setChosen((c) => (on ? c.filter((x) => x !== p.returnPeriod) : [...c, p.returnPeriod].sort((x, y) => x - y)))
                        if (!on) setFocusRp(p.returnPeriod)
                      }}
                      className={cn(
                        'flex items-baseline justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors disabled:opacity-40',
                        on ? 'border-accent bg-accent/10' : 'border-border hover:border-fg/30',
                      )}
                    >
                      <span className={cn('text-[12.5px] font-medium', on ? 'text-accent-soft' : 'text-fg')}>{p.returnPeriod}-year</span>
                      <span className="text-[11.5px] tabular-nums text-muted">
                        {d == null ? '–' : depthUnits === 'metric' ? `${(d * (1 + uplift / 100)).toFixed(0)} mm` : `${(d * (1 + uplift / 100)).toFixed(2)} in`}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
              </FormSection>
              <FormSection title="3 · Shape">
                <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
                  <label className={labelCls}>
                    Duration
                    <select className={fieldCls} value={durationHr} disabled={durationOptions.length < 2} onChange={(e) => setDurationHr(Number(e.target.value))}>
                      {durationOptions.map((d) => (
                        <option key={d} value={d}>{d} hr</option>
                      ))}
                    </select>
                  </label>
                  <label className={labelCls}>
                    Distribution
                    <select className={fieldCls} value={category} onChange={(e) => setCategory(e.target.value as StormCategory)}>
                      <option value="SCS">SCS</option>
                      <option value="NRCS">NRCS</option>
                      <option value="Huff">Huff</option>
                      <option value="City">City storm</option>
                      <option value="Chicago">Chicago (IDF)</option>
                      <option value="Bui">Bui</option>
                    </select>
                  </label>
                  <label className={labelCls}>
                    Type
                    <select className={fieldCls} value={subType} onChange={(e) => setSubType(e.target.value)}>
                      {subTypes.map((t) => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {category === 'Chicago' && (
                  <div className="mt-2.5">
                    <p className="m-0 mb-1.5 text-[12px] text-muted">
                      IDF curve <i>i</i> = <i>a</i> / (<i>t</i> + <i>b</i>)<sup><i>c</i></sup>, peak at <i>r</i> of the storm.
                    </p>
                    <div className="grid grid-cols-4 gap-x-2 gap-y-2.5">
                      {(['a', 'b', 'c', 'r'] as const).map((k) => (
                        <label key={k} className={labelCls}>
                          <i>{k}</i>
                          <input
                            type="number"
                            step="any"
                            className={fieldCls}
                            value={Number.isFinite(chicago[k]) ? chicago[k] : ''}
                            onChange={(e) => setChicago((c) => ({ ...c, [k]: e.target.value === '' ? NaN : Number(e.target.value) }))}
                          />
                        </label>
                      ))}
                      <label className={cn(labelCls, 'col-span-2')}>
                        <i>t</i>, <i>b</i> in
                        <select className={fieldCls} value={chicago.timeUnits} onChange={(e) => setChicago((c) => ({ ...c, timeUnits: e.target.value as 'min' | 'hr' }))}>
                          <option value="min">minutes</option>
                          <option value="hr">hours</option>
                        </select>
                      </label>
                      <label className={cn(labelCls, 'col-span-2')}>
                        <i>i</i> in
                        <select className={fieldCls} value={chicago.intensityUnits} onChange={(e) => setChicago((c) => ({ ...c, intensityUnits: e.target.value as 'inhr' | 'mmhr' }))}>
                          <option value="inhr">in/hr</option>
                          <option value="mmhr">mm/hr</option>
                        </select>
                      </label>
                    </div>
                    {chicagoProblem && <p className="m-0 mt-1.5 text-[12px] text-danger">{chicagoProblem}</p>}
                  </div>
                )}
              </FormSection>
            </>
          }
        >
          <Panel
            title={previewTitle}
            actions={
              result ? (
                <span className="text-[11.5px] tabular-nums text-muted">
                  Peak {result.peakIntensity.toFixed(2)} {result.intensityUnit} · {result.totalDepthActual.toFixed(2)} {result.depthUnit}
                </span>
              ) : null
            }
          >
            {!result ? (
              <p className="m-0 text-[13px] text-muted">Pick a return period to see its storm here.</p>
            ) : (
              <Hyetograph data={chartData} rateUnit={result.intensityUnit} depthUnit={result.depthUnit} height={260} />
            )}
          </Panel>
          <Panel title={<span className="inline-flex items-center gap-2"><CloudRain className="h-4 w-4 text-ic-rain" />4 · Add as storms</span>}>
            <div className="flex flex-wrap items-center gap-2">
              {fixedDepth != null ? (
                <>
                  <Button variant="primary" disabled={!result || adding.busy} onClick={() => void adding.add({ depth: fixedDepth, name: fixedName }, false)}>
                    {adding.busy ? 'Adding…' : 'Add 1 storm'}
                  </Button>
                  <Button variant="ghost" disabled={!result || adding.busy} onClick={() => void adding.add({ depth: fixedDepth, name: fixedName }, true)}>
                    <Play className="h-3.5 w-3.5" /> Add and run every scenario
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="primary" disabled={!chosen.length || !noaaData || adding.busy} onClick={() => void adding.add({ periods: chosen }, false)}>
                    {adding.busy ? 'Adding…' : chosen.length === 1 ? 'Add 1 storm' : `Add ${chosen.length} storms`}
                  </Button>
                  <Button variant="ghost" disabled={!chosen.length || !noaaData || adding.busy} onClick={() => void adding.add({ periods: chosen }, true)}>
                    <Play className="h-3.5 w-3.5" /> Add and run every scenario
                  </Button>
                </>
              )}
            </div>
          </Panel>
          <Disclosure title="More options" hint="Units, time step, climate uplift, start time, or a depth of your own.">
            <div className="grid gap-x-2 gap-y-2.5 sm:grid-cols-3">
                  <label className={labelCls}>
                    Units
                    <select
                      className={fieldCls}
                      value={depthUnits}
                      onChange={(e) => {
                        const u = e.target.value as 'us' | 'metric'
                        if (u !== depthUnits) setTotalDepth((d) => Number((u === 'metric' ? d * 25.4 : d / 25.4).toFixed(u === 'metric' ? 1 : 3)))
                        setDepthUnits(u)
                      }}
                    >
                      <option value="us">in</option>
                      <option value="metric">mm</option>
                    </select>
                  </label>
                  <label className={labelCls}>
                    Time step (min)
                    <input type="number" min={1} className={fieldCls} value={timeStepMin} onChange={(e) => setTimeStepMin(Number(e.target.value))} />
                  </label>
                  <label className={labelCls} title="Adds this much to every depth for a future climate. Climate change suggests a value.">
                    Climate uplift (%)
                    <input type="number" step="1" min={0} max={200} className={fieldCls} value={uplift} onChange={(e) => setUplift(Number(e.target.value))} />
                  </label>
                  <label className={labelCls}>
                    Starts
                    <input
                      type="datetime-local"
                      className={fieldCls}
                      value={startLocal}
                      onChange={(e) => {
                        startTouched.current = true
                        setStartLocal(e.target.value)
                      }}
                    />
                  </label>
                  <label className={labelCls}>
                    Keep running after (hr)
                    <input type="number" min={0} className={fieldCls} value={afterHours} onChange={(e) => setAfterHours(Math.max(0, Number(e.target.value) || 0))} />
                  </label>
            </div>
            <h3 className={cn(subHeadCls, 'mt-4')}>Your own depth</h3>
                <div className="flex flex-wrap items-end gap-2">
                  <label className={cn(labelCls, 'w-32')}>
                    Depth ({depthUnits === 'metric' ? 'mm' : 'in'})
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      className={fieldCls}
                      value={totalDepth}
                      onChange={(e) => {
                        setFocusRp(null)
                        setTotalDepth(Number(e.target.value))
                      }}
                    />
                  </label>
                  <Button variant="outline" disabled={!(totalDepth > 0) || adding.busy} onClick={() => void adding.add({ depth: totalDepth }, false)}>
                    Add this storm
                  </Button>
                </div>
          </Disclosure>
          <Disclosure title="Write it into the .inp instead" hint="For handing the .inp to someone: the storm on show goes into a rain file the rain gage reads.">
                <SaveToModel
                  gages={gageNames}
                  gage={gageName}
                  onGageChange={setGageName}
                  filename={filename}
                  onFilenameChange={setFilename}
                  applyAll={applyAll}
                  onApplyAllChange={setApplyAll}
                  syncTimes={syncTimes}
                  onSyncTimesChange={setSyncTimes}
                  onSave={() => saveMutation.mutate()}
                  saving={saveMutation.isPending}
                  disabled={!result}
                  disabledReason="Pick a storm first"
                />
          </Disclosure>
        </TwoPane>
      </>
    ),

    record: (
      <>
        <ViewHeader title="Rain record" back={toStorms} actions={<ManualLink href={MANUAL.rainfall}>In the manual</ManualLink>}>
          Hourly rain and temperature at the pin, from Open-Meteo (ERA5-Land).
        </ViewHeader>
        <TwoPane
          form={
            <>
              <FormSection title="1 · Where">{locationBlock}</FormSection>
              <FormSection title="2 · When">
                <div className="flex gap-0.5 rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Period">
                  {(
                    [
                      ['year', 'Year'],
                      ['custom', 'Dates'],
                      ['forecast', 'Next 7 days'],
                    ] as const
                  ).map(([v, l]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={periodMode === v}
                      onClick={() => setPeriodMode(v)}
                      className={cn(
                        'h-7 flex-1 rounded-md text-[12px] transition-colors',
                        periodMode === v ? 'bg-fg/[0.08] font-medium text-fg' : 'text-muted hover:text-fg',
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                <div className="mt-2.5">
                  {periodMode === 'forecast' ? (
                    <p className="m-0 text-[12px] text-muted">The forecast for the last day and the next 7 days, to run the model on the coming week’s weather.</p>
                  ) : periodMode === 'year' ? (
                    <label className={labelCls}>
                      Year
                      <select className={fieldCls} value={climateYear} onChange={(e) => setClimateYear(Number(e.target.value))}>
                        {yearOptions.map((y) => (
                          <option key={y} value={y}>
                            {y}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        <label className={labelCls}>
                          From
                          <input type="date" className={fieldCls} value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
                        </label>
                        <label className={labelCls}>
                          To
                          <input type="date" className={fieldCls} value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
                        </label>
                      </div>
                      <p className="m-0 mt-1.5 text-[11.5px] text-muted">Up to 366 days. The archive runs a few days behind today.</p>
                    </>
                  )}
                </div>
                <label className={cn(labelCls, 'mt-2.5')}>
                  Units
                  <select className={fieldCls} value={contUnits} onChange={(e) => setContUnits(e.target.value as 'us' | 'metric')}>
                    <option value="metric">Metric (mm, °C)</option>
                    <option value="us">US (in, °F)</option>
                  </select>
                </label>
                <Button className="mt-3 w-full" variant="primary" onClick={() => void loadClimate()} disabled={climateLoading}>
                  {climateLoading ? 'Loading…' : climate ? 'Load again' : 'Load the record'}
                </Button>
                {climateError && <p className="m-0 mt-2 text-[12px] text-danger">{climateError}</p>}
              </FormSection>
            </>
          }
        >
          <Panel
            title="Rain and temperature"
            actions={
              climate ? (
                <span className="text-[11.5px] tabular-nums text-muted">
                  {climate.times.length.toLocaleString()} hours · {contUnits === 'us' ? `${(climate.totalPrecipMm / 25.4).toFixed(2)} in` : `${climate.totalPrecipMm.toFixed(1)} mm`}
                  {climate.temperatureStats.meanC != null &&
                    ` · mean ${contUnits === 'us' ? `${((climate.temperatureStats.meanC * 9) / 5 + 32).toFixed(1)} °F` : `${climate.temperatureStats.meanC.toFixed(1)} °C`}`}
                </span>
              ) : null
            }
          >
            {!climate ? (
              <p className="m-0 text-[13px] text-muted">Pick a place and a period, then load the record to see it here.</p>
            ) : (
              <ResponsiveContainer width="100%" height={300}>
                <ComposedChart data={climateChartData} margin={{ top: 6, right: 4, bottom: 14, left: 4 }}>
                  <CartesianGrid strokeDasharray="2 4" stroke="var(--color-border)" vertical={false} />
                  <XAxis
                    dataKey="timeHr"
                    type="number"
                    domain={['dataMin', 'dataMax']}
                    tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
                    stroke="var(--color-border)"
                    tickFormatter={(v) => `${Math.round(Number(v) / 24)}`}
                    label={{ value: 'Day', position: 'insideBottom', offset: -10, fontSize: 11, fill: 'var(--color-muted)' }}
                  />
                  <YAxis
                    yAxisId="precip"
                    width={48}
                    tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
                    stroke="var(--color-border)"
                    label={{ value: `Rain (${contUnits === 'us' ? 'in' : 'mm'}/hr)`, angle: -90, position: 'insideLeft', fontSize: 11, fill: 'var(--color-muted)', style: { textAnchor: 'middle' } }}
                  />
                  <YAxis
                    yAxisId="temp"
                    orientation="right"
                    width={44}
                    tick={{ fontSize: 10.5, fill: 'var(--color-muted)' }}
                    stroke="var(--color-border)"
                    label={{ value: contUnits === 'us' ? '°F' : '°C', angle: 90, position: 'insideRight', fontSize: 11, fill: 'var(--color-muted)' }}
                  />
                  <Tooltip
                    contentStyle={{ background: 'var(--color-elevated)', border: '1px solid var(--color-border)', borderRadius: 8, fontSize: 11 }}
                    labelFormatter={(_l, payload) => (payload?.[0]?.payload as { label?: string } | undefined)?.label ?? String(_l)}
                  />
                  <Line yAxisId="temp" type="monotone" dataKey="temp" name="Temperature" stroke="var(--color-warning)" strokeOpacity={0.6} dot={false} strokeWidth={1} isAnimationActive={false} />
                  <Area yAxisId="precip" type="stepAfter" dataKey="precip" name="Rain" stroke="var(--color-ic-rain)" fill="var(--color-ic-rain)" fillOpacity={0.55} dot={false} strokeWidth={1.2} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </Panel>
          <Panel title={<span className="inline-flex items-center gap-2"><CloudRain className="h-4 w-4 text-ic-rain" />3 · Add it as a storm</span>}>
            <Button variant="primary" onClick={() => addRecordStorm.mutate()} disabled={!climate || addRecordStorm.isPending} title={climate ? undefined : 'Load the record first'}>
              {addRecordStorm.isPending ? 'Adding…' : 'Add storm'}
            </Button>
          </Panel>
          <Disclosure title="Use its temperatures for evaporation" hint="The record’s daily highs and lows go to climate.dat, and Simulation options → Climate reads them (Hargreaves evaporation and snowmelt) at this latitude.">
            <label className="flex cursor-pointer items-center gap-2.5 text-[12.5px] text-fg-soft">
              <Switch checked={contDryOnly} onCheckedChange={setContDryOnly} />
              Evaporate only in dry periods (recommended)
            </label>
            <Button className="mt-3" variant="outline" onClick={() => applyTempMutation.mutate()} disabled={!climate || applyTempMutation.isPending}>
              {applyTempMutation.isPending ? 'Setting…' : 'Use for evaporation'}
            </Button>
            {!climate && <p className="m-0 mt-2 text-[11.5px] text-muted">Load a record first.</p>}
          </Disclosure>
          <Disclosure title="Write it into the .inp instead" hint="A rain gage in the .inp reads the record, and the simulation dates are set to it.">
            <SaveToModel
              gages={gageNames}
              gage={contGageName}
              onGageChange={setContGageName}
              filename={contFilename}
              onFilenameChange={setContFilename}
              applyAll={contApplyAll}
              onApplyAllChange={setContApplyAll}
              note="The simulation dates are set to the record."
              extra={
                <label className="flex cursor-pointer items-center gap-2.5 text-fg-soft">
                  <Switch checked={contUseTemp} onCheckedChange={setContUseTemp} />
                  Also use its temperatures for evaporation and snowmelt
                </label>
              }
              onSave={() => saveContinuousMutation.mutate()}
              saving={saveContinuousMutation.isPending}
              disabled={!climate}
              disabledReason="Load a record first"
            />
          </Disclosure>
        </TwoPane>
      </>
    ),

    climate: (
      <>
        <ViewHeader title="Climate adjustments" actions={<ManualLink href={MANUAL.climatology}>In the manual</ManualLink>}>
          Monthly rain, temperature and evaporation changes from EPA’s SWMM-CAT projections at the pin.
        </ViewHeader>
        <ClimatePanel
          lat={lat}
          lon={lon}
          flowUnits={flowUnits}
          location={locationBlock}
          applyLabel="Write to the model"
          onApply={applyAdjustments}
          onCreateScenario={createClimateScenario}
          scenarioName={activeScenarioName}
          onAddStorms={addClimateStorms}
          inModel={adjustments.data === undefined ? undefined : modelAdjustments}
          onClear={clearAdjustments}
        />
      </>
    ),
  }

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <RainNav
        view={view}
        onChange={setView}
        labels={{ gages: (raingages.data?.length ?? 0) > 1 ? 'Rain gages' : 'Rain gage' }}
        counts={{ gages: raingages.data?.length, storms: storms.data ? storms.data.storms.filter((x) => x.kind !== 'model').length : undefined, climate: adjustments.data === undefined ? undefined : modelAdjustments.length }}
      />
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">
        <div className="mx-auto max-w-[1440px] px-5 pb-10 pt-5 sm:px-6">{views[view]}</div>
      </div>
    </div>
  )
}

const labelCls = 'block text-[12px] font-medium text-fg-soft'
const subHeadCls = 'm-0 mb-2.5 text-[12px] font-semibold text-muted'
const fieldCls = 'field mt-1 block h-8 w-full py-0 text-[12.5px]'

/** A closed-by-default panel for the less common way to do something. */
function Disclosure({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <details className="group rounded-[var(--radius-panel)] border border-border bg-elevated px-4 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-semibold text-fg [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-3.5 w-3.5 text-muted transition-transform group-open:rotate-90" aria-hidden />
        {title}
      </summary>
      {hint && <p className="m-0 mb-3 mt-1.5 text-[12px] text-muted">{hint}</p>}
      <div className={hint ? '' : 'mt-3'}>{children}</div>
    </details>
  )
}
