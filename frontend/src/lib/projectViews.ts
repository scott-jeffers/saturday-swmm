/**
 * Saved graphs and saved profiles travel with the project: the desktop keeps them in the
 * project's settings file (.saturday-swmm.json, through /api/projects/views), and the
 * online app writes them into that file in the project .zip. While working, they live in
 * this browser's prefs (`graphs:<project>`, `profiles:<project>`), which the pages read.
 */
import { useEffect } from 'react'
import { getPref, setPref } from './prefs'

export type ViewKind = 'graphs' | 'profiles'
export const VIEW_KINDS: ViewKind[] = ['graphs', 'profiles']
/** The prefs the Graphs tab and Profile keep them in. */
export const viewPref = (kind: ViewKind, project: string) => `${kind}:${project}`
/** Their keys in the project settings file. */
export const VIEW_SETTING: Record<ViewKind, string> = { graphs: 'saved_graphs', profiles: 'saved_profiles' }

type Views = Partial<Record<ViewKind, unknown[] | null>>

function readList(kind: ViewKind, project: string): unknown[] {
  try {
    const v = JSON.parse(getPref(viewPref(kind, project), '[]'))
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

/** What a project's settings file should say about its saved views (online .zip). */
export function viewSettings(project: string): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {}
  for (const k of VIEW_KINDS) {
    const list = readList(k, project)
    if (list.length) out[VIEW_SETTING[k]] = list
  }
  return out
}

/** Take the saved views from an opened project's settings file (online .zip); none saved = none. */
export function takeViewSettings(project: string, settings: Record<string, unknown>) {
  for (const k of VIEW_KINDS) {
    const v = settings[VIEW_SETTING[k]]
    setPref(viewPref(k, project), JSON.stringify(Array.isArray(v) ? v : []))
  }
}

/** Forget this browser's saved views for a project (online: another model was opened). */
export function clearViews(project: string) {
  for (const k of VIEW_KINDS) if (getPref(viewPref(k, project), '')) setPref(viewPref(k, project), '[]')
}

async function call(method: 'GET' | 'PUT', body?: Views): Promise<Views | null> {
  try {
    const r = await fetch('/api/projects/views', {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    return r.ok ? ((await r.json()) as Views) : null
  } catch {
    return null
  }
}

/**
 * Desktop: keep the open project's saved graphs and profiles in its settings file. On
 * opening, the file's lists replace this browser's (graphs saved here before they were
 * kept with the project are written into it); after that each change is written back.
 */
export function useProjectViewsSync(project: string | null | undefined, enabled: boolean) {
  useEffect(() => {
    if (!enabled || !project) return
    let live = true
    let ready = false
    const last: Record<ViewKind, string> = { graphs: '', profiles: '' }
    let timer: ReturnType<typeof setTimeout> | undefined
    let pending: Views = {}
    void call('GET').then(async (v) => {
      if (!live || !v) return
      const migrate: Views = {}
      for (const k of VIEW_KINDS) {
        const fromFile = v[k]
        if (Array.isArray(fromFile)) {
          const raw = JSON.stringify(fromFile)
          if (getPref(viewPref(k, project), '[]') !== raw) setPref(viewPref(k, project), raw)
          last[k] = raw
        } else {
          const local = readList(k, project)
          last[k] = JSON.stringify(local)
          if (local.length) migrate[k] = local
        }
      }
      if (Object.keys(migrate).length) await call('PUT', migrate)
      ready = true
    })
    const onPrefs = () => {
      if (!ready) return
      const changed: Views = {}
      for (const k of VIEW_KINDS) {
        const now = JSON.stringify(readList(k, project))
        if (now !== last[k]) {
          last[k] = now
          changed[k] = JSON.parse(now) as unknown[]
        }
      }
      if (!Object.keys(changed).length) return
      pending = { ...pending, ...changed }
      clearTimeout(timer)
      timer = setTimeout(() => {
        const body = pending
        pending = {}
        void call('PUT', body)
      }, 300)
    }
    window.addEventListener('saturday-swmm-prefs', onPrefs)
    return () => {
      live = false
      clearTimeout(timer)
      window.removeEventListener('saturday-swmm-prefs', onPrefs)
    }
  }, [project, enabled])
}
