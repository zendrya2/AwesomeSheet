// Data > Summary table (ADR-0024): a pivot-style table written as ordinary formulas (UNIQUE, SORT, FILTER, INDEX and
// SUMIFS / COUNTIFS / AVERAGEIFS / MINIFS / MAXIFS) on a new sheet or at a chosen cell. The formulas come from
// shared/summary.ts; this file reads the sheet, asks the questions and writes the cells. Because the cells are formulas
// the numbers follow the data, and the file opens in Excel. Spare rows are kept ready for values that appear later
// (the total moves down with them), and a condition can limit the rows that are counted (ADR-0036).
import { columnLetter, quoteSheet } from '../shared/prompt.ts'
import { parseRangeRef } from '../shared/chart.ts'
import {
  SUMMARY_FNS, SUMMARY_FN_NAMES, SUMMARY_LIMITS, buildSummary, chooseValueFormat, distinctLabels, needsSafeCriteria, summaryTitle, uniqueSheetName,
  type FilterOp, type SummaryFilter, type SummaryFn, type SummaryLayout, type SummaryRole,
} from '../shared/summary.ts'
import { readConditions, type ConditionColumn } from '../shared/condition.ts'
import { formatKind } from '../shared/formats.ts'
import { asOneUndoStep } from './undoBatch'
import { checkbox, field, h, hideHint, openDialog } from './dialog'
import { done, fail, opened, type Outcome } from './outcome'
import { defaultRect, describeRect, isBlank, plural, type Rect, type TableInfo } from './sheetBlocks'
import { activeSheet, type Sheet, type UniverAPI } from './sheet'
import { say } from './toast'

type UCell = { v?: string | number | boolean | null; t?: number; f?: string | null; s?: unknown; p?: unknown; si?: string | null }
type Sparse = Record<number, Record<number, UCell>>

/** The table the summary reads: a header row, then the data. */
export interface SummarySheet {
  sheet: Sheet
  /** [headerRow, firstColumn, lastRow, lastColumn]. */
  rect: Rect
  headers: string[]
}

export interface SummaryChoice {
  fn: SummaryFn
  /** Columns (0-based, absolute). */
  rowCol: number
  colCol?: number
  valueCol?: number
  where: { kind: 'new' } | { kind: 'here'; row: number; col: number }
  /** Let the formulas read the free rows under the table too, so rows added later are counted (default: yes). */
  extend?: boolean
  /** Keep rows (and columns) ready for values that appear later (default: yes). */
  grow?: boolean
  /** Only rows that meet these (columns 0-based, absolute), and what they say in words. */
  filters?: SummaryFilter[]
  condition?: string
}

const SPARE = { rows: 10, cols: 3 }

/** True when a cell meets a condition, the way SUMIFS decides it. */
function meets(v: string | number | boolean | null, f: SummaryFilter): boolean {
  const cmp = (a: number, b: number): boolean => (f.op === 'eq' ? a === b : f.op === 'ne' ? a !== b : f.op === 'gt' ? a > b : f.op === 'ge' ? a >= b : f.op === 'lt' ? a < b : a <= b)
  if (Array.isArray(f.value)) return typeof v === 'number' ? cmp(v, Date.UTC(f.value[0], f.value[1] - 1, f.value[2]) / 86400000 + 25569) : f.op === 'ne'
  if (typeof f.value === 'number') return typeof v === 'number' ? cmp(v, f.value) : f.op === 'ne'
  const same = typeof v === 'string' && v.toLowerCase() === f.value.toLowerCase()
  return f.op === 'eq' ? same : f.op === 'ne' ? !same : false
}

/** The columns of the table as a condition is read against them. */
export function conditionColumns(src: SummarySheet): ConditionColumn[] {
  return src.headers.map((header, i) => {
    const column = readColumn(src, src.rect[1] + i)
    const kind = formatKind(column.format)
    return { header, values: column.values, isDate: kind === 'date' || kind === 'datetime' }
  })
}

