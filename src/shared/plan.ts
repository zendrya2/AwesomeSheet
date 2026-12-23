// Work plans (ADR-0025). Pure code: no DOM, no Univer, no Node APIs, so the unit tests can run it as it is.
//
// 1. The text that people edit and the planner model writes (see planPrompt.ts):
//      Plan: Launch the spring promotion
//      # Prepare
//      1. Agree goals and budget | 2d | owner Ana
//      2. Draft the messages | 3d | after 1
//      3. Campaign goes live | milestone | after 2
//    `parsePlan` reads it (forgivingly: the model and a person do not write it exactly alike) and `formatPlan` writes it back.
// 2. A schedule in working days (Monday to Friday unless another week is chosen, optional days off) that mirrors the formulas
//    written to the sheet, and the reading of an edited "After" cell so its task can be linked again (ADR-0037).
// 3. The cells of the plan sheet. Start and end dates are WORKDAY formulas, so changing a number of days moves every task
//    that comes after it, and the file opens in Excel. The model only drafts names, estimates and links; it never computes
//    a date (ADR-0005).

export const PLAN_LIMITS = { maxTasks: 40, maxDays: 60, maxNameLength: 90, maxWeeks: 52, spareRows: 20 } as const

export interface PlanTask {
  /** 1-based position in the list; `after` refers to it. */
  id: number
  name: string
  phase: string
  /** Working days; 0 marks a milestone. */
  days: number
  /** ids of the tasks that must finish first. */
  after: number[]
  owner: string
}

export interface ParsedPlan {
  title: string
  tasks: PlanTask[]
  /** Things the reader should know: a link that was ignored, a number that was clamped. */
  notes: string[]
}

// ---------------------------------------------------------------------------------------------------------
// reading the text

const DAYS = /^(?:days?\s*[:=]?\s*)?(\d+(?:\.\d+)?)\s*(d|days?|working\s+days?|w|wks?|weeks?)?$/i
const AFTER = /^(?:after|needs?|depends?\s+on|requires?|follows?|waits?\s+for)\b\s*[:=]?\s*(.*)$/i
const OWNER = /^(?:owner|who|by|assigned\s+to|assignee)\b\s*[:=]?\s*(.+)$/i
const NONE = /^(?:none|nothing|no\s+one|n\/a|-|\u2013|\u2014)$/i

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** A task or phase name: one line, no trailing full stop, not longer than a plan sheet can show. */
function cleanName(s: string, notes?: string[], line?: number): string {
  let out = squash(s).replace(/[.:;,]+$/, '')
  if (out.length > PLAN_LIMITS.maxNameLength) {
    out = `${out.slice(0, PLAN_LIMITS.maxNameLength - 1).trimEnd()}\u2026`
    notes?.push(`${line ? `Line ${line}: the` : 'A'} name was cut to ${PLAN_LIMITS.maxNameLength} characters.`)
  }
  return out
}

function toDays(amount: string, unit: string | undefined): number {
  const n = Number(amount)
  const weeks = !!unit && /^w/i.test(unit)
  return weeks ? n * 5 : n
}

function splitRefs(s: string): string[] {
  return s.split(/\s*(?:,|;|&|\band\b)\s*/i).map((t) => t.trim()).filter((t) => t !== '' && !NONE.test(t))
}

interface RawTask { line: number; typed: number | null; name: string; days: number | null; refs: string[]; owner: string; phase: string }

