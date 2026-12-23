// What a chart is made from, so it can be redrawn when those cells change and saved as a real Excel chart (ADR-0035).
// A chart takes its labels, series names and values from single rows or columns of cells, which is also how Excel
// describes a chart. Pure functions, unit-tested in plain Node (scripts/test-chart.mjs).
import { planChart, type CellBlock, type ChartType, type PlanResult } from './chart.ts'
import { columnLabel } from './workbook.ts'

/** One row or one column of cells. `sheet` is the sheet's name in a file and its id in the running app. */
export interface CellsRef {
  sheet: string
  /** [firstRow, firstColumn, lastRow, lastColumn], 0-based and inclusive; one of the two pairs is equal. */
  range: [number, number, number, number]
}

export interface ChartSpecSeries {
  /** The cell that names the series, or null: then `label` is its name. */
  name: CellsRef | null
  label?: string
  values: CellsRef
}

export interface ChartSpec {
  type: ChartType
  /** null: the title is made from the column names, and follows them. */
  title: string | null
  /** The labels of the points (scatter: the X values); null: the points are numbered. */
  categories: CellsRef | null
  /** The heading above the labels, used in the title ("Units by Region"). */
  categoryName: CellsRef | null
  series: ChartSpecSeries[]
  /** Add up rows that share a label. */
  group: boolean
}

export interface ColumnsSource {
  sheet: string
  /** Sheet rows of the block, title row included. */
  firstRow: number
  lastRow: number
  /** The first row holds titles. */
  header: boolean
  /** Sheet column of the labels (scatter: the X values), or null. */
  labelColumn: number | null
  /** Sheet columns plotted, in order. */
  valueColumns: number[]
}

/** The description of a chart made from columns side by side (what the dialog and the assistant make). */
export function specFromColumns(s: ColumnsSource, o: { type: ChartType; title: string | null; group: boolean }): ChartSpec {
  const start = s.header ? s.firstRow + 1 : s.firstRow
  const cell = (row: number, column: number): CellsRef => ({ sheet: s.sheet, range: [row, column, row, column] })
  const body = (column: number): CellsRef => ({ sheet: s.sheet, range: [start, column, s.lastRow, column] })
  return {
    type: o.type,
    title: o.title,
    group: o.group,
    categories: s.labelColumn === null ? null : body(s.labelColumn),
    categoryName: s.header && s.labelColumn !== null ? cell(s.firstRow, s.labelColumn) : null,
    series: s.valueColumns.map((c) => (s.header ? { name: cell(s.firstRow, c), values: body(c) } : { name: null, label: `Column ${columnLabel(c)}`, values: body(c) })),
  }
}

/** What the cells of a reference hold, along its row or column. */
export interface RefCells {
  values: (string | number | boolean | null)[]
  display: string[]
  /** Number format of the first number (null = General or unknown). */
  format: string | null
}

/** The block of cells a chart plans from, put together from its references. Null when a reference cannot be read. */
export function specBlock(spec: ChartSpec, read: (ref: CellsRef) => RefCells | null): CellBlock | null {
  const columns: { name: string; cells: RefCells }[] = []
  if (spec.categories) {
    const cells = read(spec.categories)
    const name = spec.categoryName ? read(spec.categoryName) : null
    if (!cells) return null
    columns.push({ name: name?.display[0] ?? '', cells })
  }
  for (const s of spec.series) {
    const cells = read(s.values)
    const name = s.name ? read(s.name) : null
    if (!cells) return null
    columns.push({ name: name?.display[0] || s.label || '', cells })
  }
  const rows = Math.max(0, ...columns.map((c) => c.cells.values.length))
  return {
    values: [columns.map((c) => c.name), ...Array.from({ length: rows }, (_, r) => columns.map((c) => c.cells.values[r] ?? null))],
    display: [columns.map((c) => c.name), ...Array.from({ length: rows }, (_, r) => columns.map((c) => c.cells.display[r] ?? ''))],
    formats: columns.map((c) => c.cells.format),
  }
}

