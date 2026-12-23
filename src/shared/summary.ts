// Summary tables (ADR-0024): a pivot-style table written as ORDINARY formulas (UNIQUE, SORT, FILTER, INDEX and
// SUMIFS / COUNTIFS / AVERAGEIFS / MINIFS / MAXIFS). Because they are formulas the numbers follow the data, and the file
// opens in Excel with the same formulas. Pure functions with no DOM, unit-tested in plain Node (scripts/test-summary.mjs);
// the renderer (renderer/summary.ts) reads the sheet, calls buildSummary and writes the cells.
//
// Why INDEX(SORT(UNIQUE(...)),k) in every label cell instead of one spilling UNIQUE(...): a spilled array is saved to
// xlsx as a plain formula, so Excel would show only its first value (open question Q22). One ordinary formula per cell
// works everywhere UNIQUE exists.
import { columnLabel } from './workbook.ts'

export type SummaryFn = 'sum' | 'count' | 'average' | 'min' | 'max'
export const SUMMARY_FNS: readonly SummaryFn[] = ['sum', 'count', 'average', 'min', 'max']
export const SUMMARY_FN_NAMES: Record<SummaryFn, string> = { sum: 'Sum', count: 'Count', average: 'Average', min: 'Min', max: 'Max' }

/** A table with more rows than this would make every SUMIFS scan the data thousands of times. */
export const SUMMARY_LIMITS = { maxRows: 1000, maxCells: 5000 } as const

type Scalar = string | number | boolean | null | undefined

const isBlank = (v: Scalar): boolean => v === null || v === undefined || v === ''

/** How UNIQUE tells values apart: letter case does not matter for text, and the number 5 is not the text "5". */
const keyOf = (v: string | number | boolean): string => (typeof v === 'number' ? `n${v}` : `s${String(v).toLowerCase()}`)

/** Distinct non-empty values in the order SORT puts them: numbers first, then text without regard to letter case. */
export function distinctLabels(values: Scalar[]): (string | number)[] {
  const seen = new Map<string, string | number>()
  for (const v of values) {
    if (isBlank(v)) continue
    const label = typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : (v as string | number)
    const key = keyOf(label)
    if (!seen.has(key)) seen.set(key, label)
  }
  return [...seen.values()].sort((a, b) => {
    if (typeof a === 'number' && typeof b === 'number') return a - b
    if (typeof a === 'number') return -1
    if (typeof b === 'number') return 1
    const x = a.toLowerCase(); const y = b.toLowerCase()
    return x < y ? -1 : x > y ? 1 : 0
  })
}

/**
 * SUMIFS and friends read a label such as ">65" or "N*" as a condition; those labels need the escaped form. (A tilde is
 * left alone: Excel reads "~~" as one tilde but the app's engine does not, so escaping it would be wrong in one of them.)
 */
export function needsSafeCriteria(labels: (string | number)[]): boolean {
  return labels.some((l) => typeof l === 'string' && /^[<>=]|[*?]/.test(l))
}

/** "Summary", then "Summary 2", "Summary 3", ... : a sheet name that is not taken (case does not matter; at most 31 characters). */
export function uniqueSheetName(base: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const suffix = ` ${n}`
    const name = base.slice(0, 31 - suffix.length) + suffix
    if (!taken.has(name.toLowerCase())) return name
  }
}

/** Number format for the result cells: the value column's own format when it has one, else a sensible default. */
export function chooseValueFormat(fn: SummaryFn, sourceFormat: string | null | undefined, hasDecimals: boolean): string {
  if (fn === 'count') return '#,##0'
  if (sourceFormat && sourceFormat !== 'General') return sourceFormat
  if (fn === 'average') return '#,##0.00'
  return hasDecimals ? '#,##0.00' : '#,##0'
}

export interface SummarySource {
  /** "" when the table is written on the sheet that holds the data, else the quoted sheet name and "!" (for example "'Q1 Sales'!"). */
  prefix: string
  /** First and last data row (0-based, below the header row). */
  firstRow: number
  lastRow: number
  /** 0-based columns of the data. */
  rowCol: number
  colCol?: number
  /** Absent: the table counts rows. */
  valueCol?: number
  /** Only the rows that meet all of these are summarised. */
  filters?: SummaryFilter[]
}

export type FilterOp = 'eq' | 'ne' | 'gt' | 'ge' | 'lt' | 'le'

