// Everyday data tools that Univer's open-source packages do not provide: Text to Columns, Remove Duplicates and the
// Clean up commands (Data tab), plus a one-click offer after pasting comma-separated text (the usual reason a whole
// CSV ends up in column A). Pure logic lives in ../shared (infer.ts, textsplit.ts) and is unit-tested there.
import { applyCleanOp, inferTyped, trimSpaces, type CleanOp, type Typed } from '../shared/infer.ts'
import { columnLetter } from '../shared/prompt.ts'
import { resolveColumn, type ColRef, type FormatKind, type Intent } from '../shared/intent.ts'
import { detectDelimiter, splitColumn, type SplitOptions, type SplitResult } from '../shared/textsplit.ts'
import { addTotals, explain, fillDown, overview } from './assist'
import { highlight } from './highlight'
import { chartFromColumns, mountCharts, openChartDialog, type ChartPreset } from './charts'
import { openCheckDialog } from './check'
import { checkbox, h, hideHint, openDialog, showHint, showPopMenu } from './dialog'
import { openPrintDialog } from './print'
import { protectedNote } from './protection'
import { done, fail, opened, type Outcome } from './outcome'
import { activeSheet, readContext, type Sheet, type UniverAPI } from './sheet'
import { mountSummary, openSummaryDialog, summaryFromColumns, type SummaryPreset } from './summary'
import { mountPlan, openPlanDialog, type PlanPreset } from './plan'
import { mountGetData, openGetDataDialog, refreshData, refreshDue, type GetDataPreset } from './getdata'
import { asOneUndoStep } from './undoBatch'
import { say } from './toast'

export type { Outcome }

// ---------------------------------------------------------------------------------------------------------
// cell plumbing

type UCell = { v?: string | number | boolean | null; t?: number; f?: string | null; si?: string | null; p?: unknown; s?: unknown }
type Sparse = Record<number, Record<number, UCell>>
const CELL_STRING = 1
const CELL_NUMBER = 2
const CELL_BOOLEAN = 3

const isBlank = (v: unknown): boolean => v === null || v === undefined || v === ''
const a1 = (col: number, row: number): string => `${columnLetter(col)}${row + 1}`
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** A rectangle of cells, 0-based and inclusive. */
interface Block { sheet: Sheet; r0: number; c0: number; r1: number; c1: number }

const report = (o: Outcome): void => {
  if (o.dialog) return
  const undo = o.undoSteps > 1 ? ` Press Ctrl+Z ${o.undoSteps} times to undo.` : o.undoSteps === 1 ? ' Press Ctrl+Z to undo.' : ''
  say(o.message + undo, o.ok ? 'ok' : 'warn')
}

function selection(api: UniverAPI): Block | null {
  const sheet = activeSheet(api)
  const range = sheet?.getActiveRange()
  if (!sheet || !range) return null
  const r0 = range.getRow()
  const c0 = range.getColumn()
  return { sheet, r0, c0, r1: r0 + range.getHeight() - 1, c1: c0 + range.getWidth() - 1 }
}

function usedExtent(sheet: Sheet): { rows: number; cols: number } {
  const used = sheet.getDataRange()
  return { rows: used.getRow() + used.getHeight(), cols: used.getColumn() + used.getWidth() }
}

/** First and last row that hold something in a column, or null when the column is empty. */
function columnExtent(sheet: Sheet, col: number): { first: number; last: number } | null {
  const { rows } = usedExtent(sheet)
  const values = sheet.getRange(0, col, rows, 1).getValues()
  let first = -1
  let last = -1
  values.forEach((row, i) => {
    if (!isBlank(row[0])) {
      if (first < 0) first = i
      last = i
    }
  })
  return first < 0 ? null : { first, last }
}

function toCell(t: Typed | null | undefined): UCell {
  if (!t) return { v: null, f: null, p: null, si: null }
  const base = { f: null, p: null, si: null }
  if (typeof t.v === 'number') return { ...base, v: t.v, t: CELL_NUMBER, ...(t.fmt ? { s: { n: { pattern: t.fmt } } } : {}) }
  if (typeof t.v === 'boolean') return { ...base, v: t.v, t: CELL_BOOLEAN }
  return { ...base, v: t.v, t: CELL_STRING }
}

const write = (b: Block, sparse: Sparse): void => {
  b.sheet.getRange(b.r0, b.c0, b.r1 - b.r0 + 1, b.c1 - b.c0 + 1).setValues(sparse as never)
}

// ---------------------------------------------------------------------------------------------------------
// Text to Columns

export interface SplitSource {
  sheet: Sheet
  col: number
  r0: number
  r1: number
  texts: string[]
  /** More than one column was selected: only the first is split. */
  extraColumns: boolean
  /** A single cell was selected but its column holds more text: the whole column is offered. */
  wholeColumn: boolean
}

export function splitSource(api: UniverAPI, onlyCell = false): SplitSource | { error: string } {
  const sel = selection(api)
  if (!sel) return { error: 'Select the cells you want to split first.' }
  const { sheet } = sel
  const col = sel.c0
  const ext = columnExtent(sheet, col)
  if (!ext) return { error: `Column ${columnLetter(col)} has no text to split.` }
  const single = sel.r0 === sel.r1
  let r0 = sel.r0
  let r1 = Math.min(sel.r1, ext.last)
  let wholeColumn = false
  if (single && !onlyCell && ext.first !== ext.last) {
    r0 = ext.first
    r1 = ext.last
    wholeColumn = true
  }
  if (r1 < r0) return { error: `The selected cells in column ${columnLetter(col)} are empty.` }
  const texts = sheet.getRange(r0, col, r1 - r0 + 1, 1).getDisplayValues().map((row) => String(row[0] ?? ''))
  return { sheet, col, r0, r1, texts, extraColumns: sel.c1 > sel.c0, wholeColumn }
}

export interface SplitPlan {
  result: SplitResult
  /** Cells to the right of the source that already hold data and would be replaced. */
  occupied: { count: number; first: string; last: string } | null
}

