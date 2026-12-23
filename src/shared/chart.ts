// Charts (ADR-0024): deciding WHAT to plot from a block of cells. Pure functions with no DOM and no Chart.js, so the
// rules are unit-tested in plain Node (scripts/test-chart.mjs). The renderer reads the cells (readBlock in
// renderer/charts.ts), asks planChart what the chart shows, and draws it (renderer/chartRender.ts).
// The AI never gets to choose numbers: a chart only shows what is in the cells (ADR-0005).
import { formatKind } from './formats.ts'
import { quoteSheet } from './prompt.ts'
import { columnLabel, parseAddress } from './workbook.ts'

export type ChartType = 'column' | 'bar' | 'line' | 'pie' | 'scatter'
export const CHART_TYPES: readonly ChartType[] = ['column', 'bar', 'line', 'pie', 'scatter']
export const CHART_TYPE_NAMES: Record<ChartType, string> = { column: 'Column', bar: 'Bar', line: 'Line', pie: 'Pie', scatter: 'Scatter' }

/** Limits that keep a chart readable (and fast on a weak PC). */
export const CHART_LIMITS = { maxSeries: 8, maxScatterSeries: 3, maxPieSlices: 8, maxPoints: 2000 } as const

/** Series colours in their fixed order (validated for colour-blind readers, light surface): on screen and in xlsx files. */
export const SERIES_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'] as const

type Scalar = string | number | boolean | null

/** Cells as the renderer reads them: raw values, the text each cell shows (dates as dates), and a number format per column. */
export interface CellBlock {
  values: Scalar[][]
  display: string[][]
  /** Number format of each column, taken from its first number (null = General or unknown). */
  formats: (string | null)[]
  /** The sheet column (0-based) each column was read from. Without it the block counts from column A. */
  columns?: number[]
}

export interface ChartSeries {
  name: string
  /** One value per label (null = a gap). For a scatter chart these are the Y values. */
  values: (number | null)[]
  /** Scatter only: X value of each point (same length as `values`). */
  xs?: (number | null)[]
}

export type ValueKind = 'number' | 'percent' | 'currency'

export interface ChartData {
  type: ChartType
  title: string
  /** Category labels (column, bar, line, pie). Empty for a scatter chart. */
  labels: string[]
  series: ChartSeries[]
  /** Header of the label column (scatter: of the X column); '' when there is none. */
  categoryName: string
  valueKind: ValueKind
  /** Currency symbol when valueKind is "currency". */
  currency?: string
  /** What was left out or folded, in words. Shown under the preview. */
  notes: string[]
  /** Pie only: the last slice is "Other", made of the slices that were folded together. */
  foldedOther?: boolean
  /** Some rows share a label (the dialog then offers to add them up or to draw one point per row). */
  duplicates?: boolean
}

export interface Layout { header: boolean; labelColumn: boolean }

