// Unit test of "Check my data" (ADR-0051): node --experimental-strip-types scripts/test-check.mjs
import assert from 'node:assert/strict'
import { checkTable, planFix } from '../src/shared/check.ts'
import { setRegion, getRegion } from '../src/shared/infer.ts'
import { parseIntent } from '../src/shared/intent.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }
setRegion({ ...getRegion(), dayFirst: false, decimal: '.' })

const headers = ['Name', 'Email', 'City', 'Signup Date', 'Spend', 'Invoice No', 'Phone']
const row = (...v) => v.map((x) => (x && typeof x === 'object' ? x : { v: x }))
const table = (rows, heads = headers) => ({ headers: heads, rows, firstColumn: 0, firstRow: 2 })
const messy = () => table([
  row('  john  SMITH ', 'john@example.com', 'NY', '2025-03-26', '$6,320', '007', '+447700900123'),
  row('MARY JONES', 'mary@example.com', 'New York', '1/14/2025', '$9,740', '008', '+447700900124'),
  row('Ahmed Khan', 'ahmed@example.com', 'new york ', 'April 1, 2025', '$80', '009', '+447700900125'),
  row(null, null, null, null, null, null, null),
  row('Mei Wong', 'mei@example.com', 'Boston', '2025-05-02', '$1,000', '010', '+447700900126'),
  row('Tom Brown', 'mei@example.com', 'boston', '2025-06-03', '$12', '011', '+447700900127'),
  row('mei wong', 'MEI@example.com', 'BOSTON', '2025-05-02', '$1,000', '010', '+447700900126'),
  row('Sara Patel', 'sara@example.com', 'New York', '2025-07-04', { v: 55 }, '012', '+447700900128'),
  row('Liam Novak', 'liam@example.com', 'Boston', '2025-08-05', '$70', '013', '+447700900129'),
])
const ids = (findings) => findings.map((f) => f.id)
const get = (findings, id) => findings.find((f) => f.id === id)
const defaults = (findings) => new Set(findings.filter((f) => f.fix && f.on).map((f) => f.id))
/** The table after a fix, as plain values (dates as shown format + serial). */
const apply = (source, fix) => {
  const rows = source.rows.map((r) => r.map((c) => ({ ...c })))
  for (const e of fix.edits) rows[e.row][e.col] = { ...e.cell }
  return rows.filter((_, i) => !fix.remove.includes(i))
}
const column = (rows, col) => rows.map((r) => r[col].v)

t('finds what is wrong, and ticks only what cannot lose anything', () => {
  const found = checkTable(messy())
  assert.deepEqual(ids(found), ['emptyRows', 'duplicates', 'spaces:0', 'capitals:0', 'repeats:1', 'spaces:2', 'spelling:2:newyork', 'spelling:2:boston', 'spelling:2:ny>newyork', 'dates:3', 'numbers:4'])
  assert.deepEqual([...defaults(found)], ['emptyRows', 'spaces:0', 'capitals:0', 'spaces:2', 'spelling:2:newyork', 'spelling:2:boston', 'dates:3', 'numbers:4'])
  assert.equal(get(found, 'duplicates').on, false, 'deleting rows is never ticked for you')
  assert.equal(get(found, 'spelling:2:ny>newyork').on, false, 'nor is a guess')
  assert.equal(get(found, 'emptyRows').detail, 'Row 5')
  assert.match(get(found, 'duplicates').detail, /^Row 8\./, 'the same person, written differently')
  assert.equal(get(found, 'repeats:1').fix, false, 'a repeated email on rows that differ is only reported')
})

t('codes, phone numbers and short capitals are left alone', () => {
  const found = checkTable(messy())
  assert.ok(!ids(found).some((id) => id.startsWith('numbers:5') || id.startsWith('numbers:6')), 'invoice numbers and phones stay text')
  const firms = table([row('IBM'), row('AJ'), row('ACME LTD'), row('Zed')], ['Name'])
  assert.deepEqual(get(checkTable(firms), 'capitals:0').rows, [2])
  assert.equal(checkTable(table([row('007'), row('010'), row('123')], ['Agent'])).length, 0, 'leading zeros')
})