export function planSplit(src: SplitSource, opts: SplitOptions & { convert?: boolean }): SplitPlan {
  const result = splitColumn(src.texts, opts)
  let occupied: SplitPlan['occupied'] = null
  // only columns that exist can hold data (a very wide split makes the grid grow when it is applied)
  const existing = Math.min(result.width - 1, src.sheet.getMaxColumns() - (src.col + 1))
  if (existing > 0) {
    const grid = src.sheet.getRange(src.r0, src.col + 1, src.r1 - src.r0 + 1, existing).getValues()
    let count = 0
    let minR = Infinity; let maxR = -1; let minC = Infinity; let maxC = -1
    grid.forEach((row, i) => {
      if (result.rows[i].length === 0) return // empty source cells leave their row alone
      row.forEach((v, j) => {
        if (isBlank(v)) return
        count++
        minR = Math.min(minR, i); maxR = Math.max(maxR, i); minC = Math.min(minC, j); maxC = Math.max(maxC, j)
      })
    })
    if (count > 0) occupied = { count, first: a1(src.col + 1 + minC, src.r0 + minR), last: a1(src.col + 1 + maxC, src.r0 + maxR) }
  }
  return { result, occupied }
}

/** Writes the split result in one undoable step and selects it. */
export function applySplit(src: SplitSource, result: SplitResult): void {
  hideHint() // an offer to split what is now split would be stale
  const { sheet, col, r0 } = src
  const width = result.width
  if (col + width > sheet.getMaxColumns()) sheet.setColumnCount(col + width)
  const sparse: Sparse = {}
  result.rows.forEach((row, i) => {
    if (row.length === 0) return
    const out: Record<number, UCell> = {}
    for (let c = 0; c < width; c++) out[col + c] = toCell(row[c])
    sparse[r0 + i] = out
  })
  const rows = result.rows.length
  const block = sheet.getRange(r0, col, rows, width)
  asOneUndoStep(sheet.getWorkbook().getUnitId(), () => {
    block.setValues(sparse as never)
    widenColumns(sheet, r0, col, result.rows)
  })
  block.activate()
}

/** A date or a price that does not fit its column shows as ########: widen such columns, as opening a CSV file does. */
function widenColumns(sheet: Sheet, r0: number, col: number, rows: (Typed | null | undefined)[][]): void {
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0)
  for (let c = 0; c < width; c++) {
    if (!rows.some((row) => row[c]?.fmt)) continue
    const shown = sheet.getRange(r0, col + c, rows.length, 1).getDisplayValues()
    const longest = rows.reduce((most, row, i) => (row[c]?.fmt ? Math.max(most, String(shown[i][0] ?? '').length) : most), 0)
    const px = Math.min(300, Math.ceil(longest * 7.8) + 6)
    if (px > sheet.getColumnWidth(col + c)) sheet.setColumnWidth(col + c, px)
  }
}

const DELIMITER_BOXES: { name: string; label: string; char: string }[] = [
  { name: 'comma', label: 'Comma', char: ',' },
  { name: 'semicolon', label: 'Semicolon', char: ';' },
  { name: 'tab', label: 'Tab', char: '\t' },
  { name: 'space', label: 'Space', char: ' ' },
  { name: 'linebreak', label: 'Line break', char: '\n' },
  { name: 'pipe', label: 'Pipe ( | )', char: '|' },
]

export interface SplitPreset { delimiters: string[] }

