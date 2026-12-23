// Grouped rows and columns (ADR-0042): Data > Group, Alt+Shift+Right/Left as in Excel, collapse and expand, and a marker
// in the row or column header that does the same when clicked. The level and the collapsed mark are kept with the row or
// column itself, so inserting and deleting carries them along.
import { groupsOf, MAX_LEVEL, runs, shownOnExpand, toCollapse, toExpand, type Group } from '../shared/outline.ts'
import { showPopMenu } from './dialog'
import { protectedNote } from './protection'
import type { Sheet, UniverAPI } from './sheet'
import { say } from './toast'
import { asOneUndoStep } from './undoBatch'

type Axis = 'rows' | 'cols'
type Mark = { level?: number; collapsed?: boolean } & Record<string, unknown>

const TINT = ['#dce8fb', '#c5d8f8', '#aec7f4']
const letters = (i: number): string => (i < 26 ? '' : letters(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26))
const label = (axis: Axis, i: number): string => (axis === 'rows' ? String(i + 1) : letters(i))

const lineData = (sheet: Sheet, axis: Axis): Record<number, { custom?: Mark } | undefined> =>
  (axis === 'rows' ? sheet.getSheet().getRowManager().getRowData() : sheet.getSheet().getColumnManager().getColumnData()) as Record<number, { custom?: Mark }>

function read(sheet: Sheet, axis: Axis): { levels: Map<number, number>; collapsed: Set<number> } {
  const levels = new Map<number, number>()
  const collapsed = new Set<number>()
  for (const [key, line] of Object.entries(lineData(sheet, axis))) {
    if (line?.custom?.level) levels.set(Number(key), line.custom.level)
    if (line?.custom?.collapsed) collapsed.add(Number(key))
  }
  return { levels, collapsed }
}

const isShown = (sheet: Sheet, axis: Axis, i: number): boolean => (axis === 'rows' ? sheet.getSheet().getRowRawVisible(i) : sheet.getSheet().getColVisible(i))
const isOpen = (sheet: Sheet, axis: Axis) => (g: Group): boolean => {
  for (let i = g.start; i <= g.end; i++) if (isShown(sheet, axis, i)) return true
  return false
}
const size = (sheet: Sheet, axis: Axis): number => (axis === 'rows' ? sheet.getMaxRows() : sheet.getMaxColumns())

export interface Outline { refresh(): void }

