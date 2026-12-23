// Unit checks for what a chart shows (run: node scripts/test-chart.mjs). No Chart.js and no DOM: planChart only decides
// labels, series and notes from a block of cells; the drawing is checked in the real app (scripts/e2e-charts.mjs).
import assert from 'node:assert/strict'
import { CHART_LIMITS, CHART_TYPES, defaultChartType, defaultTitle, describeChart, detectLayout, formatRangeRef, parseRangeRef, planChart } from '../src/shared/chart.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }

/** A block of cells; `display` is what each cell shows (dates as dates), `formats` one number format per column. */
const block = (values, formats = [], display) => ({
  values,
  display: display ?? values.map((r) => r.map((v) => (v === null || v === undefined ? '' : String(v)))),
  formats: formats.length ? formats : (values[0] ?? []).map(() => null),
})
const sales = block([['Region', 'Units', 'Price'], ['North', 10, 1.5], ['South', 5, 20], ['East', 3, 4], ['West', 8, 2.5]])
const ok = (r) => { assert.equal(r.ok, true, r.ok ? '' : r.error); return r.data }

// ------------------------------------------------------------------------------------------------ layout detection
t('titles above numbers and a column of text labels are detected', () => assert.deepEqual(detectLayout(sales), { header: true, labelColumn: true }))
t('numbers only: no titles, no labels', () => assert.deepEqual(detectLayout(block([[1, 2], [3, 4], [5, 6]])), { header: false, labelColumn: false }))
t('labels without titles', () => assert.deepEqual(detectLayout(block([['a', 1], ['b', 2]])), { header: false, labelColumn: true }))
t('a run of years in the first column is a label column', () => assert.deepEqual(detectLayout(block([['Year', 'Sales'], [2021, 5], [2022, 7], [2023, 9]])), { header: true, labelColumn: true }))
t('plain numbers in the first column are not labels', () => assert.deepEqual(detectLayout(block([['A', 'B'], [10, 5], [3, 7], [9, 9]])), { header: true, labelColumn: false }))
t('a date column (by number format) is a label column', () => assert.deepEqual(detectLayout(block([['Date', 'Sales'], [45296, 5], [45297, 7]], ['yyyy-mm-dd', null])), { header: true, labelColumn: true }))
t('one column of numbers has no label column', () => assert.deepEqual(detectLayout(block([[4], [5], [6]])), { header: false, labelColumn: false }))
t('an empty block is nothing', () => assert.deepEqual(detectLayout(block([])), { header: false, labelColumn: false }))
t('a header row is not assumed when the first row holds numbers', () => assert.equal(detectLayout(block([['x', 1], ['y', 2]])).header, false))