export function textToColumns(api: UniverAPI, preset?: SplitPreset): void {
  const refused = locked(api)
  if (refused) { say(refused, 'warn'); return }
  let onlyCell = false
  let src = splitSource(api)
  if ('error' in src) { say(src.error, 'warn'); return }
  let source: SplitSource = src

  const det = detectDelimiter(source.texts)
  const wanted = preset ? preset.delimiters : det ? [det.delimiter] : [',']
  const boxes = DELIMITER_BOXES.map((d) => checkbox(d.name, d.label, wanted.includes(d.char)))
  const custom = wanted.find((ch) => !DELIMITER_BOXES.some((d) => d.char === ch))
  const otherBox = checkbox('other', 'Other:', custom !== undefined)
  const otherText = h('input', { type: 'text', class: 'dlg-input', 'data-name': 'othertext', maxlength: '10', 'aria-label': 'Other delimiter' })
  otherText.value = custom ?? ''
  const consecutive = checkbox('consecutive', 'Treat consecutive delimiters as one', wanted.includes(' '))
  const trim = checkbox('trim', 'Trim spaces around each value', true)
  const convert = checkbox('convert', 'Convert numbers and dates', true)
  const qualifier = h('select', { class: 'dlg-select', 'data-name': 'qualifier', 'aria-label': 'Text qualifier' },
    h('option', { value: '"' }, '" (double quote)'), h('option', { value: "'" }, "' (single quote)"), h('option', { value: '' }, '(none)'))
  const cellOnly = checkbox('onlycell', 'Only the selected cell', false)

  const info = h('div', { class: 'dlg-info' })
  const warn = h('div', { class: 'dlg-warn', role: 'alert' })
  const preview = h('div', { class: 'dlg-preview', 'data-name': 'preview' })
  const body = h('div', {},
    info,
    h('div', { class: 'dlg-label' }, 'Split the text at:'),
    h('div', { class: 'dlg-grid' }, ...boxes.map((b) => b.root), h('div', { class: 'dlg-other' }, otherBox.root, otherText)),
    h('div', { class: 'dlg-options' }, consecutive.root, trim.root, convert.root,
      h('label', { class: 'dlg-inline' }, h('span', {}, 'Text qualifier:'), qualifier)),
    source.wholeColumn || onlyCell ? cellOnly.root : null,
    h('div', { class: 'dlg-label' }, 'Preview'),
    preview,
    warn)

  const options = (): SplitOptions & { convert: boolean } => {
    const delimiters = DELIMITER_BOXES.filter((_, i) => boxes[i].input.checked).map((d) => d.char)
    if (otherBox.input.checked && otherText.value) delimiters.push(otherText.value)
    return { delimiters, consecutiveAsOne: consecutive.input.checked, qualifier: qualifier.value as '"' | "'" | '', trim: trim.input.checked, convert: convert.input.checked }
  }

  let plan: SplitPlan | null = null
  const refresh = (): void => {
    const o = options()
    const rows = source.r1 - source.r0 + 1
    info.textContent = `Column ${columnLetter(source.col)}, rows ${source.r0 + 1}\u2013${source.r1 + 1} (${plural(rows, 'cell')})` + (source.extraColumns ? '. Only the first selected column is split.' : '')
    plan = o.delimiters.length ? planSplit(source, o) : null
    const width = plan?.result.width ?? 0
    // preview: the first few rows that have text
    preview.replaceChildren()
    if (plan && width > 1) {
      const table = h('table', {})
      const shown = Math.min(width, 8)
      table.append(h('tr', {}, ...Array.from({ length: shown }, (_, k) => h('th', {}, columnLetter(source.col + k)))))
      let n = 0
      for (let i = 0; i < plan.result.pieces.length && n < 6; i++) {
        const p = plan.result.pieces[i]
        if (p.length === 0) continue
        table.append(h('tr', {}, ...Array.from({ length: shown }, (_, k) => h('td', {}, p[k] ?? ''))))
        n++
      }
      preview.append(table)
      if (width > shown) preview.append(h('div', { class: 'dlg-more' }, `\u2026 and ${plural(width - shown, 'more column')}`))
    } else {
      preview.append(h('div', { class: 'dlg-more' }, o.delimiters.length ? 'The text does not contain this delimiter, so nothing would change.' : 'Choose at least one delimiter.'))
    }
    const occ = plan?.occupied
    warn.textContent = occ ? `${plural(occ.count, 'cell')} between ${occ.first} and ${occ.last} already hold data and will be replaced.` : ''
    dialog.primary.disabled = !(plan && width > 1)
    dialog.setPrimaryLabel(occ ? 'Replace and split' : 'Split')
  }

  const dialog = openDialog({
    title: 'Text to Columns',
    body,
    primaryLabel: 'Split',
    wide: true,
    onPrimary: () => {
      if (!plan || plan.result.width < 2) return false
      const { result } = plan
      applySplit(source, result)
      say(`Split ${plural(source.r1 - source.r0 + 1, 'cell')} into ${plural(result.width, 'column')}. Press Ctrl+Z to undo.`)
      return true
    },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (): void => { clearTimeout(timer); timer = setTimeout(refresh, 40) }
  for (const c of [...boxes, otherBox, consecutive, trim, convert]) c.input.addEventListener('change', refresh)
  otherText.addEventListener('input', () => { otherBox.input.checked = otherText.value !== ''; soon() })
  qualifier.addEventListener('change', refresh)
  cellOnly.input.addEventListener('change', () => {
    onlyCell = cellOnly.input.checked
    src = splitSource(api, onlyCell)
    if ('error' in src) return
    source = src
    refresh()
  })
  refresh()
}

// ---------------------------------------------------------------------------------------------------------
// Remove Duplicates

interface DupBlock { sheet: Sheet; r0: number; c0: number; r1: number; c1: number; cells: UCell[][] }

function duplicateBlock(api: UniverAPI): DupBlock | { error: string } {
  const sel = selection(api)
  if (!sel) return { error: 'Select the table you want to clean first.' }
  const { sheet } = sel
  const used = usedExtent(sheet)
  let { r0, c0, r1, c1 } = sel
  if (r0 === r1 && c0 === c1) {
    const region = sheet.getRange(r0, c0).getDataRegion()
    r0 = region.getRow(); c0 = region.getColumn()
    r1 = r0 + region.getHeight() - 1; c1 = c0 + region.getWidth() - 1
  }
  r1 = Math.min(r1, used.rows - 1)
  c1 = Math.min(c1, used.cols - 1)
  if (r1 - r0 < 1) return { error: 'Remove Duplicates needs a table with at least two rows. Select the cells first.' }
  const cells = sheet.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1).getCellDatas() as unknown as (UCell | null)[][]
  return { sheet, r0, c0, r1, c1, cells: cells.map((row) => row.map((c) => c ?? {})) }
}

const keyOf = (c: UCell): string => {
  const v = c.v
  if (isBlank(v)) return '\u2205'
  if (typeof v === 'string') return `s${v.toLowerCase()}`
  return `${typeof v === 'boolean' ? 'b' : 'n'}${String(v)}`
}

/** Row indices (within `cells`) to keep: the header, and the first row of every distinct combination of the chosen columns. */
export function uniqueRows(cells: UCell[][], columns: number[], hasHeader: boolean): number[] {
  const seen = new Set<string>()
  const keep: number[] = []
  cells.forEach((row, i) => {
    if (i === 0 && hasHeader) { keep.push(i); return }
    const key = columns.map((c) => keyOf(row[c] ?? {})).join('\u0001')
    if (!seen.has(key)) { seen.add(key); keep.push(i) }
  })
  return keep
}

/** Rewrites the block with only the kept rows (formulas become their values) and empties the rows left over. */
export function applyRemoveDuplicates(b: DupBlock, keep: number[]): void {
  const sparse: Sparse = {}
  const width = b.c1 - b.c0 + 1
  for (let i = 0; i < b.cells.length; i++) {
    const out: Record<number, UCell> = {}
    const from = i < keep.length ? b.cells[keep[i]] : null
    for (let c = 0; c < width; c++) {
      const cell = from?.[c]
      out[b.c0 + c] = cell
        ? { v: cell.v ?? null, ...(cell.t !== undefined ? { t: cell.t } : {}), f: null, si: null, p: cell.p ?? null, s: cell.s ?? null }
        : { v: null, f: null, si: null, p: null, s: null }
    }
    sparse[b.r0 + i] = out
  }
  write(b, sparse)
  b.sheet.getRange(b.r0, b.c0, keep.length, width).activate()
}

export function removeDuplicates(api: UniverAPI): void {
  const refused = locked(api)
  if (refused) { say(refused, 'warn'); return }
  const found = duplicateBlock(api)
  if ('error' in found) { say(found.error, 'warn'); return }
  const block = found
  const width = block.c1 - block.c0 + 1
  const firstRow = block.cells[0]
  const guessHeader = firstRow.every((c) => typeof c.v === 'string' && c.v !== '') && block.cells.length > 1
  const header = checkbox('header', 'My data has headers', guessHeader)
  const hasFormulas = block.cells.some((row) => row.some((c) => !!c.f))

  const info = h('div', { class: 'dlg-info' }, `${a1(block.c0, block.r0)}:${a1(block.c1, block.r1)} (${plural(block.cells.length, 'row')} \u00D7 ${plural(width, 'column')})`)
  const columnBoxes: ReturnType<typeof checkbox>[] = []
  const cols = h('div', { class: 'dlg-grid dlg-cols' })
  const result = h('div', { class: 'dlg-result', 'data-name': 'result', role: 'status' })
  const note = h('div', { class: 'dlg-more' }, hasFormulas ? 'Formulas in this table will be replaced by their values.' : '')
  const selectAll = h('button', { class: 'as-link', type: 'button', 'data-name': 'all' }, 'Select all')
  const selectNone = h('button', { class: 'as-link', type: 'button', 'data-name': 'none' }, 'Select none')

  const labels = (): string[] => Array.from({ length: width }, (_, c) => {
    const text = header.input.checked ? String(block.cells[0][c].v ?? '') : ''
    return text ? text : `Column ${columnLetter(block.c0 + c)}`
  })
  const chosen = (): number[] => columnBoxes.flatMap((b, i) => (b.input.checked ? [i] : []))
  let keep: number[] = []
  const refresh = (): void => {
    labels().forEach((l, i) => { columnBoxes[i].root.querySelector('span')!.textContent = l })
    const columns = chosen()
    keep = uniqueRows(block.cells, columns, header.input.checked)
    const removed = block.cells.length - keep.length
    result.textContent = columns.length === 0 ? 'Choose at least one column to compare.'
      : removed === 0 ? 'No duplicate rows found.'
        : `${plural(removed, 'duplicate row')} will be removed; ${plural(keep.length - (header.input.checked ? 1 : 0), 'unique row')} remain.`
    dialog.primary.disabled = columns.length === 0 || removed === 0
  }
  for (let c = 0; c < width; c++) {
    const box = checkbox(`col-${c}`, '', true, () => refresh())
    columnBoxes.push(box)
    cols.append(box.root)
  }
  selectAll.addEventListener('click', () => { columnBoxes.forEach((b) => { b.input.checked = true }); refresh() })
  selectNone.addEventListener('click', () => { columnBoxes.forEach((b) => { b.input.checked = false }); refresh() })
  header.input.addEventListener('change', refresh)

  const dialog = openDialog({
    title: 'Remove Duplicates',
    body: h('div', {}, info, header.root,
      h('div', { class: 'dlg-label' }, 'Rows are duplicates when these columns match (capital letters are ignored): ', selectAll, ' \u00B7 ', selectNone),
      cols, result, note),
    primaryLabel: 'Remove duplicates',
    wide: true,
    onPrimary: () => {
      const removed = block.cells.length - keep.length
      if (removed === 0) return false
      applyRemoveDuplicates(block, keep)
      say(`Removed ${plural(removed, 'duplicate row')}. Press Ctrl+Z to undo.`)
      return true
    },
  })
  refresh()
}

// ---------------------------------------------------------------------------------------------------------
// Clean up

/** The selected cells, limited to the part of the sheet that holds data; a single selected cell stays a single cell. */
function cleanBlock(api: UniverAPI): Block | null {
  const sel = selection(api)
  if (!sel) return null
  const used = usedExtent(sel.sheet)
  return { ...sel, r1: Math.min(sel.r1, used.rows - 1), c1: Math.min(sel.c1, used.cols - 1) }
}

const CLEAN_NAMES: Record<CleanOp, string> = { trim: 'Trim spaces', clean: 'Remove line breaks', upper: 'UPPERCASE', lower: 'lowercase', proper: 'Proper Case' }

/** Applies `change` to every plain-text cell of the block (formulas, rich text and links are left alone). */
function changeCells(b: Block | null, label: string, change: (cell: UCell, text: string) => UCell | null, where = ''): Outcome {
  if (!b || b.r1 < b.r0 || b.c1 < b.c0) return fail('Select the cells you want to change first.')
  const grid = b.sheet.getRange(b.r0, b.c0, b.r1 - b.r0 + 1, b.c1 - b.c0 + 1).getCellDatas() as unknown as (UCell | null)[][]
  const sparse: Sparse = {}
  let changed = 0
  let skipped = 0
  grid.forEach((row, i) => row.forEach((cell, j) => {
    if (!cell || typeof cell.v !== 'string' || cell.v === '') return
    if (cell.f || cell.si) return // formulas keep their formula
    if (cell.p) { skipped++; return } // rich text and links would lose their formatting
    const next = change(cell, cell.v)
    if (!next) return
    ;(sparse[b.r0 + i] ??= {})[b.c0 + j] = next
    changed++
  }))
  const richNote = skipped ? ` (${plural(skipped, 'rich-text cell')} skipped)` : ''
  if (changed === 0) return done(skipped ? `Nothing changed${richNote}.` : `Nothing to change${where || ' in the selected cells'}.`, 0)
  write(b, sparse)
  return done(`${label}${where}: changed ${plural(changed, 'cell')}${richNote}.`)
}

const cleanChange = (op: CleanOp) => (_cell: UCell, text: string): UCell | null => {
  const next = applyCleanOp(op, text)
  return next === text ? null : { v: next, t: CELL_STRING, f: null, si: null, p: null }
}
const numbersChange = (_cell: UCell, text: string): UCell | null => {
  const typed = inferTyped(trimSpaces(text))
  return typeof typed.v === 'string' ? null : toCell(typed)
}
const NUMBERS_LABEL = 'Converted text to numbers and dates'

export function cleanSelection(api: UniverAPI, op: CleanOp): void {
  report(changeCells(cleanBlock(api), CLEAN_NAMES[op], cleanChange(op)))
}

export function convertToNumbers(api: UniverAPI): void {
  report(changeCells(cleanBlock(api), NUMBERS_LABEL, numbersChange))
}

function removeEmptyRows(api: UniverAPI, whole: boolean): Outcome {
  const sel = selection(api)
  if (!sel) return fail('Open or select a sheet first.')
  const { sheet } = sel
  const used = usedExtent(sheet)
  const multi = !whole && sel.r1 > sel.r0
  const first = multi ? sel.r0 : 0
  const last = Math.min(multi ? sel.r1 : used.rows - 1, used.rows - 1)
  const values = sheet.getRange(0, 0, used.rows, used.cols).getValues()
  const runs: [number, number][] = []
  for (let r = first; r <= last; r++) {
    if (!values[r].every(isBlank)) continue
    const run = runs[runs.length - 1]
    if (run && run[1] === r - 1) run[1] = r
    else runs.push([r, r])
  }
  // blank rows after the last row with data are not "between" anything
  let lastData = -1
  values.forEach((row, r) => { if (!row.every(isBlank)) lastData = r })
  const interior = runs.filter(([start]) => start < lastData)
  if (interior.length === 0) return done('There are no empty rows to delete.', 0)
  let count = 0
  for (const [start, end] of interior.reverse()) { // bottom up, so earlier row numbers stay valid
    sheet.deleteRows(start, end - start + 1)
    count += end - start + 1
  }
  return done(`Deleted ${plural(count, 'empty row')}.`, interior.length)
}

export function deleteEmptyRows(api: UniverAPI): void {
  report(removeEmptyRows(api, false))
}

// ---------------------------------------------------------------------------------------------------------
// After a paste: "That looks like comma-separated data"

const DELIMITER_WORDS: Record<string, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe', ' ': 'space' }

function offerSplitAfterPaste(api: UniverAPI, text: string | undefined, html: string | undefined): void {
  if (!text || html || /\t/.test(text)) return // tabs are split by the paste itself; HTML means a structured paste
  const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim() !== '')
  if (lines.length < 3) return
  const det = detectDelimiter(lines, 0.9)
  if (!det || det.delimiter === ' ' || det.columns < 2) return
  setTimeout(() => {
    const sel = selection(api)
    if (!sel || sel.c0 !== sel.c1 || sel.r1 - sel.r0 + 1 < Math.min(lines.length, 3)) return
    const first = String(sel.sheet.getRange(sel.r0, sel.c0).getDisplayValue() ?? '')
    if (first.trim() !== lines[0].trim()) return // not what we just pasted
    const word = DELIMITER_WORDS[det.delimiter] ?? 'delimited'
    showHint(`That looks like ${word}-separated data, but it is all in column ${columnLetter(sel.c0)}.`, 'Split into columns', () => {
      const src = splitSource(api)
      if ('error' in src) { say(src.error, 'warn'); return }
      const opts = { delimiters: [det.delimiter], qualifier: '"' as const, trim: true, convert: true }
      const plan = planSplit(src, opts)
      if (plan.occupied) { textToColumns(api); return } // existing data on the right: let the user see the warning first
      applySplit(src, plan.result)
      say(`Split into ${plural(plan.result.width, 'column')}. Press Ctrl+Z to undo.`)
    })
  }, 300)
}

