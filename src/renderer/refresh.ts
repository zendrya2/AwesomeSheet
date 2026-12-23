// Refreshing data that was added with Get data (ADR-0039): only the block that came from the web is rewritten, in one Undo
// step. When it grows, rows are inserted so what is below moves down and formulas over the data grow with it, and formulas
// beside it are copied into the new rows. Nothing is written when the sheet no longer looks the same.
import type { DataFetchResult } from '../shared/api'
import { shiftFormula } from '../shared/formulaTokens.ts'
import { findTables, finishTable, mergeRaw, rawFromJson, tableFromRows, type DataTable } from '../shared/webdata.ts'
import { keepConnection, type Connection } from './connections'
import { done, fail, type Outcome } from './outcome'
import { protectedNote } from './protection'
import type { Sheet, UniverAPI } from './sheet'
import { isBlank, plural, usedExtent } from './sheetBlocks'
import { asOneUndoStep } from './undoBatch'

type Fetched = Extract<DataFetchResult, { ok: true }>
type UCell = { v?: string | number | boolean | null; t?: number; f?: string | null; s?: unknown; p?: null; si?: null }

/** The same table as before, from what came back; null when the answer no longer has it. */
export function tableFor(res: Fetched, choice: Connection['choice']): DataTable | null {
  if (res.kind === 'json') {
    if (choice.kind !== 'json') return null
    const exists = findTables(res.json).some((c) => c.kind === choice.table && JSON.stringify(c.path) === JSON.stringify(choice.path))
    if (!exists) return null
    const pages = res.pages ?? [res.json]
    return finishTable(mergeRaw(pages.map((p) => rawFromJson(p, { path: choice.path, kind: choice.table }))))
  }
  if (choice.kind !== 'sheet') return null
  const found = res.tables.find((t) => t.name === choice.name) ?? (res.tables.length === 1 ? res.tables[0] : undefined)
  if (!found) return null
  const table = tableFromRows(found.rows)
  found.formats?.forEach((fmt, c) => { if (fmt && c < table.formats.length) table.formats[c] = fmt })
  return table
}

const printOf = (values: unknown[]): string => JSON.stringify(values.map((v) => v ?? ''))
/** The values of one row of the block, as they read back from the sheet (`row` is 0-based). */
export const rowPrint = (sheet: Sheet, row: number, cols: number): string => printOf(sheet.getRange(row, 0, 1, cols).getValues()[0])

/** How far down a block of added rows is looked for. */
const GROWN = 200

/**
 * How many rows the data takes up now, the heading included. The last row written last time is looked for first, so that
 * rows the user deleted or added inside the data, and an Undo of the last refresh, are all noticed: nothing below the
 * data is ever written over.
 */
export function blockRows(sheet: Sheet, conn: Connection): number {
  if (conn.rows < 2) return 1
  const cols = conn.headers.length
  const height = sheet.getMaxRows()
  const at = (rows: number, print: string): boolean => rows >= 2 && rows <= height && rowPrint(sheet, rows - 1, cols) === print
  if (at(conn.rows, conn.tail)) return conn.rows
  if (conn.before && at(conn.before.rows, conn.before.tail)) return conn.before.rows
  const range = sheet.getRange(0, 0, Math.min(height, conn.rows + GROWN), cols)
  const values = range.getValues()
  const prints = values.map(printOf)
  for (let rows = Math.min(conn.rows - 1, prints.length); rows >= 2; rows--) if (prints[rows - 1] === conn.tail) return rows
  for (let rows = conn.rows + 1; rows <= prints.length; rows++) if (prints[rows - 1] === conn.tail) return rows
  // the last row itself was edited: the data ends where only empty rows and formulas are left
  const formulas = range.getFormulas()
  const empty = (r: number): boolean => values[r].every(isBlank)
  const computed = (r: number): boolean => formulas[r].some(Boolean)
  let end = Math.min(conn.rows, values.length)
  if (!conn.gaps) {
    const first = values.findIndex((_, r) => r >= 1 && r < end && empty(r) && !computed(r))
    if (first >= 0) end = first
  }
  while (end > 1 && (empty(end - 1) || computed(end - 1))) end--
  return end
}

