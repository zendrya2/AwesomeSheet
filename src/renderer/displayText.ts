// A CSV file holds what the grid shows, as in Excel: a date is "2026-12-21", not 46377, and 0.12 formatted as a
// percentage is "12%". The workbook model only carries the number and its number-format pattern, and only Univer
// (which also draws the cell) can turn the two into text, so before a sheet that may become a CSV file is sent to the
// main process the text is read back from the grid and put on the cell (CellModel.d).
import type { SheetModel } from '../shared/workbook'
import type { Sheet } from './sheet'

/** Fills `d` on every number of `model` that has a number format; text, booleans and unformatted numbers need nothing. */
export function attachDisplayText(sheet: Sheet, model: SheetModel): void {
  // rows that hold a formatted number, per column
  const rowsByColumn = new Map<number, number[]>()
  for (const [r, row] of Object.entries(model.cells)) {
    for (const [c, cell] of Object.entries(row)) {
      if (typeof cell.v !== 'number' || !cell.s?.fmt) continue
      const col = Number(c)
      const rows = rowsByColumn.get(col)
      if (rows) rows.push(Number(r))
      else rowsByColumn.set(col, [Number(r)])
    }
  }
  for (const [col, rows] of rowsByColumn) {
    let first = rows[0]
    let last = rows[0]
    for (const r of rows) {
      if (r < first) first = r
      if (r > last) last = r
    }
    // one call per column keeps this fast: the cells in between are read too, which costs less than asking for each cell
    const shown = sheet.getRange(first, col, last - first + 1, 1).getDisplayValues()
    for (const r of rows) {
      const cell = model.cells[r][col]
      const text = String(shown[r - first]?.[0] ?? '')
      if (text !== '' && text !== String(cell.v)) cell.d = text
    }
  }
}
