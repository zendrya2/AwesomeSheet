// Unit checks for the helper features that need no model (run: node scripts/test-assist.mjs): filling a formula down,
// explaining it, and the overview of a table (ADR-0038).
import assert from 'node:assert/strict'
import { anchorForFill, shiftFormula, sumsAbove, tokenize } from '../src/shared/formulaTokens.ts'
import { explainFormula, nameReference, parseFormula } from '../src/shared/explain.ts'
import { describeTable } from '../src/shared/overview.ts'
import { titleRows } from '../src/shared/table.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }

t('filling down moves relative references only', () => {
  assert.equal(shiftFormula('=B2*C2', 3), '=B5*C5')
  assert.equal(shiftFormula('=B2*$C$1+D$3+$E4', 1), '=B3*$C$1+D$3+$E5')
  assert.equal(shiftFormula('=SUM(A2:B4)+A:A', 2), '=SUM(A4:B6)+A:A')
  assert.equal(shiftFormula("=VLOOKUP(A2,'My Sheet'!$A$1:$B$9,2,FALSE)", 4), "=VLOOKUP(A6,'My Sheet'!$A$1:$B$9,2,FALSE)")
  assert.equal(shiftFormula('=IF(A1="B2",LOG10(C3),TRUE)', 1), '=IF(A2="B2",LOG10(C4),TRUE)', 'text in quotes and function names stay')
  assert.equal(shiftFormula('=A1', -3), '=#REF!', 'a reference pushed off the sheet')
  assert.equal(shiftFormula('=SUM($2:3)', 1), '=SUM($2:4)')
  assert.equal(shiftFormula('=A1 & " x"', 1, 1), '=B2 & " x"')
  assert.equal(tokenize('=Data!B2+1').map((x) => x.type).join(), 'ref,op,num')
})

t('a formula is read as a tree', () => {
  assert.equal(parseFormula('=1+2*3').op, '+')
  assert.equal(parseFormula('=(1+2)*3').op, '*')
  assert.equal(parseFormula('=-A1%').t, 'neg')
  assert.equal(parseFormula('=SUM('), null)
  assert.equal(parseFormula('=IF(A1,,2)').args[1], null)
})

const table = { firstColumn: 0, headers: ['Region', 'Product', 'Units', 'Price'], headerRow: 1, lastRow: 9 }
const name = (ref) => nameReference(ref, (sheet) => (sheet ? undefined : table))
const says = (formula) => explainFormula(formula, name).text

t('references are named by their headings', () => {
  assert.equal(name('C2:C9'), 'the Units column (C2:C9)')
  assert.equal(name('$C:$C'), 'the Units column (C:C)')
  assert.equal(name('C3'), 'C3 (Units)')
  assert.equal(name('C1'), 'the heading "Units"')
  assert.equal(name('A2:D9'), 'A2:D9 (Region to Price)')
  assert.equal(name('H7'), 'H7')
  assert.equal(name('Other!A1'), 'A1 on Other')
})

t('explanations in plain words', () => {
  assert.equal(says('=SUMIFS(C2:C9,A2:A9,"North",D2:D9,">5")'), 'It shows the total of the Units column (C2:C9) for the rows where the Region column (A2:A9) is "North" and the Price column (D2:D9) is over 5.')
  assert.equal(says('=IF(C2>10,"High","Low")'), 'It shows "High" if C2 (Units) is more than 10, otherwise "Low".')
  assert.equal(says('=C2*D2'), 'It shows C2 (Units) times D2 (Price).')
  assert.equal(says('=(C2+1)*2'), 'It shows (C2 (Units) plus 1) times 2.')
  assert.equal(says('=IFERROR(VLOOKUP(A2,A2:D9,3,FALSE),0)'), 'It shows A2 (Region) looked up in the first column of A2:D9 (Region to Price), giving the value from its column 3 (exact match only), or 0 if that gives an error.')
  assert.equal(says('=COUNTIF(B2:B9,"Pen")'), 'It shows how many cells have the Product column (B2:B9) where it is "Pen".')
  assert.equal(says('=_xlfn.XLOOKUP("x",A2:A9,C2:C9,"none")'), 'It shows the value from the Units column (C2:C9) next to "x" found in the Region column (A2:A9), or "none" if it is not there.')
  assert.equal(says('=AVERAGEIF(A2:A9,"<>West",C2:C9)'), 'It shows the average of the Units column (C2:C9) for the rows where the Region column (A2:A9) is not West.')
  assert.deepEqual(explainFormula('=ERF(1)+ERF(2)', name).unknown, ['ERF'])
  assert.equal(explainFormula('=SUM(', name), null)
})

