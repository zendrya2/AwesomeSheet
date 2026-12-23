// Format-neutral workbook model. File readers/writers (main) and the Univer converters (renderer) both
// speak this model, so xlsx/csv code never touches Univer types and vice versa (ADR-0012).
// All indices are 0-based. Colours are "#RRGGBB".

import type { ChartSpec } from './chartSpec.ts'

export type CellValue = string | number | boolean

export interface BorderSide {
  /** Excel names: thin, hair, dotted, dashed, dashDot, dashDotDot, double, medium, mediumDashed, mediumDashDot, mediumDashDotDot, slantDashDot, thick */
  style: string
  /** "#RRGGBB"; absent = automatic (black). */
  color?: string
}

export interface CellStyle {
  /** Font family and size are only recorded when they differ from Excel's default (Calibri 11). */
  font?: string
  size?: number
  underline?: true
  strike?: true
  valign?: 'top' | 'middle' | 'bottom'
  border?: { top?: BorderSide; right?: BorderSide; bottom?: BorderSide; left?: BorderSide }
  bold?: true
  italic?: true
  /** Font colour. */
  color?: string
  /** Solid background colour. */
  fill?: string
  align?: 'left' | 'center' | 'right'
  wrap?: true
  /** Number format pattern, e.g. "#,##0.00" (absent = General). */
  fmt?: string
}

export interface CellModel {
  /** Constant, or the cached result when `f` is set. */
  v?: CellValue
  /** Formula including the leading "=". */
  f?: string
  s?: CellStyle
  /**
   * The text the grid shows for a number that has a number format (a date as "2026-12-21", 0.12 as "12%"). Only the
   * renderer can work it out, so it fills this in when the sheet may be saved as CSV; the xlsx writer ignores it.
   */
  d?: string
  /** A comment on the cell (Univer calls it a note). */
  note?: string
  /** A hyperlink: an address ("https://...", "mailto:...") or a place in this workbook ("#'Sheet 2'!A1"). */
  link?: { url: string; tooltip?: string }
  /** Set on cells that stay editable while the sheet is protected (xlsx "locked = false"). */
  unlocked?: true
}

/** Data validation rule (Excel "Data > Data Validation"). Ranges are A1 strings. */
export interface ValidationRule {
  ranges: string[]
  type: 'list' | 'whole' | 'decimal' | 'date' | 'textLength' | 'custom'
  /** between, notBetween, equal, notEqual, greaterThan, greaterThanOrEqual, lessThan, lessThanOrEqual (not for list/custom) */
  operator?: string
  /** Excel form: list = "a,b,c" (with quotes) or a range reference; numbers/dates = serial or number text; custom = formula without "=". */
  formula1?: string
  formula2?: string
  allowBlank?: boolean
  error?: string
  errorTitle?: string
  prompt?: string
  promptTitle?: string
}

/** A point of a colour scale, data bar or icon set: the lowest or highest value, a number, a percentage, a percentile or a formula. */
export interface CfPoint {
  type: 'min' | 'max' | 'num' | 'percent' | 'percentile' | 'formula'
  value?: number | string
}

/**
 * Conditional formatting rule. Colours are "#RRGGBB". Highlight rules (cell, text, formula, rank) use `style`;
 * colorScale, dataBar and iconSet use their own field and an empty `style`.
 */
export interface CondFormat {
  ranges: string[]
  /** cell = compare the value; text = text tests; formula = custom formula (Excel form, no "=", relative to the top-left cell); rank = top/bottom N */
  kind: 'cell' | 'text' | 'formula' | 'rank' | 'colorScale' | 'dataBar' | 'iconSet'
  /** Colour scale: two or three points from low to high. */
  stops?: (CfPoint & { color: string })[]
  bar?: { min: CfPoint; max: CfPoint; color: string; gradient: boolean; showValue: boolean }
  /** Icon set: thresholds from low to high, one per icon (the first is the floor). */
  icons?: { set: string; points: (CfPoint & { gte: boolean })[]; reverse: boolean; showValue: boolean }
  /** cell: between, notBetween, equal, notEqual, greaterThan, greaterThanOrEqual, lessThan, lessThanOrEqual; text: containsText, notContainsText, beginsWith, endsWith, equal, notEqual */
  operator?: string
  value?: string | number
  value2?: string | number
  rank?: number
  bottom?: boolean
  percent?: boolean
  style: { fill?: string; color?: string; bold?: boolean; italic?: boolean }
}

/**
 * A picture floating over the grid (also what a chart becomes, ADR-0024). Anchored at a cell plus an offset inside it, with
 * a size, all in pixels; xlsx stores it as a one-cell anchored drawing, so it moves with its cell but keeps its size.
 */
export interface PictureModel {
  /** The image file, base64-encoded (no "data:" prefix). */
  data: string
  type: 'png' | 'jpeg' | 'gif'
  /** Top-left corner: a cell (0-based) and the distance from that cell's corner, in pixels. */
  row: number
  col: number
  rowOffset: number
  colOffset: number
  /** Size in pixels. */
  width: number
  height: number
  /** Set when the picture is a chart: the cells it shows, so it is redrawn when they change (ADR-0035). */
  chart?: ChartSpec
}

