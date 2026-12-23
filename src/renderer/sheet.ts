// Thin helpers around the Univer facade API used by the assistant: read a compact context from the
// sheet, apply a formula to a cell (with a snapshot to restore), and detect formula errors.
import type { createUniver } from '@univerjs/presets'
import type { CellScalar, SheetContext, SheetData, SheetSummary } from '../shared/api'

export type UniverAPI = ReturnType<typeof createUniver>['univerAPI']
export type Sheet = NonNullable<ReturnType<NonNullable<ReturnType<UniverAPI['getActiveWorkbook']>>['getActiveSheet']>>

const MAX_COLUMNS = 20
const SAMPLE_ROWS = 5
/** Other sheets are described briefly (ADR-0014): fewer columns and rows, and a cap on how many. */
const OTHER_MAX_COLUMNS = 12
const OTHER_SAMPLE_ROWS = 2
const MAX_OTHER_SHEETS = 8

const stripDollar = (s: string): string => s.replace(/\$/g, '')

function parseA1(a1: string): { col: number; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(stripDollar(a1))
  if (!m) return { col: 0, row: 1 }
  const col = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
  return { col, row: Number(m[2]) }
}

const isBlank = (v: unknown): boolean => v === null || v === undefined || v === ''

/**
 * Is this command a change the user made to the sheet? Univer runs a "sheet.mutation.*" for every change to a cell, and
 * also for the values its formula engine writes back after a recalculation, which can arrive a moment after a save or
 * an assistant operation (it marks them options.fromFormula). Those are not edits, and neither is the empty room added
 * as the user nears the end of a sheet (options.fromGrow, grow.ts).
 */
export function isCellEdit(e: unknown): boolean {
  const c = e as { type?: number; id?: unknown; options?: { fromFormula?: boolean; fromGrow?: boolean; fromChart?: boolean } } | null
  // the protection rules are worked out from the sheet's setting and its unlocked cells (ADR-0040): not an edit themselves
  return c?.type === 2 /* CommandType.MUTATION */ && typeof c.id === 'string' && c.id.startsWith('sheet.mutation.') && !/protection|permission/.test(c.id) && !c.options?.fromFormula && !c.options?.fromGrow && !c.options?.fromChart
}

export function activeSheet(api: UniverAPI): Sheet | null {
  return api.getActiveWorkbook()?.getActiveSheet() ?? null
}

/** Whether the sheet holds anything, without reading it all (the panel asks twice a second). */
export function hasContent(sheet: Sheet): boolean {
  let found = false
  sheet.getSheet().getCellMatrix().forValue((_r, _c, cell) => {
    found = !!cell && (!isBlank(cell.v) || !!cell.f || !!cell.p)
    return !found
  })
  return found
}

/** Compact description of a sheet's used range, or null when the sheet is empty. */
import { titleRows } from '../shared/table.ts'
import { displayForKind, formatKind, type ColumnKind } from '../shared/formats.ts'

/** How many rows of a block are a title above its headings (shared/table.ts). */
export function titleRowsOf(sheet: Sheet, values: unknown[][], row: number, column: number): number {
  return titleRows(values, (r, c) => {
    const merged = sheet.getSheet().getMergedCell(row + r, column + c)
    return !!merged && merged.endColumn > merged.startColumn
  })
}