function readTaskLine(line: string, lineNo: number, phase: string, notes: string[]): RawTask | null {
  let rest = line
  let typed: number | null = null
  let m = /^(\d{1,3})\s*[.)\]:\-]\s*(.*)$/.exec(rest)
  if (m) { typed = Number(m[1]); rest = m[2] }
  else if ((m = /^[-*\u2022]\s+(.*)$/.exec(rest))) rest = m[1]
  const fields = rest.split('|').map((f) => f.trim())
  const name = cleanName(fields[0], notes, lineNo)
  if (name === '') { notes.push(`Line ${lineNo} has no task name, so it was skipped.`); return null }
  let days: number | null = null
  let refs: string[] | null = null
  let owner = ''
  for (const f of fields.slice(1)) {
    if (f === '') continue
    let mm: RegExpExecArray | null
    if (/^milestone$/i.test(f)) { days = 0; continue }
    if ((mm = AFTER.exec(f))) { refs = splitRefs(mm[1]); continue }
    if ((mm = OWNER.exec(f))) { owner = cleanName(mm[1]); continue }
    if (days === null && (mm = DAYS.exec(f))) { days = toDays(mm[1], mm[2]); continue }
    if (refs === null && (/^[\d\s,;&]+$/.test(f) || NONE.test(f))) { refs = splitRefs(f); continue }
    if (owner === '') owner = cleanName(f)
  }
  return { line: lineNo, typed, name, days, refs: refs ?? [], owner, phase }
}

/**
 * Reads the plan text. Lines: `Plan: title`, `# phase`, and one task per line, `name | days | after 1, 2 | owner Ana`.
 * Numbers after "after" are the numbers typed in front of the tasks when every task has its own, otherwise the position of the
 * line; a task can also be named instead. Links that point nowhere or form a loop are dropped and reported in `notes`.
 */
