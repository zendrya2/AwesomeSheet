// Unit checks for work plans (run: node scripts/test-plan.mjs): the text format, the schedule, the formulas of the plan sheet
// and the planner prompt. That the sheet formulas CALCULATE the same dates as schedulePlan is for a real-app test
// (scripts/e2e-plan.mjs, not written yet); here the formulas are pinned as text.
import assert from 'node:assert/strict'
import {
  PLAN_LIMITS, addWorkdays, buildPlanSheet, deadlineCheck, describeDate, describeSchedule, formatPlan, isoOf, networkDays,
  nextMonday, nextWeekStart, parseDateList, parseISODate, parsePlan, readLinks, schedulePlan, serialOf, startFormula, tidyReply, titleFromGoal, waitsInCircle, weekdayOf,
} from '../src/shared/plan.ts'
import { buildPlanPrompt, cleanPeople, planGrammar, splitPeople } from '../src/shared/planPrompt.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }
const MON = serialOf(2027, 1, 4)
const cell = (l, row, col) => l.cells.find((c) => c.row === row && c.col === col)

const BAKERY = `Plan: Bakery website launch
# Phase 1: Plan
1. Agree the pages and goals | 1 | after none
2. Collect photos and the menu | 3 | after none
# Build
3. Design the page layout | 4 | after 1
4. Build the pages | 5 | after 2, 3
# Launch
5. Test on phone and laptop | 2 | after 4
6. Website goes live | 0 | after 5`

// ------------------------------------------------------------------------------------------------ dates
t('dates: serial numbers, weekdays and ISO text', () => {
  assert.equal(serialOf(2026, 1, 5), 46027)
  assert.equal(weekdayOf(MON), 1)
  assert.equal(isoOf(MON), '2027-01-04')
  assert.equal(describeDate(MON), 'Mon 4 Jan 2027')
  assert.equal(parseISODate('2027-1-4'), MON)
  assert.equal(parseISODate('2027-02-30'), null)
  assert.equal(parseISODate('4 Jan 2027'), null)
  assert.deepEqual(parseDateList('2027-01-01, nope 2027-01-01 2027-04-02'), { dates: [serialOf(2027, 1, 1), serialOf(2027, 4, 2)], bad: ['nope'] })
  assert.equal(nextMonday(MON), MON)
  assert.equal(nextMonday(MON + 1), MON + 7)
  assert.equal(nextMonday(MON - 1), MON)
})
t('addWorkdays and networkDays follow Excel', () => {
  assert.equal(addWorkdays(MON, 0), MON)
  assert.equal(addWorkdays(MON, 4), MON + 4)
  assert.equal(addWorkdays(MON + 4, 1), MON + 7)
  assert.equal(addWorkdays(MON, 1, new Set([MON + 1])), MON + 2)
  assert.equal(networkDays(MON, MON + 4), 5)
  assert.equal(networkDays(MON, MON + 7), 6)
  assert.equal(networkDays(MON + 7, MON), -6)
  assert.equal(networkDays(MON + 5, MON + 6), 0)
})