export interface SummaryFilter {
  /** 0-based column of the data. */
  col: number
  op: FilterOp
  /** Text or a number to compare with; a date is [year, month, day] (and is written as DATE()). */
  value: string | number | [number, number, number]
}

export interface SummaryNames {
  rowField: string
  colField?: string
  valueField?: string
}

export interface SummaryRequest {
  fn: SummaryFn
  source: SummarySource
  names: SummaryNames
  /** How many different values the row field (and the column field) have now. */
  rowCount: number
  colCount: number
  /** Top-left cell of the table (0-based). */
  at: { row: number; col: number }
  /** Escape labels that look like conditions (see needsSafeCriteria). */
  safe: boolean
  /** Rows (and, with a column field, columns) kept ready for values that appear later; the totals move with them. */
  spare?: { rows: number; cols: number }
  /** What the table is limited to, in words ("Year is 2024"), for its title. */
  condition?: string
  formats?: { rowLabel?: string; colLabel?: string; value?: string }
}

export type SummaryRole = 'header' | 'rowLabel' | 'colLabel' | 'value' | 'total'

export interface SummaryCell {
  row: number
  col: number
  role: SummaryRole
  /** A formula (with "="), or ... */
  f?: string
  /** ... plain text. */
  v?: string
  /** Number format. */
  fmt?: string
}

export interface SummaryLayout {
  cells: SummaryCell[]
  /** Size of the whole table. */
  rows: number
  cols: number
  /** What the title cell says, for example "Sum of Units". */
  title: string
  /** Where the totals can move to (a growing table): [firstRow, firstCol, lastRow, lastCol] and the formula that finds them. */
  highlight: { range: [number, number, number, number]; formula: string }[]
}

const col = (i: number): string => columnLabel(i)
const range = (c: number, r0: number, r1: number, prefix: string): string => `${prefix}$${col(c)}$${r0 + 1}:$${col(c)}$${r1 + 1}`

/** The criterion for a label cell: the cell itself, or its escaped text when the labels look like conditions. */
function criterion(ref: string, safe: boolean): string {
  return safe ? `"="&SUBSTITUTE(SUBSTITUTE(${ref},"*","~*"),"?","~?")` : ref
}

const ANY = '"<>"'

/** "Sum of Units", "Count of Region". */
export function summaryTitle(fn: SummaryFn, names: SummaryNames): string {
  return `${SUMMARY_FN_NAMES[fn]} of ${names.valueField || names.rowField}`
}

const OPERATORS: Record<FilterOp, string> = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' }
const quoted = (s: string): string => `"${s.replace(/"/g, '""')}"`

/** The SUMIFS criterion of a filter. */
function filterCriterion(f: SummaryFilter): string {
  const op = OPERATORS[f.op]
  if (Array.isArray(f.value)) return f.op === 'eq' ? `DATE(${f.value.join(',')})` : `"${op}"&DATE(${f.value.join(',')})`
  if (typeof f.value === 'number') return f.op === 'eq' ? String(f.value) : `"${op}${f.value}"`
  // text: a value that reads as a condition or holds a wildcard is written so that it only means itself
  const literal = f.value.replace(/[*?]/g, '~$&')
  if (f.op === 'eq') return /^[<>=]|[*?]/.test(f.value) ? quoted(`=${literal}`) : quoted(f.value)
  return quoted(`${op}${literal}`)
}

/** The same filter as an array of TRUE/FALSE, for the FILTER that lists the labels. */
function filterMask(rng: string, f: SummaryFilter): string {
  const value = Array.isArray(f.value) ? `DATE(${f.value.join(',')})` : typeof f.value === 'number' ? String(f.value) : quoted(f.value)
  const compare = `(${rng}${OPERATORS[f.op]}${value})`
  // SUMIFS compares numbers only with numbers; a plain comparison would call every text "greater"
  return f.op === 'eq' || f.op === 'ne' ? compare : `ISNUMBER(${rng})*${compare}`
}

/**
 * Builds the cells of the table.
 *
 * A result cell does NOT point at the label cell next to it: it works out the same label itself ("the k-th value of the
 * field"). Cells that depend on other formula cells of the same table are sometimes calculated before the cell they
 * depend on when the labels change (the real engine showed a stale 0 for a renamed category), while a cell that depends
 * only on the data is always right. Each result cell also tests its own label for "" (an error as a condition would
 * quietly give 0 in the engine, but an error in Excel).
 */
