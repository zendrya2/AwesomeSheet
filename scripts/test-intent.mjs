// Unit checks for the plain-English operation parser (run: node scripts/test-intent.mjs).
// The important half is the "must NOT be taken for an operation" list: formula requests have to reach the model.
import assert from 'node:assert/strict'
import { asksForEveryRow, parseIntent, findColumn, findColumns, resolveColumn } from '../src/shared/intent.ts'

let n = 0
const is = (request, expected, headers = []) => {
  const got = parseIntent(request, headers)
  assert.deepEqual(got, expected, `"${request}" -> ${JSON.stringify(got)}`)
  n++
}
const no = (request, headers = []) => {
  const got = parseIntent(request, headers)
  assert.equal(got, null, `"${request}" must go to the model but was read as ${JSON.stringify(got)}`)
  n++
}
const A = { letters: 'A' }; const B = { letters: 'B' }; const C = { letters: 'C' }; const D = { letters: 'D' }

// ------------------------------------------------------------------------------------------------ split
is('split column A by comma', { kind: 'split', column: A, delimiters: [','] })
is('text to column', { kind: 'split' })
is('comma separated values to columns', { kind: 'split', delimiters: [','] })
is('split on whitespace', { kind: 'split', delimiters: [' '] })
is('Split column B at the semicolon', { kind: 'split', column: B, delimiters: [';'] })
is('split the text in column C using a pipe', { kind: 'split', column: C, delimiters: ['|'] })
is('text to columns', { kind: 'split' })
is('Can you please split column A into separate columns?', { kind: 'split', column: A })
is('separate the comma separated values into columns', { kind: 'split', delimiters: [','] })
is('put each comma separated value in its own column', { kind: 'split', delimiters: [','] })
is("split column D on ';'", { kind: 'split', column: D, delimiters: [';'] })
is('split by line break', { kind: 'split', delimiters: ['\n'] })
is('split the names into first and last', { kind: 'split', column: { header: 'Name' }, delimiters: [' '] }, ['Name', 'City'])
is('split column A by comma and space', { kind: 'split', column: A, delimiters: [',', ' '] })
is('break up column A at each dash', { kind: 'split', column: A, delimiters: ['-'] })
is('split this column by tab', { kind: 'split', delimiters: ['\t'] })
is('I want to split column A on the | character', { kind: 'split', column: A, delimiters: ['|'] })
is('Please separate column B by commas.', { kind: 'split', column: B, delimiters: [','] })
is('split column a by comma', { kind: 'split', column: A, delimiters: [','] })

// ------------------------------------------------------------------------------------------------ duplicates
is('remove duplicates', { kind: 'dedupe' })
is('delete duplicate rows', { kind: 'dedupe' })
is('Remove duplicates in column B', { kind: 'dedupe', column: B })
is('remove duplicate emails', { kind: 'dedupe', column: { header: 'Email' } }, ['Name', 'Email'])
is('get rid of the duplicates', { kind: 'dedupe' })
is('dedupe column A', { kind: 'dedupe', column: A })
is('keep only unique rows', { kind: 'dedupe' })
is('remove duplicate spaces', { kind: 'clean', op: 'trim' })

// ------------------------------------------------------------------------------------------------ clean up
// the whole sheet, not one kind of clean-up: Check my data lists what is wrong and changes only what is ticked (ADR-0051)
is('clean up the data', { kind: 'check' })
is('trim spaces', { kind: 'clean', op: 'trim' })
is('trim extra spaces from column A', { kind: 'clean', op: 'trim', column: A })
is('remove extra spaces in the name column', { kind: 'clean', op: 'trim', column: { header: 'Name' } }, ['Name', 'Age'])
is('remove leading and trailing spaces', { kind: 'clean', op: 'trim' })
is('remove line breaks from column C', { kind: 'clean', op: 'clean', column: C })
is('make column B uppercase', { kind: 'clean', op: 'upper', column: B })
is('change column A to lowercase', { kind: 'clean', op: 'lower', column: A })
is('capitalize the names in column A', { kind: 'clean', op: 'proper', column: A })
is('convert column A to proper case', { kind: 'clean', op: 'proper', column: A })
is('uppercase column C', { kind: 'clean', op: 'upper', column: C })
is('make everything lowercase', { kind: 'clean', op: 'lower' })
is('capitalise the first letters', { kind: 'clean', op: 'proper' })
is('make the city column all caps', { kind: 'clean', op: 'upper', column: { header: 'City' } }, ['Name', 'City'])