// ------------------------------------------------------------------------------------------------ column / bar / line
t('a column chart of the sales block: labels, two series, title from the headers', () => {
  const d = ok(planChart(sales, { type: 'column' }))
  assert.equal(d.type, 'column')
  assert.deepEqual(d.labels, ['North', 'South', 'East', 'West'])
  assert.deepEqual(d.series.map((s) => s.name), ['Units', 'Price'])
  assert.deepEqual(d.series[0].values, [10, 5, 3, 8])
  assert.equal(d.title, 'Units and Price by Region')
  assert.equal(d.categoryName, 'Region')
  assert.deepEqual(d.notes, [])
  assert.equal(d.valueKind, 'number')
})
t('one column of numbers next to the labels gives "Units by Region"', () => {
  const d = ok(planChart(block([['Region', 'Units'], ['N', 1], ['S', 2]]), { type: 'bar' }))
  assert.equal(d.title, 'Units by Region')
  assert.deepEqual(d.series.map((s) => s.name), ['Units'])
})
t('a title given by the user wins, even when empty', () => {
  assert.equal(ok(planChart(sales, { type: 'line', title: 'My chart' })).title, 'My chart')
  assert.equal(ok(planChart(sales, { type: 'line', title: '' })).title, '')
})
t('header and label settings can be overridden', () => {
  const d = ok(planChart(sales, { type: 'column', header: false, labelColumn: false }))
  assert.equal(d.series.length, 2, 'the text column is not plotted; it is only text')
  assert.match(d.notes.join(' '), /Column A holds only text/)
  const e = ok(planChart(block([['a', 'b'], [1, 2], [3, 4]]), { type: 'column', header: false, labelColumn: false }))
  assert.deepEqual(e.series.map((s) => s.name), ['Column A', 'Column B'], 'no titles: columns are named by letter')
  assert.deepEqual(e.labels, ['1', '2', '3'], 'no labels: rows are numbered')
  // a range that starts further right is named by the sheet's letters, not counted from A
  const f = ok(planChart({ ...sales, columns: [3, 4, 5] }, { type: 'column', header: false, labelColumn: false }))
  assert.match(f.notes.join(' '), /Column D holds only text/)
  const g = ok(planChart({ ...block([['a', 'b'], [1, 2], [3, 4]]), columns: [2, 7] }, { type: 'column', header: false, labelColumn: false }))
  assert.deepEqual(g.series.map((s) => s.name), ['Column C', 'Column H'])
})
t('labels are what the cells show: dates arrive as dates, not serial numbers', () => {
  const b = block([['Date', 'Sales'], [45296, 5], [45297, 7]], ['yyyy-mm-dd', null], [['Date', 'Sales'], ['2024-01-05', '5'], ['2024-01-06', '7']])
  assert.deepEqual(ok(planChart(b, { type: 'line' })).labels, ['2024-01-05', '2024-01-06'])
})
t('a blank label becomes "Row N"', () => assert.deepEqual(ok(planChart(block([['R', 'U'], ['a', 1], [null, 2]]), { type: 'column' })).labels, ['a', 'Row 3']))
t('text where a number should be is a gap and is mentioned', () => {
  const d = ok(planChart(block([['R', 'U'], ['a', 1], ['b', 'n/a'], ['c', null], ['d', 4]]), { type: 'line' }))
  assert.deepEqual(d.series[0].values, [1, null, null, 4])
  assert.match(d.notes.join(' '), /1 cell with text instead of a number is shown as a gap/)
})
t('more than 8 series: the first 8 are drawn and the rest are named', () => {
  const header = ['L', ...Array.from({ length: 10 }, (_, i) => `S${i + 1}`)]
  const row = (label) => [label, ...Array.from({ length: 10 }, (_, i) => i + 1)]
  const d = ok(planChart(block([header, row('a'), row('b')]), { type: 'column' }))
  assert.equal(d.series.length, CHART_LIMITS.maxSeries)
  assert.match(d.notes.join(' '), /up to 8 series, so 2 columns are left out/)
})
t('a currency or percent format on the first series is carried to the axis', () => {
  const cur = ok(planChart(block([['R', 'P'], ['a', 1.5], ['b', 2]], [null, '$#,##0.00']), { type: 'column' }))
  assert.deepEqual([cur.valueKind, cur.currency], ['currency', '$'])
  assert.equal(ok(planChart(block([['R', 'P'], ['a', 0.5]], [null, '0.0%']), { type: 'column' })).valueKind, 'percent')
})
t('nothing to plot gives an error that says what to do', () => {
  assert.match(planChart(block([['a', 'b'], ['x', 'y']]), { type: 'column' }).error, /no numbers to chart/)
  assert.match(planChart(block([]), { type: 'column' }).error, /nothing in that range/)
  assert.match(planChart(block([['Region', 'Units']]), { type: 'column', header: true }).error, /no rows of data/)
})
t('rows are capped at 2000', () => {
  const rows = [['L', 'V'], ...Array.from({ length: 2500 }, (_, i) => [`r${i}`, i])]
  const d = ok(planChart(block(rows), { type: 'line' }))
  assert.equal(d.labels.length, 2000)
  assert.match(d.notes.join(' '), /first 2000 rows/)
})

