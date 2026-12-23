// Help with the sheet (ADR-0038): fill a formula down, add a total row, explain a formula, describe a table, and write a
// row formula into a whole column. Only the last one needs the model (for the formula of one row); the rest is the app's
// own logic (../shared), and the spreadsheet does every calculation.
import { ERROR_MEANINGS, explainFormula, nameReference, type TableNames } from '../shared/explain.ts'
import { formatKind } from '../shared/formats.ts'
import { anchorForFill, shiftFormula, sumsAbove } from '../shared/formulaTokens.ts'
import { describeTable, isLabelLike, type OverviewColumn } from '../shared/overview.ts'
import { columnLetter } from '../shared/prompt.ts'
import { done, fail, type Outcome } from './outcome'
import { activeCellAddress, activeSheet, titleRowsOf, type Sheet, type UniverAPI } from './sheet'
import { defaultRect, describeRect, hasData, isBlank, plural, usedExtent, type Rect } from './sheetBlocks'
import { asOneUndoStep, openUndoBatch } from './undoBatch'

const a1 = (col: number, row: number): string => `${columnLetter(col)}${row + 1}`
const unitOf = (api: UniverAPI): string => api.getActiveWorkbook()?.getId() ?? ''
const TOTAL_LABEL = /^\s*(?:(?:grand |sub ?-?)?totals?|sum|average)\s*:?\s*$/i
/** Columns that add up to nothing meaningful, so a total row leaves them out. */
const NO_TOTAL = /price|rate|percent|%|average|\bavg\b|\bmean\b|score|rating|unit cost/i

const isHeaderRow = (row: unknown[]): boolean => {
  const filled = row.filter((v) => !isBlank(v))
  return filled.length > 0 && filled.every((v) => typeof v === 'string' && Number.isNaN(Number(v.replace(/[$€£,%\s]/g, '') || 'x')))
}

type Cell = { v?: string | number | boolean | null; f?: string | null; si?: null; p?: null; t?: number }
const empty = (): Cell => ({ v: null, f: null, si: null, p: null })
const formulaCell = (f: string): Cell => ({ f, v: null, si: null, p: null })

/** A row that sums the rows above it, such as a total row (`row` is 0-based). */
function isTotalRow(sheet: Sheet, row: number, c0: number, width: number): boolean {
  const range = sheet.getRange(row, c0, 1, width)
  const values = range.getValues()[0]
  const formulas = range.getFormulas()[0]
  return values.some((v) => typeof v === 'string' && TOTAL_LABEL.test(v)) || formulas.some((f, i) => !!f && sumsAbove(f, c0 + i, row + 1))
}

/** The table around the active cell, else everything on the sheet. Null when it has no heading row with data under it. */
function tableAt(sheet: Sheet): { r0: number; c0: number; r1: number; c1: number; headers: string[] } | null {
  if (!hasData(sheet)) return null
  const used = usedExtent(sheet)
  const whole = sheet.getDataRange()
  let rect: Rect = [whole.getRow(), whole.getColumn(), used.rows - 1, used.cols - 1]
  const sel = sheet.getActiveRange()
  if (sel) {
    const region = sheet.getRange(sel.getRow(), sel.getColumn()).getDataRegion()
    const r: Rect = [region.getRow(), region.getColumn(), Math.min(region.getRow() + region.getHeight() - 1, used.rows - 1), Math.min(region.getColumn() + region.getWidth() - 1, used.cols - 1)]
    if (r[2] > r[0]) rect = r
  }
  let [r0, c0, r1, c1] = rect
  if (r1 <= r0) return null
  r0 += titleRowsOf(sheet, sheet.getRange(r0, c0, Math.min(r1 - r0 + 1, 8), c1 - c0 + 1).getValues(), r0, c0)
  const head = sheet.getRange(r0, c0, 1, c1 - c0 + 1).getValues()[0]
  if (!isHeaderRow(head)) return null
  return { r0, c0, r1, c1, headers: head.map((v) => (isBlank(v) ? '' : String(v))) }
}