export function mountOutline(api: UniverAPI): Outline {
  const unit = (): string => api.getActiveWorkbook()!.getId()

  /** Writes outline marks, as one undoable change. */
  function mark(sheet: Sheet, axis: Axis, changes: ReadonlyMap<number, Mark>): void {
    if (!changes.size) return
    const data = Object.fromEntries([...changes].map(([i, custom]) => [i, { custom: Object.keys(custom).length ? custom : undefined }]))
    api.syncExecuteCommand(axis === 'rows' ? 'sheet.command.set-row-data' : 'sheet.command.set-col-data',
      { unitId: unit(), subUnitId: sheet.getSheetId(), [axis === 'rows' ? 'rowData' : 'columnData']: data })
  }

  function show(sheet: Sheet, axis: Axis, indices: number[], shown: boolean): void {
    for (const [start, count] of runs(indices.filter((i) => i < size(sheet, axis) && isShown(sheet, axis, i) !== shown))) {
      if (axis === 'rows') shown ? sheet.showRows(start, count) : sheet.hideRows(start, count)
      else shown ? sheet.showColumns(start, count) : sheet.hideColumns(start, count)
    }
  }

  const summaryMark = (sheet: Sheet, axis: Axis, i: number, collapsed: boolean): Mark => {
    const custom: Mark = { ...lineData(sheet, axis)[i]?.custom }
    if (collapsed) custom.collapsed = true
    else delete custom.collapsed
    return custom
  }

  /** Grouped one level deeper (+1) or less (-1). */
  function regroup(sheet: Sheet, axis: Axis, from: number, to: number, delta: 1 | -1): void {
    const data = lineData(sheet, axis)
    const changes = new Map<number, Mark>()
    let touched = 0
    for (let i = from; i <= to; i++) {
      const custom: Mark = { ...data[i]?.custom }
      const level = Math.max(0, Math.min(MAX_LEVEL, (custom.level ?? 0) + delta))
      if (level === (custom.level ?? 0)) continue
      if (level) custom.level = level
      else delete custom.level
      changes.set(i, custom)
      touched++
    }
    if (!touched) { say(delta > 0 ? 'Groups can be at most 7 deep.' : `Those ${axis === 'rows' ? 'rows' : 'columns'} are not grouped.`, 'warn'); return }
    asOneUndoStep(unit(), () => {
      mark(sheet, axis, changes)
      if (delta < 0) show(sheet, axis, [...changes.keys()], true) // nothing stays hidden in a group that is gone
      // collapsed marks without a group before them go
      const { levels, collapsed } = read(sheet, axis)
      const summaries = new Set(groupsOf(levels).map((g) => g.summary))
      mark(sheet, axis, new Map([...collapsed].filter((i) => !summaries.has(i)).map((i) => [i, summaryMark(sheet, axis, i, false)])))
    })
  }

  function collapse(sheet: Sheet, axis: Axis, group: Group): void {
    asOneUndoStep(unit(), () => {
      show(sheet, axis, Array.from({ length: group.end - group.start + 1 }, (_, i) => group.start + i), false)
      mark(sheet, axis, new Map([[group.summary, summaryMark(sheet, axis, group.summary, true)]]))
    })
  }

  function expand(sheet: Sheet, axis: Axis, group: Group): void {
    const { levels, collapsed } = read(sheet, axis)
    collapsed.delete(group.summary)
    asOneUndoStep(unit(), () => {
      mark(sheet, axis, new Map([[group.summary, summaryMark(sheet, axis, group.summary, false)]]))
      show(sheet, axis, shownOnExpand(group, groupsOf(levels), collapsed), true)
    })
  }

  function all(sheet: Sheet, open: boolean): void {
    asOneUndoStep(unit(), () => {
      for (const axis of ['rows', 'cols'] as const) {
        const { levels } = read(sheet, axis)
        const groups = groupsOf(levels)
        if (!groups.length) continue
        show(sheet, axis, [...levels.keys()], open)
        mark(sheet, axis, new Map(groups.map((g) => [g.summary, summaryMark(sheet, axis, g.summary, !open)])))
      }
    })
  }

  /** The rows of the selection, or the columns when whole columns are selected. */
  function selected(sheet: Sheet, wanted?: Axis): { axis: Axis; from: number; to: number } | null {
    const range = sheet.getActiveRange()
    if (!range) return null
    const axis = wanted ?? (range.getHeight() >= sheet.getMaxRows() && range.getWidth() < sheet.getMaxColumns() ? 'cols' : 'rows')
    const from = axis === 'rows' ? range.getRow() : range.getColumn()
    const count = axis === 'rows' ? range.getHeight() : range.getWidth()
    return { axis, from, to: from + count - 1 }
  }

  type Command = 'group-rows' | 'group-cols' | 'group' | 'ungroup' | 'collapse' | 'expand' | 'collapse-all' | 'expand-all'
  function run(command: Command): void {
    const sheet = api.getActiveWorkbook()?.getActiveSheet()
    if (!sheet) return
    const refused = protectedNote(sheet)
    if (refused) { say(refused, 'warn'); return }
    if (command === 'collapse-all' || command === 'expand-all') { all(sheet, command === 'expand-all'); return }
    const at = selected(sheet, command === 'group-rows' ? 'rows' : command === 'group-cols' ? 'cols' : undefined)
    if (!at) return
    if (command === 'group' || command === 'group-rows' || command === 'group-cols') { regroup(sheet, at.axis, at.from, at.to, 1); return }
    if (command === 'ungroup') { regroup(sheet, at.axis, at.from, at.to, -1); return }
    // collapse and expand look at rows first, then columns
    for (const axis of [at.axis, at.axis === 'rows' ? 'cols' : 'rows'] as const) {
      const here = selected(sheet, axis)!
      const groups = groupsOf(read(sheet, axis).levels)
      const group = command === 'collapse' ? toCollapse(groups, here.from, here.to, isOpen(sheet, axis)) : toExpand(groups, here.from, here.to, isOpen(sheet, axis))
      if (!group) continue
      if (command === 'collapse') collapse(sheet, axis, group)
      else expand(sheet, axis, group)
      return
    }
    say(command === 'collapse' ? 'There is no open group here to collapse.' : 'There is no collapsed group here to open.', 'warn')
  }

  // ---- markers in the headers ----------------------------------------------------------------
  const marked = new Set<string>()
  function draw(sheet: Sheet): void {
    let any = false
    for (const axis of ['rows', 'cols'] as const) {
      const { levels } = read(sheet, axis)
      const key = `${sheet.getSheetId()}:${axis}`
      if (!levels.size && !marked.has(key)) continue
      const cfg: Record<number, { text: string; backgroundColor?: string; textAlign?: CanvasTextAlign }> = {}
      for (const [i, level] of levels) cfg[i] = { text: label(axis, i), backgroundColor: TINT[Math.min(level, TINT.length) - 1] }
      for (const g of groupsOf(levels)) {
        if (g.summary >= size(sheet, axis)) continue
        cfg[g.summary] = { ...cfg[g.summary], text: `${isOpen(sheet, axis)(g) ? '\u25BE' : '\u25B8'} ${label(axis, g.summary)}`, textAlign: 'left' }
      }
      if (axis === 'rows') sheet.customizeRowHeader({ rowsCfg: cfg })
      else sheet.customizeColumnHeader({ columnsCfg: cfg })
      if (levels.size) marked.add(key)
      else marked.delete(key)
      any = true
    }
    if (any) sheet.refreshCanvas()
  }
  const refresh = (): void => { for (const sheet of api.getActiveWorkbook()?.getSheets() ?? []) draw(sheet) }
  let pending: ReturnType<typeof setTimeout> | undefined
  api.addEvent(api.Event.CommandExecuted, (e) => {
    const id = (e as { id?: string }).id ?? ''
    if (!/^sheet\.(mutation|operation)\.\S*(row|col|worksheet-activ|insert-sheet|move-range)/.test(id)) return
    clearTimeout(pending)
    pending = setTimeout(refresh, 40)
  })

  /** A click on the triangle of a summary row or column header opens or closes its group. */
  let pressedAt = 0
  window.addEventListener('pointerdown', (e) => { pressedAt = e.clientX }, true)
  const gridLeft = (): number => [...document.querySelectorAll('canvas')].map((c) => c.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0]?.left ?? 0
  function clicked(axis: Axis, index: number, left: number): void {
    const sheet = api.getActiveWorkbook()?.getActiveSheet()
    if (!sheet || pressedAt < left || pressedAt > left + 20) return
    const group = groupsOf(read(sheet, axis).levels).filter((g) => g.summary === index).sort((a, b) => a.level - b.level)[0]
    if (!group) return
    const refused = protectedNote(sheet)
    if (refused) { say(refused, 'warn'); return }
    if (isOpen(sheet, axis)(group)) collapse(sheet, axis, group)
    else expand(sheet, axis, group)
  }
  api.addEvent(api.Event.RowHeaderClick, (p) => clicked('rows', p.row, gridLeft()))
  api.addEvent(api.Event.ColumnHeaderClick, (p) => {
    const sheet = api.getActiveWorkbook()?.getActiveSheet()
    if (sheet) clicked('cols', p.column, gridLeft() + sheet.getRange(0, p.column).getCellRect().left)
  })

  // ---- the menu and Excel's shortcuts ---------------------------------------------------------
  api.createMenu({
    id: 'as.group', title: 'Group \u25BE', tooltip: 'Group rows or columns, and collapse or expand them (Alt+Shift+Right or Left arrow)',
    action: () => {
      const anchor = document.querySelector('[data-u-command="as.group"]')?.getBoundingClientRect() ?? null
      showPopMenu(anchor, ([
        ['Group rows', 'Alt+Shift+Right arrow', 'group-rows'],
        ['Group columns', 'With whole columns selected, too', 'group-cols'],
        ['Ungroup', 'Alt+Shift+Left arrow', 'ungroup'],
        ['Collapse', 'Hide the rows or columns of a group', 'collapse'],
        ['Expand', 'Show them again', 'expand'],
        ['Collapse all', '', 'collapse-all'],
        ['Expand all', '', 'expand-all'],
      ] as [string, string, Command][]).map(([text, hint, command]) => ({ label: text, ...(hint ? { hint } : {}), onClick: () => run(command) })))
      return true
    },
  }).appendTo(['ribbon.data', 'ribbon.data.analysis'])
  window.addEventListener('keydown', (e) => {
    if (!e.altKey || !e.shiftKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
    if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select, .dlg') || api.getActiveWorkbook()?.isCellEditing()) return
    e.preventDefault()
    e.stopPropagation()
    run(e.key === 'ArrowRight' ? 'group' : 'ungroup')
  }, true)

  return { refresh }
}
