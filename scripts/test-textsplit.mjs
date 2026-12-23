// Unit checks for Text to Columns, value inference and the clean-up helpers (run: node scripts/test-textsplit.mjs).
import assert from 'node:assert/strict'
import { splitText, detectDelimiter, splitColumn } from '../src/shared/textsplit.ts'
import { inferTyped, inferColumn, inferValue, dateSerial, trimSpaces, cleanText, properCase, applyCleanOp } from '../src/shared/infer.ts'
import { resultFormat, sumTerms } from '../src/shared/dateFormula.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }
const comma = { delimiters: [','], qualifier: '"' }

// ---------------------------------------------------------------------------------------------- splitText
t('comma split', () => assert.deepEqual(splitText('a,b,c', comma), ['a', 'b', 'c']))
t('the screenshot row', () => assert.deepEqual(splitText('1,Cherey,Ure,cure0@slashdot.org,Female,98.118.122.101', comma), ['1', 'Cherey', 'Ure', 'cure0@slashdot.org', 'Female', '98.118.122.101']))
t('quoted field keeps its comma', () => assert.deepEqual(splitText('"Smith, J",3', comma), ['Smith, J', '3']))
t('doubled quote is one quote', () => assert.deepEqual(splitText('"said ""hi""",x', comma), ['said "hi"', 'x']))
t('qualifier only counts at the start of a field', () => assert.deepEqual(splitText('ab"c,d"', comma), ['ab"c', 'd"']))
t('no qualifier: quotes are plain characters', () => assert.deepEqual(splitText('"a,b"', { delimiters: [','], qualifier: '' }), ['"a', 'b"']))
t('unclosed quote swallows the rest', () => assert.deepEqual(splitText('"abc,def', comma), ['abc,def']))
t('empty fields are kept', () => assert.deepEqual(splitText('a,,b', comma), ['a', '', 'b']))
t('consecutive delimiters as one', () => assert.deepEqual(splitText('a,,b', { ...comma, consecutiveAsOne: true }), ['a', 'b']))
t('several delimiters at once', () => assert.deepEqual(splitText('a;b,c', { delimiters: [',', ';'] }), ['a', 'b', 'c']))
t('space with consecutive', () => assert.deepEqual(splitText('a   b  c', { delimiters: [' '], consecutiveAsOne: true }), ['a', 'b', 'c']))
t('line break delimiter handles CR LF, LF and CR', () => assert.deepEqual(splitText('x\r\ny\nz\rw', { delimiters: ['\n'] }), ['x', 'y', 'z', 'w']))
t('multi-character delimiter', () => assert.deepEqual(splitText('a::b::c', { delimiters: ['::'] }), ['a', 'b', 'c']))
t('longest delimiter wins', () => assert.deepEqual(splitText('a, b', { delimiters: [',', ', '] }), ['a', 'b']))
t('trim', () => assert.deepEqual(splitText(' a , b ', { delimiters: [','], trim: true }), ['a', 'b']))
t('without trim the spaces stay', () => assert.deepEqual(splitText(' a , b ', { delimiters: [','] }), [' a ', ' b ']))
t('no delimiter chosen: text is returned whole', () => assert.deepEqual(splitText('a,b', { delimiters: [] }), ['a,b']))
t('tab', () => assert.deepEqual(splitText('a\tb', { delimiters: ['\t'] }), ['a', 'b']))
t('trailing delimiter gives an empty last piece', () => assert.deepEqual(splitText('a,b,', comma), ['a', 'b', '']))
t('empty text', () => assert.deepEqual(splitText('', comma), ['']))