/**
 * The last row the formulas read. With `extend` that is the free space under the table, up to the next thing in those
 * columns (one empty row is left before it) or the end of the grid, so rows added under the table are counted.
 */
export function formulaEnd(src: SummarySheet, extend: boolean): number {
  const [, c0, r1, c1] = src.rect
  if (!extend) return r1
  const last = Math.min(src.sheet.getMaxRows() - 1, r1 + 5000)
  if (last <= r1) return r1
  const below = src.sheet.getRange(r1 + 1, c0, last - r1, c1 - c0 + 1).getValues() as unknown[][]
  const at = below.findIndex((row) => row.some((v) => !isBlank(v)))
  return at < 0 ? last : Math.max(r1, r1 + at - 1)
}

const columnName = (src: SummarySheet, col: number): string => {
  const h = src.headers[col - src.rect[1]]
  return h ? `"${h}"` : `column ${columnLetter(col)}`
}

/** The table to summarise: the selection, or the table around the active cell. Its first row must hold titles. */
export function summarySource(sheet: Sheet): SummarySheet | { error: string } {
  const rect = defaultRect(sheet)
  if (!rect) return { error: 'There is no data to summarise yet. Type a table with a title above each column first.' }
  const [r0, c0, r1, c1] = rect
  if (r1 - r0 < 1) return { error: 'A summary table needs a row of titles and at least one row of data below it. Select the whole table first.' }
  const first = sheet.getRange(r0, c0, 1, c1 - c0 + 1).getDisplayValues()[0].map((v) => String(v ?? '').trim())
  const raw = sheet.getRange(r0, c0, 1, c1 - c0 + 1).getValues()[0]
  if (!raw.some((v) => typeof v === 'string' && v.trim() !== '') || raw.some((v) => typeof v === 'number')) {
    return { error: 'The first row of the table should hold the titles of the columns (text, not numbers). Select the table including its title row.' }
  }
  return { sheet, rect, headers: first.map((v, i) => v || `Column ${columnLetter(c0 + i)}`) }
}

interface Column { values: (string | number | boolean | null)[]; numbers: number; hasDecimals: boolean; format: string | null }

/** The data cells of one column (below the title row), and what is known about the numbers in it. */
function readColumn(src: SummarySheet, col: number, maxRows = Infinity): Column {
  const [r0, , r1] = src.rect
  const range = src.sheet.getRange(r0 + 1, col, Math.min(r1 - r0, maxRows), 1)
  const values = (range.getValues() as unknown[][]).map((row) => (isBlank(row[0]) ? null : (row[0] as string | number | boolean)))
  const formats = (range.getNumberFormats?.() ?? []) as string[][]
  let numbers = 0
  let hasDecimals = false
  let format: string | null = null
  values.forEach((v, i) => {
    if (typeof v !== 'number') return
    numbers++
    if (!Number.isInteger(v)) hasDecimals = true
    const f = formats[i]?.[0]
    if (format === null && f && f !== 'General') format = f
  })
  return { values, numbers, hasDecimals, format }
}

export interface Analysis {
  error?: string
  /** Things worth knowing, shown under the preview. */
  notes: string[]
  rowLabels: (string | number)[]
  colLabels: (string | number)[]
  layout?: SummaryLayout
  safe: boolean
}

const STYLES: Record<SummaryRole, Record<string, unknown>> = {
  header: { bl: 1, bg: { rgb: '#E6ECF5' }, bd: { b: { s: 1, cl: { rgb: '#B8C0CF' } } } },
  colLabel: { bl: 1, bg: { rgb: '#E6ECF5' }, bd: { b: { s: 1, cl: { rgb: '#B8C0CF' } } } },
  rowLabel: {},
  value: {},
  total: { bl: 1, bd: { t: { s: 1, cl: { rgb: '#B8C0CF' } } } },
}

