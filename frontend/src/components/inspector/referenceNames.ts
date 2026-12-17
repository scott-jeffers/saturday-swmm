/**
 * Names the inspector's reference boxes can suggest (From/To node, Outlet, Rain gage, curves…),
 * read from the model's sections only once one of those boxes is focused.
 */
import { useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { api, type SectionData } from '../../api/client'
import type { Suggestion } from '../ui/SuggestInput'

export type RefKind =
  | 'node'
  | 'node-or-subcatchment'
  | 'subcatchment'
  | 'raingage'
  | 'snowpack'
  | 'pump-curve'
  | 'storage-curve'
  | 'rating-curve'
  | 'outfall-stage'
  | 'subarea-route'
  | 'orifice-shape'
  | 'weir-shape'

/** Fixed choices (no model lookup). */
const FIXED: Partial<Record<RefKind, Suggestion[]>> = {
  'subarea-route': [
    { value: 'OUTLET', detail: 'both subareas to the outlet' },
    { value: 'IMPERVIOUS', detail: 'pervious runs onto impervious' },
    { value: 'PERVIOUS', detail: 'impervious runs onto pervious' },
  ],
  'orifice-shape': [
    { value: 'CIRCULAR', detail: 'Geom1 = diameter' },
    { value: 'RECT_CLOSED', detail: 'Geom1 = height' },
  ],
  'weir-shape': [
    { value: 'RECT_OPEN', detail: 'transverse, side flow, roadway' },
    { value: 'TRIANGULAR', detail: 'V-notch' },
    { value: 'TRAPEZOIDAL', detail: 'trapezoidal' },
  ],
}

const SECTIONS: Partial<Record<RefKind, string[]>> = {
  node: ['JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS'],
  'node-or-subcatchment': ['JUNCTIONS', 'OUTFALLS', 'STORAGE', 'DIVIDERS', 'SUBCATCHMENTS'],
  subcatchment: ['SUBCATCHMENTS'],
  raingage: ['RAINGAGES'],
  snowpack: ['SNOWPACKS'],
  'pump-curve': ['CURVES'],
  'storage-curve': ['CURVES'],
  'rating-curve': ['CURVES'],
  'outfall-stage': ['CURVES', 'TIMESERIES'],
}

const DETAIL: Record<string, string> = {
  JUNCTIONS: 'junction',
  OUTFALLS: 'outfall',
  STORAGE: 'storage',
  DIVIDERS: 'divider',
  SUBCATCHMENTS: 'subcatchment',
  RAINGAGES: 'rain gage',
  SNOWPACKS: 'snow pack',
  TIMESERIES: 'time series',
}

/** Curve name → its type (Pump1…, Storage, Rating, Tidal…), from the row that names the type. */
export function curveTypes(rows: SectionData['rows']): Map<string, string> {
  const out = new Map<string, string>()
  for (const r of rows ?? []) {
    const [name, maybeType] = r.values
    if (!name) continue
    if (!out.has(name)) out.set(name, '')
    if (maybeType && /^[a-z]/i.test(maybeType) && !out.get(name)) out.set(name, maybeType)
  }
  return out
}

/** Unique first-column names of a section, in model order. */
export function sectionNames(rows: SectionData['rows']): string[] {
  const seen = new Set<string>()
  for (const r of rows ?? []) if (r.values[0]) seen.add(r.values[0])
  return [...seen]
}

function curveFilter(kind: RefKind, type: string): boolean {
  const t = type.toLowerCase()
  if (!t) return true // untyped: offer it rather than hide it
  if (kind === 'pump-curve') return t.startsWith('pump')
  if (kind === 'storage-curve') return t === 'storage'
  if (kind === 'rating-curve') return t === 'rating'
  if (kind === 'outfall-stage') return t === 'tidal'
  return true
}

/** Build the suggestion list for a kind from loaded sections. */
export function suggestionsFor(kind: RefKind, sections: Record<string, SectionData | null | undefined>): Suggestion[] | null {
  if (FIXED[kind]) return FIXED[kind]!
  const need = SECTIONS[kind] ?? []
  if (need.some((n) => sections[n] === undefined)) return null
  const out: Suggestion[] = []
  for (const name of need) {
    const rows = sections[name]?.rows
    if (name === 'CURVES') {
      for (const [c, type] of curveTypes(rows)) if (curveFilter(kind, type)) out.push({ value: c, detail: type ? `${type} curve` : 'curve' })
    } else for (const n of sectionNames(rows)) out.push({ value: n, detail: DETAIL[name] })
  }
  return out
}

/** Loads lazily: call `want(kind)` when a box is focused; `list(kind)` is null until loaded. */
export function useReferenceNames() {
  const [wanted, setWanted] = useState<Set<string>>(() => new Set())
  const all = [...new Set(Object.values(SECTIONS).flat())] as string[]
  const qs = useQueries({
    queries: all.map((name) => ({
      queryKey: ['section', name],
      queryFn: () => api.getSection(name).catch(() => null),
      enabled: wanted.has(name),
      staleTime: 5_000,
    })),
  })
  const sections: Record<string, SectionData | null | undefined> = {}
  all.forEach((name, i) => {
    sections[name] = qs[i].isSuccess ? qs[i].data : undefined
  })
  return {
    want: (kind: RefKind) => {
      const need = SECTIONS[kind] ?? []
      if (need.every((n) => wanted.has(n))) {
        need.forEach((n) => {
          const q = qs[all.indexOf(n)]
          if (q.isStale && !q.isFetching) void q.refetch()
        })
        return
      }
      setWanted((w) => new Set([...w, ...need]))
    },
    list: (kind: RefKind) => suggestionsFor(kind, sections),
  }
}