// ------------------------------------------------------------------------------------------------ rows that share a label
const repeated = block([['Region', 'Units', 'Price'], ['North', 10, 1.5], ['South', 5, 20], ['north', 7, 1.5], ['East', 3, 4], ['South', 8, 1.5]])
t('rows with the same label are added up: "units by region" is one bar per region', () => {
  const d = ok(planChart(repeated, { type: 'column' }))
  assert.deepEqual(d.labels, ['North', 'South', 'East'], 'in order of first appearance, letter case ignored')
  assert.deepEqual(d.series[0].values, [17, 13, 3])
  assert.deepEqual(d.series[1].values, [3, 21.5, 4])
  assert.equal(d.duplicates, true)
  assert.match(d.notes.join(' '), /Rows with the same Region are added up: 5 rows became 3 bars\./)
})
t('the unit in that note follows the chart type', () => {
  assert.match(ok(planChart(repeated, { type: 'line' })).notes.join(' '), /became 3 points/)
  assert.match(ok(planChart(repeated, { type: 'pie' })).notes.join(' '), /became 3 slices/)
})
t('group: false draws one point per row, and still says that labels repeat', () => {
  const d = ok(planChart(repeated, { type: 'column', group: false }))
  assert.deepEqual(d.labels, ['North', 'South', 'north', 'East', 'South'])
  assert.deepEqual(d.series[0].values, [10, 5, 7, 3, 8])
  assert.equal(d.duplicates, true)
  assert.equal(d.notes.some((n) => /added up/.test(n)), false)
})
t('different labels: nothing to add up and no offer', () => {
  const d = ok(planChart(sales, { type: 'column' }))
  assert.equal(d.duplicates, undefined)
  assert.equal(d.notes.some((n) => /added up/.test(n)), false)
})
t('a pie adds up first, then keeps the positive slices', () => {
  const d = ok(planChart(repeated, { type: 'pie' }))
  assert.deepEqual(d.labels, ['North', 'South', 'East'])
  assert.deepEqual(d.series[0].values, [17, 13, 3])
})
t('a line of dates with several rows per day adds the day up', () => {
  const b = block([['Date', 'Sales'], [45296, 5], [45296, 7], [45297, 1]], ['yyyy-mm-dd', null], [['Date', 'Sales'], ['2024-01-05', '5'], ['2024-01-05', '7'], ['2024-01-06', '1']])
  const d = ok(planChart(b, { type: 'line' }))
  assert.deepEqual(d.labels, ['2024-01-05', '2024-01-06'])
  assert.deepEqual(d.series[0].values, [12, 1])
})
t('without a column of labels the rows are numbered and never added up', () => {
  const d = ok(planChart(block([[1, 2], [1, 3], [1, 4]]), { type: 'column', header: false, labelColumn: false }))
  assert.deepEqual(d.labels, ['1', '2', '3'])
  assert.equal(d.duplicates, undefined)
})
t('in an added-up group text is ignored, a group with no number stays a gap', () => {
  const d = ok(planChart(block([['R', 'U'], ['a', 1], ['a', 'x'], ['b', 'y'], ['b', null], ['c', 4]]), { type: 'column' }))
  assert.deepEqual(d.labels, ['a', 'b', 'c'])
  assert.deepEqual(d.series[0].values, [1, null, 4])
  assert.match(d.notes.join(' '), /2 cells with text instead of a number are ignored/)
})
t('a scatter chart never adds rows up', () => {
  const d = ok(planChart(block([['x', 'y'], [1, 2], [1, 3]]), { type: 'scatter' }))
  assert.deepEqual(d.series[0].values, [2, 3])
  assert.equal(d.duplicates, undefined)
})