/** Works out what the table would contain, without writing anything. */
export function analyse(src: SummarySheet, c: SummaryChoice): Analysis {
  const base: Analysis = { notes: [], rowLabels: [], colLabels: [], safe: false }
  if (c.colCol !== undefined && c.colCol === c.rowCol) return { ...base, error: 'Choose two different fields for the rows and the columns.' }
  const filters = c.filters ?? []
  const tested = filters.map((f) => ({ f, values: readColumn(src, f.col).values }))
  /** A column as the table sees it: the rows that do not meet the conditions are left out. */
  const read = (col: number): Column => {
    const column = readColumn(src, col)
    if (!filters.length) return column
    const values = column.values.map((v, i) => (tested.every((t) => meets(t.values[i], t.f)) ? v : null))
    return { ...column, values, numbers: values.filter((v) => typeof v === 'number').length }
  }
  const rowCol = read(c.rowCol)
  const rowLabels = distinctLabels(rowCol.values)
  if (rowLabels.length === 0) return { ...base, error: c.condition ? `No rows have ${c.condition} (with a value in ${columnName(src, c.rowCol)}).` : `The ${columnName(src, c.rowCol)} column has no values to group by.` }
  const colData = c.colCol !== undefined ? read(c.colCol) : null
  const colLabels = colData ? distinctLabels(colData.values) : []
  if (colData && colLabels.length === 0) return { ...base, error: `The ${columnName(src, c.colCol!)} column has no values to group by.` }
  if (rowLabels.length > SUMMARY_LIMITS.maxRows) {
    return { ...base, rowLabels, error: `${columnName(src, c.rowCol)} has ${rowLabels.length.toLocaleString('en-US')} different values, which would make a table of more than ${SUMMARY_LIMITS.maxRows.toLocaleString('en-US')} rows. Choose a field with fewer different values.` }
  }
  if (rowLabels.length * Math.max(1, colLabels.length) > SUMMARY_LIMITS.maxCells) {
    return { ...base, rowLabels, colLabels, error: `That would be ${rowLabels.length} rows by ${colLabels.length} columns of formulas, more than ${SUMMARY_LIMITS.maxCells.toLocaleString('en-US')} cells. Choose fields with fewer different values.` }
  }
  const value = c.valueCol !== undefined ? read(c.valueCol) : null
  const notes: string[] = []
  if (c.fn !== 'count' && (!value || value.numbers === 0)) {
    return { ...base, rowLabels, colLabels, error: `${c.valueCol !== undefined ? columnName(src, c.valueCol) : 'The value field'} has no numbers to ${c.fn === 'average' ? 'average' : c.fn === 'sum' ? 'add up' : c.fn === 'min' ? 'find the smallest of' : 'find the largest of'}. Choose a column of numbers, or use Count.` }
  }
  if (value && c.fn !== 'count') {
    const text = value.values.filter((v) => typeof v === 'string').length
    if (text > 0) notes.push(`${plural(text, 'cell')} in ${columnName(src, c.valueCol!)} hold text instead of numbers and ${text === 1 ? 'is' : 'are'} ignored.`)
  }
  let spare: { rows: number; cols: number } | undefined = c.grow !== false ? SPARE : undefined
  if (spare && (rowLabels.length + spare.rows + 1) * (colLabels.length ? colLabels.length + spare.cols + 1 : 1) > SUMMARY_LIMITS.maxCells) {
    spare = undefined
    notes.push('The table is too big to keep room for new groups: run Summary table again when a new one appears.')
  }
  const tableRows = rowLabels.length + (spare ? spare.rows : 0) + 2 + (colLabels.length > 0 ? 1 : 0)
  const tableCols = 2 + colLabels.length + (spare && colLabels.length ? spare.cols : 0)
  if (c.where.kind === 'here') {
    const [r0, c0, r1, c1] = src.rect
    if (c.where.row <= r1 && c.where.row + tableRows > r0 && c.where.col <= c1 && c.where.col + tableCols > c0) {
      return { ...base, rowLabels, colLabels, error: 'The table would be written over the data it reads. Choose a cell beside the data, or put it on a new sheet.' }
    }
  }
  let endRow = formulaEnd(src, c.extend !== false)
  if (c.where.kind === 'here' && c.where.row > src.rect[2]) {
    const cols = tableCols
    // a table written under the data (in its columns) must not be read by its own formulas
    if (c.where.col <= src.rect[3] && c.where.col + cols > src.rect[1]) endRow = Math.min(endRow, Math.max(src.rect[2], c.where.row - 2))
  }
  if (endRow > src.rect[2]) notes.push(`The formulas read down to row ${endRow + 1}, so rows you add under the table are counted.`)
  const safe = needsSafeCriteria([...rowLabels, ...colLabels])
  if (safe) notes.push('Some values look like conditions (they start with < > = or contain * ? ~), so the formulas treat them as plain text.')
  const sameSheet = c.where.kind === 'here'
  const at = c.where.kind === 'here' ? { row: c.where.row, col: c.where.col } : { row: 0, col: 0 }
  const [r0] = src.rect
  const layout = buildSummary({
    fn: c.fn,
    source: {
      prefix: sameSheet ? '' : `${quoteSheet(src.sheet.getSheetName())}!`,
      firstRow: r0 + 1, lastRow: endRow, rowCol: c.rowCol, colCol: c.colCol, valueCol: c.valueCol, filters,
    },
    spare, condition: c.condition,
    names: {
      rowField: src.headers[c.rowCol - src.rect[1]], colField: c.colCol !== undefined ? src.headers[c.colCol - src.rect[1]] : undefined,
      valueField: c.valueCol !== undefined ? src.headers[c.valueCol - src.rect[1]] : undefined,
    },
    rowCount: rowLabels.length, colCount: colLabels.length, at, safe,
    formats: {
      rowLabel: rowCol.format ?? undefined, colLabel: colData?.format ?? undefined,
      value: chooseValueFormat(c.fn, value?.format, value?.hasDecimals ?? false),
    },
  })
  return { notes, rowLabels, colLabels, layout, safe }
}