export function parsePlan(text: string): ParsedPlan {
  const notes: string[] = []
  let title = ''
  let phase = ''
  let raws: RawTask[] = []
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (line === '') continue
    let m: RegExpExecArray | null
    if ((m = /^(?:plan|title)\s*:\s*(.*)$/i.exec(line))) { title = cleanName(m[1]); continue }
    if ((m = /^#+\s*(.*)$/.exec(line))) { phase = cleanName(m[1].replace(/^phase\s*\d+\s*[:.\-\u2013\u2014]\s*/i, '')); continue }
    const raw = readTaskLine(line, i + 1, phase, notes)
    if (raw) raws.push(raw)
  }
  if (raws.length > PLAN_LIMITS.maxTasks) {
    notes.push(`Only the first ${PLAN_LIMITS.maxTasks} tasks are used: a plan sheet holds up to ${PLAN_LIMITS.maxTasks}.`)
    raws = raws.slice(0, PLAN_LIMITS.maxTasks)
  }
  const n = raws.length
  const useTyped = n > 0 && raws.every((r) => r.typed !== null) && new Set(raws.map((r) => r.typed)).size === n
  const position = new Map<number, number>()
  raws.forEach((r, i) => position.set(useTyped ? (r.typed as number) : i + 1, i + 1))
  const byName = new Map<string, number>()
  raws.forEach((r, i) => { const k = r.name.toLowerCase(); if (!byName.has(k)) byName.set(k, i + 1) })
  const named = (t: string): number | null => {
    const k = t.toLowerCase()
    const exact = byName.get(k)
    if (exact !== undefined) return exact
    const hits = [...byName.entries()].filter(([name]) => name.startsWith(k))
    return hits.length === 1 ? hits[0][1] : null
  }

  const deps: number[][] = raws.map((r, i) => {
    const out: number[] = []
    for (const t of r.refs) {
      const target = /^\d+$/.test(t) ? position.get(Number(t)) ?? null : named(t)
      if (target === null) { notes.push(`Line ${r.line}: "after ${t}" does not match any task, so it was ignored.`); continue }
      if (target === i + 1) { notes.push(`Line ${r.line}: a task cannot wait for itself, so "after ${t}" was ignored.`); continue }
      if (!out.includes(target)) out.push(target)
    }
    return out
  })
  if (!useTyped && n > 0 && raws.some((r, i) => r.typed !== null && r.typed !== i + 1) && raws.some((r) => r.refs.some((t) => /^\d+$/.test(t)))) {
    notes.push('Not every line has its own number, so the numbers after "after" count the lines from the top.')
  }

  // loops: A waits for B waits for A. Keep the first link seen and drop the one that closes the loop.
  const state: number[] = new Array(n).fill(0)
  const visit = (i: number): void => {
    state[i] = 1
    for (const d of [...deps[i]]) {
      if (state[d - 1] === 1) {
        deps[i] = deps[i].filter((x) => x !== d)
        notes.push(`Tasks ${i + 1} and ${d} would wait for each other, so task ${i + 1} no longer waits for task ${d}.`)
      } else if (state[d - 1] === 0) visit(d - 1)
    }
    state[i] = 2
  }
  for (let i = 0; i < n; i++) if (state[i] === 0) visit(i)

  const tasks: PlanTask[] = raws.map((r, i) => {
    let days = r.days
    if (days === null) { days = 1; notes.push(`Line ${r.line} has no number of days, so 1 day was used.`) }
    else if (days > PLAN_LIMITS.maxDays) { notes.push(`Line ${r.line}: ${r.days} days is more than a plan sheet allows, so ${PLAN_LIMITS.maxDays} was used.`); days = PLAN_LIMITS.maxDays }
    else if (days > 0 && Math.round(days) === 0) days = 1
    else days = Math.round(days)
    return { id: i + 1, name: r.name, phase: r.phase, days, after: [...deps[i]].sort((a, b) => a - b), owner: r.owner }
  })
  return { title, tasks, notes }
}

/** The text form of a plan, the way the model's draft is shown and a person edits it. */
export function formatPlan(plan: { title: string; tasks: PlanTask[] }): string {
  const out: string[] = []
  if (plan.title) out.push(`Plan: ${plan.title}`)
  let phase = ''
  for (const t of plan.tasks) {
    if (t.phase && t.phase !== phase) { out.push(`# ${t.phase}`); phase = t.phase }
    out.push([
      `${t.id}. ${t.name}`,
      t.days === 0 ? 'milestone' : `${t.days}d`,
      ...(t.after.length ? [`after ${t.after.join(', ')}`] : []),
      ...(t.owner ? [`owner ${t.owner}`] : []),
    ].join(' | '))
  }
  return out.join('\n')
}

/**
 * Cleans a planner reply. A rewritten plan sometimes runs on past its end and repeats lines, so a closing milestone written
 * twice ends the plan at its first place, and a task named twice is kept once (links to the copy point at the one kept).
 * `before` is the plan that was to be changed.
 */
export function tidyReply(reply: string, before?: string): string {
  const plan = parsePlan(reply)
  const key = (s: string): string => s.toLowerCase()
  let tasks = plan.tasks
  const closing = before === undefined ? undefined : parsePlan(before).tasks.at(-1)
  if (closing && closing.days === 0) {
    const copies = tasks.filter((t) => key(t.name) === key(closing.name))
    if (copies.length > 1) tasks = tasks.slice(0, tasks.indexOf(copies[0]) + 1)
  }
  const named = new Map<string, number>()
  const moved = new Map<number, number>() // number in the reply -> number kept
  const kept: PlanTask[] = []
  for (const t of tasks) {
    const seen = named.get(key(t.name))
    moved.set(t.id, seen ?? kept.length + 1)
    if (seen !== undefined) continue
    named.set(key(t.name), kept.length + 1)
    kept.push(t)
  }
  const out = kept.map((t, i) => ({
    ...t,
    id: i + 1,
    after: [...new Set(t.after.map((a) => moved.get(a)).filter((a): a is number => a !== undefined && a !== i + 1))].sort((x, y) => x - y),
  }))
  // read once more: joining two copies must not leave a circle
  return formatPlan(parsePlan(formatPlan({ title: plan.title, tasks: out })))
}

// ---------------------------------------------------------------------------------------------------------
// dates (Excel serial numbers: 1900 date system, which is what the sheet uses)

const DAY_MS = 86400000
const EPOCH = Date.UTC(1899, 11, 30)
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export const serialOf = (year: number, month: number, day: number): number => Math.round((Date.UTC(year, month - 1, day) - EPOCH) / DAY_MS)

/** 0 = Sunday ... 6 = Saturday. */
export const weekdayOf = (serial: number): number => ((Math.floor(serial) - 25569 + 4) % 7 + 7) % 7

export function ymdOf(serial: number): { year: number; month: number; day: number } {
  const d = new Date(EPOCH + Math.floor(serial) * DAY_MS)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** "2027-01-04" -> serial, or null when it is not a real date. */
export function parseISODate(text: string): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim())
  if (!m) return null
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const serial = serialOf(y, mo, d)
  const back = ymdOf(serial)
  return back.year === y && back.month === mo && back.day === d ? serial : null
}