/** What the chart shows now. */
export function planSpec(spec: ChartSpec, read: (ref: CellsRef) => RefCells | null): PlanResult {
  const block = specBlock(spec, read)
  if (!block) return { ok: false, error: 'The cells this chart was made from are no longer there.' }
  return planChart(block, { type: spec.type, header: true, labelColumn: spec.categories !== null, group: spec.group, ...(spec.title !== null ? { title: spec.title } : {}) })
}

/** Rows or columns inserted at, or removed from, `start` on one sheet. */
export interface SheetChange {
  sheet: string
  axis: 'row' | 'column'
  kind: 'insert' | 'remove'
  start: number
  count: number
}

/** The reference after the change: moved, longer, shorter, or null when all of its cells are gone. */
export function adjustRef(ref: CellsRef, c: SheetChange): CellsRef | null {
  if (ref.sheet !== c.sheet) return ref
  const [a, b] = c.axis === 'row' ? [0, 2] : [1, 3]
  let first = ref.range[a]
  let last = ref.range[b]
  if (c.kind === 'insert') {
    // inserted above: moves; inserted inside: grows; inserted below: unchanged (as in Excel)
    if (c.start <= first) { first += c.count; last += c.count }
    else if (c.start <= last) last += c.count
    else return ref
  } else {
    const before = Math.max(0, Math.min(c.count, first - c.start))
    const inside = Math.max(0, Math.min(last, c.start + c.count - 1) - Math.max(first, c.start) + 1)
    if (!before && !inside) return ref
    const length = last - first + 1 - inside
    if (length <= 0) return null
    first -= before
    last = first + length - 1
  }
  const range = [...ref.range] as CellsRef['range']
  range[a] = first
  range[b] = last
  return { sheet: ref.sheet, range }
}

/** The chart after rows or columns were inserted or removed; null when nothing is left to plot. Same object = unchanged. */
export function adjustSpec(spec: ChartSpec, c: SheetChange): ChartSpec | null {
  let changed = false
  const adjust = (r: CellsRef | null): CellsRef | null => {
    if (!r) return null
    const next = adjustRef(r, c)
    if (next !== r) changed = true
    return next
  }
  const series: ChartSpecSeries[] = []
  for (const s of spec.series) {
    const values = adjust(s.values)
    if (!values) continue
    const name = adjust(s.name)
    series.push({ ...s, name, values })
  }
  const categories = adjust(spec.categories)
  const categoryName = adjust(spec.categoryName)
  if (!changed) return spec
  return series.length ? { ...spec, series, categories, categoryName } : null
}

/** Every reference renamed (sheet names <-> ids, or a copied sheet). A reference whose sheet is not known makes it null. */
export function mapSheets(spec: ChartSpec, to: (sheet: string) => string | undefined): ChartSpec | null {
  let lost = false
  const map = (r: CellsRef): CellsRef => {
    const sheet = to(r.sheet)
    if (sheet === undefined) lost = true
    return { sheet: sheet ?? r.sheet, range: r.range }
  }
  const out: ChartSpec = {
    ...spec,
    categories: spec.categories && map(spec.categories),
    categoryName: spec.categoryName && map(spec.categoryName),
    series: spec.series.map((s) => ({ ...s, name: s.name && map(s.name), values: map(s.values) })),
  }
  return lost ? null : out
}

const isRef = (r: unknown): r is CellsRef => {
  const range = (r as CellsRef | null)?.range
  return typeof (r as CellsRef)?.sheet === 'string' && Array.isArray(range) && range.length === 4 && range.every((n) => Number.isInteger(n) && n >= 0 && n < 1_048_576) && range[0] <= range[2] && range[1] <= range[3] && (range[0] === range[2] || range[1] === range[3])
}

/** Checks a description read from a file or a saved drawing before it is trusted. */
export function isChartSpec(x: unknown): x is ChartSpec {
  const s = x as ChartSpec | null
  return !!s && typeof s === 'object' && ['column', 'bar', 'line', 'pie', 'scatter'].includes(s.type) && (s.title === null || typeof s.title === 'string') && typeof s.group === 'boolean' &&
    (s.categories === null || isRef(s.categories)) && (s.categoryName === null || isRef(s.categoryName)) &&
    Array.isArray(s.series) && s.series.length > 0 && s.series.length <= 255 && s.series.every((v) => isRef(v.values) && (v.name === null || isRef(v.name)))
}