/** Column widths (pixels) that fit the headings and the labels, so the new sheet reads without dragging columns. */
function widthsFor(layout: SummaryLayout, analysis: Analysis, src: SummarySheet, c: SummaryChoice): Record<number, { w: number }> {
  const px = (chars: number): number => Math.min(320, Math.max(88, Math.round(chars * 7.5 + 26)))
  const longest = (xs: (string | number)[]): number => xs.reduce<number>((m, x) => Math.max(m, String(x).length), 0)
  const out: Record<number, { w: number }> = {}
  const two = c.colCol !== undefined
  const first = Math.max(longest(analysis.rowLabels), String(src.headers[c.rowCol - src.rect[1]] ?? '').length, 5)
  out[0] = { w: px(two ? Math.max(first, layout.title.length) : first) }
  if (!two) out[1] = { w: px(Math.max(layout.title.length, 10)) }
  else for (let j = 1; j < layout.cols; j++) out[j] = { w: px(Math.max(longest(analysis.colLabels), 8)) }
  return out
}

const cellOf = (role: SummaryRole, content: { f?: string; v?: string }, fmt?: string): UCell => {
  const s = { ...STYLES[role], ...(fmt ? { n: { pattern: fmt } } : {}) }
  const style = Object.keys(s).length ? { s } : {}
  return content.f !== undefined ? { f: content.f, ...style } : { v: content.v ?? '', t: 1, ...style }
}

