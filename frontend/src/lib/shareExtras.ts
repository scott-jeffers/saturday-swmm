/**
 * The parts of a share link beyond the view (Saturday-SWMM Online): the sender's
 * edits to the model, their saved graphs and profiles, and their Problems limits.
 * Built here for the Share button and taken in here by the link opener.
 */
import { api } from '../api/client'
import { fingerprint } from './fingerprint'
import { parseSaved, type GraphDef } from './graphs'
import { setPref, getPref } from './prefs'
import { parseSavedProfiles, type SavedProfile } from './savedProfiles'
import type { ShareState } from './shareLink'
import { applyPatch, makePatch, type Hunk } from './textPatch'

export const LIMITS_PREF = 'swmm-problem-limits'

/** A saved graph as it travels: runs and the baseline are this browser's ids, so they follow the app there. */
export function graphForLink(g: GraphDef): GraphDef {
  const colors = g.colors ? Object.fromEntries(Object.entries(g.colors).filter(([k]) => !k.startsWith('@'))) : undefined
  return { ...g, runs: null, baseline: null, ...(colors ? { colors } : {}) }
}

/** The hunks from the published text to the edited one, or null when nothing changed. */
export function editsForLink(published: string, edited: string): { f: string; d: Hunk[] } | null {
  if (published === edited) return null
  return { f: fingerprint(published), d: makePatch(published, edited) }
}

/** The edited text, or null when the link's edits were made on another version of the model. */
export function applyLinkEdits(published: string, x: NonNullable<ShareState['x']>): string | null {
  if (fingerprint(published) !== x.f) return null
  return applyPatch(published, x.d)
}

/** Add what isn't there yet: graphs by id, profiles by route. */
export function mergeGraphs(have: GraphDef[], incoming: unknown[]): GraphDef[] {
  const add = parseSaved(incoming).filter((g) => !have.some((x) => x.id === g.id))
  return [...have, ...add]
}
export function mergeProfiles(have: SavedProfile[], incoming: unknown[]): SavedProfile[] {
  const key = (p: SavedProfile) => `${p.start}>${p.via.join(',')}>${p.end}`
  const add = parseSavedProfiles(incoming).filter((p) => !have.some((x) => key(x) === key(p)))
  return [...have, ...add]
}

/** Take in a link's extras once its model is open. Returns notes for the person opening it. */
export async function takeLinkExtras(s: ShareState, published: string | null): Promise<string[]> {
  const notes: string[] = []
  if (s.x) {
    const text = published != null ? applyLinkEdits(published, s.x) : null
    if (text == null) notes.push('The sender’s edits were made on another version of this model, so it opened as published.')
    else {
      await api.saveInp(text)
      notes.push('Opened with the sender’s edits. Run it to see their results.')
    }
  }
  if (s.sg?.length) {
    const have = parseSaved((await api.getGraphs().catch(() => ({ graphs: [] }))).graphs)
    const next = mergeGraphs(have, s.sg)
    if (next.length > have.length) await api.putGraphs(next).catch(() => undefined)
  }
  if (s.sp?.length) {
    const have = parseSavedProfiles((await api.getProfiles().catch(() => ({ profiles: [] }))).profiles)
    const next = mergeProfiles(have, s.sp)
    if (next.length > have.length) await api.putProfiles(next).catch(() => undefined)
  }
  if (s.pl) {
    try {
      JSON.parse(s.pl)
      if (getPref(LIMITS_PREF, '') !== s.pl) setPref(LIMITS_PREF, s.pl)
    } catch {
      /* not limits: leave this browser's */
    }
  }
  return notes
}
