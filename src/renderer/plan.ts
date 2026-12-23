// Plan work (ADR-0025): say what needs doing, let the planner model draft the tasks (on a PC that can run it), edit them,
// and create a plan sheet of ordinary formulas with a timeline. Without the model the tasks are typed by hand and the
// schedule is built the same way. The model only drafts names, estimates and links; every date comes from a formula (ADR-0005).
import type { AiStatus, PlanResult, PlannerStatus } from '../shared/api'
import {
  WEEKEND, buildPlanSheet, cleanWeekend, deadlineCheck, describeSchedule, formatPlan, isoOf, nextWeekStart, parseDateList,
  parseISODate, parsePlan, schedulePlan, serialOf, titleFromGoal, type ParsedPlan, type PlanCell, type PlanStyle,
} from '../shared/plan.ts'
import { PLAN_DETAILS, PLAN_LIMITS_REQUEST, splitPeople, type PlanDetail } from '../shared/planPrompt.ts'
import { uniqueSheetName } from '../shared/summary.ts'
import { h, hideHint, openDialog } from './dialog'
import { done, fail, type Outcome } from './outcome'
import { mountPlanLinks } from './planLinks'
import type { UniverAPI } from './sheet'
import { say } from './toast'

type UCell = { v?: string | number; t?: number; f?: string; s?: unknown }

const LINE = { s: 1, cl: { rgb: '#b8c0cf' } }
const HEAD = { bl: 1, bg: { rgb: '#e6ecf5' }, bd: { b: LINE } }
const STYLES: Record<PlanStyle, Record<string, unknown>> = {
  title: { bl: 1, fs: 14 },
  label: { cl: { rgb: '#5b6577' } },
  input: { bg: { rgb: '#fff6cc' } },
  calc: { bl: 1 },
  header: HEAD,
  weekHeader: { ...HEAD, fs: 9, ht: 2 },
  id: { ht: 2, cl: { rgb: '#6b7385' } },
  text: {},
  days: { ht: 2 },
  date: { ht: 2 },
  status: { ht: 2 },
  bar: { ht: 2, cl: { rgb: '#2f6fdb' } },
}

function toCell(c: PlanCell): UCell {
  const s = { ...STYLES[c.style], ...(c.fmt ? { n: { pattern: c.fmt } } : {}) }
  const out: UCell = Object.keys(s).length ? { s } : {}
  if (c.f !== undefined) out.f = c.f
  else if (c.v !== undefined && c.v !== '') { out.v = c.v; out.t = typeof c.v === 'number' ? 2 : 1 }
  return out
}

export interface PlanWrite {
  title: string
  /** Excel serial date. */
  start: number
  deadline?: number
  daysOff?: number[]
  /** Days off each week, Monday to Sunday (default: Saturday and Sunday). */
  weekend?: string
}

/** Writes the plan sheet. Says what happened and how many presses of Undo take it back. */
export function writePlan(api: UniverAPI, plan: ParsedPlan, opt: PlanWrite): Outcome {
  const wb = api.getActiveWorkbook()
  if (!wb) return fail('Open a sheet first.')
  if (plan.tasks.length === 0) return fail('There are no tasks to put on the sheet yet.')
  const layout = buildPlanSheet(plan, opt)
  const cellData: Record<number, Record<number, UCell>> = {}
  for (const c of layout.cells) (cellData[c.row] ??= {})[c.col] = toCell(c)
  const columnData: Record<number, { w: number }> = {}
  for (const [col, w] of Object.entries(layout.widths)) columnData[Number(col)] = { w }
  const name = uniqueSheetName('Plan', wb.getSheets().map((s) => s.getSheetName()))
  wb.create(name, Math.max(60, layout.rows + 20), Math.max(26, layout.cols + 2), {
    sheet: {
      cellData: cellData as never,
      columnData: columnData as never,
      freeze: { startRow: layout.freeze.rows, startColumn: layout.freeze.cols, ySplit: layout.freeze.rows, xSplit: layout.freeze.cols },
    },
  })
  const sheet = wb.getSheetByName(name)
  if (!sheet) return fail('The plan sheet could not be created.')
  const block = ([r0, c0, r1, c1]: [number, number, number, number]) => sheet.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1)
  // ARROW: plain text with a dropdown arrow (the default chips wrap "Not started" onto two lines)
  block(layout.statusRange).setDataValidation(api.newDataValidation().requireValueInList(layout.statusList, false, true).setAllowBlank(true).setOptions({ renderMode: 1 }).build())
  sheet.getRange(layout.firstTaskRow, 1).activate()
  const sched = schedulePlan(plan.tasks, opt.start, opt.daysOff ?? [], opt.weekend)
  // the sheet and the status dropdown are two steps of their own
  return done(`Created the sheet "${name}": ${describeSchedule(plan, sched)} Change a number in the Days or After column and the dates move with it.`, 2)
}

