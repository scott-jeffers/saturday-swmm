/** Whether the INP editor holds unsaved text, so the header can say so on any page. */
import { useSyncExternalStore } from 'react'

let dirty = false
/** Draft text kept while the user visits other pages, and the .inp it was typed in. */
export const editorDraft: { text: string | null; path: string | null } = { text: null, path: null }
const subs = new Set<() => void>()

export function setEditorDirty(v: boolean) {
  if (!v) {
    editorDraft.text = null
    editorDraft.path = null
  }
  if (dirty === v) return
  dirty = v
  subs.forEach((f) => f())
}

export function useEditorDirty() {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    () => dirty,
  )
}