// ---------------------------------------------------------------------------------------------------------
// Fill down

/** The last row to copy into: the end of the table next to the cell, stopping before a total or a typed value. */
function fillEnd(sheet: Sheet, r0: number, c0: number, cols: number): { last: number; before?: string } {
  const region = sheet.getRange(r0, c0).getDataRegion()
  const bottom = Math.min(region.getRow() + region.getHeight() - 1, usedExtent(sheet).rows - 1)
  if (bottom <= r0) return { last: r0 }
  const left = region.getColumn()
  const width = region.getWidth()
  const range = sheet.getRange(r0 + 1, left, bottom - r0, width)
  const values = range.getValues()
  const formulas = range.getFormulas()
  for (let i = 0; i < values.length; i++) {
    const row = r0 + 1 + i
    if (values[i].some((v) => typeof v === 'string' && TOTAL_LABEL.test(v))) return { last: row - 1, before: 'the total row' }
    for (let c = c0; c < c0 + cols; c++) {
      const j = c - left
      if (j < 0 || j >= width) continue
      if (!formulas[i][j] && !isBlank(values[i][j])) return { last: row - 1, before: `${a1(c, row)}, which already holds a value` }
      if (formulas[i][j] && sumsAbove(formulas[i][j], c, row + 1)) return { last: row - 1, before: 'the total' }
    }
  }
  return { last: bottom }
}

/** Copies the formula (or value) of the selected cells down, as dragging the fill handle does: one Undo step. */
export function fillDown(api: UniverAPI, to?: number): Outcome {
  const sheet = activeSheet(api)
  const sel = sheet?.getActiveRange()
  if (!sheet || !sel) return fail('Select the cell you want to copy down first.')
  let r0 = sel.getRow()
  const c0 = sel.getColumn()
  const cols = Math.min(sel.getWidth(), 50)
  const height = sel.getHeight()
  const read = (row: number): { values: unknown[]; formulas: string[]; formats: string[] } => {
    const range = sheet.getRange(row, c0, 1, cols)
    return { values: range.getValues()[0], formulas: range.getFormulas()[0], formats: (range.getNumberFormats?.()?.[0] ?? []) as string[] }
  }
  let source = read(r0)
  const holds = (s: { values: unknown[]; formulas: string[] }): boolean => s.values.some((v, i) => !isBlank(v) || !!s.formulas[i])
  if (!holds(source)) {
    // as Ctrl+D does: an empty cell takes the formula of the cell above it
    const above = height === 1 && r0 > 0 ? read(r0 - 1) : null
    if (!above?.formulas.some(Boolean)) return fail(`Select the cell with the formula you want to copy down. ${a1(c0, r0)} is empty.`)
    r0 -= 1
    source = above
  }
  let last: number
  let before: string | undefined
  if (to !== undefined) last = to - 1
  else if (height > 1) last = r0 + height - 1
  else ({ last, before } = fillEnd(sheet, r0, c0, cols))
  last = Math.min(last, sheet.getMaxRows() - 1, r0 + 20000)
  if (last <= r0) {
    return fail(before ? `Nothing was copied: it stops before ${before}.` : 'There are no more rows next to this cell. Select the rows to fill, or say "fill down to row 20".')
  }
  const n = last - r0
  const rows = Array.from({ length: n }, (_, k) => source.values.map((v, j) => {
    const f = source.formulas[j]
    if (f) return formulaCell(shiftFormula(f, k + 1) ?? f)
    return isBlank(v) ? empty() : ({ v: v as Cell['v'], f: null, si: null, p: null, t: typeof v === 'number' ? 2 : typeof v === 'boolean' ? 3 : 1 })
  }))
  asOneUndoStep(unitOf(api), () => {
    sheet.getRange(r0 + 1, c0, n, cols).setValues(rows as never)
    source.formats.forEach((fmt, j) => { if (fmt && fmt !== 'General') sheet.getRange(r0 + 1, c0 + j, n, 1).setNumberFormat(fmt) })
  })
  const what = cols === 1 ? a1(c0, r0) : `${a1(c0, r0)}:${a1(c0 + cols - 1, r0)}`
  return done(`Copied ${what} down to row ${last + 1} (${plural(n, 'row')}).${before ? ` It stops before ${before}.` : ''}`)
}