/** Writes the table. Returns what happened in words (and how many presses of Undo take it back). */
export function writeSummary(api: UniverAPI, src: SummarySheet, c: SummaryChoice, analysis: Analysis): Outcome {
  const layout = analysis.layout
  if (!layout) return fail(analysis.error ?? 'Nothing to write.')
  const wb = api.getActiveWorkbook()
  if (!wb) return fail('Open a sheet first.')
  const sparse: Sparse = {}
  for (const cell of layout.cells) (sparse[cell.row] ??= {})[cell.col] = cellOf(cell.role, cell, cell.fmt)
  const what = `${summaryTitle(c.fn, { rowField: src.headers[c.rowCol - src.rect[1]], valueField: c.valueCol !== undefined ? src.headers[c.valueCol - src.rect[1]] : undefined })} by ${src.headers[c.rowCol - src.rect[1]]}${c.colCol !== undefined ? ` and ${src.headers[c.colCol - src.rect[1]]}` : ''}`
  const rows = analysis.rowLabels.length
  const growing = layout.highlight.length > 0
  const only = c.condition ? ` Only rows where ${c.condition} are counted.` : ''
  const tail = ` Made of ordinary formulas: it follows the data and opens in Excel. ${growing ? 'A new group appears in it by itself (there is room for 10 more).' : 'A value that is new later needs a new row, so run Summary table again then.'}`
  const note = analysis.notes.length ? ` ${analysis.notes.join(' ')}` : ''
  /** The rows and columns that hold totals move, so bold follows the word "Total" instead of a fixed place. */
  const highlight = (target: Sheet): void => {
    for (const rule of layout.highlight) {
      const [r0, c0, r1, c1] = rule.range
      const area = target.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1).getRange()
      target.addConditionalFormattingRule(target.newConditionalFormattingRule().whenFormulaSatisfied(rule.formula).setBold(true).setBackground('#EEF1F6').setRanges([area]).build())
    }
  }
  if (c.where.kind === 'new') {
    const name = uniqueSheetName('Summary', wb.getSheets().map((s) => s.getSheetName()))
    const cellData: Sparse = sparse
    asOneUndoStep(wb.getId(), () => {
      wb.create(name, Math.max(60, layout.rows + 30), Math.max(12, layout.cols + 4), { sheet: { cellData: cellData as never, columnData: widthsFor(layout, analysis, src, c) as never } })
      const made = wb.getSheetByName(name)
      if (made) highlight(made)
    })
    return done(`Created the sheet "${name}": ${what} (${plural(rows, 'row')}).${only}${tail}${note}`, 1)
  }
  const { row, col } = c.where
  // blank positions inside the table's footprint are cleared too, so nothing of an older table is left behind
  for (let r = 0; r < layout.rows; r++) {
    for (let k = 0; k < layout.cols; k++) {
      const out = (sparse[row + r] ??= {})
      out[col + k] ??= { v: null, f: null, p: null, si: null, s: null }
    }
  }
  asOneUndoStep(wb.getId(), () => {
    if (col + layout.cols > src.sheet.getMaxColumns()) src.sheet.setColumnCount(col + layout.cols)
    if (row + layout.rows > src.sheet.getMaxRows()) src.sheet.setRowCount(row + layout.rows)
    src.sheet.getRange(row, col, layout.rows, layout.cols).setValues(sparse as never)
    highlight(src.sheet)
  })
  src.sheet.getRange(row, col, layout.rows, layout.cols).activate()
  return done(`Wrote ${what} (${plural(rows, 'row')}) at ${columnLetter(col)}${row + 1}.${only}${tail}${note}`, 1)
}

/** Cells in the way: how many cells of the footprint already hold something, and where. */
function footprint(sheet: Sheet, row: number, col: number, rows: number, cols: number): { count: number; first: string } | null {
  const maxR = sheet.getMaxRows(); const maxC = sheet.getMaxColumns()
  const h2 = Math.min(rows, maxR - row); const w2 = Math.min(cols, maxC - col)
  if (h2 <= 0 || w2 <= 0) return null
  const grid = sheet.getRange(row, col, h2, w2).getValues() as unknown[][]
  let count = 0
  let first = ''
  grid.forEach((r, i) => r.forEach((v, j) => { if (!isBlank(v)) { if (count === 0) first = `${columnLetter(col + j)}${row + i + 1}`; count++ } }))
  return count > 0 ? { count, first } : null
}

// ---------------------------------------------------------------------------------------------------------
// the assistant: "summarize units by region"

export interface SummaryIntentRequest {
  fn?: SummaryFn
  value?: number
  rows: number
  cols?: number
  /** "in 2024": which rows to count, in the user's words. */
  condition?: string
}