t('the ticked fixes, and nothing else', () => {
  const source = messy()
  const found = checkTable(source)
  const out = apply(source, planFix(source, found, defaults(found)))
  assert.equal(out.length, 8, 'the empty row went, the duplicate stayed')
  assert.deepEqual(column(out, 0).slice(0, 3), ['John Smith', 'Mary Jones', 'Ahmed Khan'])
  assert.deepEqual(column(out, 2), ['NY', 'New York', 'New York', 'Boston', 'Boston', 'Boston', 'New York', 'Boston'])
  assert.deepEqual(column(out, 4), [6320, 9740, 80, 1000, 12, 1000, 55, 70])
  assert.equal(out[0][3].v, 45742, '26 March 2025')
  assert.equal(out[2][3].v, 45748, '1 April 2025')
  assert.ok(out.every((r) => r[3].fmt === 'yyyy-mm-dd'), 'one way of writing them')
  assert.deepEqual(column(out, 5), ['007', '008', '009', '010', '011', '010', '012', '013'])
})

t('ticking the rest: the duplicate goes and NY joins New York', () => {
  const source = messy()
  const found = checkTable(source)
  const out = apply(source, planFix(source, found, new Set(found.filter((f) => f.fix).map((f) => f.id))))
  assert.equal(out.length, 7)
  assert.equal(out[0][2].v, 'New York')
  assert.deepEqual(column(out, 1).filter((v) => /^mei/i.test(v)), ['mei@example.com', 'mei@example.com'])
})

t('a different spelling can be picked', () => {
  const source = messy()
  const found = checkTable(source)
  const out = apply(source, planFix(source, found, new Set(['spelling:2:boston']), { 'spelling:2:boston': 'BOSTON' }))
  assert.deepEqual(column(out, 2).filter((v) => /^boston$/i.test(String(v).trim())), ['BOSTON', 'BOSTON', 'BOSTON', 'BOSTON'])
})

t('choices about the same name build on each other', () => {
  const source = messy()
  const found = checkTable(source)
  const both = new Set(['spelling:2:newyork', 'spelling:2:ny>newyork'])
  const york = (picks) => column(apply(source, planFix(source, found, both, picks)), 2).filter((v) => v && /york|ny/i.test(v))
  assert.deepEqual(york({ 'spelling:2:ny>newyork': 'NY' }), ['NY', 'NY', 'NY', 'NY'])
  assert.deepEqual(york({ 'spelling:2:newyork': 'new york' }), ['new york', 'new york', 'new york', 'new york'])
})

t('dots between digits count', () => {
  const found = checkTable(table([row('v1.5'), row('v15'), row('v1.5'), row('v15'), row('H.R.'), row('HR'), row('HR')], ['Team']))
  assert.deepEqual(ids(found).filter((id) => id.startsWith('spelling')), ['spelling:0:hr'])
})

t('a report that names each group once can be filled down; a mostly empty column is not mentioned', () => {
  const report = table([row('North', 1), row(null, 2), row(null, 3), row('South', 4), row(null, 5), row(null, 6)], ['Region', 'Units'])
  const found = checkTable(report)
  assert.equal(get(found, 'blanks:0').on, false)
  assert.deepEqual(column(apply(report, planFix(report, found, new Set(['blanks:0']))), 0), ['North', 'North', 'North', 'South', 'South', 'South'])
  assert.deepEqual(checkTable(table([row('Ann', 'called twice'), row('Bob', null), row('Cid', null), row('Dee', null)], ['Name', 'Notes'])), [])
})

t('a blank row above a second table is not ticked', () => {
  const gap = (rows) => get(checkTable(table(rows, ['Name', 'Units'])), 'emptyRows')
  const stacked = gap([row('Ann', 5), row('Bob', 7), row('Cid', 9), row(null, null), row('Region', 'Target'), row('North', 100)])
  assert.equal(stacked.on, false)
  assert.match(stacked.detail, /second table/)
  assert.equal(gap([row('Ann', 5), row(null, null), row('Bob', 7)]).on, true)
  assert.equal(gap([row('Ann', 'ok'), row(null, null), row('Bob', 'late')]).on, true)
})