// ---------------------------------------------------------------------------------------------------------
// Requests typed into the assistant ("split column A by comma", "sort by price descending"; see shared/intent.ts)

interface Info {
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

function sheetInfo(api: UniverAPI): Info | null {
  const sheet = activeSheet(api)
  if (!sheet) return null
  const used = usedExtent(sheet)
  const ctx = readContext(sheet)
  return {
    sheet, headers: ctx?.headers ?? [], firstColumn: ctx?.firstColumn ?? 0, headerRow: ctx ? ctx.headerRow - 1 : 0,
    hasHeader: !!ctx && ctx.dataRows > 0, lastRow: used.rows - 1, lastCol: used.cols - 1,
  }
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)
const columnName = (info: Info, col: number): string => {
  const header = info.headers[col - info.firstColumn]
  const short = header && header.length > 24 ? `${header.slice(0, 22)}\u2026` : header
  return `column ${columnLetter(col)}${short ? ` (${short})` : ''}`
}
const DELIMITER_WORD: Record<string, string> = { ',': 'commas', ';': 'semicolons', '\t': 'tabs', ' ': 'spaces', '\n': 'line breaks', '|': 'pipes', '-': 'dashes', '/': 'slashes', ':': 'colons', '.': 'dots', '_': 'underscores' }
const describeDelimiters = (ds: string[]): string => ds.map((d) => DELIMITER_WORD[d] ?? `"${d}"`).join(' and ')

function targetColumn(api: UniverAPI, info: Info, ref?: ColRef): number | Outcome {
  if (!ref) return selection(api)?.c0 ?? info.firstColumn
  const col = resolveColumn(ref, info.headers, info.firstColumn)
  if (col === null) return fail('letters' in ref ? `Column ${ref.letters} does not exist.` : `I could not find a column called "${ref.header}".`)
  if (col > info.lastCol) return fail(`${cap(columnName(info, col))} has no data.`)
  return col
}

/** The cells of one column that hold data (below the header row when `skipHeader`). */
function columnBlock(info: Info, col: number, skipHeader: boolean): Block | null {
  const ext = columnExtent(info.sheet, col)
  if (!ext) return null
  const r0 = skipHeader && info.hasHeader ? Math.max(ext.first, info.headerRow + 1) : ext.first
  return r0 > ext.last ? null : { sheet: info.sheet, r0, c0: col, r1: ext.last, c1: col }
}

const activate = (b: Block): void => { b.sheet.getRange(b.r0, b.c0, b.r1 - b.r0 + 1, b.c1 - b.c0 + 1).activate() }

/** A column named in the request, or the selection (one selected cell means its whole column). */
function textBlock(api: UniverAPI, info: Info, ref?: ColRef): { block: Block; where: string } | Outcome {
  const sel = selection(api)
  if (!ref && sel && (sel.r1 > sel.r0 || sel.c1 > sel.c0)) {
    const b = cleanBlock(api)
    return b ? { block: b, where: ' in the selected cells' } : fail('Select the cells you want to change first.')
  }
  const col = targetColumn(api, info, ref)
  if (typeof col !== 'number') return col
  const block = columnBlock(info, col, true)
  return block ? { block, where: ` in ${columnName(info, col)}` } : fail(`${cap(columnName(info, col))} has no data rows.`)
}

function intentSplit(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'split' }>): Outcome {
  const col = targetColumn(api, info, intent.column)
  if (typeof col !== 'number') return col
  const ext = columnExtent(info.sheet, col)
  if (!ext) return fail(`${cap(columnName(info, col))} has no text to split.`)
  info.sheet.getRange(ext.first, col).activate() // a single selected cell makes splitSource take the whole column
  const src = splitSource(api)
  if ('error' in src) return fail(src.error)
  let delimiters = intent.delimiters
  if (!delimiters) {
    const found = detectDelimiter(src.texts)
    delimiters = found ? [found.delimiter] : undefined
  }
  if (!delimiters) {
    textToColumns(api)
    return { ok: true, dialog: true, undoSteps: 0, message: `I could not tell what separates the text in ${columnName(info, col)}, so I opened Text to Columns. Choose the delimiter there.` }
  }
  const plan = planSplit(src, { delimiters, qualifier: '"', trim: true, convert: true, consecutiveAsOne: delimiters.includes(' ') })
  if (plan.result.width < 2) return fail(`Nothing to split: the text in ${columnName(info, col)} does not contain ${describeDelimiters(delimiters)}.`)
  if (plan.occupied) {
    textToColumns(api, { delimiters })
    return { ok: true, dialog: true, undoSteps: 0, message: `Splitting would replace data between ${plan.occupied.first} and ${plan.occupied.last}, so I opened Text to Columns for you to confirm.` }
  }
  const grows = src.col + plan.result.width > info.sheet.getMaxColumns()
  applySplit(src, plan.result)
  const end = columnLetter(col + plan.result.width - 1)
  return done(`Split ${columnName(info, col)} (${plural(src.r1 - src.r0 + 1, 'cell')}) at ${describeDelimiters(delimiters)} into ${plural(plan.result.width, 'column')}, ${columnLetter(col)} to ${end}.`, grows ? 2 : 1)
}