t('the overview of a table', () => {
  const lines = describeTable('A1:D5', [
    { header: 'Region', values: ['North', 'South', 'north', 'North'], isDate: false },
    { header: 'Units', values: [10, 5, 7, 10], isDate: false },
    { header: 'Date', values: [45047, 45323, null, 45047], isDate: true },
    { header: 'Order ID', values: [1, 2, 3, 1], isDate: false },
  ])
  assert.equal(lines[0], 'A1:D5: 4 rows and 4 columns.')
  assert.equal(lines[1], 'Region: text, 2 different values, most often North (3), South (1)')
  assert.equal(lines[2], 'Units: numbers from 5 to 10, total 32, average 8')
  assert.equal(lines[3], 'Date: dates from 1 May 2023 to 1 Feb 2024; 1 empty cell')
  assert.equal(lines[4], 'Order ID: numbers from 1 to 3, 3 different ones')
  assert.equal(lines[5], '1 row is an exact copy of an earlier row (Data > Remove Duplicates takes them out).')
  assert.equal(describeTable('A1:A3', [{ header: 'Name', values: ['a', 'b'], isDate: false }])[1], 'Name: text, all different')
})

t('a row formula is pinned before it is copied down', () => {
  const table = { firstRow: 2, lastRow: 9, firstCol: 0, lastCol: 3 }
  assert.equal(anchorForFill('=C2*D2', table), '=C2*D2')
  assert.equal(anchorForFill('=C2/SUM(C2:C9)', table), '=C2/SUM($C$2:$C$9)', 'the whole column stays')
  assert.equal(anchorForFill('=C2*H1', table), '=C2*$H$1', 'a rate outside the table stays')
  assert.equal(anchorForFill('=C2*F2', table), '=C2*$F$2', 'also on the same row, outside the table')
  assert.equal(anchorForFill('=D3-D2', table), '=D3-D2', 'the row above, inside the table, moves')
  assert.equal(anchorForFill('=VLOOKUP(A2,Rates!A2:B5,2,FALSE)', table), '=VLOOKUP(A2,Rates!$A$2:$B$5,2,FALSE)')
  assert.equal(anchorForFill('=B2-Last!B2', table), '=B2-Last!B2', 'a matching row on another sheet moves')
  assert.equal(anchorForFill('=SUM(A2:C2)+COUNT(B:B)', table), '=SUM(A2:C2)+COUNT(B:B)', 'a range within the row moves')
  assert.equal(anchorForFill('=SUM($C$2:C2)', table), '=SUM($C$2:C2)')
})

t('a total at the foot of a column is recognised', () => {
  assert.equal(sumsAbove('=SUM(C2:C9)', 2, 10), true)
  assert.equal(sumsAbove('=SUM(C2:C9)', 3, 10), false, 'another column')
  assert.equal(sumsAbove('=C9*D9', 2, 10), false)
  assert.equal(sumsAbove('=SUM(A10:C10)', 2, 10), false, 'a sum across the row')
})

t('headings under a title or a gap are found', () => {
  const merged = (r, c) => r === 0 && c === 0
  assert.equal(titleRows([['Title', '', ''], ['Item', 'Region', 'Units'], ['a', 'b', 1]], merged), 1, 'a merged title')
  assert.equal(titleRows([['Report', ''], ['', ''], ['Item', 'Qty'], ['a', 1]], () => false), 2, 'a title and a gap')
  assert.equal(titleRows([['', ''], ['Item', 'Qty'], ['a', 1]], () => false), 1, 'a gap')
  assert.equal(titleRows([['Name', '', ''], ['Alice', 'x', 'y'], ['b', 1, 2]], () => false), 0, 'one heading alone is not a title')
  assert.equal(titleRows([['Item', 'Qty'], ['a', 1]], () => false), 0)
  assert.equal(titleRows([['Total'], [''], ['x'], ['y']], () => false), 0, 'one column has no title')
})

console.log(`assist checks passed (${n})`)