// ------------------------------------------------------------------------------------------ detectDelimiter
const mockaroo = ['id,first_name,last_name,email,gender,ip_address', '1,Cherey,Ure,cure0@slashdot.org,Female,98.118.122.101', '2,Jenny,Foxhall,jfoxhall1@cdc.gov,Female,212.156.80.88', '3,Zaneta,Beceril,zbeceril2@weibo.com,Female,67.44.109.129']
t('detects comma in the screenshot data', () => { const d = detectDelimiter(mockaroo); assert.equal(d.delimiter, ','); assert.equal(d.columns, 6) })
t('detects semicolon', () => assert.equal(detectDelimiter(['a;b;c', '1;2;3', '4;5;6']).delimiter, ';'))
t('detects tab', () => assert.equal(detectDelimiter(['a\tb', '1\t2', '3\t4']).delimiter, '\t'))
t('detects pipe', () => assert.equal(detectDelimiter(['a|b|c', '1|2|3']).delimiter, '|'))
t('quoted commas do not confuse it', () => assert.equal(detectDelimiter(['"Smith, J",3', '"Jones, K",4', '"Lee, M",5']).columns, 2))
t('falls back to space for names', () => { const d = detectDelimiter(['John Smith', 'Mary Jones', 'Ann Lee']); assert.equal(d.delimiter, ' '); assert.equal(d.columns, 2) })
t('ordinary sentences are not split', () => assert.equal(detectDelimiter(['Hello, world', 'No commas here at all', 'Another line of text', 'One more, maybe']), null))
t('blank lines are ignored', () => assert.equal(detectDelimiter(['a,b', '', '1,2', '   ']).delimiter, ','))
t('nothing to detect', () => assert.equal(detectDelimiter([]), null))
t('inconsistent counts are rejected', () => assert.equal(detectDelimiter(['a,b,c,d', 'x', 'y', 'z,z', 'q']), null))

// ----------------------------------------------------------------------------------------------- splitColumn
t('splitColumn: widths, trailing empties dropped, empty source cells', () => {
  const r = splitColumn(['a,b,c', null, '', 'd,e,', 'f'], { delimiters: [','], qualifier: '"', convert: true })
  assert.equal(r.width, 3)
  assert.deepEqual(r.rows.map((x) => x.length), [3, 0, 0, 2, 1])
  assert.deepEqual(r.pieces[3], ['d', 'e'])
})
t('splitColumn converts numbers and keeps text', () => {
  const r = splitColumn(['1,Cherey,98.118.122.101,007'], { delimiters: [','], convert: true })
  assert.deepEqual(r.rows[0].map((c) => c.v), [1, 'Cherey', '98.118.122.101', '007'])
})
t('splitColumn without conversion keeps everything text', () => {
  const r = splitColumn(['1,2'], { delimiters: [','] })
  assert.deepEqual(r.rows[0].map((c) => c.v), ['1', '2'])
})
t('empty pieces become empty cells', () => assert.equal(splitColumn(['a,,b'], { delimiters: [','] }).rows[0][1], null))

// ----------------------------------------------------------------------------------------------- inferValue
t('inferValue: unchanged rules', () => {
  assert.equal(inferValue('42'), 42); assert.equal(inferValue('-3.5'), -3.5); assert.equal(inferValue('1e3'), 1000)
  assert.equal(inferValue('007'), '007'); assert.equal(inferValue('0'), 0); assert.equal(inferValue('+5'), 5)
  assert.equal(inferValue('1234567890123456789'), '1234567890123456789'); assert.equal(inferValue('TRUE'), true); assert.equal(inferValue('1,5'), '1,5')
})