/** Whether `b` is `a` filled down by `by` rows: a column of the same formula, not a one-off beside the data. */
const filledFrom = (a: string, b: string, by: number): boolean => {
  const tidy = (f: string): string => f.replace(/\s+/g, '').toUpperCase()
  const moved = a && b ? shiftFormula(a, by) : null
  return moved !== null && tidy(moved) === tidy(b)
}

/** No style on the headings (the user may have changed theirs); number formats for the values. */
function dataCell(v: string | number | boolean | null, fmt: string | null): UCell {
  if (v === null) return { v: null, f: null, p: null, si: null }
  const base = { f: null, p: null, si: null }
  if (typeof v === 'number') return { ...base, v, t: 2, ...(fmt ? { s: { n: { pattern: fmt } } } : {}) }
  if (typeof v === 'boolean') return { ...base, v, t: 3 }
  return { ...base, v, t: 1 }
}

/**
 * The rows that differ from what is on the sheet, as [first, last] ranges to write. Writing a cell is slow, and most of a
 * list usually comes back the same; close ranges are joined, and a scattered change is written as one range.
 */
function changedRanges(sheet: Sheet, grid: UCell[][]): [number, number][] {
  const matrix = sheet.getSheet().getCellMatrix()
  const same = (r: number, c: number, next: UCell): boolean => {
    const cell = matrix.getValue(r, c)
    if (cell?.f || cell?.p) return false
    const v = cell?.v ?? null
    if (next.v === null) return v === null || v === ''
    return typeof next.v === 'boolean' ? cell?.t === 3 && Number(v) === Number(next.v) : v === next.v
  }
  const ranges: [number, number][] = []
  grid.forEach((row, r) => {
    if (row.every((next, c) => same(r, c, next))) return
    const last = ranges[ranges.length - 1]
    if (last && r - last[1] <= 20) last[1] = r
    else ranges.push([r, r])
  })
  return ranges.length > 200 ? [[ranges[0][0], ranges[ranges.length - 1][1]]] : ranges
}

const occupied = (sheet: Sheet, r0: number, c0: number, rows: number, cols: number): boolean => {
  if (rows <= 0 || cols <= 0) return false
  const range = sheet.getRange(r0, c0, rows, cols)
  return range.getValues().some((r) => r.some((v) => !isBlank(v))) || range.getFormulas().some((r) => r.some(Boolean))
}