// ------------------------------------------------------------------------------------------------ reading the text
t('parsePlan reads the format the planner writes', () => {
  const p = parsePlan(BAKERY)
  assert.equal(p.title, 'Bakery website launch')
  assert.deepEqual(p.notes, [])
  assert.deepEqual(p.tasks.map((x) => x.days), [1, 3, 4, 5, 2, 0])
  assert.deepEqual(p.tasks.map((x) => x.after), [[], [], [1], [2, 3], [4], [5]])
  assert.deepEqual(p.tasks.map((x) => x.phase), ['Plan', 'Plan', 'Build', 'Build', 'Launch', 'Launch'], 'the "Phase 1:" prefix is dropped')
})
t('formatPlan writes the clean form and it reads back the same', () => {
  const p = parsePlan(BAKERY)
  const text = formatPlan(p)
  assert.equal(text, [
    'Plan: Bakery website launch', '# Plan', '1. Agree the pages and goals | 1d', '2. Collect photos and the menu | 3d',
    '# Build', '3. Design the page layout | 4d | after 1', '4. Build the pages | 5d | after 2, 3',
    '# Launch', '5. Test on phone and laptop | 2d | after 4', '6. Website goes live | milestone | after 5',
  ].join('\n'))
  assert.deepEqual(parsePlan(text).tasks, p.tasks)
})
t('parsePlan is forgiving: names instead of numbers, weeks, owners, no numbering', () => {
  const p = parsePlan('Design the layout | 3 days\nWrite the copy. | 2d | owner Ana\nBuild the page | 1 week | after Design the layout, Write the copy\nLaunch | milestone | after 3')
  assert.deepEqual(p.tasks.map((x) => x.name), ['Design the layout', 'Write the copy', 'Build the page', 'Launch'])
  assert.deepEqual(p.tasks.map((x) => x.days), [3, 2, 5, 0])
  assert.equal(p.tasks[1].owner, 'Ana')
  assert.deepEqual(p.tasks[2].after, [1, 2])
  assert.deepEqual(p.tasks[3].after, [3])
  assert.deepEqual(p.notes, [])
  assert.equal(parsePlan('1. Write | 2d | Ana').tasks[0].owner, 'Ana', 'a bare fourth field is the owner')
  assert.equal(parsePlan('1. Write | 2 | after none | Ana').tasks[0].owner, 'Ana')
})
t('parsePlan reports what it had to change', () => {
  const p = parsePlan('1. A | 2\n2. B | 2 | after 9\n3. C | after 3\n4. D | 400 | after 1\n5. E | 0.4\n6. F | after 7\n7. G | after 6')
  const said = (re) => p.notes.some((x) => re.test(x))
  assert.ok(said(/after 9/), 'a link to a task that does not exist')
  assert.ok(said(/cannot wait for itself/), 'a task waiting for itself')
  assert.ok(said(/Line 3 has no number of days/), 'no days given')
  assert.ok(said(/400 days/), 'too many days')
  assert.ok(said(/Tasks 7 and 6 would wait for each other/), 'a loop')
  assert.deepEqual(p.tasks.map((x) => x.days), [2, 2, 1, 60, 1, 1, 1])
  assert.deepEqual(p.tasks[5].after, [7])
  assert.deepEqual(p.tasks[6].after, [], 'the link that closed the loop is gone')
  assert.deepEqual(p.tasks[1].after, [])
})
t('parsePlan: typed numbers are ids when every line has its own, else the position of the line', () => {
  const kept = parsePlan('1. A | 1\n2. B | 1 | after 1\n4. C | 1 | after 2\n5. D | 1 | after 4')
  assert.deepEqual(kept.tasks.map((x) => x.after), [[], [1], [2], [3]], 'after a deleted line the links still point at the same tasks')
  assert.deepEqual(kept.notes, [])
  const mixed = parsePlan('1. A | 1\nB | 1\n2. C | 1 | after 1')
  assert.ok(mixed.notes.some((x) => /count the lines from the top/.test(x)))
})
t('parsePlan: limits and empty text', () => {
  const many = parsePlan(Array.from({ length: 45 }, (_, i) => `Task ${i + 1} | 1`).join('\n'))
  assert.equal(many.tasks.length, PLAN_LIMITS.maxTasks)
  assert.ok(many.notes.some((x) => /first 40/.test(x)))
  const long = parsePlan(`1. ${'x'.repeat(120)} | 1`)
  assert.equal(long.tasks[0].name.length, PLAN_LIMITS.maxNameLength)
  assert.ok(long.notes.length === 1)
  assert.deepEqual(parsePlan(''), { title: '', tasks: [], notes: [] })
  assert.equal(parsePlan('# Phase 2 - Test\n1. A | 1').tasks[0].phase, 'Test')
})