// ---------------------------------------------------------------------------------------------------------
// Total row

export function addTotals(api: UniverAPI): Outcome {
  const sheet = activeSheet(api)
  const t = sheet ? tableAt(sheet) : null
  if (!sheet || !t) return fail('A total row needs a table with a heading row and data under it. Click a cell in the table and try again.')
  let { r1 } = t
  const { r0, c0, c1, headers } = t
  if (isTotalRow(sheet, r1, c0, c1 - c0 + 1)) return fail(`Row ${r1 + 1} already looks like a total row, so none was added.`)
  const row = r1 + 1
  if (row >= sheet.getMaxRows()) return fail('There is no room under the table.')
  if (sheet.getRange(row, c0, 1, c1 - c0 + 1).getValues()[0].some((v) => !isBlank(v))) return fail(`Row ${row + 1} under the table is not empty, so nothing was added.`)
  const range = sheet.getRange(r0 + 1, c0, r1 - r0, c1 - c0 + 1)
  const values = range.getValues()
  const formats = (range.getNumberFormats?.() ?? []) as string[][]
  const summed: { col: number; fmt: string }[] = []
  const left: string[] = []
  headers.forEach((header, i) => {
    const data = values.map((r) => r[i]).filter((v) => !isBlank(v))
    const numbers = data.filter((v) => typeof v === 'number')
    if (!numbers.length || numbers.length < data.length * 0.8) return
    const first = values.findIndex((r) => typeof r[i] === 'number')
    const fmt = formats[first]?.[i] ?? ''
    const kind = formatKind(fmt)
    // codes, years and dates are not amounts; prices and rates are, but their total means nothing, so say they were left out
    if (isLabelLike(header) || kind === 'date' || kind === 'datetime' || kind === 'time') return
    if (NO_TOTAL.test(header) || kind === 'percent') left.push(header || columnLetter(c0 + i))
    else summed.push({ col: c0 + i, fmt })
  })
  if (!summed.length) return fail(`There is no column of amounts to add up${left.length ? ` (a total of ${left.join(', ')} would mean nothing)` : ''}.`)
  const cells: Cell[] = headers.map((_, i) => {
    const col = c0 + i
    const s = summed.find((x) => x.col === col)
    return s ? formulaCell(`=SUM(${columnLetter(col)}${r0 + 2}:${columnLetter(col)}${r1 + 1})`) : empty()
  })
  const label = cells.findIndex((c) => !c.f)
  if (label >= 0) cells[label] = { v: 'Total', f: null, si: null, p: null, t: 1 }
  asOneUndoStep(unitOf(api), () => {
    sheet.getRange(row, c0, 1, c1 - c0 + 1).setValues([cells] as never)
    for (const s of summed) if (s.fmt && s.fmt !== 'General') sheet.getRange(row, s.col, 1, 1).setNumberFormat(s.fmt)
    sheet.getRange(row, c0, 1, c1 - c0 + 1).setFontWeight('bold')
  })
  const names = summed.map((s) => headers[s.col - c0] || columnLetter(s.col))
  return done(`Added a total row (row ${row + 1}) for ${names.join(', ')}.${left.length ? ` ${left.join(', ')} ${left.length === 1 ? 'was' : 'were'} left out, since a total would mean nothing.` : ''}`)
}

// ---------------------------------------------------------------------------------------------------------
// Explain a formula