t('headings written like_this or likeThis are read as words', () => {
  const found = checkTable(table([row('5551234567', '90210', '42'), row('5557654321', '10001', '43')], ['phone_number', 'zipCode', 'customer_id']))
  assert.deepEqual(ids(found), [])
  assert.deepEqual(get(checkTable(table([row('LEE'), row('SMITH'), row('AJ')], ['last_name'])), 'capitals:0').rows, [0, 1])
})

t('a date that reads two ways is asked about', () => {
  const source = table([row('3/4/2025'), row('5/6/2025')], ['When'])
  const found = checkTable(source)
  const date = get(found, 'dates:0')
  assert.deepEqual(date.choice.options.map((o) => o.label), ['3/4 means 3 April', '3/4 means March 4'])
  assert.equal(date.choice.value, 'mdy', 'this region')
  assert.equal(apply(source, planFix(source, found, defaults(found)))[0][0].v, 45720, 'March 4')
  assert.equal(apply(source, planFix(source, found, defaults(found), { 'dates:0': 'dmy' }))[0][0].v, 45750, '3 April')
})

t('the column itself settles which way round, and a column written both ways is not guessed', () => {
  const dayFirst = table([row('3/4/2025'), row('25/6/2025')], ['When'])
  const found = checkTable(dayFirst)
  assert.equal(get(found, 'dates:0').choice.value, 'dmy')
  assert.equal(apply(dayFirst, planFix(dayFirst, found, defaults(found)))[0][0].v, 45750)
  const both = table([row('13/4/2025'), row('4/13/2025'), row('2025-01-02'), row('2025-01-03'), row('2025-01-04'), row('2025-01-05'), row('2025-01-06')], ['When'])
  const mixed = checkTable(both)
  const out = apply(both, planFix(both, mixed, defaults(mixed)))
  assert.deepEqual(column(out, 0).slice(0, 2), ['13/4/2025', '4/13/2025'])
  assert.equal(typeof out[2][0].v, 'number')
})

t('formulas and rich text are never rewritten', () => {
  const source = table([row({ v: ' Ann ', locked: true }), row(' Bob '), row('Cid')], ['Name'])
  const found = checkTable(source)
  assert.deepEqual(planFix(source, found, defaults(found)).edits, [{ row: 1, col: 0, cell: { v: 'Bob' } }])
})

t('blanks are filled only when asked, and only in a column of categories', () => {
  const source = table([row('North', 1), row(null, 2), row('South', 3), row(null, 4), row('North', null), row('South', 6)], ['Region', 'Units'])
  const found = checkTable(source)
  assert.equal(get(found, 'blanks:0').on, false)
  assert.equal(get(found, 'blanks:1').fix, false, 'a missing number is not the one above')
  assert.deepEqual(planFix(source, found, defaults(found)).edits, [])
  assert.deepEqual(column(apply(source, planFix(source, found, new Set(['blanks:0']))), 0), ['North', 'North', 'South', 'South', 'North', 'South'])
})

t('a tidy table has nothing to fix', () => {
  const clean = table([row('Ann', { v: 5 }), row('Bob', { v: 7 })], ['Name', 'Units'])
  assert.deepEqual(checkTable(clean), [])
})

t('asked for in words, without taking over other requests', () => {
  const is = (text, kind) => assert.equal(parseIntent(text, ['Name', 'City'])?.kind, kind, text)
  is('check my data', 'check')
  is('Can you check this sheet for errors?', 'check')
  is('clean up this data', 'check')
  is("what's wrong with my spreadsheet?", 'check')
  is('this export is a mess, can you clean it up?', 'check')
  is('clean up the extra spaces', 'clean')
  is('remove duplicates', 'dedupe')
  assert.notEqual(parseIntent('check my formula', ['Name'])?.kind, 'check')
  assert.notEqual(parseIntent('what is wrong with this formula?', ['Name'])?.kind, 'check')
  assert.notEqual(parseIntent('clean up the names', ['Name'])?.kind, 'check')
})

console.log(`\n${n} data check checks passed`)