function intentDedupe(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'dedupe' }>): Outcome {
  let col: number | undefined
  if (intent.column) {
    const c = targetColumn(api, info, intent.column)
    if (typeof c !== 'number') return c
    col = c
  }
  info.sheet.getRange(info.headerRow, col ?? selection(api)?.c0 ?? info.firstColumn).activate() // one cell: the whole table around it
  const found = duplicateBlock(api)
  if ('error' in found) return fail(found.error)
  const hasHeader = found.cells[0].every((c) => typeof c.v === 'string' && c.v !== '') && found.cells.length > 1
  let columns = Array.from({ length: found.c1 - found.c0 + 1 }, (_, i) => i)
  if (col !== undefined) {
    if (col < found.c0 || col > found.c1) return fail(`${cap(columnName(info, col))} is not part of the table.`)
    columns = [col - found.c0]
  }
  const keep = uniqueRows(found.cells, columns, hasHeader)
  const removed = found.cells.length - keep.length
  const basis = col !== undefined ? `compared ${columnName(info, col)}` : 'all columns compared'
  if (removed === 0) return done(`No duplicate rows found (${basis}).`, 0)
  applyRemoveDuplicates(found, keep)
  return done(`Removed ${plural(removed, 'duplicate row')} (${basis}); ${plural(keep.length - (hasHeader ? 1 : 0), 'unique row')} remain.`)
}