const isNum = (v: Scalar | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
const isText = (v: Scalar | undefined): v is string => typeof v === 'string' && v.trim() !== ''
const isBlank = (v: Scalar | undefined): boolean => v === null || v === undefined || v === ''
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

const width = (b: CellBlock): number => b.values.reduce((w, r) => Math.max(w, r.length), 0)
const cellAt = (b: CellBlock, r: number, c: number): Scalar => b.values[r]?.[c] ?? null

/** A column that holds dates or times: its numbers are positions on a calendar, not amounts to plot. */
function isDateColumn(b: CellBlock, c: number): boolean {
  const k = formatKind(b.formats[c])
  return k === 'date' || k === 'datetime' || k === 'time'
}

const isYearLike = (vals: number[]): boolean => vals.length >= 2 && vals.every((v, i) => Number.isInteger(v) && v >= 1900 && v <= 2100 && (i === 0 || v > vals[i - 1]))

/**
 * Guesses what the block looks like: a first row of titles (text above numbers) and a first column of labels (text,
 * dates or a run of years). The dialog lets the user override both.
 */
export function detectLayout(b: CellBlock): Layout {
  const rows = b.values.length
  const cols = width(b)
  if (rows === 0 || cols === 0) return { header: false, labelColumn: false }
  const first = b.values[0]
  const firstHasNumber = first.some((v) => isNum(v))
  const firstHasText = first.some((v) => isText(v))
  let belowHasNumber = false
  for (let r = 1; r < rows && !belowHasNumber; r++) belowHasNumber = b.values[r].some((v) => isNum(v))
  // a title row is text, and numbers (or at least more text) follow it
  const header = rows >= 2 && firstHasText && !firstHasNumber && (belowHasNumber || b.values.slice(1).some((r) => r.some((v) => isText(v))))

  const start = header ? 1 : 0
  const col0 = b.values.slice(start).map((r) => r[0] ?? null)
  const texts = col0.filter(isText).length
  const nums = col0.filter(isNum)
  let labelColumn = false
  if (cols >= 2) {
    if (isDateColumn(b, 0) && nums.length > 0) labelColumn = true
    else if (texts > 0 && texts >= nums.length) labelColumn = true
    else if (isYearLike(nums) && nums.length === col0.filter((v) => !isBlank(v)).length) labelColumn = true
  }
  return { header, labelColumn }
}

/** What a request without a chart type gets: a line when the labels are dates (a trend), else columns. */
export function defaultChartType(b: CellBlock): ChartType {
  return isDateColumn(b, 0) || (b.values.length > 2 && isYearLike(b.values.slice(1).map((r) => r[0]).filter(isNum))) ? 'line' : 'column'
}

const formatCurrencySymbol = (format: string | null): string | undefined => {
  const m = /[$€£¥]/.exec((format ?? '').replace(/"[^"]*"/g, ''))
  return m?.[0]
}

/** "Units by Region", "Units and Price by Region", "Units" (when there are no labels). */
export function defaultTitle(seriesNames: string[], categoryName: string, joiner = 'by'): string {
  const names = seriesNames.filter((n) => n !== '')
  if (names.length === 0) return ''
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
  return categoryName ? `${list} ${joiner} ${categoryName}` : list
}

/** `used` says which columns of the block are plotted (label: the column of labels or X values, -1 when there is none). */
export type PlanResult = { ok: true; data: ChartData; used: { label: number; values: number[] } } | { ok: false; error: string }

export interface PlanOptions {
  type: ChartType
  /** First row holds titles. Default: detected. */
  header?: boolean
  /** First column holds labels (scatter: ignored, the first column is always X). Default: detected. */
  labelColumn?: boolean
  /** Chart title. Default: made from the titles of the columns. */
  title?: string
  /** Add up the rows that share a label (default: yes, when labels repeat). */
  group?: boolean
}

const seriesLabel = (name: string, col: number): string => (name.trim() !== '' ? name.trim() : `Column ${columnLabel(col)}`)

/** Turns a block of cells into what a chart of the chosen type shows (and says what had to be left out). */
export function planChart(b: CellBlock, o: PlanOptions): PlanResult {
  const rows = b.values.length
  const cols = width(b)
  if (rows === 0 || cols === 0) return { ok: false, error: 'There is nothing in that range. Select the cells you want to chart.' }
  const detected = detectLayout(b)
  const header = o.header ?? detected.header
  const labelColumn = o.type === 'scatter' ? true : (o.labelColumn ?? detected.labelColumn) && cols >= 2
  const start = header ? 1 : 0
  const dataRows = rows - start
  if (dataRows < 1) return { ok: false, error: 'There are no rows of data below the titles.' }
  const notes: string[] = []

  const colName = (c: number): string => (header ? String(b.values[0][c] ?? '').trim() : '')
  const sheetCol = (c: number): number => b.columns?.[c] ?? c // columns without a title are named by their sheet letter
  const numbersIn = (c: number): number => { let n = 0; for (let r = start; r < rows; r++) if (isNum(cellAt(b, r, c))) n++; return n }

  // ---- which columns are plotted
  const labelCol = labelColumn ? 0 : -1
  const valueCols: number[] = []
  const textOnly: number[] = []
  for (let c = labelCol + 1; c < cols; c++) {
    if (numbersIn(c) > 0) valueCols.push(c)
    else if (b.values.slice(start).some((r) => isText(r[c]))) textOnly.push(c)
  }
  if (textOnly.length > 0) notes.push(`${textOnly.length === 1 ? `Column ${columnLabel(sheetCol(textOnly[0]))} holds` : `Columns ${textOnly.map((c) => columnLabel(sheetCol(c))).join(', ')} hold`} only text, so ${textOnly.length === 1 ? 'it is' : 'they are'} not charted.`)
  if (valueCols.length === 0 && o.type !== 'scatter') {
    return { ok: false, error: labelCol >= 0 || cols > 1 ? 'There are no numbers to chart in that range. Select a column of labels and at least one column of numbers.' : 'There are no numbers to chart in that range.' }
  }

  const valueKind: ValueKind = ((): ValueKind => {
    const k = formatKind(b.formats[valueCols[0]])
    return k === 'percent' ? 'percent' : k === 'currency' ? 'currency' : 'number'
  })()
  const currency = valueKind === 'currency' ? formatCurrencySymbol(b.formats[valueCols[0]]) : undefined
  const categoryName = labelCol >= 0 ? colName(labelCol) : ''
  const finish = (data: Omit<ChartData, 'notes' | 'valueKind' | 'currency' | 'title'>, titleNames: string[], values: number[]): PlanResult => ({
    ok: true,
    used: { label: labelCol, values },
    data: { ...data, title: o.title !== undefined ? o.title : defaultTitle(titleNames, data.categoryName, data.type === 'scatter' ? 'vs' : 'by'), valueKind, ...(currency ? { currency } : {}), notes },
  })

  // ---- scatter: X in the first column, Y in the others
  if (o.type === 'scatter') {
    if (cols < 2) return { ok: false, error: 'A scatter chart needs two columns of numbers: the X values first, then the Y values.' }
    if (numbersIn(0) === 0) return { ok: false, error: 'A scatter chart needs numbers in the first column (the X values).' }
    const ys = valueCols.filter((c) => c !== 0)
    if (ys.length === 0) return { ok: false, error: 'A scatter chart needs at least one more column of numbers next to the X values.' }
    const usedYs = ys.slice(0, CHART_LIMITS.maxScatterSeries)
    if (ys.length > usedYs.length) notes.push(`A scatter chart shows up to ${CHART_LIMITS.maxScatterSeries} series; the other ${plural(ys.length - usedYs.length, 'column')} ${ys.length - usedYs.length === 1 ? 'is' : 'are'} left out.`)
    const xsAll: (number | null)[] = []
    for (let r = start; r < rows; r++) xsAll.push(isNum(cellAt(b, r, 0)) ? (cellAt(b, r, 0) as number) : null)
    const series: ChartSeries[] = usedYs.map((c) => {
      const values: (number | null)[] = []
      const xs: (number | null)[] = []
      for (let r = start; r < rows; r++) {
        const x = xsAll[r - start]
        const y = cellAt(b, r, c)
        if (x !== null && isNum(y)) { xs.push(x); values.push(y) }
      }
      return { name: seriesLabel(colName(c), sheetCol(c)), values, xs }
    })
    const dropped = dataRows - Math.max(...series.map((s) => s.values.length))
    if (dropped > 0) notes.push(`${plural(dropped, 'row')} without a number in both columns ${dropped === 1 ? 'is' : 'are'} left out.`)
    return finish({ type: 'scatter', labels: [], series, categoryName: colName(0) }, [series[0].name], usedYs)
  }

  // ---- labels for the other types
  const rowLabels: string[] = []
  for (let r = start; r < rows; r++) {
    const shown = labelCol >= 0 ? (b.display[r]?.[labelCol] ?? String(cellAt(b, r, labelCol) ?? '')) : String(r - start + 1)
    rowLabels.push(shown.trim() === '' ? `Row ${r + 1}` : shown)
  }
  let usedRows = Array.from({ length: dataRows }, (_, i) => i + start)
  if (usedRows.length > CHART_LIMITS.maxPoints) {
    notes.push(`Only the first ${CHART_LIMITS.maxPoints} rows are charted.`)
    usedRows = usedRows.slice(0, CHART_LIMITS.maxPoints)
  }

  // ---- rows that share a label are added up: "units by region" means one bar per region, not one per row
  type Group = { label: string; rows: number[] }
  const keyOf = (r: number): string => rowLabels[r - start].trim().toLowerCase()
  const duplicates = labelCol >= 0 && new Set(usedRows.map(keyOf)).size < usedRows.length
  const groups: Group[] = []
  if (duplicates && o.group !== false) {
    const seen = new Map<string, Group>()
    for (const r of usedRows) {
      const k = keyOf(r)
      let g = seen.get(k)
      if (!g) { g = { label: rowLabels[r - start], rows: [] }; seen.set(k, g); groups.push(g) }
      g.rows.push(r)
    }
    const unit = o.type === 'pie' ? 'slice' : o.type === 'line' ? 'point' : 'bar'
    notes.push(`Rows with the same ${categoryName || 'label'} are added up: ${plural(usedRows.length, 'row')} became ${plural(groups.length, unit)}.`)
  } else {
    for (const r of usedRows) groups.push({ label: rowLabels[r - start], rows: [r] })
  }
  let skippedText = 0
  const valueOf = (g: Group, c: number): number | null => {
    let total: number | null = null
    for (const r of g.rows) {
      const v = cellAt(b, r, c)
      if (isNum(v)) total = (total ?? 0) + v
      else if (isText(v)) skippedText++
    }
    return total
  }
  const withDuplicates = duplicates ? { duplicates: true } : {}

  // ---- pie: one column, positive numbers only
  if (o.type === 'pie') {
    const c = valueCols[0]
    if (valueCols.length > 1) notes.push(`A pie chart shows one column of numbers, so only “${seriesLabel(colName(c), sheetCol(c))}” is used.`)
    const slices: { label: string; value: number }[] = []
    let skipped = 0
    for (const g of groups) {
      const v = valueOf(g, c)
      if (v !== null && v > 0) slices.push({ label: g.label, value: v })
      else skipped++
    }
    if (slices.length === 0) return { ok: false, error: 'A pie chart needs positive numbers; this column has none.' }
    if (skipped > 0) notes.push(`${plural(skipped, 'value')} that ${skipped === 1 ? 'is' : 'are'} zero, negative or empty ${skipped === 1 ? 'is' : 'are'} left out of the pie.`)
    let shown = slices
    let folded = false
    if (slices.length > CHART_LIMITS.maxPieSlices) {
      folded = true
      // keep the largest slices (in their original order) and fold the rest into "Other"
      const keep = new Set([...slices].sort((x, y) => y.value - x.value).slice(0, CHART_LIMITS.maxPieSlices - 1))
      const rest = slices.filter((s) => !keep.has(s))
      shown = [...slices.filter((s) => keep.has(s)), { label: 'Other', value: rest.reduce((t, s) => t + s.value, 0) }]
      notes.push(`${plural(rest.length, 'smaller slice')} ${rest.length === 1 ? 'is' : 'are'} grouped as “Other” (a pie stays readable with up to ${CHART_LIMITS.maxPieSlices} slices).`)
    }
    return finish({ type: 'pie', labels: shown.map((s) => s.label), series: [{ name: seriesLabel(colName(c), sheetCol(c)), values: shown.map((s) => s.value) }], categoryName, ...withDuplicates, ...(folded ? { foldedOther: true } : {}) }, [seriesLabel(colName(c), sheetCol(c))], [c])
  }

  // ---- column, bar, line
  const usedCols = valueCols.slice(0, CHART_LIMITS.maxSeries)
  if (valueCols.length > usedCols.length) notes.push(`A chart shows up to ${CHART_LIMITS.maxSeries} series, so ${plural(valueCols.length - usedCols.length, 'column')} ${valueCols.length - usedCols.length === 1 ? 'is' : 'are'} left out.`)
  const series: ChartSeries[] = usedCols.map((c) => ({ name: seriesLabel(colName(c), sheetCol(c)), values: groups.map((g) => valueOf(g, c)) }))
  if (skippedText > 0) notes.push(`${plural(skippedText, 'cell')} with text instead of a number ${skippedText === 1 ? 'is' : 'are'} ${duplicates && o.group !== false ? 'ignored' : 'shown as a gap'}.`)
  return finish({ type: o.type, labels: groups.map((g) => g.label), series, categoryName, ...withDuplicates }, series.map((s) => s.name), usedCols)
}

/** Alt text for the picture: a screen reader (or a person who opens the file) gets what the chart shows. */
export function describeChart(d: ChartData, range: string): string {
  const kind = `${CHART_TYPE_NAMES[d.type]} chart`
  const what = d.series.map((s) => s.name).join(', ')
  return `${kind}${d.title ? ` “${d.title}”` : ''} of ${what || 'the data'} from ${range}. It is redrawn when those cells change.`
}

// ------------------------------------------------------------------------------------------------------------
// Range text typed into the dialog: "A1:C6", "$A$1:$C$6", "Sheet2!A1:B5", "'My Data'!A1:B5", "A:C"

export interface RangeRef {
  /** Sheet name when the text names one. */
  sheet?: string
  /** [firstRow, firstCol, lastRow, lastCol], 0-based; lastRow is -1 for a whole column ("A:C": down to the last used row). */
  range: [number, number, number, number]
}

const colIndex = (letters: string): number => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

export function parseRangeRef(text: string): RangeRef | null {
  let s = text.trim()
  if (!s) return null
  let sheet: string | undefined
  const quoted = /^'((?:[^']|'')+)'!(.*)$/.exec(s)
  const plain = /^([A-Za-z_][A-Za-z0-9_.]*)!(.*)$/.exec(s)
  if (quoted) { sheet = quoted[1].replace(/''/g, "'"); s = quoted[2] }
  else if (plain) { sheet = plain[1]; s = plain[2] }
  s = s.replace(/\$/g, '').trim()
  const cols = /^([A-Za-z]{1,3}):([A-Za-z]{1,3})$/.exec(s)
  if (cols) {
    const a = colIndex(cols[1]); const z = colIndex(cols[2])
    if (a > 16383 || z > 16383) return null
    return { ...(sheet !== undefined ? { sheet } : {}), range: [0, Math.min(a, z), -1, Math.max(a, z)] }
  }
  const [from, to = from] = s.split(':')
  const p1 = parseAddress(from.toUpperCase()); const p2 = parseAddress(to.toUpperCase())
  if (!p1 || !p2 || s.split(':').length > 2) return null
  if (p1.row < 0 || p2.row < 0 || p1.row > 1_048_575 || p2.row > 1_048_575 || p1.col > 16383 || p2.col > 16383) return null
  return { ...(sheet !== undefined ? { sheet } : {}), range: [Math.min(p1.row, p2.row), Math.min(p1.col, p2.col), Math.max(p1.row, p2.row), Math.max(p1.col, p2.col)] }
}

/** "A1:C6", or "Sheet2!A1:C6" with quotes when the name needs them. A single cell is written as "A1". */
export function formatRangeRef(range: [number, number, number, number], sheet?: string): string {
  const [r0, c0, r1, c1] = range
  const a = `${columnLabel(c0)}${r0 + 1}`
  const body = r0 === r1 && c0 === c1 ? a : `${a}:${columnLabel(c1)}${r1 + 1}`
  return sheet ? `${quoteSheet(sheet)}!${body}` : body
}

/** Default size and spot of a new chart picture (pixels; the position is a cell and an offset inside it). */
export const CHART_SIZE = { width: 480, height: 300 } as const
