// Editing the "After" cell of a plan links the task again (ADR-0037): its Start formula is rewritten to wait for the tasks
// named there. The change belongs to the same Undo step as the edit. A name that matches no task, or a link that would
// make tasks wait for each other, is said out loud and the old formula is kept.
import { CommandType, type IMutationInfo } from '@univerjs/core'
import { PLAN_LIMITS, WEEKEND, readLinks, startFormula, waitsInCircle, type LinkTask } from '../shared/plan.ts'
import { columnLetter } from '../shared/prompt.ts'
import type { UniverAPI } from './sheet'
import { say } from './toast'
import { addToLastUndoStep } from './undoBatch'

type Sheet = NonNullable<ReturnType<NonNullable<ReturnType<UniverAPI['getActiveWorkbook']>>['getSheetByName']>>
type Cells = Record<number, Record<number, { v?: unknown; p?: unknown } | null>>

interface PlanTable {
  header: number
  id: number
  task: number
  days: number
  after: number
  start: number
  end: number
  startDate: string
  daysOff: string
}

const SEARCH_ROWS = 14
const SEARCH_COLS = 30

/** Finds the plan table by its headings, so rows and columns inserted around it do not matter. */
function planTable(sheet: Sheet): PlanTable | null {
  const rows = Math.min(SEARCH_ROWS, sheet.getMaxRows())
  const cols = Math.min(SEARCH_COLS, sheet.getMaxColumns())
  const top = sheet.getRange(0, 0, rows, cols).getValues().map((row) => row.map((v) => String(v ?? '').trim().toLowerCase()))
  const header = top.findIndex((row) => ['#', 'task', 'days', 'after', 'start', 'end'].every((name) => row.includes(name)))
  if (header < 0) return null
  const col = (name: string): number => top[header].indexOf(name)
  const find = (label: string): [number, number] | null => {
    for (let r = 0; r < header; r++) {
      const c = top[r].indexOf(label)
      if (c >= 0) return [r, c]
    }
    return null
  }
  const start = find('start date')
  const off = find('days off (dates)')
  if (!start || !off) return null
  const abs = (r: number, c: number): string => `$${columnLetter(c)}$${r + 1}`
  return {
    header, id: col('#'), task: col('task'), days: col('days'), after: col('after'), start: col('start'), end: col('end'),
    startDate: abs(start[0], start[1] + 1), daysOff: `${abs(off[0], off[1] + 1)}:${abs(off[0], off[1] + 7)}`,
  }
}

const squeeze = (f: string): string => f.replace(/\s+/g, '').toUpperCase()

/** Writes a formula as part of the Undo step of the edit that asked for it. */
function write(api: UniverAPI, unitId: string, sheet: Sheet, row: number, col: number, formula: string): void {
  const subUnitId = sheet.getSheetId()
  const old = sheet.getRange(row, col).getCellData() as { f?: string; v?: unknown; t?: number; si?: string } | null
  const id = 'sheet.mutation.set-range-values'
  const redo: IMutationInfo = { id, params: { unitId, subUnitId, cellValue: { [row]: { [col]: { f: formula, v: null, si: null, p: null } } } } }
  const undo: IMutationInfo = { id, params: { unitId, subUnitId, cellValue: { [row]: { [col]: { f: old?.f ?? null, v: old?.v ?? null, t: old?.t ?? null, si: old?.si ?? null, p: null } } } } }
  api.syncExecuteCommand(id, redo.params as object)
  addToLastUndoStep(unitId, redo, undo)
}

function relink(api: UniverAPI, sheet: Sheet, table: PlanTable, rows: ReadonlySet<number>): void {
  const wb = api.getActiveWorkbook()
  if (!wb) return
  const first = table.header + 1
  const count = Math.min(PLAN_LIMITS.maxTasks + PLAN_LIMITS.spareRows, sheet.getMaxRows() - first)
  if (count <= 0) return
  const column = (c: number) => sheet.getRange(first, c, count, 1)
  const ids = column(table.id).getValues()
  const names = column(table.task).getValues()
  const afters = column(table.after).getValues()
  const formulas = column(table.start).getFormulas()
  // a task is a numbered row with a start formula
  const tasks: (LinkTask & { row: number; formula: string })[] = []
  for (let i = 0; i < count; i++) {
    const id = Number(ids[i][0])
    const formula = String(formulas[i][0] ?? '')
    if (Number.isInteger(id) && id > 0 && formula) tasks.push({ id, row: first + i, formula, name: String(names[i][0] ?? ''), after: String(afters[i][0] ?? '') })
  }
  const weekend = tasks.map((t) => (/WORKDAY\.INTL/i.test(t.formula) ? /"([01]{7})"/.exec(t.formula)?.[1] : undefined)).find(Boolean) ?? WEEKEND
  const linked: string[] = []
  for (const task of tasks) {
    if (!rows.has(task.row)) continue
    const { ids: waits, unknown } = readLinks(task.after, tasks, task.id)
    if (unknown.length) {
      say(`Task ${task.id}: "${unknown.join(', ')}" is not another task, so its dates were not changed.`, 'warn')
      continue
    }
    const circle = waitsInCircle(task.id, waits, tasks)
    if (circle !== null) {
      say(`Task ${task.id} and task ${circle} would wait for each other, so its dates were not changed.`, 'warn')
      continue
    }
    const ends = waits.map((id) => `${columnLetter(table.end)}${(tasks.find((t) => t.id === id)?.row ?? 0) + 1}`)
    const formula = startFormula(ends, `$${columnLetter(table.days)}${task.row + 1}`, table.startDate, table.daysOff, weekend)
    if (squeeze(formula) === squeeze(task.formula)) continue
    write(api, wb.getId(), sheet, task.row, table.start, formula)
    linked.push(waits.length ? `task ${task.id} now starts after ${waits.join(' and ')}` : `task ${task.id} no longer waits for another task`)
  }
  if (linked.length) say(`Dates relinked: ${linked.join('; ')}.`, 'ok')
}

export function mountPlanLinks(api: UniverAPI): void {
  const edited = new Map<string, Cells[]>() // sheet id -> the cells that changed since the last look
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = (): void => {
    const wb = api.getActiveWorkbook()
    const batches = [...edited]
    edited.clear()
    for (const [sheetId, changes] of batches) {
      const sheet = wb?.getSheets().find((s) => s.getSheetId() === sheetId)
      if (!sheet) continue
      const table = planTable(sheet)
      if (!table) continue
      // only a new value counts: a change of colour or bold is not a new link
      const rows = new Set<number>()
      for (const cells of changes) {
        for (const [r, row] of Object.entries(cells)) {
          if (Number(r) <= table.header || !row || !(table.after in row)) continue
          const cell = row[table.after]
          if (cell === null || 'v' in cell || 'p' in cell) rows.add(Number(r))
        }
      }
      if (rows.size) relink(api, sheet, table, rows)
    }
  }
  api.addEvent(api.Event.CommandExecuted, (e) => {
    const c = e as { type?: number; id?: string; params?: { subUnitId?: string; cellValue?: Cells }; options?: { onlyLocal?: boolean; fromFormula?: boolean } }
    if (c.type !== CommandType.MUTATION || c.id !== 'sheet.mutation.set-range-values') return
    if (c.options?.onlyLocal || c.options?.fromFormula || !c.params?.subUnitId || !c.params.cellValue) return
    const list = edited.get(c.params.subUnitId) ?? []
    list.push(c.params.cellValue)
    edited.set(c.params.subUnitId, list)
    // after the edit has put its Undo step on the stack
    clearTimeout(timer)
    timer = setTimeout(look, 0)
  })
}
