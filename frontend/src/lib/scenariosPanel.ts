/** The Scenarios panel at the right of every page: open or not, remembered in this browser. */
import type { Scenario } from '../api/client'
import { getPref, setPref, usePref } from './prefs'

const KEY = 'scenarios-panel'
export const useScenariosOpen = () => usePref(KEY) === '1'
export const setScenariosOpen = (open: boolean) => setPref(KEY, open ? '1' : '0')
export const toggleScenarios = () => setScenariosOpen(getPref(KEY) !== '1')

/** Scenarios with each one's copies under it, and how deep it sits. */
export function scenarioTree<T extends Pick<Scenario, 'id' | 'parent'>>(list: T[]): { s: T; depth: number }[] {
  const out: { s: T; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const s of list.filter((x) => (x.parent ?? null) === parent)) {
      out.push({ s, depth })
      walk(s.id, depth + 1)
    }
  }
  walk(null, 0)
  for (const s of list) if (!out.some((o) => o.s.id === s.id)) out.push({ s, depth: 0 })
  return out
}

/** "No LID · Model rainfall" vs "With LID · Model rainfall": only what differs. */
export function shortVs(label: string, other: string) {
  const a = label.split(' · ')
  const b = other.split(' · ')
  while (a.length > 1 && b.length > 1 && a[a.length - 1] === b[b.length - 1]) {
    a.pop()
    b.pop()
  }
  return a.join(' · ')
}