// ----------------------------------------------------------------------------------------------- inferTyped
const near = (a, b) => Math.abs(a - b) < 1e-6
t('dateSerial anchors', () => { assert.equal(dateSerial(2024, 1, 1), 45292); assert.equal(dateSerial(2024, 1, 5), 45296); assert.equal(dateSerial(1970, 1, 1), 25569); assert.equal(dateSerial(1900, 3, 1), 61); assert.equal(dateSerial(1900, 1, 1), null); assert.equal(dateSerial(2024, 2, 30), null); assert.equal(dateSerial(2024, 2, 29), 45351) })
t('plain numbers and identifiers', () => {
  assert.deepEqual(inferTyped('42'), { v: 42 }); assert.deepEqual(inferTyped('007'), { v: '007' }); assert.deepEqual(inferTyped('hello'), { v: 'hello' })
  assert.deepEqual(inferTyped('98.118.122.101'), { v: '98.118.122.101' }); assert.deepEqual(inferTyped('TRUE'), { v: true }); assert.deepEqual(inferTyped(''), { v: '' })
})
t('grouped numbers', () => { assert.deepEqual(inferTyped('1,234'), { v: 1234, fmt: '#,##0' }); assert.deepEqual(inferTyped('1,234.50'), { v: 1234.5, fmt: '#,##0.00' }); assert.deepEqual(inferTyped('-12,345,678'), { v: -12345678, fmt: '#,##0' }); assert.deepEqual(inferTyped('1,23'), { v: '1,23' }) })
t('percentages', () => { assert.deepEqual(inferTyped('12%'), { v: 0.12, fmt: '0%' }); assert.deepEqual(inferTyped('12.5%'), { v: 0.125, fmt: '0.0%' }); assert.deepEqual(inferTyped('-3%'), { v: -0.03, fmt: '0%' }) })
t('currency', () => {
  assert.deepEqual(inferTyped('$1,234.50'), { v: 1234.5, fmt: '$#,##0.00' }); assert.deepEqual(inferTyped('$5'), { v: 5, fmt: '$#,##0' })
  assert.deepEqual(inferTyped('($5.00)'), { v: -5, fmt: '$#,##0.00' }); assert.deepEqual(inferTyped('-$5'), { v: -5, fmt: '$#,##0' }); assert.deepEqual(inferTyped('$-5'), { v: -5, fmt: '$#,##0' })
  assert.deepEqual(inferTyped('€10'), { v: 10, fmt: '[$€-407]#,##0' }); assert.deepEqual(inferTyped('£2.5'), { v: 2.5, fmt: '[$£-809]#,##0.0' }); assert.deepEqual(inferTyped('($5.00'), { v: '($5.00' })
})
t('ISO dates', () => { assert.deepEqual(inferTyped('2024-01-05'), { v: 45296, fmt: 'yyyy-mm-dd' }); assert.deepEqual(inferTyped('2024-1-5'), { v: 45296, fmt: 'yyyy-mm-dd' }); assert.deepEqual(inferTyped('2024-02-30'), { v: '2024-02-30' }); assert.deepEqual(inferTyped('1900-01-01'), { v: '1900-01-01' }) })
t('US dates', () => { assert.deepEqual(inferTyped('1/5/2024'), { v: 45296, fmt: 'm/d/yyyy' }); assert.deepEqual(inferTyped('13/5/2024'), { v: '13/5/2024' }); assert.deepEqual(inferTyped('2/30/2024'), { v: '2/30/2024' }) })
t('date-times', () => {
  const a = inferTyped('2024-01-05 14:30'); assert.ok(near(a.v, 45296 + 14.5 / 24)); assert.equal(a.fmt, 'yyyy-mm-dd hh:mm')
  const b = inferTyped('2024-01-05T14:30:15'); assert.ok(near(b.v, 45296 + (14 * 3600 + 30 * 60 + 15) / 86400)); assert.equal(b.fmt, 'yyyy-mm-dd hh:mm:ss')
  assert.deepEqual(inferTyped('2024-01-05 25:00'), { v: '2024-01-05 25:00' })
})
t('times', () => {
  const a = inferTyped('14:30'); assert.ok(near(a.v, 14.5 / 24)); assert.equal(a.fmt, 'h:mm')
  const b = inferTyped('2:30 PM'); assert.ok(near(b.v, 14.5 / 24)); assert.equal(b.fmt, 'h:mm AM/PM')
  const c = inferTyped('12:00 AM'); assert.equal(c.v, 0)
  const d = inferTyped('12:00 PM'); assert.ok(near(d.v, 0.5))
  assert.deepEqual(inferTyped('12:75'), { v: '12:75' }); assert.deepEqual(inferTyped('99:00'), { v: '99:00' }); assert.deepEqual(inferTyped('13:00 PM'), { v: '13:00 PM' })
})
t('things that must stay text', () => { for (const s of ['1-2', '555-1234', '1.2.3', 'v1.0', '12:5', '#N/A', '5%x', '$', '€', '2024/13/05', '2024-1/5', '24/01/05']) assert.deepEqual(inferTyped(s), { v: s }, s) })
t('dateSerial agrees with the Date object for every day from 1900 to 2200, and rejects what is not a date', () => {
  const viaDate = (y, m, d) => { const t = Date.UTC(y, m - 1, d); const dt = new Date(t); if (y < 1900 || m < 1 || m > 12 || d < 1 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null; const s = Math.round(t / 86400000) + 25569; return s >= 61 ? s : null }
  for (let y = 1899; y <= 2200; y++) for (let m = 0; m <= 13; m++) for (let d = 0; d <= 32; d++) assert.equal(dateSerial(y, m, d), viaDate(y, m, d), `${y}-${m}-${d}`)
  for (const y of [2400, 2800, 3000, 4000, 9999]) for (let m = 1; m <= 12; m++) for (const d of [1, 28, 29, 30, 31]) assert.equal(dateSerial(y, m, d), viaDate(y, m, d), `${y}-${m}-${d}`)
  assert.equal(dateSerial(10000, 1, 1), null); assert.equal(dateSerial(2024, 1.5, 1), null); assert.equal(dateSerial(NaN, 1, 1), null)
  assert.equal(dateSerial(1900, 3, 1), 61); assert.equal(dateSerial(2024, 1, 5), 45296); assert.equal(dateSerial(1900, 2, 28), null, 'before 1900-03-01 Excel serials differ: not converted')
})
t('year-first dates with slashes (what TODAY() shows in the grid)', () => {
  assert.deepEqual(inferTyped('2024/01/05'), { v: 45296, fmt: 'yyyy/mm/dd' }); assert.deepEqual(inferTyped('2024/1/5'), { v: 45296, fmt: 'yyyy/mm/dd' })
  const a = inferTyped('2024/01/05 14:30'); assert.ok(near(a.v, 45296 + 14.5 / 24)); assert.equal(a.fmt, 'yyyy/mm/dd hh:mm')
  assert.deepEqual(inferTyped('2024/02/30'), { v: '2024/02/30' })
})
t('dates with a month name, with the number format that shows the same text', () => {
  const jan5 = dateSerial(2024, 1, 5)
  for (const [text, fmt] of [['5-Jan-24', 'd-mmm-yy'], ['05-Jan-2024', 'dd-mmm-yyyy'], ['5 January 2024', 'd mmmm yyyy'], ['Jan 5, 2024', 'mmm d, yyyy'], ['January 5, 2024', 'mmmm d, yyyy'], ['January 5 2024', 'mmmm d yyyy'], ['Jan 05, 2024', 'mmm dd, yyyy'],
    ['Friday, January 5, 2024', 'dddd, mmmm d, yyyy'], ['Fri, Jan 5, 2024', 'ddd, mmm d, yyyy'], ['Friday, 5 January 2024', 'dddd, d mmmm yyyy'], ['Jan 5th, 2024', 'mmm d, yyyy'], ['jan 5, 2024', 'mmm d, yyyy'], ['5 Jan. 2024', 'd mmm yyyy']]) assert.deepEqual(inferTyped(text), { v: jan5, fmt }, text)
  assert.deepEqual(inferTyped('Sept 5, 2024'), { v: dateSerial(2024, 9, 5), fmt: 'mmm d, yyyy' }); assert.equal(inferTyped('May 5, 2024').v, dateSerial(2024, 5, 5))
  assert.equal(inferTyped('31-Dec-99').v, dateSerial(1999, 12, 31)); assert.equal(inferTyped('1-Jan-29').v, dateSerial(2029, 1, 1)); assert.equal(inferTyped('1-Jan-30').v, dateSerial(1930, 1, 1), 'two-digit years: 00-29 is 20xx, 30-99 is 19xx')
  assert.equal(inferTyped('Monday, December 21, 2026').v, dateSerial(2026, 12, 21))
  for (const s of ['Saturday, January 5, 2024', 'Feb 30, 2024', '31-Apr-24', 'March 2024', 'Jan 5, 24', 'Hello 5', 'Name 12', '5-Foo-24', 'Jan 5', '5 Jan', 'January 5, 1850', '12 monkeys 2024', 'Mon 5']) assert.deepEqual(inferTyped(s), { v: s }, s + ' stays text')
})
t('slash dates remember their zero padding', () => {
  assert.equal(inferTyped('03/14/2024').fmt, 'mm/dd/yyyy'); assert.equal(inferTyped('3/14/2024').fmt, 'm/d/yyyy'); assert.equal(inferTyped('14/03/2024', { slash: 'dmy' }).fmt, 'dd/mm/yyyy'); assert.equal(inferTyped('4/3/2024', { slash: 'dmy' }).fmt, 'd/m/yyyy')
  assert.equal(inferTyped('4/3/2024', { slash: 'dmy' }).v, dateSerial(2024, 3, 4)); assert.equal(inferTyped('4/3/2024').v, dateSerial(2024, 4, 3)) // March 4 against April 3
  assert.equal(inferTyped('3/4/2024', { pad: true }).fmt, 'mm/dd/yyyy')
})
t('slash dates can be switched off', () => assert.deepEqual(inferTyped('1/5/2024', { slash: 'none' }), { v: '1/5/2024' }))
t('thousands separators can be switched off (semicolon files use a decimal comma)', () => {
  assert.deepEqual(inferTyped('1,234', { grouping: false }), { v: '1,234' }); assert.deepEqual(inferTyped('$1,234.50', { grouping: false }), { v: '$1,234.50' })
  assert.deepEqual(inferTyped('$5.00', { grouping: false }), { v: 5, fmt: '$#,##0.00' }); assert.deepEqual(inferTyped('12%', { grouping: false }), { v: 0.12, fmt: '0%' })
})
t('inferColumn: the column decides day-first or month-first', () => {
  const fmts = (a) => a.map((x) => x.fmt)
  const dmy = inferColumn(['13/1/2024', '5/2/2024', '1/3/2024']); assert.deepEqual(dmy.map((x) => x.v), [dateSerial(2024, 1, 13), dateSerial(2024, 2, 5), dateSerial(2024, 3, 1)]); assert.deepEqual(fmts(dmy), ['d/m/yyyy', 'd/m/yyyy', 'd/m/yyyy'])
  assert.deepEqual(fmts(inferColumn(['13/01/2024', '5/2/2024'])), ['dd/mm/yyyy', 'dd/mm/yyyy'], 'one zero-padded value makes the whole column zero-padded')
  const mdy = inferColumn(['01/13/2024', '5/2/2024']); assert.deepEqual(mdy.map((x) => x.v), [dateSerial(2024, 1, 13), dateSerial(2024, 5, 2)]); assert.deepEqual(fmts(mdy), ['mm/dd/yyyy', 'mm/dd/yyyy'])
  assert.deepEqual(inferColumn(['13/01/2024', '01/13/2024']).map((x) => x.v), ['13/01/2024', '01/13/2024'], 'both orders in one column: stays text')
  assert.deepEqual(inferColumn(['5/2/2024', '31/31/2024']).map((x) => x.v), ['5/2/2024', '31/31/2024'], 'an impossible date: the whole column stays text')
  assert.deepEqual(inferColumn(['5/2/2024', '6/3/2024']).map((x) => x.v), [dateSerial(2024, 5, 2), dateSerial(2024, 6, 3)], 'no evidence either way: US order')
  assert.deepEqual(inferColumn(['1/1/1850', '5/2/2024']).map((x) => x.v), ['1/1/1850', '5/2/2024'], 'a date before 1900 cannot be a serial: text')
})
t('inferColumn: other values are typed one by one', () => {
  const r = inferColumn(['12%', 'n/a', '2024-01-05', '007', '1,234.5', 'TRUE', ''])
  assert.deepEqual(r, [{ v: 0.12, fmt: '0%' }, { v: 'n/a' }, { v: 45296, fmt: 'yyyy-mm-dd' }, { v: '007' }, { v: 1234.5, fmt: '#,##0.0' }, { v: true }, { v: '' }])
  assert.deepEqual(inferColumn([]), [])
})
t('splitColumn copes with hundreds of thousands of rows (no argument-spread limit)', () => {
  const texts = Array.from({ length: 300000 }, (_, i) => `${i},x${i},2024-01-05`)
  const r = splitColumn(texts, { delimiters: [','], convert: true })
  assert.equal(r.width, 3); assert.equal(r.rows.length, 300000); assert.equal(r.rows[299999][0].v, 299999); assert.equal(r.rows[7][2].fmt, 'yyyy-mm-dd')
})
t('splitColumn types each result column on its own', () => {
  const r = splitColumn(['a,13/01/2024,5/2/2024', 'b,05/02/2024,6/3/2024'], { delimiters: [','], convert: true })
  assert.equal(r.rows[0][1].v, dateSerial(2024, 1, 13), 'second column is day first'); assert.equal(r.rows[1][1].v, dateSerial(2024, 2, 5))
  assert.equal(r.rows[0][2].v, dateSerial(2024, 5, 2), 'third column has no evidence: US order'); assert.equal(r.rows[0][0].v, 'a')
  const ragged = splitColumn(['x,1', 'y'], { delimiters: [','], convert: true }); assert.equal(ragged.rows[0][1].v, 1); assert.equal(ragged.rows[1][1], undefined)
  const empty = splitColumn(['a,,b'], { delimiters: [','], convert: true }); assert.equal(empty.rows[0][1], null)
  const plain = splitColumn(['a,1/5/2024'], { delimiters: [','] }); assert.deepEqual(plain.rows[0][1], { v: '1/5/2024' })
})

// ------------------------------------------------------------------------------------------------- clean-up
t('trimSpaces', () => {
  assert.equal(trimSpaces('  a   b  '), 'a b'); assert.equal(trimSpaces('a\u00A0\u00A0b'), 'a b'); assert.equal(trimSpaces('a \n b'), 'a\nb'); assert.equal(trimSpaces('\t x \t'), 'x'); assert.equal(trimSpaces(''), '')
})
t('cleanText', () => { assert.equal(cleanText('a\nb\tc\u0007d'), 'a b cd'); assert.equal(cleanText('  line1\r\nline2  '), 'line1 line2') })
t('properCase', () => {
  assert.equal(properCase("o'brien mcgraith-smith 3rd don't"), "O'Brien Mcgraith-Smith 3rd Don't")
  assert.equal(properCase('JOHN SMITH'), 'John Smith'); assert.equal(properCase('marie-ann'), 'Marie-Ann'); assert.equal(properCase('élodie dupont'), 'Élodie Dupont'); assert.equal(properCase(''), '')
})
t('applyCleanOp', () => { assert.equal(applyCleanOp('upper', 'ab'), 'AB'); assert.equal(applyCleanOp('lower', 'AB'), 'ab'); assert.equal(applyCleanOp('proper', 'ann LEE'), 'Ann Lee'); assert.equal(applyCleanOp('trim', ' a '), 'a'); assert.equal(applyCleanOp('clean', 'a\nb'), 'a b') })

t('a sum of a date and days takes the date format; a difference of two dates does not (Q35)', () => {
  const formats = { A2: 'yyyy-mm-dd', B2: 'yyyy-mm-dd', C2: 'General', D2: '#,##0', E2: 'h:mm' }
  const of = (formula) => resultFormat(formula, (ref) => formats[ref] ?? '')
  assert.deepEqual([of('=A2+1'), of('=$A$2 - 7'), of('=A2+C2'), of('=A2'), of('=1+A2'), of('=E2+1')], ['yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd', 'yyyy-mm-dd', 'h:mm'])
  assert.deepEqual([of('=B2-A2'), of('=C2-A2'), of('=A2+B2'), of('=C2+1'), of('=D2+1')], [null, null, null, null, null])
  assert.deepEqual([of('=SUM(A2:B2)'), of('=A2*2'), of('=A2+Sheet2!B2'), of('=A2&"x"'), of('A2+1')], [null, null, null, null, null])
  assert.deepEqual(sumTerms('=a2+b10-3'), [{ ref: 'A2', sign: 1 }, { ref: 'B10', sign: 1 }])
})

console.log(`text split / inference checks passed (${n})`)
