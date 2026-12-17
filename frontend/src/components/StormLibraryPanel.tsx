/**
 * Add design storms to the project's storms: one per NOAA Atlas 14 return
 * period, or one from a depth you type. Storms don't change the model; every
 * scenario can then be run under each of them (Runs page).
 */
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { calculateHyetograph, minutesToSwmmInterval, toSwmmDatFile } from '../lib/storm'
import type { CalculationResult, ChicagoParams, NoaaReturnPeriodData, StormCategory } from '../lib/storm'
import { invalidateProjectQueries } from '../lib/projectQueries'
import { useToast } from './ui'

export type DesignSettings = {
  noaa: NoaaReturnPeriodData[] | null
  durationHr: number
  category: StormCategory
  subType: string
  timeStepMin: number
  depthUnits: 'us' | 'metric'
  startLocal: string
  /** Climate uplift on depth, percent. */
  uplift: number
  /** Hours a run keeps going after the rain. */
  afterHours: number
  /** IDF inputs when category is Chicago. */
  chicago?: ChicagoParams
}

/** The NOAA depth for a return period at this duration, in the storm's units (no uplift). */
export function noaaDepth(s: Pick<DesignSettings, 'noaa' | 'durationHr' | 'depthUnits'>, rp: number): number | null {
  const pt = s.noaa?.find((p) => p.returnPeriod === rp)?.dataPoints.find((d) => d.durationLabel === `${s.durationHr}-hr`)
  if (!pt) return null
  return s.depthUnits === 'metric' ? pt.depth * 25.4 : pt.depth
}

export function useAddDesignStorms(s: DesignSettings, onAdded?: (lastId: string) => void) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const unitLabel = s.depthUnits === 'metric' ? 'mm' : 'in'
  const dur = `${s.durationHr}-hour`
  // "Bui 10 (T=10)", not "Bui Bui 10 (T=10)".
  const shape = s.subType.startsWith(s.category) ? s.subType : `${s.category} ${s.subType}`
  const tag = s.uplift ? ` +${s.uplift}%` : ''

  const save = async (rp: number | null, steps: CalculationResult['detailedData'], depth: number, label: string) => {
    const start = new Date(s.startLocal)
    if (Number.isNaN(start.getTime())) throw new Error('Set a storm start time first')
    const text = toSwmmDatFile(steps, {
      start,
      stationId: 'STORM',
      valueKind: 'depth',
      comment: `${label}: ${shape}, ${depth.toFixed(2)} ${unitLabel}${s.uplift ? ` (includes +${s.uplift} % climate uplift)` : ''}`,
    })
    return api.createStorm({
      name: label,
      text,
      format: 'VOLUME',
      interval: minutesToSwmmInterval(s.timeStepMin),
      units: s.depthUnits === 'metric' ? 'MM' : 'IN',
      after_hours: s.afterHours,
      kind: 'design',
      return_period: rp ?? undefined,
      duration_hr: s.durationHr,
      note: `${rp ? `NOAA Atlas 14 ${rp}-year ${dur}, ` : ''}${shape}${s.uplift ? `, +${s.uplift} % climate uplift` : ''}`,
    })
  }

  const build = (depth: number) => {
    const calc = calculateHyetograph({
      totalDepthInput: depth,
      durationInput: s.durationHr,
      stormCategory: s.category,
      stormSubType: s.subType,
      chicago: s.chicago,
      timeStepMinutes: s.timeStepMin,
      depthUnit: s.depthUnits,
      durationUnit: 'hours',
    })
    if (!calc.detailedData.length) throw new Error('No storm can be built from these values')
    return calc.detailedData
  }

  /** One storm per return period (NOAA depths), or one storm from a typed depth. */
  const add = async (what: { periods: number[] } | { depth: number; name?: string } | { depths: { depth: number; name: string; rp?: number; note?: string }[] }, andRun: boolean) => {
    setBusy(true)
    const made: string[] = []
    try {
      if ('periods' in what) {
        for (const rp of what.periods) {
          const d = noaaDepth(s, rp)
          if (d == null) throw new Error(`NOAA has no ${s.durationHr}-hour depth for ${rp} years`)
          const depth = d * (1 + s.uplift / 100)
          made.push((await save(rp, build(depth), depth, `${rp}-year ${dur}${tag}`)).id)
        }
      } else if ('depths' in what) {
        // Depths that already carry any change (e.g. climate projections): no uplift on top.
        for (const d of what.depths) made.push((await save(d.rp ?? null, build(d.depth), d.depth, d.name)).id)
      } else {
        const depth = what.depth * (1 + s.uplift / 100)
        made.push((await save(null, build(depth), depth, what.name?.trim() || `${Number(what.depth.toFixed(2))} ${unitLabel} ${dur}${tag}`)).id)
      }
      invalidateProjectQueries(qc)
      if (andRun) {
        const scen = await api.listScenarios()
        await api.startBatch(scen.scenarios.flatMap((x) => made.map((storm) => ({ scenario: x.id, storm }))))
        void qc.invalidateQueries({ queryKey: ['run-batch'] })
        navigate('/runs')
      } else {
        toast({ title: made.length === 1 ? 'Added the storm' : `Added ${made.length} storms`, description: 'They’re on Storms, ready to run under every scenario.', tone: 'success' })
        if (made.length) onAdded?.(made[made.length - 1])
      }
    } catch (e) {
      toast({ title: 'Couldn’t add the storms', description: (e as Error).message, tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }
  return { add, busy }
}
