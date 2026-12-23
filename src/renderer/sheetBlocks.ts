// Reading blocks of cells for the chart and summary tools (the Insert and Data tabs), shared by both.
import { formatRangeRef, parseRangeRef, type CellBlock, type RangeRef } from '../shared/chart.ts'
import { quoteSheet } from '../shared/prompt.ts'
import type { Sheet, UniverAPI } from './sheet'

/** [firstRow, firstColumn, lastRow, lastColumn], 0-based and inclusive. */
export type Rect = [number, number, number, number]

/** What the assistant knows about the open sheet (the same fields as the data tools' sheet info). */
export interface TableInfo {
  sheet: Sheet
  headers: string[]
  firstColumn: number
  /** 0-based row of the header row (the first used row). */
  headerRow: number
  /** The sheet has a header row followed by data. */
  hasHeader: boolean
  lastRow: number
  lastCol: number
}

export const isBlank = (v: unknown): boolean => v === null || v === undefined || v === ''

export function usedExtent(sheet: Sheet): { rows: number; cols: number } {
  const used = sheet.getDataRange()
  return { rows: used.getRow() + used.getHeight(), cols: used.getColumn() + used.getWidth() }
}

export function selectionRect(sheet: Sheet): Rect | null {
  const range = sheet.getActiveRange()
  if (!range) return null
  const r0 = range.getRow()
  const c0 = range.getColumn()
  return [r0, c0, r0 + range.getHeight() - 1, c0 + range.getWidth() - 1]
}

const rectOf = (r: { getRow(): number; getColumn(): number; getHeight(): number; getWidth(): number }): Rect => [r.getRow(), r.getColumn(), r.getRow() + r.getHeight() - 1, r.getColumn() + r.getWidth() - 1]

/** True when the sheet holds at least one value. */
export function hasData(sheet: Sheet): boolean {
  return sheet.getDataRange().getValues().some((row) => row.some((v) => !isBlank(v)))
}

/**
 * The block the user means: the selection when it spans several cells (cut down to the part of the sheet that holds
 * data), else the table around the active cell, else everything on the sheet. Null when the sheet is empty.
 */
export function defaultRect(sheet: Sheet): Rect | null {
  if (!hasData(sheet)) return null
  const used = usedExtent(sheet)
  const sel = selectionRect(sheet)
  if (sel && (sel[2] > sel[0] || sel[3] > sel[1])) {
    const r: Rect = [sel[0], sel[1], Math.min(sel[2], used.rows - 1), Math.min(sel[3], used.cols - 1)]
    if (r[2] >= r[0] && r[3] >= r[1]) return r
  }
  if (sel) {
    const region = rectOf(sheet.getRange(sel[0], sel[1]).getDataRegion())
    const holds = sheet.getRange(region[0], region[1], region[2] - region[0] + 1, region[3] - region[1] + 1).getValues().some((row) => row.some((v) => !isBlank(v)))
    if (holds) return [region[0], region[1], Math.min(region[2], used.rows - 1), Math.min(region[3], used.cols - 1)]
  }
  return rectOf(sheet.getDataRange())
}

/** The cells of a rectangle as a chart needs them. At most `maxRows` rows are read (the first ones). */
export function readCells(sheet: Sheet, rect: Rect, maxRows = Infinity): CellBlock {
  const rows = Math.min(rect[2] - rect[0] + 1, maxRows)
  const range = sheet.getRange(rect[0], rect[1], rows, rect[3] - rect[1] + 1)
  const raw = range.getValues() as unknown[][]
  const values = raw.map((row) => row.map((v) => (v === undefined || v === '' ? null : (v as string | number | boolean | null))))
  const display = (range.getDisplayValues() as unknown[][]).map((row) => row.map((v) => String(v ?? '')))
  const formats = (range.getNumberFormats?.() ?? []) as string[][]
  const width = rect[3] - rect[1] + 1
  // each column's format comes from its first number (a header row of text says nothing about it)
  const perColumn = Array.from({ length: width }, (_, c) => {
    const r = values.findIndex((row) => typeof row[c] === 'number')
    const f = r >= 0 ? formats[r]?.[c] : undefined
    return f && f !== 'General' ? f : null
  })
  return { values, display, formats: perColumn, columns: Array.from({ length: width }, (_, c) => rect[1] + c) }
}

/** Several columns of the same rows side by side (for requests such as "units by region", where the columns are apart). */
export function readColumns(sheet: Sheet, firstRow: number, lastRow: number, columns: number[], maxRows = Infinity): CellBlock {
  const blocks = columns.map((c) => readCells(sheet, [firstRow, c, lastRow, c], maxRows))
  return {
    values: blocks[0].values.map((_, r) => blocks.map((b) => b.values[r][0])),
    display: blocks[0].display.map((_, r) => blocks.map((b) => b.display[r][0])),
    formats: blocks.map((b) => b.formats[0]),
    columns,
  }
}

/** The sheet a range text names (the active sheet when it names none), or an error to show. */
export function resolveRangeText(api: UniverAPI, active: Sheet, text: string): { sheet: Sheet; rect: Rect; ref: RangeRef } | { error: string } {
  const ref = parseRangeRef(text)
  if (!ref) return { error: 'Type a range such as A1:C10 (or Sheet2!A1:C10).' }
  let sheet = active
  if (ref.sheet !== undefined) {
    const found = api.getActiveWorkbook()?.getSheets().find((s) => s.getSheetName().toLowerCase() === ref.sheet!.toLowerCase())
    if (!found) return { error: `There is no sheet called "${ref.sheet}".` }
    sheet = found
  }
  const used = usedExtent(sheet)
  const [r0, c0, r1, c1] = ref.range
  const last = r1 < 0 ? used.rows - 1 : Math.min(r1, used.rows - 1)
  if (used.rows === 0 || r0 > last || c0 >= used.cols) return { error: 'That range is empty. Choose cells that hold your data.' }
  return { sheet, rect: [r0, c0, last, Math.min(c1, used.cols - 1)], ref }
}

/** "Sheet1!A1:C10" (the sheet name only when `named`). */
export const describeRect = (sheet: Sheet, rect: Rect, named: boolean): string => formatRangeRef(rect, named ? sheet.getSheetName() : undefined)

/** "'Q1 Sales'!" for another sheet's references, "" for the sheet itself. */
export const sheetPrefix = (sheet: Sheet, from: Sheet): string => (sheet.getSheetId() === from.getSheetId() ? '' : `${quoteSheet(sheet.getSheetName())}!`)

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