function intentSort(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'sort' }>): Outcome {
  const col = targetColumn(api, info, intent.column)
  if (typeof col !== 'number') return col
  const used = info.sheet.getDataRange()
  // a title above the headings stays where it is
  const r0 = Math.max(used.getRow(), info.headerRow); const c0 = used.getColumn(); const rows = used.getRow() + used.getHeight() - r0; const cols = used.getWidth()
  if (col < c0 || col >= c0 + cols) return fail(`${cap(columnName(info, col))} has no data to sort by.`)
  const first = info.sheet.getRange(r0, c0, 1, cols).getValues()[0]
  const header = rows > 1 && first.every((v) => typeof v === 'string' && v !== '')
  const start = header ? r0 + 1 : r0
  const n = r0 + rows - start
  if (n < 2) return fail('There are fewer than two rows to sort.')
  info.sheet.getRange(start, c0, n, cols).sort({ column: col - c0, ascending: !intent.descending })
  return done(`Sorted ${plural(n, 'row')} by ${columnName(info, col)}, ${intent.descending ? 'Z to A (largest first)' : 'A to Z (smallest first)'}.${header ? ' The header row stays on top.' : ''}`)
}

const FORMAT_PATTERNS: Record<FormatKind, [string, string]> = {
  currency: ['$#,##0.00', 'currency'], percent: ['0.00%', 'percentages'], date: ['yyyy-mm-dd', 'dates'],
  number: ['#,##0.00', 'numbers with two decimals'], integer: ['0', 'whole numbers'], text: ['@', 'text'],
}

function intentFormat(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'format' }>): Outcome {
  const target = textBlock(api, info, intent.column)
  if ('ok' in target) return target
  const { block, where } = target
  const [pattern, name] = FORMAT_PATTERNS[intent.format]
  const range = block.sheet.getRange(block.r0, block.c0, block.r1 - block.r0 + 1, block.c1 - block.c0 + 1)
  const asText = range.getValues().flat().filter((v) => typeof v === 'string' && v !== '').length
  range.setNumberFormat(pattern)
  activate(block)
  const note = asText > 0 && intent.format !== 'text' ? ` ${plural(asText, 'cell')} hold text, which a format cannot change: ask me to "convert text to numbers" first.` : ''
  return done(`Showing${where} as ${name}.${note}`)
}

function intentFreeze(info: Info, intent: Extract<Intent, { kind: 'freeze' }>): Outcome {
  if (intent.rows === 0 && intent.cols === 0) {
    info.sheet.cancelFreeze()
    return done('Unfroze all rows and columns.')
  }
  info.sheet.setFreeze({ xSplit: intent.cols, ySplit: intent.rows, startRow: intent.rows, startColumn: intent.cols })
  const parts: string[] = []
  if (intent.rows) parts.push(intent.rows === 1 ? 'the top row' : `the top ${intent.rows} rows`)
  if (intent.cols) parts.push(intent.cols === 1 ? 'the first column' : `the first ${intent.cols} columns`)
  return done(`Froze ${parts.join(' and ')}. They stay in view while you scroll.`)
}

