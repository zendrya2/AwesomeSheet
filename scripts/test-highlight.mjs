// Unit test of highlighting by request (ADR-0046): node --experimental-strip-types scripts/test-highlight.mjs
import assert from 'node:assert/strict'
import { planHighlight } from '../src/shared/highlight.ts'
import { parseIntent } from '../src/shared/intent.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }

const headers = ['Name', 'Region', 'Units', 'Sales', 'Status', 'Date']
// data rows 2 to 5; dates are 2024-01-01, 2025-01-01, 2026-01-01, 2026-01-02
const table = { row: 1, col: 0, columns: [
  { header: 'Name', values: ['Ann', 'Bob', 'Cid', 'Ann'], isDate: false },
  { header: 'Region', values: ['North', 'South', 'North', 'East'], isDate: false },
  { header: 'Units', values: [5, 120, 80, 200], isDate: false },
  { header: 'Sales', values: [50, -3, 800, 2000], isDate: false },
  { header: 'Status', values: ['done', 'open', 'Done', null], isDate: false },
  { header: 'Date', values: [45292, 45658, 46023, 46024], isDate: true },
] }

const intent = (text) => {
  const i = parseIntent(text, headers)
  assert.equal(i?.kind, 'highlight', `${text}: ${JSON.stringify(i)}`)
  return i
}
const plan = (text, more = {}) => {
  const p = planHighlight(intent(text), { ...table, ...more })
  assert.ok(!p.error, `${text}: ${p.error}`)
  return p
}
const cells = (col) => [1, col, 4, 1]
const rows = [1, 0, 4, 6]

t('a comparison on a named column colours that column, with a rule Excel knows', () => {
  assert.deepEqual(plan('highlight units over 100'), { ranges: [cells(2)], rows: false, rule: { type: 'number', op: 'gt', value: 100 }, matched: 2, words: 'Units over 100' })
  assert.deepEqual(plan('highlight units between 50 and 150').rule, { type: 'between', value: 50, value2: 150 })
  assert.deepEqual(plan('highlight units that are greater than or equal to 80').rule, { type: 'number', op: 'ge', value: 80 })
  assert.deepEqual(plan('highlight column C over 100').ranges, [cells(2)])
  assert.deepEqual(plan('highlight values over 100 in column C').words, 'Units over 100')
})

t('no column named: every column of numbers, not the dates', () => {
  const p = plan('color cells over 100 red')
  assert.deepEqual([p.ranges, p.matched], [[cells(2), cells(3)], 4])
  assert.equal(intent('color cells over 100 red').color, 'red')
  assert.deepEqual(plan('highlight negative numbers in red').rule, { type: 'number', op: 'lt', value: 0 })
})

t('text: a value on its own, a column and its value, part of a text', () => {
  assert.deepEqual(plan('highlight North').rule, { type: 'textEquals', value: 'North' })
  assert.deepEqual(plan('highlight names containing "an"').rule, { type: 'textContains', value: 'an' })
  assert.equal(plan('highlight names containing "an"').matched, 2)
})

t('whole rows are a formula on the row', () => {
  const p = plan('highlight rows where status is done in green')
  assert.deepEqual([p.ranges, p.rule.formula, p.matched], [[rows], '$E2="done"', 2])
  assert.equal(plan('highlight rows where region is not north').rule.formula, '$B2<>"North"')
  assert.equal(plan('highlight rows with date in 2026').rule.formula, 'AND(ISNUMBER($F2),$F2>=DATE(2026,1,1),$F2<DATE(2027,1,1))')
  // two columns can only mean rows
  assert.equal(plan('highlight region is north and units over 50').rule.formula, 'AND($B2="North",ISNUMBER($C2),$C2>50)')
})

t('top, bottom, average, duplicates and blanks', () => {
  assert.deepEqual(plan('highlight the top 2 sales').rule, { type: 'rank', bottom: false, percent: false, count: 2 })
  assert.equal(plan('highlight the highest value in column D').words, 'the highest Sales')
  assert.equal(plan('highlight the top 2 products by units').rule.formula, 'AND(ISNUMBER($C2),$C2>=LARGE($C$2:$C$5,MIN(2,COUNT($C$2:$C$5))))')
  assert.equal(plan('highlight sales above average').rule.formula, 'AND(ISNUMBER($D2),$D2>AVERAGE($D$2:$D$5))')
  assert.equal(plan('highlight duplicates in column A').matched, 2)
  assert.equal(plan('highlight duplicates', { active: 0 }).words, 'repeated values in Name')
  assert.equal(plan('highlight blank cells').matched, 1)
})

t('what cannot be read is said, never guessed', () => {
  assert.match(planHighlight(intent('highlight purple unicorns'), table).error, /could not match "unicorns"/)
  assert.match(planHighlight(intent('highlight the cells'), table).error, /Say which cells/)
  assert.match(planHighlight(intent('highlight the top 3'), table).error, /Say which column/)
  assert.match(planHighlight(intent('highlight column Z over 1'), table).error, /not part of the table/)
})

t('other requests are not taken for highlighting', () => {
  assert.deepEqual(intent('highlight the header row blue'), { kind: 'highlight', test: 'header', color: 'blue' })
  assert.equal(intent('highlight column B').test, 'column')
  assert.equal(intent('highlight rows where colour is red').color, undefined)
  assert.equal(intent('remove highlighting').test, 'clear')
  assert.equal(intent('clear the conditional formatting').test, 'clear')
  assert.equal(intent('remove the duplicate highlighting').test, 'clear', 'not Remove Duplicates')
  assert.notEqual(parseIntent('color the chart red', headers)?.kind, 'highlight')
  assert.equal(parseIntent('remove duplicates', headers).kind, 'dedupe')
  assert.equal(parseIntent('total units in the north region', headers), null)
})

console.log(`\n${n} highlight checks passed`)