export interface PlanPreset {
  goal?: string
  /** A draft made in the chat, to edit before the sheet is created. */
  tasks?: string
  /** Start drafting as soon as the planner is known to be ready (the request came from the assistant box). */
  autoDraft?: boolean
}

const gb = (bytes: number): string => (bytes / 1e9).toFixed(1)
const seconds = (since: number): number => Math.round((Date.now() - since) / 1000)
/** A draft that was stopped may end in the middle of a line. */
export const completeLines = (text: string): string => (text.endsWith('\n') ? text : text.slice(0, text.lastIndexOf('\n') + 1))
/** A new plan starts on the first day of the next working week (today, if the week starts today). */
export function defaultStart(weekend = WEEKEND): number {
  const now = new Date()
  return nextWeekStart(serialOf(now.getFullYear(), now.getMonth() + 1, now.getDate()), weekend)
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function openPlanDialog(api: UniverAPI, preset: PlanPreset = {}): void {
  const ai = window.awesomesheet.ai
  hideHint()

  const goal = h('textarea', {
    class: 'dlg-text', rows: '2', 'data-name': 'goal', maxlength: String(PLAN_LIMITS_REQUEST.maxGoal),
    placeholder: 'For example: Launch the new website in 6 weeks with a designer, two developers and a writer',
  })
  goal.value = preset.goal ?? ''
  const given = preset.tasks ?? ''
  const detail = h('select', { class: 'dlg-select', 'data-name': 'detail', 'aria-label': 'Level of detail' })
  for (const [key, d] of Object.entries(PLAN_DETAILS)) detail.append(h('option', { value: key }, d.label))
  detail.value = 'normal'
  const people = h('input', { type: 'text', class: 'dlg-input dlg-grow', 'data-name': 'people', 'aria-label': 'People (optional)', placeholder: 'Optional: Ana, Ben, Chloe', maxlength: '300' })
  const draftBtn = h('button', { class: 'as-btn as-primary', type: 'button', 'data-name': 'draft' }, 'Draft with AI')
  const stopBtn = h('button', { class: 'as-btn', type: 'button', 'data-name': 'stop' }, 'Stop')
  const getBtn = h('button', { class: 'as-btn', type: 'button', 'data-name': 'get-model' }, 'Download Planner')
  const aiNote = h('div', { class: 'dlg-more dlg-grow', 'data-name': 'ai-note', role: 'status' })
  const tasks = h('textarea', {
    class: 'dlg-text dlg-tasks', rows: '10', 'data-name': 'tasks', spellcheck: 'false', wrap: 'off',
    placeholder: '# Prepare\n1. Agree the goals | 2d\n2. Write the copy | 3d | after 1\n3. Go live | milestone | after 2',
  })
  tasks.value = given
  const summary = h('div', { class: 'dlg-result', 'data-name': 'plan-summary', role: 'status' })
  const notes = h('div', { class: 'dlg-more', 'data-name': 'plan-notes' })
  const start = h('input', { type: 'date', class: 'dlg-input dlg-date', 'data-name': 'start', 'aria-label': 'Start date' })
  const deadline = h('input', { type: 'date', class: 'dlg-input dlg-date', 'data-name': 'deadline', 'aria-label': 'Deadline (optional)' })
  const daysOff = h('input', { type: 'text', class: 'dlg-input dlg-grow', 'data-name': 'days-off', 'aria-label': 'Days off', placeholder: '2027-01-01, 2027-02-16', maxlength: '300' })
  let firstDay = defaultStart()
  let startChosen = false // the start date follows the working week until the user picks one
  start.value = isoOf(firstDay)
  const workDays = WEEK_DAYS.map((name, i) => {
    const box = h('input', { type: 'checkbox', 'data-name': `work-${i}`, 'aria-label': name })
    box.checked = i < 5
    return box
  })
  const weekend = (): string => cleanWeekend(workDays.map((b) => (b.checked ? '0' : '1')).join(''))
  const change = h('input', {
    type: 'text', class: 'dlg-input dlg-grow', 'data-name': 'change', 'aria-label': 'What should change?', maxlength: String(PLAN_LIMITS_REQUEST.maxChange),
    placeholder: 'What should change? e.g. add a testing step before launch',
  })
  const reviseBtn = h('button', { class: 'as-btn', type: 'button', 'data-name': 'revise' }, 'Revise')
  const backBtn = h('button', { class: 'as-btn', type: 'button', 'data-name': 'back' }, 'Previous draft')
  const reviseRow = h('div', { class: 'dlg-inline', 'data-name': 'revise-row' }, change, reviseBtn, backBtn)
  const earlier: string[] = [] // drafts a revision replaced, newest last

  const label = (text: string): HTMLSpanElement => h('span', { class: 'dlg-lbl' }, text)
  const body = h('div', {},
    h('label', { class: 'dlg-stack' }, h('span', { class: 'dlg-label' }, 'What needs doing?'), goal),
    h('div', { class: 'dlg-inline' }, label('Detail'), detail, label('People'), people),
    h('div', { class: 'dlg-inline' }, draftBtn, stopBtn, getBtn, aiNote),
    h('label', { class: 'dlg-stack' }, h('span', { class: 'dlg-label' }, 'Tasks (edit freely: name | days | after 1, 2 | owner)'), tasks),
    reviseRow, summary, notes,
    h('div', { class: 'dlg-inline' }, label('Start'), start, label('Deadline'), deadline, label('Days off'), daysOff),
    h('div', { class: 'dlg-inline' }, label('Working days'), ...workDays.map((box, i) => h('label', { class: 'dlg-day' }, box, WEEK_DAYS[i]))),
  )

  let planner: PlannerStatus | undefined
  let download: AiStatus['download']
  let drafting = false
  let drafted = given !== ''
  let message = '' // the outcome of the last draft, shown beside the button
  let closed = false
  let autoDraft = preset.autoDraft === true
  let parsed: ParsedPlan = { title: '', tasks: [], notes: [] }
  const unsubscribe: (() => void)[] = []

  const renderAi = (): void => {
    draftBtn.hidden = true
    stopBtn.hidden = !drafting
    getBtn.hidden = true
    reviseRow.hidden = drafting || !planner || !planner.installed || planner.fit === 'no' || tasks.value.trim() === ''
    backBtn.hidden = earlier.length === 0
    if (drafting) return // the draft writes the progress text itself
    const p = planner
    if (!p) { aiNote.textContent = 'This version has no Planner. Type the tasks below.'; return }
    if (p.fit === 'no') { aiNote.textContent = p.fitNote; return }
    if (!p.installed) {
      const dl = download?.id === p.id ? download : undefined
      if (dl && dl.phase !== 'failed') {
        aiNote.textContent = dl.phase === 'verifying' ? 'Checking the downloaded model\u2026'
          : `Downloading the Planner: ${gb(dl.received)} of ${gb(dl.total)} GB (${dl.total ? Math.floor((dl.received / dl.total) * 100) : 0}%)`
        return
      }
      getBtn.hidden = false
      getBtn.textContent = p.partialBytes > 0 ? 'Resume download' : `Download Planner (${gb(p.bytes)} GB)`
      aiNote.textContent = dl?.phase === 'failed' ? `The download failed: ${dl.error ?? 'unknown error'}` : `Drafting uses the Planner, a separate model (${p.modelName}). ${p.fitNote}`
      return
    }
    draftBtn.hidden = false
    draftBtn.textContent = drafted || tasks.value.trim() ? 'Draft again' : 'Draft with AI'
    aiNote.textContent = message || (p.fit === 'slow' ? p.fitNote : 'The Planner runs on this PC. Nothing is sent anywhere.')
  }

  const refresh = (): void => {
    parsed = parsePlan(tasks.value)
    const from = parseISODate(start.value) ?? firstDay
    const off = parseDateList(daysOff.value)
    const problems = [...parsed.notes]
    if (off.bad.length) problems.push(`Not a date: ${off.bad.join(', ')}. Write days off like 2027-01-31.`)
    notes.textContent = problems.length > 3 ? `${problems.slice(0, 3).join(' ')} And ${problems.length - 3} more.` : problems.join(' ')
    if (parsed.tasks.length === 0) {
      summary.textContent = 'No tasks yet: type one per line, or draft them with AI.'
      dialog.primary.disabled = true
      return
    }
    const sched = schedulePlan(parsed.tasks, from, off.dates, weekend())
    let text = describeSchedule(parsed, sched)
    const due = parseISODate(deadline.value)
    if (due !== null) {
      const check = deadlineCheck(sched.finish, due, off.dates, weekend())
      const days = `${check.days} working ${check.days === 1 ? 'day' : 'days'}`
      text += check.late ? ` Late by ${days}.` : ` On time, ${days} to spare.`
    }
    summary.textContent = text
    dialog.primary.disabled = drafting
  }

  /** Drafts from the goal, or with `how` given, rewrites the tasks in the box with that change. */
  const draft = async (how?: string): Promise<void> => {
    if (drafting || !planner) return
    const what = goal.value.trim()
    if (how === undefined && what.length < PLAN_LIMITS_REQUEST.minGoal) { message = 'Say what the plan is for in a sentence first.'; renderAi(); goal.focus(); return }
    if (how !== undefined && how === '') { message = 'Say what should change, for example "make it shorter".'; renderAi(); change.focus(); return }
    drafting = true
    message = ''
    const before = tasks.value
    const t0 = Date.now()
    let streamed = false
    tasks.readOnly = true
    aiNote.textContent = 'Starting the Planner\u2026'
    renderAi()
    refresh()
    const tick = setInterval(() => {
      if (!streamed) aiNote.textContent = planner?.phase === 'loading' ? `Loading the Planner (${seconds(t0)} s)\u2026` : `Thinking (${seconds(t0)} s)\u2026`
    }, 500)
    const stopListening = ai.onPlanProgress((p) => {
      streamed = true
      tasks.value = p.text
      tasks.scrollTop = tasks.scrollHeight
      const count = p.tasks === 0 ? '' : `: ${p.tasks} ${p.tasks === 1 ? 'task' : 'tasks'} so far`
      aiNote.textContent = `Drafting${count} (${seconds(t0)} s)`
    })
    let result: PlanResult
    try {
      const owners = how === undefined ? [] : parsePlan(before).tasks.map((t) => t.owner).filter(Boolean)
      result = await ai.generatePlan({
        goal: what, detail: detail.value as PlanDetail, people: splitPeople([people.value, ...owners].join(', ')),
        ...(how === undefined ? {} : { revise: { plan: before, change: how } }),
      })
    } catch (e) {
      result = { ok: false, error: e instanceof Error ? e.message : String(e), ms: 0 }
    } finally {
      stopListening()
      clearInterval(tick)
    }
    if (closed) return
    drafting = false
    tasks.readOnly = false
    if (result.ok && result.text) {
      const p = parsePlan(result.text)
      tasks.value = formatPlan(p)
      drafted = true
      if (how !== undefined) { earlier.push(before); change.value = '' }
      message = `${how === undefined ? 'Drafted' : 'Revised:'} ${p.tasks.length} tasks in ${Math.round(result.ms / 1000)} s. The days are estimates: check them.`
    } else if (result.canceled) {
      // half a revision would lose the rest of the plan, so a stopped one changes nothing
      tasks.value = how !== undefined ? before : streamed ? formatPlan(parsePlan(completeLines(tasks.value))) : before
      message = how !== undefined ? 'Stopped. The plan is as it was.' : 'Stopped. What was written so far is kept.'
    } else {
      tasks.value = before
      message = result.error ?? 'The draft failed.'
    }
    tasks.scrollTop = 0
    renderAi()
    refresh()
  }

  const dialog = openDialog({
    title: 'Plan work',
    body,
    primaryLabel: 'Create plan',
    wide: true,
    onPrimary: () => {
      refresh()
      if (drafting || parsed.tasks.length === 0) return false
      const outcome = writePlan(api, parsed, {
        title: parsed.title || titleFromGoal(goal.value),
        start: parseISODate(start.value) ?? firstDay,
        deadline: parseISODate(deadline.value) ?? undefined,
        daysOff: parseDateList(daysOff.value).dates,
        weekend: weekend(),
      })
      say(outcome.message + (outcome.undoSteps ? ` Press Ctrl+Z ${outcome.undoSteps} times to undo.` : ''), outcome.ok ? 'ok' : 'warn')
      return outcome.ok
    },
    onClose: () => {
      closed = true
      if (drafting) void ai.cancelPlan()
      unsubscribe.forEach((off) => off())
    },
  })
  dialog.root.querySelector('.dlg')?.classList.add('dlg-plan')

  let timer: ReturnType<typeof setTimeout> | undefined
  tasks.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { refresh(); renderAi() }, 120) })
  start.addEventListener('input', () => { startChosen = true })
  for (const el of [start, deadline, daysOff]) el.addEventListener('input', refresh)
  for (const box of workDays) {
    box.addEventListener('change', () => {
      if (!startChosen) { firstDay = defaultStart(weekend()); start.value = isoOf(firstDay) }
      refresh()
    })
  }
  reviseBtn.addEventListener('click', () => { void draft(change.value.trim()) })
  change.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    e.stopPropagation() // Enter revises; it must not press "Create plan"
    void draft(change.value.trim())
  })
  backBtn.addEventListener('click', () => {
    const last = earlier.pop()
    if (last === undefined) return
    tasks.value = last
    message = 'Back to the draft before the change.'
    renderAi()
    refresh()
  })
  draftBtn.addEventListener('click', () => { void draft() })
  stopBtn.addEventListener('click', () => { void ai.cancelPlan() })
  getBtn.addEventListener('click', () => {
    if (!planner) return
    void ai.downloadModel(planner.id).then((r) => { if (!r.ok) { aiNote.textContent = r.error ?? 'The download did not start.' } })
  })

  const applyStatus = (s: AiStatus): void => {
    if (closed) return
    planner = s.planner
    download = s.download
    renderAi()
    if (autoDraft && planner) {
      autoDraft = false
      if (planner.installed && planner.fit !== 'no' && goal.value.trim().length >= PLAN_LIMITS_REQUEST.minGoal) void draft()
    }
  }
  unsubscribe.push(ai.onStatus(applyStatus))
  void ai.getStatus().then(applyStatus)
  renderAi()
  refresh()
}

export function mountPlan(api: UniverAPI): { openDialog(preset?: PlanPreset): void } {
  mountPlanLinks(api)
  const open = (preset?: PlanPreset): void => openPlanDialog(api, preset)
  // No icon on purpose (see mountDataTools): the title is shown as the button text
  api.createMenu({
    id: 'as.plan-work', title: 'Work plan',
    tooltip: 'Work plan: turn a goal or a task list into a dated plan with a timeline (the AI drafts it on PCs with enough memory)',
    action: () => { open(); return true },
  }).appendTo(['ribbon.insert', 'ribbon.insert.media'])
  return { openDialog: open }
}