/** The headings a formula on this sheet would mean, without a total row at the bottom. */
function tableNames(sheet: Sheet): TableNames | undefined {
  if (!hasData(sheet)) return undefined
  const whole = sheet.getDataRange()
  const used = usedExtent(sheet)
  const r0 = whole.getRow()
  const c0 = whole.getColumn()
  const width = used.cols - c0
  if (used.rows - r0 < 2) return undefined
  const head = sheet.getRange(r0, c0, 1, width).getValues()[0]
  if (!isHeaderRow(head)) return undefined
  let last = used.rows - 1
  while (last > r0 + 1 && isTotalRow(sheet, last, c0, width)) last--
  return { firstColumn: c0, headers: head.map((v) => (isBlank(v) ? '' : String(v))), headerRow: r0 + 1, lastRow: last + 1 }
}

export function explain(api: UniverAPI, cell?: string, formula?: string): Outcome {
  const sheet = activeSheet(api)
  if (!sheet) return fail('Open a sheet first.')
  const address = cell ?? activeCellAddress(sheet)
  let text = formula?.trim()
  let shown = ''
  if (!text) {
    const range = sheet.getRange(address)
    text = range.getFormula()
    shown = String(range.getDisplayValue() ?? '')
    if (!text) {
      const value = range.getValue()
      if (isBlank(value)) return done(`${address} is empty. Click a cell with a formula and ask again, or ask "explain D5".`, 0)
      const code = /^#[A-Z0-9/?!]+/.exec(shown)?.[0]
      return done(code ? `${address} shows ${code}: ${ERROR_MEANINGS[code] ?? 'the value is an error'}.` : `${address} holds ${typeof value === 'string' ? `"${value}"` : shown}, typed in: there is no formula to explain.`, 0)
    }
  }
  const workbook = api.getActiveWorkbook()
  const tables = new Map<string, TableNames | undefined>()
  const table = (name?: string): TableNames | undefined => {
    const key = name?.toLowerCase() ?? ''
    if (!tables.has(key)) {
      const target = name ? workbook?.getSheets().find((s) => s.getSheetName().toLowerCase() === key) : sheet
      tables.set(key, target ? tableNames(target) : undefined)
    }
    return tables.get(key)
  }
  const explained = explainFormula(text, (ref) => nameReference(ref, table))
  if (!explained) return done(`I could not read this formula: ${text}`, 0)
  const lines = [formula ? text : `${address}: ${text}`, explained.text]
  const error = /^#[A-Z0-9/?!]+/.exec(shown)?.[0]
  if (error) lines.push(`It shows ${error}: ${ERROR_MEANINGS[error] ?? 'the formula gives an error'}.`)
  else if (shown) lines.push(`Right now it shows ${shown}.`)
  return { ...done(lines.join('\n'), 0), ...(explained.unknown.length ? { lookUp: explained.unknown.slice(0, 3) } : {}) }
}

// ---------------------------------------------------------------------------------------------------------
// Summarise a table

export function overview(api: UniverAPI): Outcome {
  const sheet = activeSheet(api)
  const rect = sheet ? defaultRect(sheet) : null
  if (!sheet || !rect) return fail('The sheet is empty, so there is nothing to summarise.')
  const [r0, c0] = rect
  let [, , r1, c1] = rect
  let totalLeftOut = false
  if (r1 > r0 + 1 && isTotalRow(sheet, r1, c0, c1 - c0 + 1)) { r1--; totalLeftOut = true }
  const range = sheet.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1)
  const values = range.getValues() as (string | number | boolean | null)[][]
  const formats = (range.getNumberFormats?.() ?? []) as string[][]
  const headed = values.length > 1 && isHeaderRow(values[0])
  const data = headed ? values.slice(1) : values
  const columns: OverviewColumn[] = values[0].map((_, j) => {
    const first = data.findIndex((r) => typeof r[j] === 'number')
    const kind = first >= 0 ? formatKind(formats[first + (headed ? 1 : 0)]?.[j]) : null
    return {
      header: headed ? String(values[0][j] ?? '') : `Column ${columnLetter(c0 + j)}`,
      values: data.map((r) => (r[j] === undefined ? null : r[j])),
      isDate: kind === 'date' || kind === 'datetime',
    }
  })
  const lines = describeTable(describeRect(sheet, [r0, c0, r1, c1], false), columns)
  if (totalLeftOut) lines.push(`The total row (row ${r1 + 2}) is left out.`)
  return done(lines.join('\n'), 0)
}