// ------------------------------------------------------------------------------------------------ numbers, empty rows
is('convert text to numbers', { kind: 'numbers' })
is('convert column D to numbers', { kind: 'numbers', column: D })
is('turn the text in column B into numbers', { kind: 'numbers', column: B })
is('fix numbers stored as text', { kind: 'numbers' })
is('make column C numeric', { kind: 'numbers', column: C })
is('delete empty rows', { kind: 'emptyRows' })
is('remove blank rows', { kind: 'emptyRows' })
is('remove empty lines', { kind: 'emptyRows' })
is('delete all the empty rows', { kind: 'emptyRows' })

// ------------------------------------------------------------------------------------------------ sort
is('sort by column C', { kind: 'sort', column: C, descending: false })
is('sort column B descending', { kind: 'sort', column: B, descending: true })
is('sort by price from largest to smallest', { kind: 'sort', column: { header: 'Price' }, descending: true }, ['Item', 'Price'])
is('sort the data by Region a to z', { kind: 'sort', column: { header: 'Region' }, descending: false }, ['Region', 'Sales'])
is('sort descending', { kind: 'sort', descending: true })
is('please sort by date newest first', { kind: 'sort', column: { header: 'Date' }, descending: true }, ['Date', 'Amount'])
is('Sort column A z to a', { kind: 'sort', column: A, descending: true })

// ------------------------------------------------------------------------------------------------ freeze, widths, bold, format, filter
is('freeze the top row', { kind: 'freeze', rows: 1, cols: 0 })
is('freeze first row', { kind: 'freeze', rows: 1, cols: 0 })
is('freeze the header row', { kind: 'freeze', rows: 1, cols: 0 })
is('freeze the first 2 rows', { kind: 'freeze', rows: 2, cols: 0 })
is('freeze the first column', { kind: 'freeze', rows: 0, cols: 1 })
is('freeze the top row and the first column', { kind: 'freeze', rows: 1, cols: 1 })
is('freeze panes', { kind: 'freeze', rows: 1, cols: 0 })
is('unfreeze panes', { kind: 'freeze', rows: 0, cols: 0 })
is('remove the freeze', { kind: 'freeze', rows: 0, cols: 0 })
is('autofit columns', { kind: 'autofit' })
is('auto fit all columns', { kind: 'autofit' })
is('resize columns to fit', { kind: 'autofit' })
is('adjust column widths', { kind: 'autofit' })
is('make the header row bold', { kind: 'bold', target: 'header' })
is('bold the first row', { kind: 'bold', target: 'header' })
is('put the header in bold', { kind: 'bold', target: 'header' })
is('make column A bold', { kind: 'bold', target: 'column', column: A })
is('format column C as currency', { kind: 'format', column: C, format: 'currency' })
is('show column D as a percentage', { kind: 'format', column: D, format: 'percent' })
is('change column B to date format', { kind: 'format', column: B, format: 'date' })
is('format column E as text', { kind: 'format', column: { letters: 'E' }, format: 'text' })
is('make column F currency', { kind: 'format', column: { letters: 'F' }, format: 'currency' })
is('format the price column as currency', { kind: 'format', column: { header: 'Price' }, format: 'currency' }, ['Item', 'Price'])
is('add filters', { kind: 'filter', on: true })
is('turn on the filter', { kind: 'filter', on: true })
is('remove the filter', { kind: 'filter', on: false })

