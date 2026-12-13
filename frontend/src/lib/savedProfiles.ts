/**
 * Saved profiles (Profile view): a named route from one node to another, maybe via
 * others. Like saved graphs they live in the project folder (profiles.json), so they
 * travel with the project; profiles this browser kept for it before are moved in once.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { getPref, setPref } from './prefs'

export type SavedProfile = { name: string; start: string; end: string; via: string[] }

/** Where this browser kept saved profiles before they moved into the project folder. */
const legacyKey = (project: string) => `profiles:${project}`

export function parseSavedProfiles(v: unknown): SavedProfile[] {
  if (typeof v === 'string') {
    try {
      v = JSON.parse(v)
    } catch {
      return []
    }
  }
  if (!Array.isArray(v)) return []
  return v
    .filter((s) => s && typeof s.start === 'string' && typeof s.end === 'string')
    .map((s) => ({
      name: typeof s.name === 'string' ? s.name : `${s.start} → ${s.end}`,
      start: s.start,
      end: s.end,
      via: Array.isArray(s.via) ? s.via.filter((x: unknown): x is string => typeof x === 'string') : [],
    }))
}

const same = (a: SavedProfile, b: SavedProfile) => a.start === b.start && a.end === b.end && a.via.join(',') === b.via.join(',')

/** Saved profiles for the open project; with no project there is nothing to save to. */
export function useSavedProfiles(project: string | null | undefined) {
  const qc = useQueryClient()
  const key = ['saved-profiles', project ?? '']
  const q = useQuery({ queryKey: key, queryFn: async () => parseSavedProfiles((await api.getProfiles()).profiles), enabled: Boolean(project), staleTime: Infinity, retry: false })
  const list = useMemo(() => q.data ?? [], [q.data])
  const write = (next: SavedProfile[]) => {
    if (!project) return
    qc.setQueryData(key, next)
    api.putProfiles(next).catch(() => void qc.invalidateQueries({ queryKey: key }))
  }
  const writeRef = useRef(write)
  writeRef.current = write
  useEffect(() => {
    if (!project || !q.isSuccess) return
    const old = parseSavedProfiles(getPref(legacyKey(project), '[]'))
    if (!old.length) return
    setPref(legacyKey(project), '[]')
    writeRef.current([...list, ...old.filter((o) => !list.some((x) => same(x, o)))])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, q.isSuccess])
  return [list, write] as const
}