/** "make a bar chart of units by region": the columns named in the request, or the chart dialog when it does not name them. */
function intentChart(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'chart' }>): Outcome {
  const values: number[] = []
  for (const ref of intent.values ?? []) {
    const c = targetColumn(api, info, ref)
    if (typeof c !== 'number') return c
    values.push(c)
  }
  let by: number | undefined
  if (intent.by) {
    const c = targetColumn(api, info, intent.by)
    if (typeof c !== 'number') return c
    by = c
  }
  if (values.length === 0) {
    openChartDialog(api, { type: intent.chart })
    return opened(intent.by || intent.chart
      ? 'I could not tell which column holds the numbers, so I opened Insert chart. Check the data range there and press Insert chart.'
      : 'I opened Insert chart. Check the data range and the chart type, then press Insert chart.')
  }
  const made = chartFromColumns(api, info, { type: intent.chart, values, by })
  // a chart shows every row of its cells: a condition cannot be applied, and saying nothing would mislead
  if (!intent.condition || !made.ok) return made
  return { ...made, message: `${made.message} "${intent.condition}" was not applied: a chart shows every row. A summary table can count only the rows you want.` }
}

/** "summarize units by region": the fields named in the request, or the Summary table dialog when it does not name the rows. */
function intentSummary(api: UniverAPI, info: Info, intent: Extract<Intent, { kind: 'summary' }>): Outcome {
  const resolve = (ref?: ColRef): number | Outcome | undefined => (ref ? targetColumn(api, info, ref) : undefined)
  const rows = resolve(intent.rows)
  if (rows !== undefined && typeof rows !== 'number') return rows
  const value = resolve(intent.value)
  if (value !== undefined && typeof value !== 'number') return value
  const cols = resolve(intent.cols)
  if (cols !== undefined && typeof cols !== 'number') return cols
  if (rows === undefined) {
    const named = (c?: number): string | undefined => (c === undefined ? undefined : info.headers[c - info.firstColumn])
    const preset: SummaryPreset = { fn: intent.fn, valueField: named(value) }
    openSummaryDialog(api, preset)
    const condition = intent.condition ? ` I have not applied "${intent.condition}": choose it under "Only rows where".` : ''
    return opened(`I opened Summary table: choose the field to group by and the numbers to add up, then press Create table.${condition}`)
  }
  return summaryFromColumns(api, info, { fn: intent.fn, value, rows, cols, condition: intent.condition })
}

/** Runs a recognised request on the open sheet. Never throws: problems come back as a failed outcome. */
/** The requests that change the sheet in front, which a protected sheet refuses (ADR-0040). */
const CHANGES_SHEET: ReadonlySet<Intent['kind']> = new Set(['split', 'dedupe', 'clean', 'numbers', 'emptyRows', 'sort', 'autofit', 'bold', 'format', 'filter', 'fillDown', 'totals', 'chart', 'highlight'])

const locked = (api: UniverAPI): string | null => protectedNote(api.getActiveWorkbook()?.getActiveSheet())