// ------------------------------------------------------------------------------------------------ charts and summary tables
const HDR = ['Region', 'Product', 'Units', 'Price', 'Date']
const Units = { header: 'Units' }; const Region = { header: 'Region' }; const Price = { header: 'Price' }; const Product = { header: 'Product' }; const DateH = { header: 'Date' }
is('make a bar chart of units by region', { kind: 'chart', chart: 'bar', values: [Units], by: Region }, HDR)
is('create a column chart of units by region', { kind: 'chart', chart: 'column', values: [Units], by: Region }, HDR)
is('Draw a pie chart of price by product.', { kind: 'chart', chart: 'pie', values: [Price], by: Product }, HDR)
is('make a line graph of units over date', { kind: 'chart', chart: 'line', values: [Units], by: DateH }, HDR)
is('line chart of units and price by date', { kind: 'chart', chart: 'line', values: [Units, Price], by: DateH }, HDR)
is('plot price against units', { kind: 'chart', chart: 'scatter', values: [Price], by: Units }, HDR)
is('scatter plot of price vs units', { kind: 'chart', chart: 'scatter', values: [Price], by: Units }, HDR)
is('show units by region as a pie chart', { kind: 'chart', chart: 'pie', values: [Units], by: Region }, HDR)
is('chart units by region', { kind: 'chart', values: [Units], by: Region }, HDR)
is('Can you please make me a nice bar chart of the units by region?', { kind: 'chart', chart: 'bar', values: [Units], by: Region }, HDR)
is('make a horizontal bar chart of units by region', { kind: 'chart', chart: 'bar', values: [Units], by: Region }, HDR)
is('make a vertical bar chart of units by region', { kind: 'chart', chart: 'column', values: [Units], by: Region }, HDR)
is('make a pie chart of column C by column A', { kind: 'chart', chart: 'pie', values: [C], by: A })
is('make a chart of the dates in column A', { kind: 'chart', values: [A] }, ['Region', 'Units']) // not read as "format ... dates"
is('make a chart', { kind: 'chart' }, HDR)
is('insert a chart', { kind: 'chart' })
is('bar chart', { kind: 'chart', chart: 'bar' })
is('turn this into a chart', { kind: 'chart' })
is('make a bar chart of revenue by quarter', { kind: 'chart', chart: 'bar' }, HDR) // columns that do not exist: the dialog opens
is('make a bar chart of the sales by region', { kind: 'chart', chart: 'bar', by: Region }, HDR)
is('chart the price by product', { kind: 'chart', values: [Price], by: Product }, HDR)
is('make a bar chart of units sold by region', { kind: 'chart', chart: 'bar', values: [{ header: 'Units Sold' }], by: Region }, ['Region', 'Units Sold'])
is('make a bar chart of units by region', { kind: 'chart', chart: 'bar', values: [{ header: 'Units Sold' }], by: { header: 'Sales Region' } }, ['Sales Region', 'Units Sold'])

is('summarize units by region', { kind: 'summary', value: Units, rows: Region }, HDR)
is('Summarise the units by region and product.', { kind: 'summary', value: Units, rows: Region, cols: Product }, HDR)
is('summarize average price by region', { kind: 'summary', fn: 'average', value: Price, rows: Region }, HDR)
is('summarize the highest price by product', { kind: 'summary', fn: 'max', value: Price, rows: Product }, HDR)
is('summarize the lowest price by product', { kind: 'summary', fn: 'min', value: Price, rows: Product }, HDR)
is('summarize the number of products by region', { kind: 'summary', fn: 'count', value: Product, rows: Region }, HDR)
is('summarize total units by region', { kind: 'summary', fn: 'sum', value: Units, rows: Region }, HDR)
is('summarize by region', { kind: 'summary', rows: Region }, HDR)
is('pivot table of units by region and product', { kind: 'summary', value: Units, rows: Region, cols: Product }, HDR)
is('make a pivot table', { kind: 'summary' }, HDR)
is('create a pivot table of units by region', { kind: 'summary', value: Units, rows: Region }, HDR)
is('create a summary table of units by region', { kind: 'summary', value: Units, rows: Region }, HDR)
is('give me a summary of units by region', { kind: 'summary', value: Units, rows: Region }, HDR)
is('group units by region', { kind: 'summary', value: Units, rows: Region }, HDR)
is('break down units by region and product', { kind: 'summary', value: Units, rows: Region, cols: Product }, HDR)
is('sum units by region', { kind: 'summary', fn: 'sum', value: Units, rows: Region }, HDR)
is('total units by region', { kind: 'summary', fn: 'sum', value: Units, rows: Region }, HDR)
is('average price by region', { kind: 'summary', fn: 'average', value: Price, rows: Region }, HDR)
is('count products by region', { kind: 'summary', fn: 'count', value: Product, rows: Region }, HDR)
is('summarize', { kind: 'summary' }, HDR)
// a condition is kept in the user's words and worked out against the data, never dropped in silence (Q33)
is('total units by region in 2024', { kind: 'summary', fn: 'sum', value: Units, rows: Region, condition: 'in 2024' }, HDR)
is('summarize units by region for North', { kind: 'summary', value: Units, rows: Region, condition: 'for North' }, HDR)
is('summarize units in 2024 by region and product', { kind: 'summary', value: Units, rows: Region, cols: Product, condition: 'in 2024' }, HDR)
is('2024 units by region, summarize', null, HDR)
is('pivot table of units by region where price over 5', { kind: 'summary', value: Units, rows: Region, condition: 'where price over 5' }, HDR)
is('summarize units by region excluding West', { kind: 'summary', value: Units, rows: Region, condition: 'excluding West' }, HDR)
is('summarize units by region with product across the top', { kind: 'summary', value: Units, rows: Region, cols: Product }, HDR)
is('summarize units by region on a new sheet please', { kind: 'summary', value: Units, rows: Region }, HDR)
is('summarize units by region for each product', { kind: 'summary', value: Units, rows: Region, cols: Product }, HDR)
is('make a bar chart of units by region in 2024', { kind: 'chart', chart: 'bar', values: [Units], by: Region, condition: 'in 2024' }, HDR)
is('total time in role by region', { kind: 'summary', fn: 'sum', value: { header: 'Time in Role' }, rows: Region }, ['Region', 'Time in Role'])

