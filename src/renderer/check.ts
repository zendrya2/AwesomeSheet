// Data > Check my data (ADR-0051): reads the sheet, lists what shared/check.ts found, and writes the ticked fixes as
// one Undo step.
import { checkTable, planFix, type CheckCell, type CheckTable, type Finding, type Fix } from '../shared/check.ts'
import { inferTyped, type Typed } from '../shared/infer.ts'
import { checkbox, h, openDialog, type CheckboxHandle } from './dialog'
import { done, fail, opened, type Outcome } from './outcome'
import { protectedNote } from './protection'
import { activeSheet, titleRowsOf, type Sheet, type UniverAPI } from './sheet'
import { say } from './toast'
import { asOneUndoStep } from './undoBatch'

type UCell = { v?: string | number | boolean | null; t?: number; f?: string | null; si?: string | null; p?: unknown }
const CELL_STRING = 1
const CELL_NUMBER = 2
const FORCED_TEXT = 4

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const empty = (v: unknown): boolean => v === null || v === undefined || v === ''

interface Read { table: CheckTable; r0: number; c0: number }

/** The used part of the sheet, from its headings (below any title) down; null when there is no data under them. */
function readTable(sheet: Sheet): Read | null {
  const range = sheet.getDataRange()
  const values = range.getValues()
  const top = titleRowsOf(sheet, values, range.getRow(), range.getColumn())
  const r0 = range.getRow() + top
  const c0 = range.getColumn()
  const height = range.getHeight() - top
  const width = range.getWidth()
  if (height < 1) return null
  const block = sheet.getRange(r0, c0, height, width)
  const cells = block.getCellDatas() as unknown as (UCell | null)[][]
  const formats = (block.getNumberFormats?.() ?? []) as string[][]

  // headings are words, or the years over a column of figures; a sheet without them is data from the first row
  const isYear = (v: unknown): boolean => /^(?:19|20)\d\d$/.test(String(v))
  const first = cells[0].filter((c) => !empty(c?.v))
  const headed = first.some((c) => typeof c!.v === 'string' && typeof inferTyped(c!.v.trim()).v === 'string')
    && first.every((c) => isYear(c!.v) || (typeof c!.v === 'string' && typeof inferTyped(c!.v.trim()).v === 'string'))
  const skip = headed ? 1 : 0
  if (height - skip < 1) return null

  const rows = cells.slice(skip).map((row, i) => Array.from({ length: width }, (_, j): CheckCell => {
    const c = row[j]
    const fmt = formats[i + skip]?.[j]
    const locked = !!(c?.f || c?.si || c?.p) || c?.t === FORCED_TEXT || (fmt === '@' && typeof c?.v === 'string')
    return { v: c?.v ?? null, ...(typeof c?.v === 'number' && fmt && fmt !== 'General' ? { fmt } : {}), ...(locked ? { locked } : {}) }
  }))
  const headers = Array.from({ length: width }, (_, j) => (headed ? String(cells[0][j]?.v ?? '') : ''))
  return { table: { headers, rows, firstColumn: c0, firstRow: r0 + skip + 1 }, r0: r0 + skip, c0 }
}

const toCell = (t: Typed): object => ({
  v: t.v, t: typeof t.v === 'number' ? CELL_NUMBER : CELL_STRING, f: null, si: null, p: null,
  ...(t.fmt ? { s: { n: { pattern: t.fmt } } } : {}),
})

function writeFix(sheet: Sheet, { table, r0, c0 }: Read, fix: Fix): void {
  asOneUndoStep(sheet.getWorkbook().getUnitId(), () => {
    if (fix.edits.length) {
      const sparse: Record<number, Record<number, object>> = {}
      for (const e of fix.edits) (sparse[r0 + e.row] ??= {})[c0 + e.col] = toCell(e.cell)
      sheet.getRange(r0, c0, table.rows.length, table.headers.length).setValues(sparse as never)
    }
    // rows go last, bottom up and in runs, so the row numbers above stay right
    for (let end = fix.remove.length - 1; end >= 0;) {
      let start = end
      while (start > 0 && fix.remove[start - 1] === fix.remove[start] - 1) start--
      sheet.deleteRows(r0 + fix.remove[start], end - start + 1)
      end = start - 1
    }
  })
}