// ------------------------------------------------------------------------------------------------ the schedule
const FOUR = parsePlan('1. A | 2\n2. B | 3 | after 1\n3. C | 1 | after 1\n4. D | milestone | after 2, 3').tasks
t('schedulePlan: dates, a milestone and the longest chain', () => {
  const s = schedulePlan(FOUR, MON)
  assert.deepEqual(s.start, [MON, MON + 2, MON + 2, MON + 4])
  assert.deepEqual(s.end, [MON + 1, MON + 4, MON + 2, MON + 4])
  assert.equal(s.finish, MON + 4)
  assert.equal(s.workingDays, 5)
  assert.deepEqual(s.chain, [1, 2, 4])
  assert.equal(describeSchedule({ tasks: FOUR }, s), '4 tasks, finishing Fri 8 Jan 2027 (5 working days). Longest chain: 1 \u2192 2 \u2192 4.')
})
t('schedulePlan: weekends and days off', () => {
  const one = parsePlan('1. A | 3').tasks
  const thu = schedulePlan(one, MON + 3)
  assert.deepEqual([thu.start[0], thu.end[0]], [MON + 3, MON + 7], 'Thursday, Friday, Monday')
  assert.equal(schedulePlan(one, MON + 5).start[0], MON + 7, 'a plan that starts on a Saturday starts on Monday')
  assert.equal(schedulePlan(parsePlan('1. A | 2').tasks, MON, [MON + 1]).end[0], MON + 2, 'Tuesday is a day off')
  assert.equal(schedulePlan(parsePlan('1. A | 2').tasks, MON, [MON]).start[0], MON + 1, 'a start on a day off moves to the next day')
  assert.equal(schedulePlan([], MON).finish, MON)
})
t('deadlineCheck', () => {
  assert.deepEqual(deadlineCheck(MON + 4, MON + 7), { late: false, days: 1 })
  assert.deepEqual(deadlineCheck(MON + 4, MON + 4), { late: false, days: 0 })
  assert.deepEqual(deadlineCheck(MON + 7, MON + 4), { late: true, days: 1 })
})