// "average ... per <one row>" asks for one number across the rows, not for a table with a line for every order
const SHOP = ['Order ID', 'Region', 'Product', 'Units', 'Unit Price', 'Rep'] // the sample sheet's columns
const OrderId = { header: 'Order ID' }; const Rep = { header: 'Rep' }
for (const r of ['average units per order', 'average number of units per order', 'mean units per order', 'Can you give me the avg units per order?',
  'average units per order?', 'average units per order in the North region', 'average units per order for the North region', 'average units per sale',
  'average units per each order', 'average units per row']) no(r, SHOP)
// the row word is only a description here: these name a group
is('average units per sales rep', { kind: 'summary', fn: 'average', value: Units, rows: Rep }, SHOP)
for (const r of ['average units per order by region', 'average units per order for each region', 'average units per order in each region']) {
  is(r, { kind: 'summary', fn: 'average', value: Units, rows: Region }, SHOP)
}
no('average units per order', ['Order Date', 'Units']) // not a table by the order's date either
no('average price per unit', ['Units', 'Price'])
// ... while the name of a group, a column called exactly that, or an explicit "by"/"summarize" still makes the table
is('average units per region', { kind: 'summary', fn: 'average', value: Units, rows: Region }, SHOP)
is('average units per rep', { kind: 'summary', fn: 'average', value: Units, rows: Rep }, SHOP)
is('average units by order', { kind: 'summary', fn: 'average', value: Units, rows: OrderId }, SHOP)
is('average units per order id', { kind: 'summary', fn: 'average', value: Units, rows: OrderId }, SHOP)
is('total units per order', { kind: 'summary', fn: 'sum', value: Units, rows: OrderId }, SHOP) // several rows can belong to one order
is('summarize average units per order', { kind: 'summary', fn: 'average', value: Units, rows: OrderId }, SHOP)
is('average units per order date', { kind: 'summary', fn: 'average', value: Units, rows: { header: 'Order Date' } }, ['Order Date', 'Units'])
is('average qty per order', { kind: 'summary', fn: 'average', value: { header: 'Qty' }, rows: { header: 'Order' } }, ['Order', 'Qty'])
is('average output per line', { kind: 'summary', fn: 'average', value: { header: 'Output' }, rows: { header: 'Production Line' } }, ['Production Line', 'Output'])