export interface SheetModel {
  name: string
  /** Number of rows / columns that hold data or formatting (not the grid size). */
  rowCount: number
  colCount: number
  /** cells[row][col], sparse. */
  cells: Record<number, Record<number, CellModel>>
  /** Column widths in pixels, by column index. */
  colWidths?: Record<number, number>
  /** Row heights in pixels, by row index. */
  rowHeights?: Record<number, number>
  /** Merged ranges [firstRow, firstCol, lastRow, lastCol]. */
  merges?: [number, number, number, number][]
  /** Frozen panes: number of top rows and left columns that stay in view. */
  freeze?: { rows: number; cols: number }
  /** Range of the auto-filter drop-downs (criteria are not kept). */
  autoFilter?: string
  validations?: ValidationRule[]
  conditionalFormats?: CondFormat[]
  pictures?: PictureModel[]
  /** Sheet protection as the file stores it (password hash and what is allowed); written back unchanged. */
  protection?: SheetProtection
  /** The name macros use for this sheet (kept with the macros). */
  codeName?: string
  /** A hidden sheet tab ('veryHidden': only macros could show it in Excel). */
  hidden?: 'hidden' | 'veryHidden'
  /** Hidden rows and columns, 0-based. */
  hiddenRows?: number[]
  hiddenCols?: number[]
  /** Grouped rows and columns (Excel's outline): index -> level 1 to 7 (ADR-0042). */
  rowLevels?: Record<number, number>
  colLevels?: Record<number, number>
  /** Summary rows and columns (just after a group) whose group is collapsed. */
  collapsedRows?: number[]
  collapsedCols?: number[]
}

export interface SheetProtection {
  sheet: true
  algorithmName?: string
  hashValue?: string
  saltValue?: string
  spinCount?: number
  /** Excel's allow flags (selectLockedCells, formatCells, insertRows, sort, autoFilter...). */
  [allow: string]: unknown
}

export interface WorkbookModel {
  /** Display name without extension. */
  name: string
  sheets: SheetModel[]
  /** Named ranges: name -> reference in Excel syntax, e.g. "Sheet1!$A$1:$A$5" or "'My Sheet'!$B$2". */
  definedNames?: { name: string; ref: string }[]
  /** The macro project of an .xlsm file (xl/vbaProject.bin, base64). Kept and written back; never run. */
  macros?: { project: string; codeName?: string }
  /**
   * Set by the xlsx reader: things the file contains that AwesomeSheet cannot keep yet (they would be dropped on
   * save). Informational; never written back.
   */
  lossyFeatures?: string[]
}

/** Hard limits so a hostile or huge file cannot exhaust memory. */
export const LIMITS = {
  maxXlsxBytes: 50 * 1024 * 1024,
  maxCsvBytes: 100 * 1024 * 1024,
  /** Sum of uncompressed zip entry sizes in an xlsx. */
  maxXlsxUncompressedBytes: 600 * 1024 * 1024,
  maxRows: 1_048_576,
  maxCols: 16_384,
  maxCells: 5_000_000,
  /** One picture, and all pictures of a workbook, in bytes (they travel between the main process and the window). */
  maxPictureBytes: 12 * 1024 * 1024,
  maxPicturesTotalBytes: 48 * 1024 * 1024,
} as const

export const SUPPORTED_OPEN_EXTENSIONS = ['xlsx', 'xlsm', 'ods', 'csv', 'tsv', 'txt'] as const

export function emptySheet(name: string): SheetModel {
  return { name, rowCount: 0, colCount: 0, cells: {} }
}

export function setCell(sheet: SheetModel, row: number, col: number, cell: CellModel): void {
  const r = (sheet.cells[row] ??= {})
  r[col] = cell
  if (row + 1 > sheet.rowCount) sheet.rowCount = row + 1
  if (col + 1 > sheet.colCount) sheet.colCount = col + 1
}

export function countCells(wb: WorkbookModel): number {
  let n = 0
  for (const s of wb.sheets) for (const r of Object.values(s.cells)) n += Object.keys(r).length
  return n
}

/** Excel sheet names: max 31 chars, none of []:*?/\ , not empty, unique (case-insensitive). */
export function sanitizeSheetNames(names: string[]): string[] {
  const used = new Set<string>()
  return names.map((raw, i) => {
    let base = raw.replace(/[[\]:*?/\\]/g, '_').trim().replace(/^'+|'+$/g, '').slice(0, 31) || `Sheet${i + 1}`
    let name = base
    let n = 2
    while (used.has(name.toLowerCase())) {
      const suffix = ` (${n++})`
      name = base.slice(0, 31 - suffix.length) + suffix
    }
    used.add(name.toLowerCase())
    return name
  })
}

export function columnLabel(index: number): string {
  let n = index
  let s = ''
  do {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return s
}

/** "B3" -> {row: 2, col: 1}; returns null when not an A1 address. */
export function parseAddress(a1: string): { row: number; col: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/.exec(a1)
  if (!m) return null
  const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
  return { row: Number(m[2]) - 1, col }
}

/** "A1:B2" -> [0,0,1,1]; a single address is a 1x1 range. */
export function parseRange(a1: string): [number, number, number, number] | null {
  const [a, b = a] = a1.split(':')
  const p1 = parseAddress(a)
  const p2 = parseAddress(b)
  if (!p1 || !p2) return null
  return [Math.min(p1.row, p2.row), Math.min(p1.col, p2.col), Math.max(p1.row, p2.row), Math.max(p1.col, p2.col)]
}

export function formatRange([r1, c1, r2, c2]: [number, number, number, number]): string {
  return `${columnLabel(c1)}${r1 + 1}:${columnLabel(c2)}${r2 + 1}`
}

/** Excel stores date/time as days since 1899-12-30 (the 1900 system, with its leap-year quirk handled by this offset). */
export function dateToSerial(d: Date): number {
  return d.getTime() / 86_400_000 + 25569
}