export function summaryFromColumns(api: UniverAPI, t: TableInfo, req: SummaryIntentRequest): Outcome {
  const src: SummarySheet = {
    sheet: t.sheet, rect: [t.headerRow, t.firstColumn, t.lastRow, t.lastCol],
    headers: Array.from({ length: t.lastCol - t.firstColumn + 1 }, (_, i) => t.headers[i] || `Column ${columnLetter(t.firstColumn + i)}`),
  }
  if (!t.hasHeader) return fail('A summary table needs a row of titles above the data.')
  const valueNumeric = req.value !== undefined ? readColumn(src, req.value).numbers > 0 : false
  const fn: SummaryFn = req.fn ?? (valueNumeric ? 'sum' : 'count')
  const choice: SummaryChoice = { fn, rowCol: req.rows, colCol: req.cols, valueCol: req.value, where: { kind: 'new' } }
  if (req.condition) {
    const read = readConditions(req.condition, conditionColumns(src))
    if (!read) {
      // nothing is made: a table of every row would look like an answer to the question and not be one
      openSummaryDialog(api, { fn, rowField: src.headers[req.rows - t.firstColumn], valueField: req.value === undefined ? undefined : src.headers[req.value - t.firstColumn], colField: req.cols === undefined ? undefined : src.headers[req.cols - t.firstColumn] })
      return opened(`I could not tell what "${req.condition}" means for this table, so nothing was made yet. I opened Summary table: choose the rows to count under "Only rows where", then press Create table.`)
    }
    choice.filters = read.filters.map((f) => ({ col: t.firstColumn + f.column, op: f.op, value: f.value }))
    choice.condition = read.words
  }
  const analysis = analyse(src, choice)
  if (analysis.error || !analysis.layout) return fail(analysis.error ?? 'Nothing to summarise.')
  return writeSummary(api, src, choice, analysis)
}

// ---------------------------------------------------------------------------------------------------------
// the dialog

export interface SummaryPreset {
  fn?: SummaryFn
  rowField?: string
  valueField?: string
  colField?: string
}