// requests that merely mention these words, or name columns that do not exist, still go to the model
for (const r of ['what chart should I use', 'how many charts are there', 'show me the total by region', 'average price by category', 'sum units by city',
  'the summary row', 'pivot', 'total of the chart data', 'how do I make a pivot table']) {
  const got = parseIntent(r, HDR)
  if (r === 'pivot') assert.deepEqual(got, { kind: 'summary' }, 'a lone "pivot" opens the summary dialog'); else assert.equal(got, null, `"${r}" must go to the model but was read as ${JSON.stringify(got)}`)
  n++
}

assert.deepEqual(findColumns('units and price', HDR), [Units, Price]); n++
assert.deepEqual(findColumns('price and column B, then units', HDR), [Price, { letters: 'B' }, Units]); n++
assert.deepEqual(findColumns('the unit price by region', ['Unit Price', 'Price', 'Region']), [{ header: 'Unit Price' }, { header: 'Region' }]); n++
assert.deepEqual(findColumns('nothing here', HDR), []); n++
assert.deepEqual(findColumns('units units', HDR), [Units], 'a column named twice counts once'); n++

// ------------------------------------------------------------------------------------------------ must reach the model
for (const r of [
  'total units sold in the North region', 'sum of column D', 'average price by category', 'how many orders over 100', 'divide column B by column C',
  'count unique customers', 'list the top 3 sales', 'order total for order 1005', 'rank the sales', 'what is the largest value in column C',
  'split the total by region', 'show the total in dollars', 'lock cell A1', 'title of order 1005', 'upper limit of column B', 'lower of A1 and B1',
  'format the total', 'remove spaces from the name', 'delete column B', 'remove the first row', 'sum the sales and sort them',
  'show me orders from North', 'convert celsius to fahrenheit', 'convert 5 dollars to euros', 'what is the average of column D',
  'units sold by region', 'highest sale', 'the date of the last order', 'number of rows', 'text length of A2', 'compare column A with column B',
  'find duplicates in column A', 'count duplicates', 'is there a duplicate in column B', 'first name of customer 5', 'freeze', 'pin A1', '',
]) no(r, ['Region', 'Units', 'Price', 'Date', 'Name'])

// ------------------------------------------------------------------------------------------------ help with the sheet (ADR-0038)
is('explain this formula', { kind: 'explain' })
is('what does this formula do?', { kind: 'explain' })
is('explain D5', { kind: 'explain', cell: 'D5' })
is('explain the formula in cell E2', { kind: 'explain', cell: 'E2' })
is('why is E2 showing #REF!', { kind: 'explain', cell: 'E2' })
is('explain =SUM(A1:A5)', { kind: 'explain', formula: '=SUM(A1:A5)' })
is('summarize this table', { kind: 'overview' }, HDR)
is('give me a summary of the data', { kind: 'overview' }, HDR)
is('describe my data', { kind: 'overview' }, HDR)
is('fill down', { kind: 'fillDown' })
is('copy this formula down', { kind: 'fillDown' })
is('apply the formula to all rows', { kind: 'fillDown' })
is('fill down to row 20', { kind: 'fillDown', to: 20 })
is('add a total row', { kind: 'totals' }, HDR)
is('add totals at the bottom', { kind: 'totals' }, HDR)
for (const r of ['what does SUMIFS do', 'price times units for each row', 'total price for every row', 'add a profit column', 'add a total column', 'explain how to sort a column']) no(r, HDR)
assert.deepEqual(asksForEveryRow('price times units for each row'), {}); n++
assert.deepEqual(asksForEveryRow('add a profit column'), { header: 'Profit' }); n++
assert.deepEqual(asksForEveryRow('add a column called Total value = price * units'), { header: 'Total value' }); n++
assert.deepEqual(asksForEveryRow('Revenue = price * units for each row'), { header: 'Revenue' }); n++
assert.equal(asksForEveryRow('total units by region'), null); n++