// ------------------------------------------------------------------------------------------------ the sheet
t('buildPlanSheet: the top block and the formulas', () => {
  const L = buildPlanSheet({ tasks: FOUR }, { title: 'My plan', start: MON })
  assert.equal(L.firstTaskRow, 7)
  assert.equal(L.lastTaskRow, 10)
  assert.equal(L.lastReadRow, 30)
  assert.equal(cell(L, 0, 1).v, 'My plan')
  assert.deepEqual([cell(L, 1, 2).style, cell(L, 1, 2).v, cell(L, 1, 2).fmt], ['input', MON, 'ddd d mmm yyyy'])
  assert.equal(cell(L, 2, 2).v, '', 'no deadline: an empty input')
  assert.equal(cell(L, 1, 7).f, '=MAX(H8:H31)')
  assert.equal(cell(L, 2, 7).f, '=NETWORKDAYS($C$2,H2,$C$4:$I$4)')
  assert.match(cell(L, 4, 7).f, /^=IF\(COUNTA\(B8:B31\)=0,0,COUNTIF\(I8:I31,"Done"\)\/COUNTA\(B8:B31\)\)$/)
  assert.match(cell(L, 4, 1).f, /^=IF\(C3="","",IF\(H2<=C3,/)
  const OFF = '$C$4:$I$4'
  assert.equal(cell(L, 7, 6).f, `=WORKDAY($C$2-1,1,${OFF})`)
  assert.equal(cell(L, 7, 7).f, `=IF($E8=0,G8,WORKDAY(G8,$E8-1,${OFF}))`)
  assert.equal(cell(L, 8, 6).f, `=IF($E9=0,H8,WORKDAY(H8,1,${OFF}))`)
  assert.equal(cell(L, 10, 6).f, `=IF($E11=0,MAX(H9,H10),WORKDAY(MAX(H9,H10),1,${OFF}))`)
  assert.equal(cell(L, 10, 4).v, 0, 'the milestone has 0 days')
  assert.equal(cell(L, 8, 5).v, 1, 'one link is a number')
  assert.equal(cell(L, 10, 5).v, '2 & 3', 'several are text that does not read as a number')
  assert.equal(cell(L, 7, 8).v, 'Not started')
})
t('buildPlanSheet: the timeline, rules and size', () => {
  const L = buildPlanSheet({ tasks: FOUR }, { title: 'My plan', start: MON, deadline: MON + 7, daysOff: [MON + 1] })
  assert.equal(L.weeks, 4)
  assert.equal(L.cols, 14)
  assert.equal(cell(L, 6, 10).f, '=$C$2-WEEKDAY($C$2,2)+1')
  assert.equal(cell(L, 6, 11).f, '=K7+7')
  assert.equal(cell(L, 7, 10).f, '=IF(AND(ISNUMBER($G8),$G8<=K$7+6,$H8>=K$7),IF($E8=0,"\u25C6","\u2588\u2588\u2588\u2588\u2588"),"")', 'a bar formula in each week')
  assert.ok(cell(L, 10, 13).f.startsWith('=IF(AND(ISNUMBER($G11),$G11<=N$7+6'))
  assert.equal(cell(L, 11, 10), undefined, 'no bars below the tasks')
  assert.deepEqual(L.statusRange, [7, 8, 30, 8])
  assert.deepEqual(L.statusList, ['Not started', 'In progress', 'Done', 'Blocked'])
  assert.deepEqual(L.freeze, { rows: 7, cols: 2 })
  assert.equal(cell(L, 2, 2).v, MON + 7, 'the deadline is written')
  assert.equal(cell(L, 3, 2).v, MON + 1, 'and the first day off')
  assert.equal(cell(L, 3, 3).v, '', 'the other day-off cells are empty inputs')
  assert.equal(L.widths[1], 230)
  assert.ok(L.widths[6] >= 128 && L.widths[7] >= 128, 'dates with two-digit days fit')
  assert.equal(L.widths[10], 46)
  const keys = L.cells.map((c) => `${c.row},${c.col}`)
  assert.equal(new Set(keys).size, keys.length, 'no cell is written twice')
  assert.ok(L.cells.every((c) => c.row < L.rows && c.col < L.cols), 'every cell is inside the announced size')
})
t('buildPlanSheet: a long plan gets at most a year of weeks', () => {
  const chain = parsePlan(Array.from({ length: 40 }, (_, i) => `${i + 1}. T${i + 1} | 20${i ? ` | after ${i}` : ''}`).join('\n')).tasks
  const L = buildPlanSheet({ tasks: chain }, { title: 'Long', start: MON })
  assert.equal(L.weeks, 52)
  assert.equal(L.lastTaskRow, 46)
})
t('titleFromGoal', () => {
  assert.equal(titleFromGoal('launch the new site.'), 'Launch the new site')
  assert.equal(titleFromGoal('   '), 'Work plan')
  assert.equal(titleFromGoal('x'.repeat(100)).length, 60)
})

// ------------------------------------------------------------------------------------------------ the prompt and grammar
t('planner prompt and grammar', () => {
  assert.equal(buildPlanPrompt({ goal: '  Launch   the site ', detail: 'outline', people: [] }), 'Goal: Launch the site About 10 tasks.')
  assert.equal(buildPlanPrompt({ goal: 'x', detail: 'normal', people: ['Ana', 'Ben'] }), 'Goal: x About 18 tasks.\nPeople: Ana, Ben. Give every task one of these people as its owner.')
  assert.deepEqual(cleanPeople(['Ana', 'ana', ' Ben "the boss" ', '', 'C|D']), ['Ana', 'Ben the boss', 'C D'])
  assert.deepEqual(splitPeople('Ana, Ben and Chloe'), ['Ana', 'Ben', 'Chloe'])
  assert.deepEqual(splitPeople('Sandra & Alexander'), ['Sandra', 'Alexander'])
  const plain = planGrammar()
  assert.match(plain, /^root ::= title phase\+\n/)
  assert.match(plain, /task ::= id "\. " name " \| " days " \| after " deps "\\n"\n/)
  assert.match(plain, /id ::= \[1-9\] \[0-9\]\?/)
  assert.match(planGrammar(['Ana', 'Ben']), /deps " \| " \("Ana" \| "Ben"\) "\\n"/, 'with people, every task ends with one of their names')
})

// ------------------------------------------------------------------------------------------------ working week and links
t('another working week: the schedule and the formulas use it', () => {
  const plan = parsePlan('1. A | 2d\n2. B | 3d | after 1')
  const sunday = serialOf(2027, 1, 3)
  assert.equal(nextWeekStart(serialOf(2027, 1, 1), '0000110'), sunday, 'from a Friday, a Sunday-to-Thursday week starts on Sunday')
  assert.equal(nextWeekStart(serialOf(2027, 1, 1)), MON, 'and the usual week on Monday')
  const s = schedulePlan(plan.tasks, sunday, [], '0000110')
  assert.deepEqual(s.start, [sunday, serialOf(2027, 1, 5)])
  assert.deepEqual(s.end, [MON, serialOf(2027, 1, 7)], 'Friday and Saturday are not worked')
  const sheet = buildPlanSheet(plan, { title: 'T', start: sunday, weekend: '0000110' })
  assert.equal(cell(sheet, 7, 6).f, '=WORKDAY.INTL($C$2-1,1,"0000110",$C$4:$I$4)')
  assert.equal(cell(sheet, 6, 10).f, '=$C$2-MOD(WEEKDAY($C$2)-1,7)', 'the timeline weeks begin on Sunday')
  assert.equal(cell(buildPlanSheet(plan, { title: 'T', start: MON }), 7, 6).f, '=WORKDAY($C$2-1,1,$C$4:$I$4)', 'Monday to Friday keeps the plain functions')
  assert.equal(schedulePlan(plan.tasks, MON, [], '1111111').finish, schedulePlan(plan.tasks, MON).finish, 'a week with no working day falls back to the usual one')
})

t('a rewritten plan that runs on is cut and its copies joined', () => {
  const before = '1. Pack | 2d\n2. Move | 1d | after 1\n3. Done | milestone | after 2'
  const reply = 'Plan: Move\n1. Pack | 2d\n2. Test network | 1d | after 1\n3. Move | 1d | after 2\n4. Done | milestone | after 3\n5. Check again | 1d | after 4\n6. Done | milestone | after 5'
  assert.equal(tidyReply(reply, before), 'Plan: Move\n1. Pack | 2d\n2. Test network | 1d | after 1\n3. Move | 1d | after 2\n4. Done | milestone | after 3')
  assert.equal(tidyReply('1. A | 1d\n2. B | 1d | after 1\n3. A | 1d\n4. C | 1d | after 3'), '1. A | 1d\n2. B | 1d | after 1\n3. C | 1d | after 1')
})

t('an edited "After" cell: numbers, names, unknown ones and circles', () => {
  const tasks = [{ id: 1, name: 'Agree scope', after: '' }, { id: 2, name: 'Choose office', after: '1' }, { id: 3, name: 'Book movers', after: '2' }, { id: 4, name: 'Pack', after: '' }]
  assert.deepEqual(readLinks('1 & 3', tasks, 4), { ids: [1, 3], unknown: [] })
  assert.deepEqual(readLinks('after 1, 3', tasks, 4), { ids: [1, 3], unknown: [] })
  assert.deepEqual(readLinks('2 3', tasks, 4), { ids: [2, 3], unknown: [] })
  assert.deepEqual(readLinks('choose office and Book', tasks, 4), { ids: [2, 3], unknown: [] })
  assert.deepEqual(readLinks('9', tasks, 4), { ids: [], unknown: ['9'] })
  assert.deepEqual(readLinks('none', tasks, 4), { ids: [], unknown: [] })
  assert.deepEqual(readLinks('4', tasks, 4), { ids: [], unknown: ['4'] }, 'a task cannot wait for itself')
  assert.equal(waitsInCircle(1, [3], tasks), 3, '1 after 3 after 2 after 1')
  assert.equal(waitsInCircle(4, [3], tasks), null)
  assert.equal(startFormula(['H9', 'H11'], '$E12', '$C$2', '$C$4:$I$4'), '=IF($E12=0,MAX(H9,H11),WORKDAY(MAX(H9,H11),1,$C$4:$I$4))')
})

console.log(`plan checks passed (${n})`)