export function openCheckDialog(api: UniverAPI): Outcome {
  const sheet = activeSheet(api)
  if (!sheet) return fail('Open a sheet first.')
  const read = readTable(sheet)
  if (!read) return fail('There is nothing to check yet: the sheet needs at least one row of data.')
  const findings = checkTable(read.table)
  const counted = `${plural(read.table.rows.length, 'row')} and ${plural(read.table.headers.length, 'column')}`
  if (!findings.length) return done(`Checked ${counted}: nothing to fix.`, 0)

  const fixable = findings.filter((f) => f.fix)
  const noticed = findings.filter((f) => !f.fix)
  const boxes = new Map<string, CheckboxHandle>()
  const picks = new Map<string, HTMLSelectElement>()
  const ticked = (): Set<string> => new Set(fixable.filter((f) => boxes.get(f.id)!.input.checked).map((f) => f.id))
  const refresh = (): void => {
    const n = ticked().size
    if (!fixable.length) return
    dialog.setPrimaryLabel(n ? `Fix ticked (${n})` : 'Fix ticked')
    dialog.primary.disabled = n === 0
  }

  const item = (f: Finding): HTMLElement => {
    const box = checkbox(`fix-${f.id}`, f.label, f.on, () => refresh())
    boxes.set(f.id, box)
    const extra: HTMLElement[] = []
    if (f.choice && f.choice.options.length > 1) {
      const select = h('select', { class: 'dlg-select', 'data-name': `pick-${f.id}`, 'aria-label': f.label }, ...f.choice.options.map((o) => h('option', { value: o.value }, o.label)))
      select.value = f.choice.value
      picks.set(f.id, select)
      extra.push(select)
    }
    if (f.detail) extra.push(h('div', { class: 'chk-note' }, f.detail))
    return h('div', { class: 'chk-item' }, box.root, ...(extra.length ? [h('div', { class: 'chk-extra' }, ...extra)] : []))
  }

  const body = h('div', {},
    h('div', { class: 'dlg-info' }, `${counted} checked. Nothing changes until you press the button.`),
    fixable.length ? h('div', { class: 'chk-list' }, ...fixable.map(item)) : null,
    noticed.length ? h('div', { class: 'chk-list', 'data-name': 'noticed' }, h('div', { class: 'dlg-label' }, 'Also noticed'), ...noticed.map((f) => h('div', { class: 'chk-note' }, f.label))) : null)

  const dialog = openDialog({
    title: 'Check my data',
    body,
    primaryLabel: fixable.length ? 'Fix ticked' : 'Close',
    wide: true,
    onPrimary: () => {
      if (!fixable.length) return true
      const refused = protectedNote(sheet)
      if (refused) { say(refused, 'warn'); return false }
      const now = readTable(sheet)
      if (!now || JSON.stringify(now.table) !== JSON.stringify(read.table)) { say('The sheet changed while this was open. Check it again.', 'warn'); return true }
      const fix = planFix(read.table, findings, ticked(), Object.fromEntries([...picks].map(([id, s]) => [id, s.value])))
      if (!fix.edits.length && !fix.remove.length) { say('Those ticks change nothing.', 'warn'); return false }
      writeFix(sheet, read, fix)
      const parts = [
        ...(fix.edits.length ? [`changed ${plural(fix.edits.length, 'cell')}`] : []),
        ...(fix.remove.length ? [`deleted ${plural(fix.remove.length, 'row')}`] : []),
      ]
      say(`Fixed: ${parts.join(' and ')}. Press Ctrl+Z to undo.`)
      return true
    },
  })
  refresh()
  return opened(fixable.length
    ? `I checked ${counted} and found ${plural(fixable.length, 'thing')} to fix. Tick what you want, then press Fix ticked.`
    : `I checked ${counted}: nothing to fix, but I noticed something.`)
}