// ------------------------------------------------------------------------------------------------ pie
t('a pie chart uses the first column of numbers and leaves out zero, negative and empty values', () => {
  const d = ok(planChart(block([['R', 'U', 'P'], ['a', 5, 9], ['b', 0, 9], ['c', -2, 9], ['d', null, 9], ['e', 15, 9]]), { type: 'pie' }))
  assert.deepEqual(d.labels, ['a', 'e'])
  assert.deepEqual(d.series.length, 1)
  assert.deepEqual(d.series[0].values, [5, 15])
  assert.match(d.notes.join(' '), /only “U” is used/)
  assert.match(d.notes.join(' '), /3 values that are zero, negative or empty are left out of the pie/)
})
t('a pie with only non-positive numbers is refused', () => assert.match(planChart(block([['R', 'U'], ['a', -1], ['b', 0]]), { type: 'pie' }).error, /needs positive numbers/))
t('a pie with more than 8 slices keeps the largest 7 in their order and groups the rest as "Other"', () => {
  const rows = [['R', 'U'], ...[5, 1, 9, 2, 8, 3, 7, 4, 6, 10].map((v, i) => [`s${i}`, v])]
  const d = ok(planChart(block(rows), { type: 'pie' }))
  assert.equal(d.labels.length, 8)
  assert.equal(d.labels[7], 'Other')
  assert.deepEqual(d.labels.slice(0, 7), ['s0', 's2', 's4', 's6', 's7', 's8', 's9'], 'the seven largest, in the order of the sheet')
  assert.equal(d.series[0].values[7], 1 + 2 + 3, 'the three smallest (1, 2, 3) are summed')
  assert.equal(d.series[0].values.reduce((a, b) => a + b, 0), 55)
  assert.match(d.notes.join(' '), /3 smaller slices are grouped as “Other”/)
})

// ------------------------------------------------------------------------------------------------ scatter
t('a scatter chart plots the other columns against the first', () => {
  const d = ok(planChart(block([['Units', 'Price', 'Cost'], [1, 10, 5], [2, 20, 8], [3, 15, 9]]), { type: 'scatter' }))
  assert.equal(d.type, 'scatter')
  assert.deepEqual(d.series.map((s) => s.name), ['Price', 'Cost'])
  assert.deepEqual(d.series[0].xs, [1, 2, 3])
  assert.deepEqual(d.series[0].values, [10, 20, 15])
  assert.equal(d.title, 'Price vs Units', 'a scatter chart reads "Y vs X"')
  assert.deepEqual(d.labels, [])
})
t('scatter: rows without a number in both columns are left out', () => {
  const d = ok(planChart(block([['x', 'y'], [1, 2], [null, 3], [4, 'q'], [5, 6]]), { type: 'scatter' }))
  assert.deepEqual(d.series[0].xs, [1, 5])
  assert.deepEqual(d.series[0].values, [2, 6])
  assert.match(d.notes.join(' '), /2 rows without a number in both columns are left out/)
})
t('scatter: at most 3 series', () => {
  const d = ok(planChart(block([['x', 'a', 'b', 'c', 'd'], [1, 1, 2, 3, 4], [2, 2, 3, 4, 5]]), { type: 'scatter' }))
  assert.equal(d.series.length, CHART_LIMITS.maxScatterSeries)
  assert.match(d.notes.join(' '), /up to 3 series/)
})
t('scatter: errors say what is missing', () => {
  assert.match(planChart(block([['Region', 'Units'], ['a', 1], ['b', 2]]), { type: 'scatter' }).error, /numbers in the first column/)
  assert.match(planChart(block([[1], [2], [3]]), { type: 'scatter' }).error, /two columns of numbers/)
  assert.match(planChart(block([['x', 'y'], [1, 'a'], [2, 'b']]), { type: 'scatter' }).error, /one more column of numbers/)
})