export function isoOf(serial: number): string {
  const { year, month, day } = ymdOf(serial)
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** "Mon 4 Jan 2027" */
export function describeDate(serial: number): string {
  const { year, month, day } = ymdOf(serial)
  return `${DAY_NAMES[weekdayOf(serial)]} ${day} ${MONTH_NAMES[month - 1]} ${year}`
}

/** Days off typed as dates ("2027-01-01, 2027-04-02"). Anything that is not a date is returned in `bad`. */
export function parseDateList(text: string): { dates: number[]; bad: string[] } {
  const dates: number[] = []
  const bad: string[] = []
  for (const t of text.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean)) {
    const s = parseISODate(t)
    if (s === null) bad.push(t)
    else if (!dates.includes(s)) dates.push(s)
  }
  return { dates: dates.sort((a, b) => a - b), bad }
}

/** The Monday on or after a date (a sensible default start for a plan). */
export function nextMonday(serial: number): number {
  const w = weekdayOf(serial)
  return serial + ((8 - w) % 7)
}

/** A working week as Excel writes it: one mark per day, Monday to Sunday, "1" = a day off. */
export const WEEKEND = '0000011'
/** A week with no working day at all would never end; the usual week is used instead. */
export const cleanWeekend = (weekend: string | undefined): string => (weekend && /^[01]{7}$/.test(weekend) && weekend.includes('0') ? weekend : WEEKEND)
/** 0 = Monday ... 6 = Sunday, the order of the marks. */
const dayIndex = (serial: number): number => (weekdayOf(serial) + 6) % 7

/** The first day of the working week (0 = Monday): the working day that follows a day off. */
export function firstDayOfWeek(weekend = WEEKEND): number {
  const w = cleanWeekend(weekend)
  for (let i = 0; i < 7; i++) if (w[i] === '0' && w[(i + 6) % 7] === '1') return i
  return 0
}

/** The first day of a working week on or after a date: next Monday, or next Sunday for a Sunday-to-Thursday week. */
export function nextWeekStart(serial: number, weekend = WEEKEND): number {
  const w = cleanWeekend(weekend)
  if (!w.includes('1')) return serial
  return serial + ((firstDayOfWeek(w) - dayIndex(serial) + 7) % 7)
}

// ---------------------------------------------------------------------------------------------------------
// the schedule (working days, the same rules as Excel's WORKDAY and NETWORKDAYS)

const isWorkday = (serial: number, off: ReadonlySet<number>, weekend: string): boolean => weekend[dayIndex(serial)] !== '1' && !off.has(serial)

/** Excel's WORKDAY(start, n, off): n working days after start (start itself is not counted); n = 0 returns start. */
export function addWorkdays(start: number, n: number, off: ReadonlySet<number> = new Set(), weekend = WEEKEND): number {
  const week = cleanWeekend(weekend)
  let d = start
  let left = n
  while (left > 0) { d++; if (isWorkday(d, off, week)) left-- }
  return d
}

/** Excel's NETWORKDAYS(a, b, off): working days from a to b, both included. */
export function networkDays(a: number, b: number, off: ReadonlySet<number> = new Set(), weekend = WEEKEND): number {
  const week = cleanWeekend(weekend)
  const sign = a <= b ? 1 : -1
  const [lo, hi] = a <= b ? [a, b] : [b, a]
  let n = 0
  for (let d = lo; d <= hi; d++) if (isWorkday(d, off, week)) n++
  return n * sign
}