function readSheetData(sheet: Sheet, maxColumns: number, sampleRows: number): SheetData | null {
  const range = sheet.getDataRange()
  let values = range.getValues()
  if (!values.length || values.every((r) => r.every(isBlank))) return null
  const notation = stripDollar(range.getA1Notation())
  let [startCell, endCell] = notation.includes(':') ? notation.split(':') : [notation, notation]
  const start = parseA1(startCell)
  // the headings may sit under a title
  const top = titleRowsOf(sheet, values, start.row - 1, start.col)
  if (top) {
    values = values.slice(top)
    start.row += top
    startCell = `${startCell.replace(/\d+$/, '')}${start.row}`
  }
  const scalar = (v: unknown): CellScalar => (isBlank(v) ? null : (v as CellScalar))
  const width = Math.min(values[0].length, maxColumns)
  // what each column holds, judged by the number format of its first data cell (P2)
  let kinds: (ColumnKind | null)[] = []
  try {
    const row = (range.getNumberFormats?.() ?? [])[top + 1] ?? []
    kinds = Array.from({ length: width }, (_, i) => formatKind(row[i]))
  } catch { kinds = [] }
  const anyKind = kinds.some(Boolean)
  return {
    headers: values[0].slice(0, width).map((v) => (isBlank(v) ? '' : String(v))),
    firstColumn: start.col,
    headerRow: start.row,
    dataRows: values.length - 1,
    extent: `${startCell}:${endCell}`,
    sampleRows: values.slice(1, 1 + sampleRows).map((r) => r.slice(0, width).map((v, i) => displayForKind(scalar(v), kinds[i]))),
    ...(anyKind ? { columnKinds: kinds } : {}),
  }
}

/** The active sheet in detail plus the other non-empty sheets in brief; null when the active sheet is empty. */
export function readContext(sheet: Sheet, api?: UniverAPI): SheetContext | null {
  const main = readSheetData(sheet, MAX_COLUMNS, SAMPLE_ROWS)
  if (!main) return null
  const wb = api?.getActiveWorkbook()
  const activeId = sheet.getSheetId()
  const others: SheetSummary[] = []
  for (const other of wb?.getSheets() ?? []) {
    if (other.getSheetId() === activeId || others.length >= MAX_OTHER_SHEETS) continue
    const data = readSheetData(other, OTHER_MAX_COLUMNS, OTHER_SAMPLE_ROWS)
    if (data) others.push({ name: other.getSheetName(), ...data })
  }
  return { ...main, sheetName: sheet.getSheetName(), ...(others.length ? { others } : {}) }
}

export function activeCellAddress(sheet: Sheet): string {
  const cell = sheet.getActiveCell()
  return cell ? stripDollar(cell.getA1Notation()).split(':')[0] : 'A1'
}

export interface CellSnapshot {
  formula: string
  value: unknown
  numberFormat: string
}

export function snapshotCell(sheet: Sheet, address: string): CellSnapshot {
  const r = sheet.getRange(address)
  return { formula: r.getFormula(), value: r.getValue(), numberFormat: r.getNumberFormat() }
}

export function restoreCell(sheet: Sheet, address: string, snap: CellSnapshot): void {
  const r = sheet.getRange(address)
  if (snap.formula) r.setFormula(snap.formula)
  else if (!isBlank(snap.value)) r.setValue(snap.value as string | number | boolean)
  else r.clearContent()
  r.setNumberFormat(snap.numberFormat || 'General')
}

export interface Applied {
  /** What the cell shows after calculation. */
  display: string
  /** Set when the engine produced an error value such as #NAME? or #VALUE!. */
  error?: string
}

/** Writes the formula into the cell, waits for the engine, and reports what the cell shows. */
export async function applyFormula(api: UniverAPI, sheet: Sheet, address: string, formula: string): Promise<Applied> {
  const range = sheet.getRange(address)
  range.setFormula(formula)
  await api.getFormula().onCalculationResultApplied(3000).catch(() => undefined)
  await new Promise((r) => setTimeout(r, 30))
  // Univer's General format shows e.g. 515.8333 as 5.158E+02 in a narrow column; give such results a readable format.
  const raw = range.getValue()
  const fmt = range.getNumberFormat()
  if (typeof raw === 'number' && !Number.isInteger(raw) && (!fmt || fmt === 'General')) {
    range.setNumberFormat(Math.abs(raw) >= 1 ? '#,##0.00' : '0.0000')
  }
  const display = String(range.getDisplayValue() ?? '')
  return /^#[A-Z0-9/?!]+/.test(display) ? { display, error: display } : { display }
}