export function openSummaryDialog(api: UniverAPI, preset: SummaryPreset = {}): void {
  const sheet = activeSheet(api)
  if (!sheet) { say('Open a sheet first.', 'warn'); return }
  const found = summarySource(sheet)
  if ('error' in found) { say(found.error, 'warn'); return }
  const src = found
  hideHint()
  const [r0, c0, r1, c1] = src.rect
  const names = src.headers
  const colOf = (header?: string): number | undefined => { const i = header === undefined ? -1 : names.findIndex((n) => n.toLowerCase() === header.toLowerCase()); return i < 0 ? undefined : c0 + i }

  const select = (name: string, label: string): HTMLSelectElement => h('select', { class: 'dlg-select', 'data-name': name, 'aria-label': label })
  const rowSel = select('row-field', 'Rows')
  const valueSel = select('value-field', 'Values')
  const fnSel = select('fn', 'Function')
  const colSel = select('col-field', 'Columns')
  const whereSel = select('where', 'Where to put the table')
  const atInput = h('input', { type: 'text', class: 'dlg-input', 'data-name': 'at', 'aria-label': 'Cell for the table', maxlength: '12', autocomplete: 'off' })
  atInput.style.width = '80px'
  for (const [i, n] of names.entries()) rowSel.append(h('option', { value: String(c0 + i) }, n))
  for (const fn of SUMMARY_FNS) fnSel.append(h('option', { value: fn }, SUMMARY_FN_NAMES[fn]))
  colSel.append(h('option', { value: '' }, '(none)'))
  for (const [i, n] of names.entries()) colSel.append(h('option', { value: String(c0 + i) }, n))
  whereSel.append(h('option', { value: 'new' }, 'On a new sheet'), h('option', { value: 'here' }, 'On this sheet, at cell'))

  // sensible defaults: the field named in the request, else the first text column for the rows and the first number column for the values
  const stats = names.map((_, i) => readColumn(src, c0 + i, 500))
  const firstText = stats.findIndex((x) => x.numbers === 0 && x.values.some((v) => typeof v === 'string'))
  const firstNumber = stats.findIndex((x, i) => x.numbers > 0 && i !== Math.max(firstText, 0))
  rowSel.value = String(colOf(preset.rowField) ?? c0 + Math.max(firstText, 0))
  fnSel.value = preset.fn ?? (firstNumber < 0 ? 'count' : 'sum')
  /** Lists the fields for the value (Count can also just count the rows) and picks the one that fits the function. */
  const fillValues = (): void => {
    valueSel.replaceChildren()
    if (fnSel.value === 'count') valueSel.append(h('option', { value: '' }, '(count the rows)'))
    for (const [i, n] of names.entries()) valueSel.append(h('option', { value: String(c0 + i) }, n))
    const wanted = colOf(preset.valueField)
    valueSel.value = wanted !== undefined ? String(wanted) : fnSel.value === 'count' ? '' : String(c0 + Math.max(firstNumber, 0))
  }
  fillValues()
  colSel.value = colOf(preset.colField) !== undefined ? String(colOf(preset.colField)) : ''
  atInput.value = `${columnLetter(c1 + 2)}${r0 + 1}`
  atInput.disabled = true

  const whereField = select('filter-field', 'Only rows where')
  const filterOp = select('filter-op', 'Condition')
  const filterValue = h('input', { type: 'text', class: 'dlg-input', 'data-name': 'filter-value', 'aria-label': 'Value', maxlength: '80', autocomplete: 'off', placeholder: 'value' })
  filterValue.style.width = '120px'
  whereField.append(h('option', { value: '' }, '(every row)'))
  for (const [i, n] of names.entries()) whereField.append(h('option', { value: String(i) }, n))
  for (const [op, label] of [['eq', 'is'], ['ne', 'is not'], ['gt', 'is over'], ['ge', 'is at least'], ['lt', 'is under'], ['le', 'is at most']]) filterOp.append(h('option', { value: op }, label))
  /** The condition chosen in the dialog, read the same way as a typed request ("Date is 2024" means the whole year). */
  const chosenFilter = (): { filters?: SummaryFilter[]; condition?: string; error?: string } => {
    filterOp.disabled = filterValue.disabled = whereField.value === ''
    if (whereField.value === '' || filterValue.value.trim() === '') return {}
    const i = Number(whereField.value)
    const word: Record<FilterOp, string> = { eq: 'is', ne: 'is not', gt: 'over', ge: 'at least', lt: 'under', le: 'at most' }
    const read = readConditions(`${names[i]} ${word[filterOp.value as FilterOp]} ${filterValue.value.trim()}`, conditionColumns(src))
    if (!read) return { error: `No row of ${names[i]} fits "${filterValue.value.trim()}".` }
    return { filters: read.filters.map((f) => ({ col: c0 + f.column, op: f.op, value: f.value })), condition: read.words }
  }
  const growBox = checkbox('grow', 'Make room for new groups', true)
  const extendBox = checkbox('extend', 'Count rows I add under the table later', true)
  const info = h('div', { class: 'dlg-info', 'data-name': 'summary-info' }, `${sheet.getSheetName()}: ${describeRect(sheet, [r0, c0, r1, c1], false)} (${plural(r1 - r0, 'row')} of data)`)
  const preview = h('div', { class: 'dlg-result', 'data-name': 'summary-preview', role: 'status' })
  const notes = h('div', { class: 'dlg-more', 'data-name': 'summary-notes' })
  const warn = h('div', { class: 'dlg-warn', role: 'alert', 'data-name': 'summary-warn' })
  const body = h('div', {},
    info,
    field('Rows (down the side)', [rowSel], true),
    field('Values', [fnSel, valueSel], true),
    field('Columns (across the top, optional)', [colSel], true),
    field('Only rows where (optional)', [whereField, filterOp, filterValue], true),
    field('Put the table', [whereSel, atInput], true),
    extendBox.root, growBox.root,
    preview, notes, warn)

  let current: { choice: SummaryChoice; analysis: Analysis } | null = null
  const refresh = (): void => {
    const rowCol = Number(rowSel.value)
    const colCol = colSel.value === '' ? undefined : Number(colSel.value)
    const valueCol = valueSel.value === '' ? undefined : Number(valueSel.value)
    let where: SummaryChoice['where'] = { kind: 'new' }
    atInput.disabled = whereSel.value !== 'here'
    warn.textContent = ''
    if (whereSel.value === 'here') {
      const ref = parseRangeRef(atInput.value)
      if (!ref || ref.range[0] < 0) { current = null; warn.textContent = 'Type the cell where the table should start, for example F1.'; preview.textContent = ''; notes.textContent = ''; dialog.primary.disabled = true; return }
      where = { kind: 'here', row: ref.range[0], col: ref.range[1] }
    }
    const only = chosenFilter()
    if (only.error) {
      current = null
      preview.textContent = ''
      notes.textContent = ''
      warn.textContent = only.error
      dialog.primary.disabled = true
      return
    }
    const choice: SummaryChoice = { fn: fnSel.value as SummaryFn, rowCol, colCol, valueCol, where, extend: extendBox.input.checked, grow: growBox.input.checked, filters: only.filters, condition: only.condition }
    const analysis = analyse(src, choice)
    current = { choice, analysis }
    if (analysis.error || !analysis.layout) {
      preview.textContent = ''
      notes.textContent = ''
      warn.textContent = analysis.error ?? ''
      dialog.primary.disabled = true
      return
    }
    const shown = analysis.rowLabels.slice(0, 6).join(', ') + (analysis.rowLabels.length > 6 ? ', \u2026' : '')
    const shownCols = analysis.colLabels.slice(0, 5).join(', ') + (analysis.colLabels.length > 5 ? ', \u2026' : '')
    preview.textContent = `${plural(analysis.rowLabels.length, 'row')}: ${shown}${analysis.colLabels.length ? ` \u00D7 ${plural(analysis.colLabels.length, 'column')}: ${shownCols}` : ''}`
    notes.textContent = analysis.notes.join(' ')
    if (where.kind === 'here') {
      const block = footprint(sheet, where.row, where.col, analysis.layout.rows, analysis.layout.cols)
      warn.textContent = !block ? '' : block.count === 1 ? `Cell ${block.first} already holds data and will be replaced.` : `${block.count} cells there already hold data (starting at ${block.first}) and will be replaced.`
      dialog.setPrimaryLabel(block ? 'Replace and create' : 'Create table')
    } else {
      dialog.setPrimaryLabel('Create table')
    }
    dialog.primary.disabled = false
  }
  fnSel.addEventListener('change', () => { fillValues(); refresh() })
  for (const el of [rowSel, valueSel, colSel, whereSel, extendBox.input, growBox.input, whereField, filterOp]) el.addEventListener('change', refresh)
  atInput.addEventListener('input', refresh)
  filterValue.addEventListener('input', refresh)

  const dialog = openDialog({
    title: 'Summary table',
    body,
    primaryLabel: 'Create table',
    wide: true,
    onPrimary: () => {
      if (!current?.analysis.layout) return false
      const outcome = writeSummary(api, src, current.choice, current.analysis)
      say(outcome.message + (outcome.undoSteps ? ' Press Ctrl+Z to undo.' : ''), outcome.ok ? 'ok' : 'warn')
      return outcome.ok
    },
  })
  refresh()
}

// ---------------------------------------------------------------------------------------------------------
// registration

export function mountSummary(api: UniverAPI): { openDialog(preset?: SummaryPreset): void } {
  const open = (preset?: SummaryPreset): void => openSummaryDialog(api, preset)
  api.createMenu({
    id: 'as.summary-table', title: 'Summary table',
    tooltip: 'Summary table: totals, counts or averages per group, written as ordinary formulas that follow the data',
    action: () => { hideHint(); open(); return true },
  }).appendTo(['ribbon.data', 'ribbon.data.analysis'])
  return { openDialog: open }
}