export interface Schedule {
  /** Per task, in the order of `tasks`: Excel serial dates. */
  start: number[]
  end: number[]
  /** The latest end. */
  finish: number
  /** Working days from the start date to the finish, both included. */
  workingDays: number
  /** ids of the longest chain of tasks, first to last: shorten these to finish sooner. */
  chain: number[]
}

/** Dates for every task, by the same rules as the formulas in the sheet (see buildPlanSheet). */
export function schedulePlan(tasks: readonly PlanTask[], startDate: number, daysOff: readonly number[] = [], weekend = WEEKEND): Schedule {
  const off = new Set(daysOff)
  const n = tasks.length
  const start: number[] = new Array(n).fill(0)
  const end: number[] = new Array(n).fill(0)
  const done: boolean[] = new Array(n).fill(false)
  const first = addWorkdays(startDate - 1, 1, off, weekend)
  const place = (i: number, seen: Set<number>): void => {
    if (done[i]) return
    if (seen.has(i)) throw new Error('A plan cannot wait for itself.')
    seen.add(i)
    const t = tasks[i]
    let latest = -Infinity
    for (const p of t.after) {
      place(p - 1, seen)
      latest = Math.max(latest, end[p - 1])
    }
    if (latest === -Infinity) start[i] = first
    else start[i] = t.days === 0 ? latest : addWorkdays(latest, 1, off, weekend)
    end[i] = t.days === 0 ? start[i] : addWorkdays(start[i], t.days - 1, off, weekend)
    done[i] = true
    seen.delete(i)
  }
  for (let i = 0; i < n; i++) place(i, new Set())
  const finish = n === 0 ? startDate : Math.max(...end)
  const chain: number[] = []
  if (n > 0) {
    let at = end.lastIndexOf(finish)
    for (;;) {
      chain.unshift(at + 1)
      const t = tasks[at]
      if (t.after.length === 0) break
      let best = t.after[0]
      for (const p of t.after) if (end[p - 1] > end[best - 1]) best = p
      at = best - 1
    }
  }
  return { start, end, finish, workingDays: n === 0 ? 0 : networkDays(startDate, finish, off, weekend), chain }
}

/** How the finish compares with a deadline, in working days. */
export function deadlineCheck(finish: number, deadline: number, daysOff: readonly number[] = [], weekend = WEEKEND): { late: boolean; days: number } {
  const off = new Set(daysOff)
  return finish <= deadline
    ? { late: false, days: networkDays(finish, deadline, off, weekend) - 1 }
    : { late: true, days: networkDays(deadline, finish, off, weekend) - 1 }
}

/** One line for the dialog: how many tasks, when it finishes, how long, and the chain that sets the length. */
export function describeSchedule(plan: { tasks: readonly PlanTask[] }, s: Schedule): string {
  const n = plan.tasks.length
  if (n === 0) return 'No tasks yet.'
  const chain = s.chain.length > 1 ? ` Longest chain: ${s.chain.join(' \u2192 ')}.` : ''
  return `${n} ${n === 1 ? 'task' : 'tasks'}, finishing ${describeDate(s.finish)} (${s.workingDays} working ${s.workingDays === 1 ? 'day' : 'days'}).${chain}`
}

// ---------------------------------------------------------------------------------------------------------
// the plan sheet

export type PlanStyle = 'title' | 'label' | 'input' | 'calc' | 'header' | 'weekHeader' | 'id' | 'text' | 'days' | 'date' | 'status' | 'bar'

export interface PlanCell {
  /** 0-based, absolute. */
  row: number
  col: number
  v?: string | number
  f?: string
  style: PlanStyle
  fmt?: string
}

export interface PlanLayout {
  cells: PlanCell[]
  rows: number
  cols: number
  /** Column widths in pixels, by column. */
  widths: Record<number, number>
  /** Rows and columns kept in view while scrolling. */
  freeze: { rows: number; cols: number }
  weeks: number
  firstTaskRow: number
  lastTaskRow: number
  /** The last row the totals and the status list read (a few spare rows below the tasks, so rows added there count). */
  lastReadRow: number
  statusRange: [number, number, number, number]
  statusList: string[]
}