// ------------------------------------------------------------------------------------------------ titles and alt text
t('default titles', () => {
  assert.equal(defaultTitle(['Units'], 'Region'), 'Units by Region')
  assert.equal(defaultTitle(['Units', 'Price'], 'Region'), 'Units and Price by Region')
  assert.equal(defaultTitle(['A', 'B', 'C', 'D'], 'R'), 'A, B and 2 more by R')
  assert.equal(defaultTitle(['Units'], ''), 'Units')
  assert.equal(defaultTitle([], 'Region'), '')
})
t('alt text says what the chart is and that it follows its cells', () => {
  const d = ok(planChart(sales, { type: 'column' }))
  assert.equal(describeChart(d, 'Sheet1!A1:C5'), 'Column chart “Units and Price by Region” of Units, Price from Sheet1!A1:C5. It is redrawn when those cells change.')
})
t('without a chart type: a line for dates and years, columns for everything else', () => {
  assert.equal(defaultChartType(block([['Date', 'Sales'], [45296, 5], [45297, 7]], ['yyyy-mm-dd', null])), 'line')
  assert.equal(defaultChartType(block([['Year', 'Sales'], [2021, 5], [2022, 7], [2023, 9]])), 'line')
  assert.equal(defaultChartType(sales), 'column')
  assert.equal(defaultChartType(block([['Item', 'Qty'], ['a', 1], ['b', 2]])), 'column')
})
t('a pie that groups its smallest slices says so', () => {
  const rows = [['R', 'U'], ...Array.from({ length: 10 }, (_, i) => [`s${i}`, i + 1])]
  assert.equal(ok(planChart(block(rows), { type: 'pie' })).foldedOther, true)
  assert.equal(ok(planChart(block(rows.slice(0, 5)), { type: 'pie' })).foldedOther, undefined)
})
t('there are five chart types', () => assert.deepEqual([...CHART_TYPES], ['column', 'bar', 'line', 'pie', 'scatter']))

// ------------------------------------------------------------------------------------------------ range text
t('parseRangeRef: plain, absolute, lower case, single cell, reversed', () => {
  assert.deepEqual(parseRangeRef('A1:C6'), { range: [0, 0, 5, 2] })
  assert.deepEqual(parseRangeRef('$a$2:$c$6'), { range: [1, 0, 5, 2] })
  assert.deepEqual(parseRangeRef('B3'), { range: [2, 1, 2, 1] })
  assert.deepEqual(parseRangeRef('C6:A1'), { range: [0, 0, 5, 2] })
  assert.deepEqual(parseRangeRef(' A1 : B2 '.replace(/ : /, ':')), { range: [0, 0, 1, 1] })
})
t('parseRangeRef: sheet names, quoted names, doubled quotes', () => {
  assert.deepEqual(parseRangeRef('Sheet2!A1:B5'), { sheet: 'Sheet2', range: [0, 0, 4, 1] })
  assert.deepEqual(parseRangeRef("'My Data'!A1:B5"), { sheet: 'My Data', range: [0, 0, 4, 1] })
  assert.deepEqual(parseRangeRef("'Bob''s'!C3"), { sheet: "Bob's", range: [2, 2, 2, 2] })
})
t('parseRangeRef: whole columns go down to the last row used', () => assert.deepEqual(parseRangeRef('A:C'), { range: [0, 0, -1, 2] }))
t('parseRangeRef: nonsense is refused', () => {
  for (const bad of ['', 'hello', 'A1:', ':B2', 'A0', 'A1:B2:C3', 'XFE1', 'A1048577', '1:5', 'A1,B2']) assert.equal(parseRangeRef(bad), null, `"${bad}"`)
})
t('formatRangeRef', () => {
  assert.equal(formatRangeRef([0, 0, 5, 2]), 'A1:C6')
  assert.equal(formatRangeRef([2, 1, 2, 1]), 'B3')
  assert.equal(formatRangeRef([0, 0, 4, 1], 'Sheet2'), 'Sheet2!A1:B5')
  assert.equal(formatRangeRef([0, 0, 4, 1], 'My Data'), "'My Data'!A1:B5")
})

console.log(`chart checks passed (${n})`)