export function runIntent(api: UniverAPI, intent: Intent): Outcome {
  hideHint()
  try {
    const refused = CHANGES_SHEET.has(intent.kind) ? locked(api) : null
    if (refused) return fail(refused)
    // neither a plan nor new data needs anything on the sheet
    if (intent.kind === 'getdata') {
      openGetDataDialog(api, { url: intent.url })
      return opened(intent.url ? 'Opened Get data and reading the address.' : 'Opened Get data.')
    }
    if (intent.kind === 'print') {
      void openPrintDialog(api, intent.pdf ? 'pdf' : 'print', api.getActiveWorkbook()?.getName() || 'Sheet')
      return opened(intent.pdf ? 'Opened Export as PDF.' : 'Opened Print.')
    }
    if (intent.kind === 'plan') {
      openPlanDialog(api, { goal: intent.goal, autoDraft: true })
      return opened('Opened Plan work with your request. The draft starts there if the Planner is ready.')
    }
    if (intent.kind === 'check') return openCheckDialog(api)
    // help with the sheet (ADR-0038): these read the table themselves
    if (intent.kind === 'fillDown') return fillDown(api, intent.to)
    if (intent.kind === 'explain') return explain(api, intent.cell, intent.formula)
    if (intent.kind === 'overview') return overview(api)
    if (intent.kind === 'totals') return addTotals(api)
    if (intent.kind === 'highlight') return highlight(api, intent)
    const info = sheetInfo(api)
    if (!info) return fail('Open a sheet first.')
    switch (intent.kind) {
      case 'split': return intentSplit(api, info, intent)
      case 'dedupe': return intentDedupe(api, info, intent)
      case 'sort': return intentSort(api, info, intent)
      case 'format': return intentFormat(api, info, intent)
      case 'freeze': return intentFreeze(info, intent)
      case 'clean': case 'numbers': {
        const target = textBlock(api, info, intent.column)
        if ('ok' in target) return target
        activate(target.block)
        return intent.kind === 'clean'
          ? changeCells(target.block, CLEAN_NAMES[intent.op], cleanChange(intent.op), target.where)
          : changeCells(target.block, NUMBERS_LABEL, numbersChange, target.where)
      }
      case 'emptyRows': return removeEmptyRows(api, true)
      case 'chart': return intentChart(api, info, intent)
      case 'summary': return intentSummary(api, info, intent)
      case 'autofit': {
        info.sheet.autoResizeColumns(0, info.lastCol + 1)
        return done(`Fitted ${plural(info.lastCol + 1, 'column')} to their contents.`)
      }
      case 'bold': {
        if (intent.target === 'header') {
          info.sheet.getRange(info.headerRow, info.firstColumn, 1, info.lastCol - info.firstColumn + 1).setFontWeight('bold')
          return done(`Made the header row (row ${info.headerRow + 1}) bold.`)
        }
        const target = textBlock(api, info, intent.column)
        if ('ok' in target) return target
        const b = target.block
        b.sheet.getRange(b.r0, b.c0, b.r1 - b.r0 + 1, b.c1 - b.c0 + 1).setFontWeight('bold')
        return done(`Made${target.where} bold.`)
      }
      case 'filter': {
        if (!intent.on) {
          const had = !!info.sheet.getFilter()
          info.sheet.getFilter()?.remove()
          return done(had ? 'Turned the filter off.' : 'There was no filter to turn off.', had ? 1 : 0)
        }
        const all = info.sheet.getDataRange()
        const from = Math.max(all.getRow(), info.headerRow)
        const created = info.sheet.getRange(from, all.getColumn(), all.getRow() + all.getHeight() - from, all.getWidth()).createFilter()
        return done(created ? 'Turned on the filter buttons in the header row.' : 'The filter buttons are already on.', created ? 1 : 0)
      }
    }
  } catch (e) {
    return fail(`That did not work: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export function intentLabel(intent: Intent): string {
  switch (intent.kind) {
    case 'print': return intent.pdf ? 'Export as PDF' : 'Print'
    case 'split': return 'Text to Columns'
    case 'dedupe': return 'Remove Duplicates'
    case 'clean': return `Clean up: ${CLEAN_NAMES[intent.op]}`
    case 'numbers': return 'Clean up: Convert text to numbers'
    case 'emptyRows': return 'Delete empty rows'
    case 'sort': return 'Sort'
    case 'freeze': return intent.rows || intent.cols ? 'Freeze panes' : 'Unfreeze panes'
    case 'autofit': return 'Fit column widths'
    case 'bold': return 'Bold'
    case 'format': return 'Number format'
    case 'filter': return 'Filter'
    case 'chart': return 'Insert chart'
    case 'summary': return 'Summary table'
    case 'plan': return 'Plan work'
    case 'check': return 'Check my data'
    case 'getdata': return 'Get data'
    case 'fillDown': return 'Fill down'
    case 'explain': return 'Explain'
    case 'overview': return 'Table summary'
    case 'totals': return 'Total row'
    case 'highlight': return intent.test === 'clear' ? 'Remove highlighting' : 'Highlight'
  }
}

// ---------------------------------------------------------------------------------------------------------
// registration

export interface DataTools {
  textToColumns(preset?: SplitPreset): void
  removeDuplicates(): void
  clean(op: CleanOp): void
  convertToNumbers(): void
  deleteEmptyRows(): void
  openCleanMenu?(): void
  /** Data > Check my data. */
  check(): void
  /** Insert > Chart and Data > Summary table (the dialogs; also what the assistant opens when a request leaves something open). */
  chart(preset?: ChartPreset): void
  summary(preset?: SummaryPreset): void
  /** Insert > Work plan. */
  plan(preset?: PlanPreset): void
  /** Data > Get data. */
  getData(preset?: GetDataPreset): void
  /** Data > Refresh data, and the scheduled refreshes that are due (tests pass a later time). */
  refreshData(): Promise<void>
  refreshDue(now?: number): Promise<void>
  /** Runs a request recognised by parseIntent on the open sheet. */
  run(intent: Intent): Outcome
}

export function mountDataTools(api: UniverAPI): DataTools {
  const tools: DataTools = {
    textToColumns: (preset) => textToColumns(api, preset),
    removeDuplicates: () => removeDuplicates(api),
    clean: (op) => cleanSelection(api, op),
    convertToNumbers: () => convertToNumbers(api),
    deleteEmptyRows: () => deleteEmptyRows(api),
    check: () => report(openCheckDialog(api)),
    chart: (preset) => openChartDialog(api, preset),
    summary: (preset) => openSummaryDialog(api, preset),
    plan: (preset) => openPlanDialog(api, preset),
    getData: (preset) => openGetDataDialog(api, preset),
    refreshData: () => refreshData(api),
    refreshDue: (now) => refreshDue(api, now),
    run: (intent) => runIntent(api, intent),
  }
  const run = (fn: () => void) => (): boolean => { hideHint(); fn(); return true }
  // No icon on purpose: Univer shows the title as the button text when there is no icon, which is easier to find than a new icon
  const where = ['ribbon.data', 'ribbon.data.analysis']
  api.createMenu({ id: 'as.text-to-columns', title: 'Text to Columns', tooltip: 'Text to Columns: split the text of a column into several columns', action: run(() => tools.textToColumns()) }).appendTo(where)
  api.createMenu({ id: 'as.remove-duplicates', title: 'Remove Duplicates', tooltip: 'Remove Duplicates: delete repeated rows', action: run(tools.removeDuplicates) }).appendTo(where)

  // "Clean up" opens a menu of our own (Univer's dropdowns run an entry through its id, but the facade registers function
  // actions under a random id, so facade-made dropdown entries do nothing).
  const entries: [string, string, () => void][] = [
    ['Trim spaces', 'Remove extra spaces at the start, the end and between words', () => tools.clean('trim')],
    ['Remove line breaks', 'Turn line breaks and hidden characters into spaces', () => tools.clean('clean')],
    ['UPPERCASE', 'john smith \u2192 JOHN SMITH', () => tools.clean('upper')],
    ['lowercase', 'John Smith \u2192 john smith', () => tools.clean('lower')],
    ['Proper Case', 'JOHN SMITH \u2192 John Smith', () => tools.clean('proper')],
    ['Convert text to numbers', 'Make "12", "5%" and "2024-01-05" real numbers and dates', tools.convertToNumbers],
    ['Delete empty rows', 'Close the gaps between rows of data', tools.deleteEmptyRows],
  ]
  const openCleanMenu = (): void => {
    const refused = locked(api)
    if (refused) { say(refused, 'warn'); return }
    const anchor = document.querySelector('[data-u-command="as.clean-up"]')?.getBoundingClientRect() ?? null
    showPopMenu(anchor, entries.map(([label, hint, fn]) => ({ label, hint, onClick: fn })))
  }
  tools.openCleanMenu = openCleanMenu
  api.createMenu({ id: 'as.clean-up', title: 'Clean up \u25BE', tooltip: 'Clean up: trim spaces, change capitals, convert text to numbers, delete empty rows', action: run(openCleanMenu) }).appendTo(where)
  api.createMenu({ id: 'as.check-data', title: 'Check my data', tooltip: 'Check my data: find extra spaces, numbers and dates stored as text, spellings that differ and repeated rows', action: run(() => tools.check()) }).appendTo(where)
  mountSummary(api) // Data > Summary table, after Check my data
  mountCharts(api) // Insert > Chart
  mountPlan(api) // Insert > Work plan
  mountGetData(api) // Data > Get data, after Summary table

  api.addEvent(api.Event.ClipboardPasted, (e) => {
    const p = e as { text?: string; html?: string }
    offerSplitAfterPaste(api, p.text, p.html)
  })
  return tools
}