export const STATUSES = ['Not started', 'In progress', 'Done', 'Blocked'] as const
/** Timeline cells: a bar in the weeks a task runs, a diamond in the week of a milestone. */
export const BAR = '\u2588\u2588\u2588\u2588\u2588'
export const DIAMOND = '\u25C6'
export const DATE_FORMAT = 'ddd d mmm yyyy'
export const SHORT_DATE_FORMAT = 'd mmm'

/** Columns: A #, B Task, C Phase, D Owner, E Days, F After, G Start, H End, I Status, J gap, K... one column per week. */
const COL = { id: 0, name: 1, phase: 2, owner: 3, days: 4, after: 5, start: 6, end: 7, status: 8, weeks: 10 } as const
const HEADER_ROW = 6
const FIRST_TASK_ROW = 7

const colName = (index: number): string => {
  let n = index
  let s = ''
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1 } while (n >= 0)
  return s
}
const ref = (row: number, col: number): string => `${colName(col)}${row + 1}`

export interface PlanSheetOptions {
  title: string
  /** Excel serial date of the first day. */
  start: number
  deadline?: number
  daysOff?: readonly number[]
  /** Days off each week, Monday to Sunday (default: Saturday and Sunday). */
  weekend?: string
}

/** The working-day functions for a week: the plain ones for Monday to Friday, the .INTL ones for any other. */
function workdayFormulas(weekend: string, off: string): { workday: (from: string, days: string | number) => string; network: (a: string, b: string) => string } {
  const usual = weekend === WEEKEND
  return {
    workday: (from, days) => (usual ? `WORKDAY(${from},${days},${off})` : `WORKDAY.INTL(${from},${days},"${weekend}",${off})`),
    network: (a, b) => (usual ? `NETWORKDAYS(${a},${b},${off})` : `NETWORKDAYS.INTL(${a},${b},"${weekend}",${off})`),
  }
}

/**
 * The Start formula of a task. ends = the End cells of the tasks it waits for; days = its Days cell; start = the cell with the
 * plan's start date; off = the days-off cells.
 */
export function startFormula(ends: readonly string[], days: string, start: string, off: string, weekend = WEEKEND): string {
  const { workday } = workdayFormulas(cleanWeekend(weekend), off)
  if (ends.length === 0) return `=${workday(`${start}-1`, 1)}`
  const latest = ends.length > 1 ? `MAX(${ends.join(',')})` : ends[0]
  return `=IF(${days}=0,${latest},${workday(latest, 1)})`
}