// ---------------------------------------------------------------------------------------------------------
// A formula for every row

export interface ColumnTarget {
  sheet: Sheet
  col: number
  /** 0-based: the heading row, then the first and last row of data. */
  headerRow: number
  firstRow: number
  lastRow: number
  tableFirstCol: number
  tableLastCol: number
  /** The heading to write, or null when the column already has one. */
  newHeader: string | null
  name: string
}

/** A column name made from the request: "price times units for each row" gives "Price times units". */
function titleFrom(request: string): string {
  const s = request.trim().replace(/[?.!\s]+$/, '')
    .replace(/^(?:(?:please|can you|could you)\s+)*(?:(?:add|make|create|insert|calculate|work out|compute|show|get|give me)\s+)?(?:(?:a|an|the)\s+)?(?:new\s+)?(?:column\s+)?(?:(?:for|with|of)\s+)?/i, '')
    .replace(/\s*\b(?:for|in|on|to) (?:each|every) (?:row|line|item|record|entry)\b.*$/i, '')
    .replace(/\s*\b(?:for all (?:the )?rows|per row|each row|every row)\b.*$/i, '')
    .replace(/\s*\bcolumn\b\s*/i, ' ').trim()
  return s && s.length <= 30 ? s.charAt(0).toUpperCase() + s.slice(1) : 'Result'
}

const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Where the column goes: a column named in the request with nothing in it, the empty column the cursor is in, else after the table. */
export function columnTarget(api: UniverAPI, request: string, header?: string): ColumnTarget | { error: string } {
  const sheet = activeSheet(api)
  if (!sheet || !hasData(sheet)) return { error: 'The sheet is empty. Add some data (or load the sample data) first.' }
  const t = tableAt(sheet)
  if (!t) return { error: 'I need a table with a heading row and data under it. Click a cell in your table and ask again.' }
  const { r0, c0, c1, headers } = t
  let { r1 } = t
  while (r1 > r0 + 1 && isTotalRow(sheet, r1, c0, c1 - c0 + 1)) r1--
  const emptyColumn = (col: number): boolean => sheet.getRange(r0 + 1, col, r1 - r0, 1).getValues().every((r) => isBlank(r[0])) && sheet.getRange(r0 + 1, col, r1 - r0, 1).getFormulas().every((r) => !r[0])
  let col = -1
  if (header) {
    const i = headers.findIndex((h) => norm(h) === norm(header))
    if (i >= 0) {
      if (!emptyColumn(c0 + i)) return { error: `The column "${headers[i]}" already has values. Give the new column another name, or clear it first.` }
      col = c0 + i
    }
  }
  if (col < 0) {
    const mentioned = headers.findIndex((h, i) => !!h && emptyColumn(c0 + i) && ` ${norm(request)} `.includes(` ${norm(h)} `))
    if (mentioned >= 0) col = c0 + mentioned
  }
  if (col < 0) {
    const cursor = sheet.getActiveCell()?.getColumn()
    if (cursor !== undefined && cursor > c1 && cursor < sheet.getMaxColumns() && sheet.getRange(r0, cursor, r1 - r0 + 1, 1).getValues().every((r) => isBlank(r[0]))) col = cursor
  }
  if (col < 0) col = c1 + 1
  if (col >= sheet.getMaxColumns()) return { error: 'There is no empty column next to the table.' }
  const existing = sheet.getRange(r0, col, 1, 1).getValue()
  if (col > c1 && !emptyColumn(col)) return { error: `Column ${columnLetter(col)} is not empty. Click an empty column and ask again.` }
  const name = isBlank(existing) ? (header ?? titleFrom(request)) : String(existing)
  return { sheet, col, headerRow: r0, firstRow: r0 + 1, lastRow: r1, tableFirstCol: c0, tableLastCol: c1, newHeader: isBlank(existing) ? name : null, name }
}

