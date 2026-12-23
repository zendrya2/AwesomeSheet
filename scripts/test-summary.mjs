// Unit checks for summary tables (run: node scripts/test-summary.mjs). They pin the exact formulas that are written and
// the layout of the table. That the formulas CALCULATE the right numbers is checked in the real app (scripts/e2e-charts.mjs).
import assert from 'node:assert/strict'
import { readConditions } from '../src/shared/condition.ts'
import { buildSummary, chooseValueFormat, distinctLabels, needsSafeCriteria, summaryTitle, uniqueSheetName } from '../src/shared/summary.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }

// the data: A = Region, B = Product, C = Units, in rows 2 to 41 (0-based 1 to 40); the table goes to E1
const source = { prefix: '', firstRow: 1, lastRow: 40, rowCol: 0, colCol: 1, valueCol: 2 }
const names = { rowField: 'Region', colField: 'Product', valueField: 'Units' }
const base = { fn: 'sum', source: { ...source, colCol: undefined }, names: { rowField: 'Region', valueField: 'Units' }, rowCount: 3, colCount: 0, at: { row: 0, col: 4 }, safe: false }
const at = (layout, row, col) => layout.cells.find((c) => c.row === row && c.col === col)
const R = '$A$2:$A$41'; const C = '$B$2:$B$41'; const V = '$C$2:$C$41'

// ------------------------------------------------------------------------------------------------ helpers
t('distinctLabels: case ignored, blanks dropped, numbers before text, sorted', () => {
  assert.deepEqual(distinctLabels(['north', 'South', 'North', null, '', 'east', undefined]), ['east', 'north', 'South'])
  assert.deepEqual(distinctLabels([2024, 'b', 2023, 'A', 2024]), [2023, 2024, 'A', 'b'])
  assert.deepEqual(distinctLabels([5, '5']), [5, '5'], 'the number 5 and the text "5" are different values, as in UNIQUE')
  assert.deepEqual(distinctLabels([true, false, true]), ['FALSE', 'TRUE'])
  assert.deepEqual(distinctLabels([]), [])
})
t('needsSafeCriteria: labels that look like conditions or wildcards', () => {
  for (const bad of ['>65', '<18', '=x', 'N*', 'a?b']) assert.equal(needsSafeCriteria([bad]), true, bad)
  for (const fine of ['North', 'Q&A', 'R/D', '65+', '18-30', 'a b', 'a~b']) assert.equal(needsSafeCriteria([fine]), false, fine)
  assert.equal(needsSafeCriteria([1, 2, 3]), false)
  assert.equal(needsSafeCriteria(['ok', '>no']), true)
})
t('uniqueSheetName', () => {
  assert.equal(uniqueSheetName('Summary', ['Sheet1']), 'Summary')
  assert.equal(uniqueSheetName('Summary', ['Sheet1', 'summary']), 'Summary 2')
  assert.equal(uniqueSheetName('Summary', ['Summary', 'Summary 2']), 'Summary 3')
  const long = 'x'.repeat(31)
  const name = uniqueSheetName(long, [long])
  assert.equal(name.length, 31); assert.ok(name.endsWith(' 2'))
})
t('chooseValueFormat', () => {
  assert.equal(chooseValueFormat('count', '$#,##0', false), '#,##0')
  assert.equal(chooseValueFormat('sum', '$#,##0.00', true), '$#,##0.00')
  assert.equal(chooseValueFormat('sum', 'General', true), '#,##0.00')
  assert.equal(chooseValueFormat('sum', null, false), '#,##0')
  assert.equal(chooseValueFormat('average', null, false), '#,##0.00', 'an average is rarely a whole number')
  assert.equal(chooseValueFormat('max', '0%', false), '0%')
})
t('summaryTitle', () => {
  assert.equal(summaryTitle('sum', names), 'Sum of Units')
  assert.equal(summaryTitle('count', { rowField: 'Region' }), 'Count of Region')
  assert.equal(summaryTitle('average', names), 'Average of Units')
})