/** The cells, widths and rules of the plan sheet. Needs a plan whose tasks only wait for tasks of the same plan. */
export function buildPlanSheet(plan: { tasks: readonly PlanTask[] }, opt: PlanSheetOptions): PlanLayout {
  const tasks = plan.tasks
  const n = tasks.length
  const off = [...(opt.daysOff ?? [])].sort((a, b) => a - b)
  const weekend = cleanWeekend(opt.weekend)
  const sched = schedulePlan(tasks, opt.start, off, weekend)
  const lastTaskRow = FIRST_TASK_ROW + Math.max(n, 1) - 1
  const lastReadRow = lastTaskRow + PLAN_LIMITS.spareRows
  // the timeline's weeks begin on the first day of the working week
  const firstDay = firstDayOfWeek(weekend)
  const weekStart = opt.start - ((dayIndex(opt.start) - firstDay + 7) % 7)
  const weeks = Math.min(PLAN_LIMITS.maxWeeks, Math.max(4, Math.ceil((sched.finish - weekStart + 1) / 7) + 1))
  const cells: PlanCell[] = []
  const put = (row: number, col: number, style: PlanStyle, content: { v?: string | number; f?: string }, fmt?: string): void => {
    cells.push({ row, col, style, ...content, ...(fmt ? { fmt } : {}) })
  }
  const OFF = '$C$4:$I$4'
  const rng = (col: number): string => `${ref(FIRST_TASK_ROW, col)}:${ref(lastReadRow, col)}`
  const { workday, network } = workdayFormulas(weekend, OFF)

  // the top block: title, the inputs, and what follows from them
  put(0, 1, 'title', { v: opt.title })
  put(1, 1, 'label', { v: 'Start date' })
  put(1, 2, 'input', { v: opt.start }, DATE_FORMAT)
  put(2, 1, 'label', { v: 'Deadline (optional)' })
  put(2, 2, 'input', opt.deadline === undefined ? { v: '' } : { v: opt.deadline }, DATE_FORMAT)
  put(3, 1, 'label', { v: 'Days off (dates)' })
  for (let k = 0; k < 7; k++) put(3, 2 + k, 'input', k < off.length ? { v: off[k] } : { v: '' }, SHORT_DATE_FORMAT)
  put(1, COL.start, 'label', { v: 'Finish date' })
  put(1, COL.end, 'calc', { f: `=MAX(${rng(COL.end)})` }, DATE_FORMAT)
  put(2, COL.start, 'label', { v: 'Working days' })
  put(2, COL.end, 'calc', { f: `=${network('$C$2', 'H2')}` }, '0')
  // the days-off inputs fill row 4 from C to I, so the progress figure goes on row 5
  put(4, COL.start, 'label', { v: 'Done' })
  put(4, COL.end, 'calc', { f: `=IF(COUNTA(${rng(COL.name)})=0,0,COUNTIF(${rng(COL.status)},"Done")/COUNTA(${rng(COL.name)}))` }, '0%')
  put(4, 1, 'calc', {
    // short, so it fits the task column (text does not run past the frozen columns)
    f: `=IF(C3="","",IF(H2<=C3,"On time: "&(${network('H2', 'C3')}-1)&" working days spare","Late by "&(${network('C3', 'H2')}-1)&" working days"))`,
  })

  // the header row
  const heads: [number, string][] = [[COL.id, '#'], [COL.name, 'Task'], [COL.phase, 'Phase'], [COL.owner, 'Owner'], [COL.days, 'Days'], [COL.after, 'After'], [COL.start, 'Start'], [COL.end, 'End'], [COL.status, 'Status']]
  for (const [col, text] of heads) put(HEADER_ROW, col, 'header', { v: text })
  put(HEADER_ROW, 9, 'header', { v: '' })
  for (let w = 0; w < weeks; w++) {
    // WEEKDAY counts Sunday as 1, so the first day of the week is (firstDay + 1) % 7 + 1 in its terms
    const first = firstDay === 0 ? '=$C$2-WEEKDAY($C$2,2)+1' : `=$C$2-MOD(WEEKDAY($C$2)-${((firstDay + 1) % 7) + 1},7)`
    put(HEADER_ROW, COL.weeks + w, 'weekHeader', w === 0 ? { f: first } : { f: `=${ref(HEADER_ROW, COL.weeks + w - 1)}+7` }, SHORT_DATE_FORMAT)
  }

  // the tasks
  tasks.forEach((t, i) => {
    const r = FIRST_TASK_ROW + i
    const row1 = r + 1
    put(r, COL.id, 'id', { v: i + 1 })
    put(r, COL.name, 'text', { v: t.name })
    put(r, COL.phase, 'text', { v: t.phase })
    put(r, COL.owner, 'text', { v: t.owner })
    put(r, COL.days, 'days', { v: t.days }, '0')
    // one link is a number and several are "3 & 4": text that reads as a number ("12, 17") gets a warning mark
    put(r, COL.after, 'days', { v: t.after.length === 1 ? t.after[0] : t.after.join(' & ') })
    const ends = t.after.map((p) => ref(FIRST_TASK_ROW + p - 1, COL.end))
    put(r, COL.start, 'date', { f: startFormula(ends, `$E${row1}`, '$C$2', OFF, weekend) }, DATE_FORMAT)
    put(r, COL.end, 'date', { f: `=IF($E${row1}=0,G${row1},${workday(`G${row1}`, `$E${row1}-1`)})` }, DATE_FORMAT)
    put(r, COL.status, 'status', { v: STATUSES[0] })
    // The timeline is made of formulas, not of a conditional-format rule: Univer 1.6.3 stops recalculating chains of
    // formulas when a formula rule covers more than one column and row (ADR-0025).
    for (let w = 0; w < weeks; w++) {
      const head = `${colName(COL.weeks + w)}$${HEADER_ROW + 1}`
      put(r, COL.weeks + w, 'bar', { f: `=IF(AND(ISNUMBER($G${row1}),$G${row1}<=${head}+6,$H${row1}>=${head}),IF($E${row1}=0,"${DIAMOND}","${BAR}"),"")` })
    }
  })

  // the date columns must fit "Wed 30 Sep 2027" (a date that does not fit shows as ####); the rest is kept narrow so the
  // timeline starts within a normal window
  const nameWidth = Math.min(270, Math.max(230, ...tasks.map((t) => Math.ceil(t.name.length * 6.2) + 14)))
  const ownerWidth = tasks.some((t) => t.owner) ? 72 : 56
  const widths: Record<number, number> = { 0: 32, 1: nameWidth, 2: 130, 3: ownerWidth, 4: 40, 5: 50, 6: 130, 7: 130, 8: 100, 9: 10 }
  for (let w = 0; w < weeks; w++) widths[COL.weeks + w] = 46
  return {
    cells,
    rows: lastReadRow + 2,
    cols: COL.weeks + weeks,
    widths,
    freeze: { rows: FIRST_TASK_ROW, cols: 2 },
    weeks,
    firstTaskRow: FIRST_TASK_ROW,
    lastTaskRow,
    lastReadRow,
    statusRange: [FIRST_TASK_ROW, COL.status, lastReadRow, COL.status],
    statusList: [...STATUSES],
  }
}