/** Writes the new table over the old one; returns why it did not, when the user's own cells are in the way. */
function rewrite(api: UniverAPI, sheet: Sheet, table: DataTable, conn: Connection): string | null {
  const oldRows = blockRows(sheet, conn)
  const oldCols = conn.headers.length
  const newRows = table.rows.length + 1
  const newCols = table.headers.length
  const used = usedExtent(sheet)
  if (newCols > oldCols && occupied(sheet, 0, oldCols, Math.min(used.rows, Math.max(oldRows, newRows)), Math.min(used.cols, newCols) - oldCols)) {
    return `The data now has more columns, and your own cells are in the way, so "${conn.sheet}" was not refreshed.`
  }
  const unit = api.getActiveWorkbook()!.getId()
  const beside = Math.max(oldCols, newCols)
  asOneUndoStep(unit, () => {
    const grow = newRows - oldRows
    if (newCols > sheet.getMaxColumns()) sheet.setColumnCount(newCols)
    if (grow > 0) {
      // inside the data when there is data, so that formulas over it take in the new rows
      const at = Math.max(1, oldRows - 1)
      // columns filled down beside the data: their last two rows follow one another (or there is one data row)
      const filled: number[] = []
      for (let col = beside; oldRows >= 2 && col < used.cols; col++) {
        const column = sheet.getRange(0, col, oldRows, 1).getFormulas().map((r) => r[0])
        if (column[oldRows - 1] && (oldRows === 2 || filledFrom(column[oldRows - 2], column[oldRows - 1], 1))) filled.push(col)
      }
      sheet.insertRows(at, grow)
      // ...and they carry on into the new rows, down to the last one
      for (const col of filled) {
        const from = oldRows === 2 ? newRows - 1 : at - 1
        const source = sheet.getRange(from, col).getFormula()
        const cells = Array.from({ length: newRows - at }, (_, k) => [{ f: shiftFormula(source, at + k - from) ?? source, v: null, si: null, p: null }])
        if (source) sheet.getRange(at, col, newRows - at, 1).setValues(cells as never)
      }
    } else if (grow < 0) {
      // the rows that are no longer needed are emptied, with the column formulas beside them (one-offs stay)
      const width = usedExtent(sheet).cols
      for (let col = beside; col < width; col++) {
        const column = sheet.getRange(0, col, oldRows, 1).getFormulas().map((r) => r[0])
        for (let r = newRows; r < oldRows; r++) {
          if (column[r] && ((r >= 2 && filledFrom(column[r - 1], column[r], 1)) || filledFrom(column[r + 1] ?? '', column[r], -1))) sheet.getRange(r, col).clearContent()
        }
      }
      sheet.getRange(newRows, 0, -grow, beside).clearContent()
    }
    if (newCols < oldCols) sheet.getRange(0, newCols, newRows, oldCols - newCols).clearContent()
    const grid = [table.headers.map((h) => dataCell(h, null)), ...table.rows.map((r) => r.map((v, c) => dataCell(v, table.formats[c])))]
    for (const [first, last] of changedRanges(sheet, grid)) sheet.getRange(first, 0, last - first + 1, newCols).setValues(grid.slice(first, last + 1) as never)
  })
  return null
}

/** What a connection remembers about the block it has just written. */
export function blockOf(sheet: Sheet, table: DataTable): Pick<Connection, 'headers' | 'rows' | 'tail' | 'gaps'> {
  const rows = table.rows.length + 1
  return { headers: table.headers, rows, tail: rowPrint(sheet, rows - 1, table.headers.length), gaps: table.rows.some((r) => r.every((v) => v === null)) }
}

export async function refreshConnection(api: UniverAPI, conn: Connection): Promise<Outcome> {
  const wb = api.getActiveWorkbook()
  const sheet = wb?.getSheetByName(conn.sheet)
  if (!wb || !sheet) return fail(`The sheet "${conn.sheet}" is not in this workbook any more.`)
  const refused = protectedNote(sheet)
  if (refused) return fail(refused)
  const headings = sheet.getRange(0, 0, 1, Math.max(1, conn.headers.length)).getValues()[0]
  if (conn.headers.some((h, i) => String(headings[i] ?? '') !== h)) return fail(`The headings on "${conn.sheet}" changed, so it was not refreshed. Get the data again to connect it.`)
  const res = await window.awesomesheet.data.fetch(conn.url, { ...(conn.auth ? { auth: conn.auth, keyId: conn.keyId } : {}), pages: conn.pages })
  if (!res.ok) return fail(`"${conn.sheet}" was not refreshed: ${res.error}`)
  // half a list would drop rows that are still there
  if (res.stopped) return fail(`"${conn.sheet}" was not refreshed: ${res.stopped}`)
  const table = tableFor(res, conn.choice)
  if (!table || !table.headers.length) return fail(`The address no longer has the table that is on "${conn.sheet}".`)
  if (api.getActiveWorkbook()?.getId() !== wb.getId() || !wb.getSheetByName(conn.sheet)) return fail('The workbook changed while the data was read.')
  const rows = blockRows(sheet, conn)
  const was = { rows, tail: rowPrint(sheet, rows - 1, conn.headers.length) }
  const blocked = rewrite(api, sheet, table, conn)
  if (blocked) return fail(blocked)
  const change = table.rows.length + 1 - was.rows
  keepConnection({ ...conn, ...blockOf(sheet, table), before: was, last: Date.now() })
  return done(`Refreshed "${conn.sheet}": ${plural(table.rows.length, 'row')}${change ? ` (${change > 0 ? '+' : ''}${change})` : ''}.`)
}
