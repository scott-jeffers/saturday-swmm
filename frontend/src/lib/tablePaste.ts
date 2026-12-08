/**
 * Paste a block from Excel or Google Sheets into the Elements table.
 *
 * - With a header row (column keys or labels, units ignored) and an ID column,
 *   each pasted row goes to the element with that ID, in any order.
 * - With a header row but no IDs, rows fill the target rows in order.
 * - Without a header, the block fills the target rows in order, starting at
 *   the chosen column and moving right through the editable columns.
 */
import { parsePasteGrid } from './tableFilter'

export type PasteColumn = { key: string; label: string; editable: boolean }
export type PasteEdit = { id: string; key: string; value: string }
export type PastePlan = {
  mode: 'by-id' | 'by-position'
  edits: PasteEdit[]
  /** Rows that will change. */
  rowIds: string[]
  /** Columns that will change, in order. */
  columns: string[]
  /** IDs in the paste that aren't in this table. */
  unknownIds: string[]
  /** Header cells that name no editable column. */
  ignored: string[]
  /** Pasted rows past the last target row. */
  extraRows: number
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, '')
    .replace(/[^a-z0-9%]+/g, '')

const ID_NAMES = new Set(['id', 'name', 'element', 'elementid', 'objectid'])

/** Which column each header cell names (null when none). */
export function matchHeader(cells: string[], cols: PasteColumn[]): (string | null)[] {
  const by = new Map<string, string>()
  for (const c of cols) {
    by.set(norm(c.key), c.key)
    by.set(norm(c.label), c.key)
  }
  return cells.map((cell) => {
    const n = norm(cell)
    if (!n) return null
    if (ID_NAMES.has(n)) return 'id'
    return by.get(n) ?? null
  })
}

export function planPaste(
  text: string,
  cols: PasteColumn[],
  /** Rows to fill in order when the paste has no IDs (the selection, or the rows shown). */
  targetIds: string[],
  /** Every row ID in this table, for matching by ID. */
  allIds: Set<string>,
  /** Without a header: the column the first pasted column goes to. */
  startCol?: string,
): PastePlan | null {
  const grid = parsePasteGrid(text) ?? (text.trim() ? [[text.trim()]] : null)
  if (!grid || !grid.length) return null
  const editable = cols.filter((c) => c.editable)
  const head = matchHeader(grid[0]!, cols)
  const named = head.filter((h) => h !== null).length
  const nonEmpty = grid[0]!.filter((c) => c.trim()).length
  const hasHeader = named > 0 && named * 2 >= nonEmpty
  const edits: PasteEdit[] = []
  const unknownIds: string[] = []
  const ignored: string[] = []
  let extraRows = 0
  const isEditable = (k: string | null) => k !== null && editable.some((c) => c.key === k)

  if (hasHeader) {
    grid[0]!.forEach((cell, i) => {
      if (cell.trim() && head[i] !== 'id' && !isEditable(head[i]!)) ignored.push(cell.trim())
    })
    const idAt = head.indexOf('id')
    const body = grid.slice(1).filter((r) => r.some((c) => c.trim()))
    body.forEach((row, ri) => {
      let id: string | undefined
      if (idAt >= 0) {
        id = (row[idAt] ?? '').trim()
        if (!allIds.has(id)) {
          if (id) unknownIds.push(id)
          return
        }
      } else {
        id = targetIds[ri]
        if (id === undefined) {
          extraRows++
          return
        }
      }
      row.forEach((v, ci) => {
        const key = head[ci]
        if (key && key !== 'id' && isEditable(key)) edits.push({ id: id!, key, value: v.trim() })
      })
    })
    return finish(idAt >= 0 ? 'by-id' : 'by-position')
  }

  const c0 = Math.max(0, editable.findIndex((c) => c.key === startCol))
  grid.forEach((row, ri) => {
    const id = targetIds[ri]
    if (id === undefined) {
      if (row.some((c) => c.trim())) extraRows++
      return
    }
    row.forEach((v, ci) => {
      const col = editable[c0 + ci]
      if (col) edits.push({ id, key: col.key, value: v.trim() })
    })
  })
  return finish('by-position')

  function finish(mode: PastePlan['mode']): PastePlan {
    const rowIds = [...new Set(edits.map((e) => e.id))]
    const columns = [...new Set(edits.map((e) => e.key))]
    return { mode, edits, rowIds, columns, unknownIds, ignored, extraRows }
  }
}