// ---------------------------------------------------------------------------------------------------------
// linking a task again after its "After" cell is edited (ADR-0037)

export interface LinkTask {
  /** The number in the # column. */
  id: number
  name: string
  /** The text of its "After" cell. */
  after: string
}

/** What an "After" cell names: task numbers or task names. `unknown` holds what matches no task. */
export function readLinks(after: string, tasks: readonly LinkTask[], self: number): { ids: number[]; unknown: string[] } {
  const text = squash(String(after ?? '')).replace(/^(?:after|needs?|depends? on|waits? for)\b\s*:?\s*/i, '')
  const parts = /^\d+( \d+)+$/.test(text) ? text.split(' ') : splitRefs(text)
  const ids: number[] = []
  const unknown: string[] = []
  for (const part of parts) {
    let found: number | undefined
    if (/^\d+$/.test(part)) found = tasks.find((t) => t.id === Number(part))?.id
    else {
      const k = part.toLowerCase()
      const exact = tasks.find((t) => t.name.toLowerCase() === k)
      const starts = tasks.filter((t) => t.name.toLowerCase().startsWith(k))
      found = exact?.id ?? (starts.length === 1 ? starts[0].id : undefined)
    }
    if (found === undefined) unknown.push(part)
    else if (found !== self && !ids.includes(found)) ids.push(found)
    else if (found === self) unknown.push(part)
  }
  return { ids, unknown }
}

/** The task that would end up waiting for itself if `id` waited for `ids`, or null when there is no circle. */
export function waitsInCircle(id: number, ids: readonly number[], tasks: readonly LinkTask[]): number | null {
  const seen = new Set<number>()
  const reaches = (from: number): boolean => {
    if (from === id) return true
    if (seen.has(from)) return false
    seen.add(from)
    const task = tasks.find((t) => t.id === from)
    return !!task && readLinks(task.after, tasks, from).ids.some(reaches)
  }
  return ids.find(reaches) ?? null
}

/** The name for a new plan sheet when the plan has no title of its own. */
export function titleFromGoal(goal: string): string {
  const s = squash(goal).replace(/[.!?]+$/, '')
  if (s === '') return 'Work plan'
  const first = s.charAt(0).toUpperCase() + s.slice(1)
  return first.length > 60 ? `${first.slice(0, 59).trimEnd()}\u2026` : first
}