export interface ColumnSnapshot {
  formats: string[]
  headerBold: boolean
}

const isBold = (sheet: Sheet, row: number, col: number): boolean => !!sheet.getRange(row, col).getCellStyleData()?.bl

export function snapshotColumn(t: ColumnTarget): ColumnSnapshot {
  const range = t.sheet.getRange(t.firstRow, t.col, t.lastRow - t.firstRow + 1, 1)
  return { formats: (range.getNumberFormats?.() ?? []).map((r) => r[0] ?? ''), headerBold: isBold(t.sheet, t.headerRow, t.col) }
}

/** Takes the preview back: the column was empty before, so the cells are cleared and their formats put back. */
export function restoreColumn(t: ColumnTarget, snapshot: ColumnSnapshot): void {
  const range = t.sheet.getRange(t.firstRow, t.col, t.lastRow - t.firstRow + 1, 1)
  range.clearContent()
  if (snapshot.formats.every((f) => !f || f === 'General')) range.setNumberFormat('General')
  else snapshot.formats.forEach((f, i) => t.sheet.getRange(t.firstRow + i, t.col).setNumberFormat(f || 'General'))
  if (t.newHeader !== null) {
    const head = t.sheet.getRange(t.headerRow, t.col)
    head.clearContent()
    if (!snapshot.headerBold) head.setFontWeight('normal')
  }
}

export interface Filled {
  /** The formula of the first row, as written. */
  formula: string
  /** What the first cell shows. */
  display: string
  /** Set when every row gives an error. */
  error?: string
  /** Rows that show an error. */
  errors: number
  /** Every row shows the same value. */
  same: boolean
}

/** Writes the heading and a formula for every row (one Undo step), then reads what the column shows. */
export async function fillColumn(api: UniverAPI, t: ColumnTarget, formula: string): Promise<Filled> {
  const first = anchorForFill(formula, { firstRow: t.firstRow + 1, lastRow: t.lastRow + 1, firstCol: t.tableFirstCol, lastCol: t.tableLastCol }) ?? formula
  const n = t.lastRow - t.firstRow + 1
  const range = t.sheet.getRange(t.firstRow, t.col, n, 1)
  const close = openUndoBatch(unitOf(api))
  try {
    if (t.newHeader !== null) {
      const head = t.sheet.getRange(t.headerRow, t.col)
      head.setValue(t.newHeader)
      if (isBold(t.sheet, t.headerRow, t.tableLastCol)) head.setFontWeight('bold')
    }
    range.setValues(Array.from({ length: n }, (_, i) => [formulaCell(i === 0 ? first : shiftFormula(first, i) ?? first)]) as never)
    await api.getFormula().onCalculationResultApplied(5000).catch(() => undefined)
    await new Promise((r) => setTimeout(r, 30))
    const raw = range.getValues().map((r) => r[0])
    const fmt = t.sheet.getRange(t.firstRow, t.col).getNumberFormat()
    const fractions = raw.filter((v): v is number => typeof v === 'number' && !Number.isInteger(v))
    if (fractions.length && (!fmt || fmt === 'General')) range.setNumberFormat(fractions.every((v) => Math.abs(v) < 1) ? '0.0000' : '#,##0.00')
  } finally {
    close()
  }
  const shown = range.getDisplayValues().map((r) => String(r[0] ?? ''))
  const errors = shown.filter((v) => /^#[A-Z0-9/?!]+/.test(v))
  return {
    formula: first,
    display: shown[0],
    errors: errors.length,
    ...(errors.length === n ? { error: errors[0] } : {}),
    same: n >= 3 && errors.length === 0 && shown.every((v) => v === shown[0]),
  }
}