// ------------------------------------------------------------------------------------------------ one field down the side
// the k-th different value of a field, or "" when there are fewer: what a label cell shows and what the result cells next to it use
const labR = (pos) => `IFERROR(INDEX(SORT(UNIQUE(FILTER(${R},${R}<>""))),${pos}),"")`
const labC = (pos) => `IFERROR(INDEX(SORT(UNIQUE(FILTER(${C},${C}<>""))),${pos}),"")`
const safe = (expr) => `"="&SUBSTITUTE(SUBSTITUTE(${expr},"*","~*"),"?","~?")`

t('sum of Units by Region: exact cells', () => {
  const l = buildSummary(base)
  const l2 = labR('ROWS($E$2:E2)'); const l4 = labR('ROWS($E$2:E4)')
  assert.deepEqual([l.rows, l.cols, l.title], [5, 2, 'Sum of Units'])
  assert.deepEqual(at(l, 0, 4), { row: 0, col: 4, role: 'header', v: 'Region' })
  assert.deepEqual(at(l, 0, 5), { row: 0, col: 5, role: 'header', v: 'Sum of Units' })
  assert.equal(at(l, 1, 4).f, `=${l2}`)
  assert.equal(at(l, 3, 4).f, `=${l4}`, 'the third label asks for the third value')
  assert.equal(at(l, 1, 5).f, `=IF(${l2}="","",SUMIFS(${V},${R},${l2}))`)
  assert.equal(at(l, 3, 5).f, `=IF(${l4}="","",SUMIFS(${V},${R},${l4}))`)
  assert.deepEqual(at(l, 4, 4), { row: 4, col: 4, role: 'total', v: 'Total' })
  assert.equal(at(l, 4, 5).f, `=SUMIFS(${V},${R},"<>")`, 'the total reads the data, not the rows above it, so it stays right when a new value appears')
  assert.equal(l.cells.length, 2 + 3 * 2 + 2)
})
t('a result cell never reads another cell of the table (the engine can calculate such a cell before the one it depends on)', () => {
  for (const [fn, colCount] of [['sum', 0], ['count', 0], ['average', 0], ['min', 0], ['max', 0], ['sum', 3], ['min', 3]]) {
    const l = buildSummary({ ...base, fn, source, names, rowCount: 3, colCount })
    for (const c of l.cells.filter((x) => x.f && x.role !== 'rowLabel' && x.role !== 'colLabel')) {
      // ROWS($E$2:E3) only counts how many rows lie between; every other reference must point at the data (columns A to D)
      const rest = c.f.replace(/(?:ROWS|COLUMNS)\([^)]*\)/g, '')
      assert.ok(!/(?<![A-Za-z!$])\$?[E-J]\$?\d+/.test(rest), `${fn}/${colCount}: ${c.f} reads a cell of the table`)
    }
  }
})
t('every result cell tests its label for "" (past the last value an error as a condition would quietly give 0)', () => {
  for (const [fn, colCount] of [['sum', 0], ['count', 0], ['average', 0], ['min', 0], ['max', 0], ['sum', 2]]) {
    const l = buildSummary({ ...base, fn, source, names, rowCount: 2, colCount })
    for (const c of l.cells.filter((x) => x.role === 'value')) assert.match(c.f, /^=IF\((OR\()?IFERROR\(INDEX\(.*,""\)=""/, `${fn}/${colCount}: ${c.f.slice(0, 80)}`)
  }
})
t('roles tell the writer how to style the cells', () => {
  const l = buildSummary(base)
  assert.deepEqual([...new Set(l.cells.map((c) => c.role))].sort(), ['header', 'rowLabel', 'total', 'value'])
  assert.equal(at(l, 1, 4).role, 'rowLabel'); assert.equal(at(l, 1, 5).role, 'value'); assert.equal(at(l, 4, 5).role, 'total')
})
t('another sheet: every range carries the quoted sheet name', () => {
  const l = buildSummary({ ...base, source: { ...base.source, prefix: "'Q1 Sales'!" } })
  const r = "'Q1 Sales'!$A$2:$A$41"; const v = "'Q1 Sales'!$C$2:$C$41"
  const lab = `IFERROR(INDEX(SORT(UNIQUE(FILTER(${r},${r}<>""))),ROWS($E$2:E2)),"")`
  assert.equal(at(l, 1, 5).f, `=IF(${lab}="","",SUMIFS(${v},${r},${lab}))`)
  assert.equal(at(l, 1, 4).f, `=${lab}`)
})
t('count rows (no value field) and count of a field', () => {
  const l2 = labR('ROWS($E$2:E2)')
  const rows = buildSummary({ ...base, fn: 'count', source: { ...base.source, valueCol: undefined }, names: { rowField: 'Region' } })
  assert.equal(at(rows, 0, 5).v, 'Count of Region')
  assert.equal(at(rows, 1, 5).f, `=IF(${l2}="","",COUNTIFS(${R},${l2}))`)
  assert.equal(at(rows, 4, 5).f, `=COUNTIFS(${R},"<>")`)
  const field = buildSummary({ ...base, fn: 'count' })
  assert.equal(at(field, 1, 5).f, `=IF(${l2}="","",COUNTIFS(${R},${l2},${V},"<>"))`, 'counting a field counts the rows where it is not empty')
})
t('average, min and max stay empty instead of showing #DIV/0! or a false 0', () => {
  const l2 = labR('ROWS($E$2:E2)')
  const avg = buildSummary({ ...base, fn: 'average' })
  assert.equal(at(avg, 1, 5).f, `=IF(${l2}="","",IFERROR(AVERAGEIFS(${V},${R},${l2}),""))`)
  assert.equal(at(avg, 4, 5).f, `=IFERROR(AVERAGEIFS(${V},${R},"<>"),"")`)
  const min = buildSummary({ ...base, fn: 'min' })
  assert.equal(at(min, 1, 5).f, `=IF(${l2}="","",IF(COUNTIFS(${R},${l2},${V},"<>")=0,"",MINIFS(${V},${R},${l2})))`)
  const max = buildSummary({ ...base, fn: 'max' })
  assert.equal(at(max, 4, 5).f, `=IF(COUNTIFS(${R},"<>",${V},"<>")=0,"",MAXIFS(${V},${R},"<>"))`)
})
t('number formats go on the label and value cells', () => {
  const l = buildSummary({ ...base, formats: { rowLabel: 'yyyy-mm-dd', value: '$#,##0.00' } })
  assert.equal(at(l, 1, 4).fmt, 'yyyy-mm-dd'); assert.equal(at(l, 1, 5).fmt, '$#,##0.00'); assert.equal(at(l, 4, 5).fmt, '$#,##0.00')
  assert.equal(at(l, 0, 5).fmt, undefined, 'headers have no number format')
})
t('safe criteria escape the label before it is used as a condition', () => {
  const l = buildSummary({ ...base, safe: true })
  const l2 = labR('ROWS($E$2:E2)')
  assert.equal(at(l, 1, 5).f, `=IF(${l2}="","",SUMIFS(${V},${R},${safe(l2)}))`)
  assert.equal(at(l, 4, 5).f, `=SUMIFS(${V},${R},"<>")`, 'the total has no label to escape')
  assert.equal(at(l, 1, 4).f, `=${l2}`, 'the label cell itself shows the plain value')
})
t('the table can start anywhere (a chosen cell)', () => {
  const l = buildSummary({ ...base, at: { row: 9, col: 0 } })
  const lab = labR('ROWS($A$11:A11)')
  assert.equal(at(l, 10, 0).f, `=${lab}`)
  assert.equal(at(l, 10, 1).f, `=IF(${lab}="","",SUMIFS(${V},${R},${lab}))`)
  assert.deepEqual([l.cells.reduce((m, c) => Math.min(m, c.row), 99), l.cells.reduce((m, c) => Math.max(m, c.row), 0)], [9, 13])
})
t('rows added under the data are counted when the ranges reach further down', () => {
  const l = buildSummary({ ...base, source: { ...base.source, lastRow: 999 } })
  assert.match(at(l, 1, 5).f, /\$C\$2:\$C\$1000/); assert.match(at(l, 4, 5).f, /\$A\$2:\$A\$1000/)
})

// ------------------------------------------------------------------------------------------------ a second field across the top
t('sum of Units by Region and Product: exact cells', () => {
  const l = buildSummary({ ...base, source, names, rowCount: 2, colCount: 3 })
  const r3 = labR('ROWS($E$3:E3)'); const r4 = labR('ROWS($E$3:E4)')
  const c1 = labC('COLUMNS($F$2:F$2)'); const c3 = labC('COLUMNS($F$2:H$2)')
  assert.deepEqual([l.rows, l.cols], [5, 5])
  assert.deepEqual(at(l, 0, 4), { row: 0, col: 4, role: 'header', v: 'Sum of Units' })
  assert.deepEqual(at(l, 0, 5), { row: 0, col: 5, role: 'header', v: 'Product' })
  assert.deepEqual(at(l, 1, 4), { row: 1, col: 4, role: 'header', v: 'Region' })
  assert.equal(at(l, 1, 5).f, `=${c1}`)
  assert.equal(at(l, 1, 7).f, `=${c3}`)
  assert.deepEqual(at(l, 1, 8), { row: 1, col: 8, role: 'header', v: 'Total' })
  assert.equal(at(l, 2, 4).f, `=${r3}`)
  assert.equal(at(l, 3, 4).f, `=${r4}`)
  assert.equal(at(l, 2, 5).f, `=IF(OR(${r3}="",${c1}=""),"",SUMIFS(${V},${R},${r3},${C},${c1}))`)
  assert.equal(at(l, 3, 7).f, `=IF(OR(${r4}="",${c3}=""),"",SUMIFS(${V},${R},${r4},${C},${c3}))`)
  assert.equal(at(l, 2, 8).f, `=IF(${r3}="","",SUMIFS(${V},${R},${r3},${C},"<>"))`, 'row total')
  assert.deepEqual(at(l, 4, 4), { row: 4, col: 4, role: 'total', v: 'Total' })
  assert.equal(at(l, 4, 5).f, `=IF(${c1}="","",SUMIFS(${V},${R},"<>",${C},${c1}))`, 'column total')
  assert.equal(at(l, 4, 8).f, `=SUMIFS(${V},${R},"<>",${C},"<>")`, 'grand total')
  assert.equal(l.cells.length, 2 + 1 + 3 + 1 + 2 * (1 + 3 + 1) + 1 + 3 + 1)
})
t('two fields with min: a combination with no data stays empty', () => {
  const l = buildSummary({ ...base, fn: 'min', source, names, rowCount: 1, colCount: 1 })
  const a = labR('ROWS($E$3:E3)'); const b = labC('COLUMNS($F$2:F$2)')
  assert.equal(at(l, 2, 5).f, `=IF(OR(${a}="",${b}=""),"",IF(COUNTIFS(${R},${a},${C},${b},${V},"<>")=0,"",MINIFS(${V},${R},${a},${C},${b})))`)
})
t('two fields with safe criteria escape both labels', () => {
  const l = buildSummary({ ...base, source, names, rowCount: 1, colCount: 1, safe: true })
  const a = labR('ROWS($E$3:E3)'); const b = labC('COLUMNS($F$2:F$2)')
  assert.equal(at(l, 2, 5).f, `=IF(OR(${a}="",${b}=""),"",SUMIFS(${V},${R},${safe(a)},${C},${safe(b)}))`)
  assert.equal(at(l, 2, 6).f, `=IF(${a}="","",SUMIFS(${V},${R},${safe(a)},${C},"<>"))`)
})
t('colCount 0 or no column field means a table with one field', () => {
  assert.equal(buildSummary({ ...base, source, names, rowCount: 2, colCount: 0 }).cols, 2)
  assert.equal(buildSummary({ ...base, source: { ...source, colCol: undefined }, names, rowCount: 2, colCount: 3 }).cols, 2)
})
t('no cell is written twice', () => {
  for (const [r, c] of [[3, 0], [3, 4]]) {
    const l = buildSummary({ ...base, source, names, rowCount: r, colCount: c, at: { row: 2, col: 2 } })
    const keys = l.cells.map((x) => `${x.row},${x.col}`)
    assert.equal(new Set(keys).size, keys.length)
    assert.ok(l.cells.every((x) => x.row >= 2 && x.row < 2 + l.rows && x.col >= 2 && x.col < 2 + l.cols), 'every cell is inside the announced size')
  }
})

// ------------------------------------------------------------------------------------------------ room for new groups
t('a growing table: the row after the last value is the total, and the rows below it stay empty', () => {
  const l = buildSummary({ ...base, spare: { rows: 2, cols: 0 } })
  assert.deepEqual([l.rows, l.cols], [7, 2], 'header, 3 values, the total and 2 spare rows')
  const count = `IFERROR(ROWS(UNIQUE(FILTER(${R},${R}<>""))),0)+1`
  const lab = labR('ROWS($E$2:E5)'); const last = `ROWS($E$2:E5)=${count}`
  assert.equal(at(l, 4, 4).f, `=IFERROR(INDEX(SORT(UNIQUE(FILTER(${R},${R}<>""))),ROWS($E$2:E5)),IF(${last},"Total",""))`)
  assert.equal(at(l, 4, 5).f, `=IF(${lab}<>"",SUMIFS(${V},${R},${lab}),IF(${last},SUMIFS(${V},${R},"<>"),""))`)
  assert.deepEqual(l.highlight, [{ range: [1, 4, 6, 5], formula: '=$E2="Total"' }])
  assert.equal(l.cells.filter((c) => c.v === 'Total').length, 0, 'no fixed Total row')
})
t('a growing table with two fields has a row and a column that move', () => {
  const l = buildSummary({ ...base, source, names, rowCount: 2, colCount: 3, spare: { rows: 1, cols: 1 } })
  assert.deepEqual([l.rows, l.cols], [6, 6])
  assert.match(at(l, 1, 5 + 4).f, /,IF\(COLUMNS\(\$F\$2:J\$2\)=.*,"Total",""\)\)$/)
  assert.equal(at(l, 1, 4).v, 'Region')
  assert.equal(at(l, 1, 8).role, 'colLabel', 'the fixed "Total" heading is a formula now')
  assert.deepEqual(l.highlight, [{ range: [2, 4, 5, 9], formula: '=$E3="Total"' }, { range: [1, 5, 5, 9], formula: '=F$2="Total"' }])
  const keys = l.cells.map((c) => `${c.row},${c.col}`)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(buildSummary({ ...base, spare: { rows: 0, cols: 0 } }).highlight.length, 0, 'no room asked for: the fixed table')
})

// ------------------------------------------------------------------------------------------------ only some rows
t('a condition goes into every list of labels and every calculation', () => {
  const filters = [{ col: 1, op: 'eq', value: 'Pen' }]
  const l = buildSummary({ ...base, source: { ...base.source, filters }, condition: 'Product is Pen' })
  const lab = `IFERROR(INDEX(SORT(UNIQUE(FILTER(${R},(${R}<>"")*(${C}="Pen")))),ROWS($E$2:E2)),"")`
  assert.equal(at(l, 0, 5).v, 'Sum of Units (Product is Pen)')
  assert.equal(at(l, 1, 4).f, `=${lab}`)
  assert.equal(at(l, 1, 5).f, `=IF(${lab}="","",SUMIFS(${V},${R},${lab},${C},"Pen"))`)
  assert.equal(at(l, 4, 5).f, `=SUMIFS(${V},${R},"<>",${C},"Pen")`)
})
t('dates and numbers are compared as numbers; odd text means only itself', () => {
  const D = '$D$2:$D$41'
  const l = buildSummary({ ...base, source: { ...base.source, filters: [{ col: 3, op: 'ge', value: [2024, 1, 1] }, { col: 3, op: 'le', value: [2024, 12, 31] }] } })
  assert.ok(at(l, 4, 5).f.endsWith(`${D},">="&DATE(2024,1,1),${D},"<="&DATE(2024,12,31))`), at(l, 4, 5).f)
  assert.ok(at(l, 1, 4).f.includes(`(${R}<>"")*ISNUMBER(${D})*(${D}>=DATE(2024,1,1))*ISNUMBER(${D})*(${D}<=DATE(2024,12,31))`), at(l, 1, 4).f)
  const num = buildSummary({ ...base, source: { ...base.source, filters: [{ col: 2, op: 'gt', value: 5 }] } })
  assert.ok(at(num, 4, 5).f.endsWith(`${V},">5")`))
  const star = buildSummary({ ...base, source: { ...base.source, filters: [{ col: 1, op: 'eq', value: 'A*"b' }] } })
  assert.ok(at(star, 4, 5).f.endsWith(`${C},"=A~*""b")`), at(star, 4, 5).f)
  const not = buildSummary({ ...base, source: { ...base.source, filters: [{ col: 1, op: 'ne', value: 'West' }] } })
  assert.ok(at(not, 4, 5).f.endsWith(`${C},"<>West")`))
})

// ------------------------------------------------------------------------------------------------ conditions in words
const serial = (y, m, d) => Date.UTC(y, m - 1, d) / 86400000 + 25569
const table = [
  { header: 'Region', values: ['North', 'South', 'East', 'West'], isDate: false },
  { header: 'Product', values: ['Pen', 'Ink', 'Pen', 'Pad'], isDate: false },
  { header: 'Order Date', values: [serial(2023, 3, 2), serial(2024, 1, 5), serial(2024, 3, 9), serial(2024, 12, 31)], isDate: true },
  { header: 'Units', values: [10, 5, 7, 3], isDate: false },
  { header: 'Status', values: ['Done', 'Open', 'Done', 'Open'], isDate: false },
]
const reads = (text, words, filters) => {
  const got = readConditions(text, table)
  assert.equal(got?.words, words, text)
  if (filters) assert.deepEqual(got.filters, filters, text)
}
t('years and months read the date column', () => {
  reads('in 2024', 'Order Date in 2024', [{ column: 2, op: 'ge', value: [2024, 1, 1] }, { column: 2, op: 'lt', value: [2025, 1, 1] }])
  reads('after 2023', 'Order Date after 2023', [{ column: 2, op: 'ge', value: [2024, 1, 1] }])
  reads('for the year 2023', 'Order Date in 2023')
  reads('in March 2024', 'Order Date in March 2024', [{ column: 2, op: 'ge', value: [2024, 3, 1] }, { column: 2, op: 'lt', value: [2024, 4, 1] }])
  reads('in december 2024', 'Order Date in December 2024', [{ column: 2, op: 'ge', value: [2024, 12, 1] }, { column: 2, op: 'lt', value: [2025, 1, 1] }])
  reads('since 2024', 'Order Date since 2024', [{ column: 2, op: 'ge', value: [2024, 1, 1] }])
  reads('before 2024', 'Order Date before 2024', [{ column: 2, op: 'lt', value: [2024, 1, 1] }])
  assert.equal(readConditions('in March', table), null, 'which year cannot be told')
})
t('a value is found in its column, as that column writes it', () => {
  reads('for north', 'Region is North', [{ column: 0, op: 'eq', value: 'North' }])
  reads('in the North region only', 'Region is North')
  reads('excluding West', 'Region is not West', [{ column: 0, op: 'ne', value: 'West' }])
  reads('where status is done', 'Status is Done')
  reads('with status not open', 'Status is not Open')
  reads('for Pen', 'Product is Pen')
})
t('numbers are compared', () => {
  reads('where units over 5', 'Units over 5', [{ column: 3, op: 'gt', value: 5 }])
  reads('with units at least 1,000', 'Units at least 1000')
  reads('where units is under 10', 'Units under 10')
  reads('where units is 7', 'Units is 7')
})
t('several conditions, and nothing made up', () => {
  reads('in 2024 for North', 'Order Date in 2024 and Region is North')
  reads('for North and where units over 5', 'Region is North and Units over 5')
  for (const bad of ['for Mars', 'where colour is red', 'where status is paused', 'for me', 'in style', 'with units about 5', 'in 2024 for Mars']) {
    assert.equal(readConditions(bad, table), null, bad)
  }
})
t('a Year or Month column is used when there is one', () => {
  const t2 = [{ header: 'Year', values: [2023, 2024], isDate: false }, { header: 'Month', values: ['Jan', 'Mar'], isDate: false }, { header: 'Sales', values: [1, 2], isDate: false }]
  assert.deepEqual(readConditions('in 2024', t2).filters, [{ column: 0, op: 'eq', value: 2024 }])
  assert.deepEqual(readConditions('in March 2023', t2).filters, [{ column: 1, op: 'eq', value: 'Mar' }, { column: 0, op: 'eq', value: 2023 }])
  assert.equal(readConditions('in 2019', t2), null)
})

console.log(`summary checks passed (${n})`)