// ------------------------------------------------------------------------------------------------ work plans (ADR-0025)
is('plan the launch of our website in 6 weeks', { kind: 'plan', goal: 'the launch of our website in 6 weeks' })
is('Can you plan the Q3 office move?', { kind: 'plan', goal: 'the Q3 office move' })
is('make a project plan for the office move', { kind: 'plan', goal: 'the office move' })
is('Create a timeline for the customer conference', { kind: 'plan', goal: 'the customer conference' })
is('draft a rollout plan to move everyone to the new system', { kind: 'plan', goal: 'move everyone to the new system' })
is('break down the product launch into tasks', { kind: 'plan', goal: 'the product launch' })
is('plan: organise the annual offsite for 30 people', { kind: 'plan', goal: 'organise the annual offsite for 30 people' })
is('make a plan', { kind: 'plan', goal: '' })
is('make a gantt chart', { kind: 'plan', goal: '' })
is(`plan the move ${'and the fit out '.repeat(25)}of the new floor`, { kind: 'plan', goal: `the move ${'and the fit out '.repeat(25)}of the new floor` })
for (const r of ['make the plan column bold', 'create a plan column', 'sum the plan column', 'plan vs actual variance', 'total of the plan price',
  'create a schedule of payments for the loan', 'create a payment schedule for the loan', 'count rows where plan is Basic',
  'make a bar chart of units by region', 'break down units by region and product', 'add the plan price to column C']) {
  assert.notEqual(parseIntent(r, ['Region', 'Units', 'Plan', 'Price'])?.kind, 'plan', `"${r}" is not a plan request`); n++
}

// ------------------------------------------------------------------------------------------------ data from the web (ADR-0026)
is('get data from https://api.frankfurter.dev/v1/latest?base=EUR', { kind: 'getdata', url: 'https://api.frankfurter.dev/v1/latest?base=EUR' })
is('https://example.com/data/Sales.CSV', { kind: 'getdata', url: 'https://example.com/data/Sales.CSV' })
is('Can you import https://docs.google.com/spreadsheets/d/abc123/edit#gid=5', { kind: 'getdata', url: 'https://docs.google.com/spreadsheets/d/abc123/edit#gid=5' })
is('get data', { kind: 'getdata', url: '' })
is('import data from the web', { kind: 'getdata', url: '' })
for (const r of ['get data from column A', 'count the links like https://x.com in column B', 'is https://x.com in A2', 'get the total data', 'load the sales data']) {
  assert.notEqual(parseIntent(r, ['Region', 'Units'])?.kind, 'getdata', `"${r}" is not a data request`); n++
}

// ------------------------------------------------------------------------------------------------ printing (ADR-0041)
for (const r of ['print', 'Print this sheet', 'print the table', 'print preview']) is(r, { kind: 'print', pdf: false })
for (const r of ['save as pdf', 'export to PDF', 'Save this sheet as a PDF', 'make a pdf of this table', 'pdf']) is(r, { kind: 'print', pdf: true })
for (const r of ['print the total of column B', 'how many print jobs are there', 'sum the pdf column', 'export the data to csv']) {
  assert.notEqual(parseIntent(r, ['Print', 'PDF'])?.kind, 'print', `"${r}" is not a print request`); n++
}

// ------------------------------------------------------------------------------------------------ columns
assert.deepEqual(findColumn('sum column C', []), { letters: 'C' }); n++
assert.deepEqual(findColumn('sort the Price column', ['Item', 'Price']), { header: 'Price' }); n++
assert.deepEqual(findColumn('by first name', ['First Name', 'Last Name']), { header: 'First Name' }); n++
assert.deepEqual(findColumn('column age', ['Age']), { header: 'Age' }); n++
assert.deepEqual(findColumn('column AGE', ['Age']), { letters: 'AGE' }); n++
assert.equal(findColumn('split column by comma', ['Region']), undefined, 'a stop word is not a column letter'); n++
assert.deepEqual(findColumn('the unit_price', ['Unit_Price']), { header: 'Unit_Price' }); n++
assert.equal(resolveColumn({ letters: 'A' }, []), 0); assert.equal(resolveColumn({ letters: 'AA' }, []), 26); assert.equal(resolveColumn({ letters: 'XFD' }, []), 16383); n += 3
assert.equal(resolveColumn({ letters: 'XFE' }, []), null); n++
assert.equal(resolveColumn({ header: 'price' }, ['Item', 'Price'], 2), 3, 'header index plus the first column of the data'); n++
assert.equal(resolveColumn({ header: 'nope' }, ['Item']), null); n++

console.log(`operation parser checks passed (${n})`)