export function buildSummary(req: SummaryRequest): SummaryLayout {
  const { fn, source: s, names, at } = req
  const two = req.colCount > 0 && s.colCol !== undefined
  const rowRng = range(s.rowCol, s.firstRow, s.lastRow, s.prefix)
  const colRng = two ? range(s.colCol as number, s.firstRow, s.lastRow, s.prefix) : ''
  const valRng = s.valueCol !== undefined ? range(s.valueCol, s.firstRow, s.lastRow, s.prefix) : ''
  const cells: SummaryCell[] = []
  const fmt = req.formats ?? {}
  const filters = (s.filters ?? []).map((f) => ({ ...f, rng: range(f.col, s.firstRow, s.lastRow, s.prefix) }))
  const where = filters.flatMap((f) => [f.rng, filterCriterion(f)])
  const masked = (rng: string): string => `UNIQUE(FILTER(${rng},${filters.length ? `(${rng}<>"")${filters.map((f) => `*${filterMask(f.rng, f)}`).join('')}` : `${rng}<>""`}))`
  /** The k-th different value of a field, in sorted order; `otherwise` when there are fewer (the engine gives #REF! there). */
  const pick = (rng: string, position: string, otherwise = '""'): string => `IFERROR(INDEX(SORT(${masked(rng)}),${position}),${otherwise})`
  /** True in the position just after the last value: where the total goes in a growing table. */
  const after = (rng: string, position: string): string => `${position}=IFERROR(ROWS(${masked(rng)}),0)+1`

  /** The calculation over the rows of the data that the "range,criterion" pairs select. */
  const calc = (criteria: string[]): string => {
    const args = [...criteria, ...where].join(',')
    const guarded = (call: string): string => `IF(COUNTIFS(${args}${valRng ? `,${valRng},"<>"` : ''})=0,"",${call})`
    switch (fn) {
      case 'sum': return `SUMIFS(${valRng},${args})`
      case 'count': return valRng ? `COUNTIFS(${args},${valRng},"<>")` : `COUNTIFS(${args})`
      case 'average': return `IFERROR(AVERAGEIFS(${valRng},${args}),"")` // an average of nothing is empty, not #DIV/0!
      case 'min': return guarded(`MINIFS(${valRng},${args})`)
      case 'max': return guarded(`MAXIFS(${valRng},${args})`)
    }
  }
  /** `criteria` are the "range,criterion" pairs of one result cell; `labels` must all be non-empty. */
  const aggregate = (criteria: string[], labels: string[]): string => {
    if (labels.length === 0) return `=${calc(criteria)}`
    const empty = labels.length === 1 ? `${labels[0]}=""` : `OR(${labels.map((l) => `${l}=""`).join(',')})`
    return `=IF(${empty},"",${calc(criteria)})`
  }

  const title = req.condition ? `${summaryTitle(fn, names)} (${req.condition})` : summaryTitle(fn, names)
  const spare = req.spare && req.spare.rows > 0 ? req.spare : undefined
  const put = (row: number, c: number, role: SummaryRole, content: { f?: string; v?: string }, format?: string): void => {
    cells.push({ row: at.row + row, col: at.col + c, role, ...content, ...(format ? { fmt: format } : {}) })
  }

  if (!two) {
    // ---- one field down the side
    put(0, 0, 'header', { v: names.rowField })
    put(0, 1, 'header', { v: title })
    const first = at.row + 1
    const body = req.rowCount + (spare ? spare.rows + 1 : 0)
    for (let i = 0; i < body; i++) {
      const r = at.row + 1 + i
      const position = `ROWS($${col(at.col)}$${first + 1}:${col(at.col)}${r + 1})`
      const label = pick(rowRng, position)
      if (!spare) {
        put(1 + i, 0, 'rowLabel', { f: `=${label}` }, fmt.rowLabel)
        put(1 + i, 1, 'value', { f: aggregate([rowRng, criterion(label, req.safe)], [label]) }, fmt.value)
        continue
      }
      // a growing table: the row after the last value is the total
      const isTotal = after(rowRng, position)
      put(1 + i, 0, 'rowLabel', { f: `=${pick(rowRng, position, `IF(${isTotal},"Total","")`)}` }, fmt.rowLabel)
      put(1 + i, 1, 'value', { f: `=IF(${label}<>"",${calc([rowRng, criterion(label, req.safe)])},IF(${isTotal},${calc([rowRng, ANY])},""))` }, fmt.value)
    }
    if (spare) {
      const highlight = [{ range: [first, at.col, at.row + body, at.col + 1] as [number, number, number, number], formula: `=$${col(at.col)}${first + 1}="Total"` }]
      return { cells, rows: body + 1, cols: 2, title, highlight }
    }
    put(req.rowCount + 1, 0, 'total', { v: 'Total' })
    put(req.rowCount + 1, 1, 'total', { f: aggregate([rowRng, ANY], []) }, fmt.value)
    return { cells, rows: req.rowCount + 2, cols: 2, title, highlight: [] }
  }

  // ---- row field down the side, column field across the top
  put(0, 0, 'header', { v: title })
  put(0, 1, 'header', { v: names.colField ?? '' })
  put(1, 0, 'header', { v: names.rowField })
  const headRow = at.row + 1
  const across = (j: number): string => `COLUMNS($${col(at.col + 1)}$${headRow + 1}:${col(at.col + 1 + j)}$${headRow + 1})`
  const colLabel = (j: number): string => pick(colRng, across(j))
  const firstLabelRow = at.row + 2
  const down = (i: number): string => `ROWS($${col(at.col)}$${firstLabelRow + 1}:${col(at.col)}${at.row + 3 + i})`
  if (spare) {
    // both ways can grow: the row and the column after the last values are the totals
    const rows = req.rowCount + spare.rows + 1
    const cols = req.colCount + spare.cols + 1
    for (let j = 0; j < cols; j++) put(1, 1 + j, 'colLabel', { f: `=${pick(colRng, across(j), `IF(${after(colRng, across(j))},"Total","")`)}` }, fmt.colLabel)
    for (let i = 0; i < rows; i++) {
      const label = pick(rowRng, down(i))
      const lastRow = after(rowRng, down(i))
      put(2 + i, 0, 'rowLabel', { f: `=${pick(rowRng, down(i), `IF(${lastRow},"Total","")`)}` }, fmt.rowLabel)
      for (let j = 0; j < cols; j++) {
        const top = colLabel(j)
        const lastCol = after(colRng, across(j))
        const here = (rowSide: string[]): string => `IF(${top}<>"",${calc([...rowSide, colRng, criterion(top, req.safe)])},IF(${lastCol},${calc([...rowSide, colRng, ANY])},""))`
        put(2 + i, 1 + j, 'value', { f: `=IF(${label}<>"",${here([rowRng, criterion(label, req.safe)])},IF(${lastRow},${here([rowRng, ANY])},""))` }, fmt.value)
      }
    }
    const bottom = at.row + 1 + rows
    const highlight = [
      { range: [firstLabelRow, at.col, bottom, at.col + cols] as [number, number, number, number], formula: `=$${col(at.col)}${firstLabelRow + 1}="Total"` },
      { range: [headRow, at.col + 1, bottom, at.col + cols] as [number, number, number, number], formula: `=${col(at.col + 1)}$${headRow + 1}="Total"` },
    ]
    return { cells, rows: rows + 2, cols: cols + 1, title, highlight }
  }
  for (let j = 0; j < req.colCount; j++) put(1, 1 + j, 'colLabel', { f: `=${colLabel(j)}` }, fmt.colLabel)
  put(1, 1 + req.colCount, 'header', { v: 'Total' })
  for (let i = 0; i < req.rowCount; i++) {
    const r = at.row + 2 + i
    const label = pick(rowRng, `ROWS($${col(at.col)}$${firstLabelRow + 1}:${col(at.col)}${r + 1})`)
    put(2 + i, 0, 'rowLabel', { f: `=${label}` }, fmt.rowLabel)
    for (let j = 0; j < req.colCount; j++) {
      const top = colLabel(j)
      put(2 + i, 1 + j, 'value', { f: aggregate([rowRng, criterion(label, req.safe), colRng, criterion(top, req.safe)], [label, top]) }, fmt.value)
    }
    put(2 + i, 1 + req.colCount, 'total', { f: aggregate([rowRng, criterion(label, req.safe), colRng, ANY], [label]) }, fmt.value)
  }
  const totalRow = 2 + req.rowCount
  put(totalRow, 0, 'total', { v: 'Total' })
  for (let j = 0; j < req.colCount; j++) {
    const top = colLabel(j)
    put(totalRow, 1 + j, 'total', { f: aggregate([rowRng, ANY, colRng, criterion(top, req.safe)], [top]) }, fmt.value)
  }
  put(totalRow, 1 + req.colCount, 'total', { f: aggregate([rowRng, ANY, colRng, ANY], []) }, fmt.value)
  return { cells, rows: req.rowCount + 3, cols: req.colCount + 2, title, highlight: [] }
}
