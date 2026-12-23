// Unit tests for the file readers/writers (no Electron, no model): node scripts/test-fileio.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { inferValue, decodeText, readCsv, writeCsv } from '../src/main/fileio/csv.ts'
import { readWorkbookFile, writeWorkbookFile } from '../src/main/fileio/index.ts'
import { getRegion, regionOf, setRegion } from '../src/shared/infer.ts'
import { readXlsx, writeXlsx } from '../src/main/fileio/xlsx.ts'
import { addXlfnPrefixes, stripXlfnPrefixes } from '../src/shared/xlfn.ts'
import { coalesceRanges } from '../src/main/fileio/features.ts'
import { applyTint, parseThemePalette, resolveColor } from '../src/main/fileio/themeColors.ts'
import { parseRange, formatRange, sanitizeSheetNames, parseAddress, columnLabel } from '../src/shared/workbook.ts'
import { odfFormula, odfReference, readOds } from '../src/main/fileio/ods.ts'
import { RecoveryStore } from '../src/main/recovery.ts'
import { odsFixture } from './lib/ods-fixture.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awesomesheet-fileio-'))
let n = 0
const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name) }

// ---------- helpers
await t('address/range helpers', () => {
  assert.deepEqual(parseAddress('B3'), { row: 2, col: 1 })
  assert.deepEqual(parseAddress('$AA$10'), { row: 9, col: 26 })
  assert.equal(parseAddress('nope'), null)
  assert.deepEqual(parseRange('A1:B2'), [0, 0, 1, 1])
  assert.deepEqual(parseRange('C5'), [4, 2, 4, 2])
  assert.equal(formatRange([0, 0, 1, 27]), 'A1:AB2')
  assert.equal(columnLabel(26), 'AA')
})
await t('sheet names are made valid and unique', () => {
  assert.deepEqual(sanitizeSheetNames(['Data', 'data', 'a/b:c', '', 'x'.repeat(40)]), ['Data', 'data (2)', 'a_b_c', 'Sheet4', 'x'.repeat(31)])
})

// ---------- CSV
await t('csv value inference keeps identifiers as text', () => {
  assert.equal(inferValue('42'), 42)
  assert.equal(inferValue('-3.5'), -3.5)
  assert.equal(inferValue('1e3'), 1000)
  assert.equal(inferValue('007'), '007')
  assert.equal(inferValue('0'), 0)
  assert.equal(inferValue('0.5'), 0.5)
  assert.equal(inferValue('1234567890123456789'), '1234567890123456789')
  assert.equal(inferValue('12 34'), '12 34')
  assert.equal(inferValue('TRUE'), true)
  assert.equal(inferValue('hello'), 'hello')
  assert.equal(inferValue('1,5'), '1,5')
})
await t('csv: quotes, embedded newlines, BOM, ragged rows, trailing newline', () => {
  const text = '\uFEFFname,qty,note\r\n"Smith, J",3,"said ""hi""\nthere"\r\nplain,4\r\n'
  const m = readCsv(Buffer.from(text, 'utf8'), 'f')
  const c = m.sheets[0].cells
  assert.equal(c[0][0].v, 'name')
  assert.equal(c[1][0].v, 'Smith, J')
  assert.equal(c[1][1].v, 3)
  assert.equal(c[1][2].v, 'said "hi"\nthere')
  assert.equal(c[2][1].v, 4)
  assert.equal(c[2][2], undefined)
  assert.equal(m.sheets[0].rowCount, 3, 'trailing newline must not add a row')
  assert.equal(m.sheets[0].colCount, 3)
})
await t('csv: semicolon and tab delimiters are detected', () => {
  assert.equal(readCsv(Buffer.from('a;b;c\n1;2;3\n'), 'f').sheets[0].cells[1][2].v, 3)
  assert.equal(readCsv(Buffer.from('a\tb\n1\t2\n'), 'f').sheets[0].cells[1][1].v, 2)
})
await t('csv: windows-1252 bytes decode correctly', () => {
  assert.equal(decodeText(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café')
  assert.equal(decodeText(Buffer.from('café', 'utf8')), 'café')
})
await t('csv: write then read round trip (values, quoting, BOM)', () => {
  const m = readCsv(Buffer.from('a,b\n"x, y",2\n"line1\nline2",true\n'), 'f')
  const out = writeCsv(m.sheets[0])
  assert.deepEqual([...out.subarray(0, 3)], [0xef, 0xbb, 0xbf])
  const back = readCsv(out, 'f')
  assert.deepEqual(back.sheets[0].cells, m.sheets[0].cells)
})
await t('csv: dates, times, percentages and prices are read as numbers with a number format', () => {
  const text = 'date,us,pct,price,time,id,note\n2024-01-05,3/14/2024,12%,"$1,234.50",14:30,007,hello\n2024/01/06,12/5/2024,5.5%,$5,2:30 PM,008,"a, b"\n'
  const c = readCsv(Buffer.from(text), 'f').sheets[0].cells
  assert.equal(c[0][0].v, 'date'); assert.equal(c[0][0].s, undefined)
  assert.deepEqual(c[1][0], { v: 45296, s: { fmt: 'yyyy-mm-dd' } })
  assert.deepEqual(c[2][0], { v: 45297, s: { fmt: 'yyyy/mm/dd' } })
  assert.deepEqual(c[1][1], { v: 45365, s: { fmt: 'm/d/yyyy' } })
  assert.equal(c[2][1].v, 45631, '12/5/2024 is December 5 (US order, nothing says otherwise)')
  assert.deepEqual(c[1][2], { v: 0.12, s: { fmt: '0%' } }); assert.deepEqual(c[2][2], { v: 0.055, s: { fmt: '0.0%' } })
  assert.deepEqual(c[1][3], { v: 1234.5, s: { fmt: '$#,##0.00' } })
  assert.equal(c[1][4].s.fmt, 'h:mm'); assert.equal(c[2][4].s.fmt, 'h:mm AM/PM')
  assert.deepEqual(c[1][5], { v: '007' }, 'identifiers stay text'); assert.deepEqual(c[2][6], { v: 'a, b' })
})
await t('csv: a column of date-times is widened so the grid does not show ########', () => {
  const m = readCsv(Buffer.from('id,when,day,price\n1,2024-01-05 14:30,2024-01-05,"$1,234,567.00"\n2,2024-02-29 09:05:10,2024-02-29,$5\n'), 'f').sheets[0]
  assert.ok(m.colWidths[1] >= 140 && m.colWidths[1] <= 300, 'date-time column: ' + m.colWidths[1])
  assert.ok(m.colWidths[3] >= 100, 'long price column: ' + m.colWidths[3])
  assert.equal(m.colWidths[2], undefined, 'a plain date fits the default width'); assert.equal(m.colWidths[0], undefined)
  assert.equal(readCsv(Buffer.from('a,b\nhello,1\n'), 'f').sheets[0].colWidths, undefined, 'no typed values: no widths')
})
await t('csv: a day-first column is read day first, a mixed or impossible one stays text', () => {
  const dmy = readCsv(Buffer.from('d\n13/01/2024\n05/02/2024\n'), 'f').sheets[0].cells
  assert.deepEqual([dmy[1][0], dmy[2][0]], [{ v: 45304, s: { fmt: 'dd/mm/yyyy' } }, { v: 45327, s: { fmt: 'dd/mm/yyyy' } }])
  const mixed = readCsv(Buffer.from('d\n13/01/2024\n01/13/2024\n'), 'f').sheets[0].cells
  assert.deepEqual([mixed[1][0].v, mixed[2][0].v], ['13/01/2024', '01/13/2024'])
  const twoColumns = readCsv(Buffer.from('a,b\n13/1/2024,1/2/2024\n5/2/2024,3/4/2024\n'), 'f').sheets[0].cells
  assert.equal(twoColumns[1][0].s.fmt, 'd/m/yyyy'); assert.equal(twoColumns[1][1].s.fmt, 'm/d/yyyy', 'each column is judged on its own')
})
await t('csv: a semicolon file keeps 1,234 as text (decimal comma), a comma file reads it as a thousand', () => {
  const semi = readCsv(Buffer.from('a;b\n"1,234";12%\n'), 'f').sheets[0].cells
  assert.equal(semi[1][0].v, '1,234'); assert.equal(semi[1][1].v, 0.12)
  const comma = readCsv(Buffer.from('a,b\n"1,234",5\n'), 'f').sheets[0].cells
  assert.deepEqual(comma[1][0], { v: 1234, s: { fmt: '#,##0' } })
  const tab = readCsv(Buffer.from('a\tb\n1,234\t5\n'), 'f').sheets[0].cells
  assert.equal(tab[1][0].v, 1234)
})
await t('csv: formatted numbers are written as shown, plain numbers with at most 15 digits', () => {
  const sheet = { name: 'S', rowCount: 3, colCount: 4, cells: {
    0: { 0: { v: 'when' }, 1: { v: 'pct' }, 2: { v: 'plain' }, 3: { v: 'flag' } },
    1: { 0: { v: 46377, s: { fmt: 'yyyy-mm-dd' }, d: '2026-12-21' }, 1: { v: 0.12, s: { fmt: '0%' }, d: '12%' }, 2: { v: 0.1 + 0.2 }, 3: { v: true } },
    2: { 0: { v: -5, s: { fmt: 'yyyy-mm-dd' }, d: '######' }, 1: { v: 1234.5, s: { fmt: '$#,##0.00' }, d: ' $1,234.50 ' }, 2: { v: 1e21 }, 3: { v: false } },
  } }
  const text = decodeText(writeCsv(sheet))
  assert.equal(text, 'when,pct,plain,flag\r\n2026-12-21,12%,0.3,TRUE\r\n-5,"$1,234.50",1e+21,FALSE')
  assert.equal(decodeText(writeCsv(sheet, '\t')).split('\r\n')[1], '2026-12-21\t12%\t0.3\tTRUE')
  assert.equal(decodeText(writeCsv({ name: 'S', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: NaN } } } })), '', 'a number that is not a number is left empty')
})
await t('csv: reading and writing again gives the same text for dates, percentages and prices', () => {
  const text = 'date,us,pct,price\r\n2024-01-05,3/14/2024,12%,"$1,234.50"\r\n2024-02-29,03/05/2024,5.5%,$5.00\r\n'
  const sheet = readCsv(Buffer.from(text), 'f').sheets[0]
  // the renderer fills in d (what the grid shows); here each formatted cell shows the text it came from
  const shown = { 1: ['2024-01-05', '3/14/2024', '12%', '$1,234.50'], 2: ['2024-02-29', '03/05/2024', '5.5%', '$5.00'] }
  for (const [r, texts] of Object.entries(shown)) texts.forEach((d, c) => { if (sheet.cells[r][c].s) sheet.cells[r][c].d = d })
  assert.equal(decodeText(writeCsv(sheet)), text.replace(/\r\n$/, '').replace('"$1,234.50"', '"$1,234.50"'))
})

// ---------- XLSX
const sample = () => ({
  name: 'book',
  sheets: [
    {
      name: 'Sales', rowCount: 4, colCount: 3,
      cells: {
        0: { 0: { v: 'Item', s: { bold: true, fill: '#FFFF00', align: 'center' } }, 1: { v: 'Qty', s: { bold: true } }, 2: { v: 'Total', s: { italic: true, color: '#FF0000' } } },
        1: { 0: { v: 'Pen' }, 1: { v: 3 }, 2: { f: '=B2*1.5', v: 4.5, s: { fmt: '#,##0.00' } } },
        2: { 0: { v: 'Ink' }, 1: { v: 12 }, 2: { f: '=B3*1.5', v: 18, s: { fmt: '#,##0.00' } } },
        3: { 0: { v: 'Yes?', s: { wrap: true } }, 1: { v: true }, 2: { f: '=SUM(B2:B3)', v: 15 } },
      },
      colWidths: { 0: 120, 2: 90 }, merges: [[5, 0, 5, 2]],
    },
    { name: 'Notes', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 'héllo ✓ 日本語' } } } },
  ],
})
await t('xlsx: write then read round trip keeps values, formulas, styles, widths, merges, sheets', async () => {
  const buf = await writeXlsx(sample())
  const back = await readXlsx(buf, 'book')
  assert.deepEqual(back.sheets.map((s) => s.name), ['Sales', 'Notes'])
  const c = back.sheets[0].cells
  assert.equal(c[0][0].v, 'Item')
  assert.deepEqual(c[0][0].s, { bold: true, fill: '#FFFF00', align: 'center' })
  assert.deepEqual(c[0][2].s, { italic: true, color: '#FF0000' })
  assert.equal(c[1][2].f, '=B2*1.5')
  assert.equal(c[1][2].v, 4.5)
  assert.equal(c[1][2].s.fmt, '#,##0.00')
  assert.equal(c[3][1].v, true)
  assert.equal(c[3][0].s.wrap, true)
  assert.equal(c[3][2].f, '=SUM(B2:B3)')
  assert.equal(back.sheets[0].colWidths[0], 120)
  assert.equal(back.sheets[0].colWidths[2], 90)
  assert.deepEqual(back.sheets[0].merges, [[5, 0, 5, 2]])
  assert.equal(back.sheets[1].cells[0][0].v, 'héllo ✓ 日本語')
})
await t('xlsx: ExcelJS-authored file with dates, rich text, hyperlink, error and shared formula', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Mixed')
  ws.getCell('A1').value = new Date(Date.UTC(2024, 0, 15))
  ws.getCell('A1').numFmt = 'yyyy-mm-dd'
  ws.getCell('A2').value = { richText: [{ text: 'Hello ' }, { text: 'World', font: { bold: true } }] }
  ws.getCell('A3').value = { text: 'site', hyperlink: 'https://example.com' }
  ws.getCell('A4').value = { error: '#DIV/0!' }
  ws.getCell('B1').value = 10
  ws.getCell('B2').value = { formula: 'B1*2', result: 20 }
  ws.mergeCells('D1:E2'); ws.getCell('D1').value = 'merged'
  const back = await readXlsx(Buffer.from(await wb.xlsx.writeBuffer()), 'm')
  const c = back.sheets[0].cells
  assert.equal(c[0][0].v, 45306, 'date -> Excel serial (2024-01-15)')
  assert.equal(c[0][0].s.fmt, 'yyyy-mm-dd')
  assert.equal(c[1][0].v, 'Hello World')
  assert.equal(c[2][0].v, 'site')
  assert.equal(c[3][0].v, '#DIV/0!')
  assert.equal(c[1][1].f, '=B1*2')
  assert.equal(c[1][1].v, 20)
  assert.equal(c[0][3].v, 'merged')
  assert.equal(c[0][4], undefined, 'merged slave cells are not duplicated')
  assert.deepEqual(back.sheets[0].merges, [[0, 3, 1, 4]])
})
await t('xlsx: garbage and zip bombs are rejected with friendly errors', async () => {
  await assert.rejects(readXlsx(Buffer.from('this is not a zip'), 'x'), /not a valid \.xlsx/)
  const bomb = new JSZip()
  bomb.file('xl/big.xml', Buffer.alloc(8 * 1024 * 1024, 0x61), { compression: 'DEFLATE' })
  const buf = await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  assert.ok(buf.length < 100_000, 'compresses well (sanity)')
  // the guard sums declared uncompressed sizes; with a 1 MB limit the 8 MB entry must be refused
  await assert.rejects(readXlsx(buf, 'x', { maxUncompressedBytes: 1024 * 1024 }), /more data than AwesomeSheet can safely open/)
})

// ---------- fuller cell formatting
const richStyle = { font: 'Courier New', size: 14, bold: true, underline: true, strike: true, valign: 'middle', border: { top: { style: 'thin' }, bottom: { style: 'double', color: '#FF0000' }, left: { style: 'dashed' }, right: { style: 'thick', color: '#0000FF' } } }
await t('xlsx: font, size, underline, strike, vertical alignment and borders survive a round trip', async () => {
  const model = { name: 'r', sheets: [{ name: 'S', rowCount: 1, colCount: 2, cells: { 0: { 0: { v: 'x', s: richStyle }, 1: { v: 'default font', s: { bold: true } } } } }] }
  const back = await readXlsx(await writeXlsx(model), 'r')
  assert.deepEqual(back.sheets[0].cells[0][0].s, richStyle)
  assert.deepEqual(back.sheets[0].cells[0][1].s, { bold: true }, 'Calibri 11 (the default) is not recorded as a font choice')
})

// ---------- theme colours
await t('theme colours: tint maths matches Excel\'s palette names (Office 2013 accent 1)', () => {
  const near = (a, b) => [0, 2, 4].every((i) => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) <= 2)
  assert.ok(near(applyTint('4472C4', 0.4), '8FAADC'), 'Lighter 40%: ' + applyTint('4472C4', 0.4))
  assert.ok(near(applyTint('4472C4', 0.8), 'DAE3F3'), 'Lighter 80%: ' + applyTint('4472C4', 0.8))
  assert.ok(near(applyTint('4472C4', -0.25), '2F5597'), 'Darker 25%: ' + applyTint('4472C4', -0.25))
  assert.equal(applyTint('4472C4', 0), '4472C4')
  const pal = parseThemePalette('<a:clrScheme><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>')
  assert.equal(pal[0], 'FFFFFF'); assert.equal(pal[1], '000000'); assert.equal(pal[4], '4472C4')
  assert.equal(resolveColor({ theme: 4, tint: 0 }, pal), '#4472C4')
  assert.equal(resolveColor({ argb: 'FF112233' }, pal), '#112233')
  assert.equal(resolveColor({ theme: 4 }, undefined), undefined, 'no palette: not applied rather than guessed')
})
await t('theme colours: a fill picked from the theme palette survives opening a file', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S')
  ws.getCell('A1').value = 'head'
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { theme: 4 } }
  ws.getCell('A1').font = { color: { theme: 1 }, bold: true }
  const m = await readXlsx(Buffer.from(await wb.xlsx.writeBuffer()), 't')
  const st = m.sheets[0].cells[0][0].s
  assert.match(st.fill, /^#[0-9A-F]{6}$/, 'fill resolved to a real colour, got ' + JSON.stringify(st))
  assert.equal(st.bold, true)
})

// ---------- _xlfn. prefixes (functions newer than Excel 2007)
await t('_xlfn: prefixes are added for Excel and stripped for our engine, outside string literals only', () => {
  assert.equal(addXlfnPrefixes('=IFS(A1>1,"a",TRUE,"b")'), '=_xlfn.IFS(A1>1,"a",TRUE,"b")')
  assert.equal(addXlfnPrefixes('=filter(A1:A5,B1:B5>1)'), '=_xlfn._xlws.FILTER(A1:A5,B1:B5>1)')
  assert.equal(addXlfnPrefixes('=SORT(A1:A5)+STDEV.S(B1:B5)'), '=_xlfn._xlws.SORT(A1:A5)+_xlfn.STDEV.S(B1:B5)')
  assert.equal(addXlfnPrefixes('=T.DIST.2T(1,2)+F.DIST(1,2,3,TRUE)'), '=_xlfn.T.DIST.2T(1,2)+_xlfn.F.DIST(1,2,3,TRUE)')
  assert.equal(addXlfnPrefixes('=SUM(A1:A3)*ROUND(2.5,0)'), '=SUM(A1:A3)*ROUND(2.5,0)', 'classic functions are untouched')
  assert.equal(addXlfnPrefixes('=IF(A1="IFS(x)",1,0)'), '=IF(A1="IFS(x)",1,0)', 'string literals are untouched')
  assert.equal(addXlfnPrefixes('=_xlfn.IFS(A1,1)'), '=_xlfn.IFS(A1,1)', 'idempotent: no double prefix')
  assert.equal(stripXlfnPrefixes('=_xlfn._xlws.FILTER(A1:A5,_xlfn.XLOOKUP(1,A:A,B:B))'), '=FILTER(A1:A5,XLOOKUP(1,A:A,B:B))')
  assert.equal(stripXlfnPrefixes('=LET(_xlpm.x,1,_xlpm.x+1)'), '=LET(x,1,x+1)')
  assert.equal(stripXlfnPrefixes('="_xlfn.keep"'), '="_xlfn.keep"')
})
await t('_xlfn: xlsx round trip stores the prefix in the file and removes it when reading', async () => {
  const model = { name: 'x', sheets: [{ name: 'S', rowCount: 2, colCount: 2, cells: { 0: { 0: { v: 5 } }, 1: { 0: { f: '=IFS(A1>1,"big",TRUE,"small")', v: 'big' }, 1: { f: '=STDEV.S(A1:A1)', v: 0 } } } }] }
  const buf = await writeXlsx(model)
  const raw = new ExcelJS.Workbook(); await raw.xlsx.load(buf)
  assert.equal(raw.getWorksheet('S').getCell('A2').formula, '_xlfn.IFS(A1>1,"big",TRUE,"small")', 'the file holds the Excel form')
  assert.equal(raw.getWorksheet('S').getCell('B2').formula, '_xlfn.STDEV.S(A1:A1)')
  const back = await readXlsx(buf, 'x')
  assert.equal(back.sheets[0].cells[1][0].f, '=IFS(A1>1,"big",TRUE,"small")')
  assert.equal(back.sheets[0].cells[1][1].f, '=STDEV.S(A1:A1)')
})

// ---------- features we cannot keep yet
await t('xlsx: unsupported features are detected so the user can be warned', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('S')
  ws.getCell('A1').value = 5
  ws.addConditionalFormatting({ ref: 'A1', rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: [1], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFF0000' } } } }] })
  ws.getCell('B1').dataValidation = { type: 'list', allowBlank: true, formulae: ['"x,y"'] }
  ws.addImage(wb.addImage({ buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'), extension: 'png' }), 'D1:E2')
  wb.definedNames.add('S!$A$1', 'MyName')
  ws.views = [{ state: 'frozen', ySplit: 1 }]
  const zip = await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()))
  zip.file('xl/charts/chart1.xml', '<c:chartSpace/>') // a native Excel chart: still not carried
  const m = await readXlsx(await zip.generateAsync({ type: 'nodebuffer' }), 'x')
  assert.ok(m.lossyFeatures?.includes('charts'), `still reports charts; got ${m.lossyFeatures}`)
  assert.ok(!m.lossyFeatures?.includes('pictures') && m.sheets[0].pictures?.length === 1, `a picture on the sheet is carried now, so it must not be reported; got ${m.lossyFeatures}`)
  for (const f of ['conditional formatting', 'data validation', 'named ranges', 'frozen panes']) assert.ok(!m.lossyFeatures?.some((x) => x.startsWith(f)), `${f} is now carried, so it must not be reported; got ${m.lossyFeatures}`)
  assert.equal(m.sheets[0].freeze?.rows, 1, 'frozen row is read')
  assert.equal(m.definedNames?.[0].name, 'MyName')
  assert.equal(m.sheets[0].conditionalFormats?.length, 1)
  assert.equal(m.sheets[0].validations?.[0].type, 'list')
  const plain = await readXlsx(await writeXlsx(sample()), 'p')
  assert.equal(plain.lossyFeatures, undefined, 'files without such features raise no warning')
})

// ---------- pictures (and charts, which are pictures)
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const pic = (over = {}) => ({ data: PNG1, type: 'png', row: 3, col: 5, rowOffset: 7, colOffset: 12, width: 480, height: 300, ...over })
await t('xlsx: pictures keep their position, size and image through save and open, on every sheet', async () => {
  const model = { name: 'p', sheets: [
    { name: 'A', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 'x' } } }, pictures: [pic(), pic({ row: 20, col: 1, rowOffset: 0, colOffset: 0, width: 100, height: 50 })] },
    { name: 'B', rowCount: 0, colCount: 0, cells: {}, pictures: [pic({ row: 0, col: 0, rowOffset: 0, colOffset: 0, width: 20, height: 20 })] },
  ] }
  const buf = await writeXlsx(model)
  const back = await readXlsx(buf, 'p')
  assert.deepEqual(back.sheets[0].pictures, model.sheets[0].pictures)
  assert.deepEqual(back.sheets[1].pictures, model.sheets[1].pictures)
  assert.equal(back.lossyFeatures, undefined, 'a file made of pictures we wrote raises no warning')
  const zip = await JSZip.loadAsync(buf)
  assert.deepEqual(Object.keys(zip.files).filter((f) => f.startsWith('xl/media/') && !f.endsWith('/')), ['xl/media/image1.png'], 'the same image used three times is stored once')
  const xml = await zip.file('xl/drawings/drawing1.xml').async('string')
  assert.match(xml, /<xdr:oneCellAnchor/); assert.match(xml, /<xdr:colOff>114300<\/xdr:colOff>/, '12 px = 114300 EMU')
  assert.match(xml, /cx="4572000" cy="2857500"/, '480 x 300 px')
})
await t('xlsx: JPEG and GIF pictures are written with their own type', async () => {
  const model = { name: 'p', sheets: [{ name: 'A', rowCount: 0, colCount: 0, cells: {}, pictures: [pic({ type: 'jpeg' }), pic({ type: 'gif', row: 9 })] }] }
  const buf = await writeXlsx(model)
  const names = Object.keys((await JSZip.loadAsync(buf)).files).filter((f) => f.startsWith('xl/media/') && !f.endsWith('/')).sort()
  assert.deepEqual(names, ['xl/media/image1.jpeg', 'xl/media/image2.gif'])
  assert.deepEqual((await readXlsx(buf, 'p')).sheets[0].pictures.map((p) => p.type), ['jpeg', 'gif'])
})
await t('xlsx: a picture made in Excel (two-cell anchor) is sized from the columns and rows it covers', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S')
  ws.getCell('A1').value = 1
  ws.getColumn(4).width = 20 // column D: 20 characters = 145 px; E keeps the default 64 px
  ws.getRow(1).height = 30 // 40 px; row 2 keeps 20 px
  ws.addImage(wb.addImage({ buffer: Buffer.from(PNG1, 'base64'), extension: 'png' }), 'D1:E2')
  const m = await readXlsx(Buffer.from(await wb.xlsx.writeBuffer()), 'x')
  assert.deepEqual(m.sheets[0].pictures.map(({ data, ...rest }) => rest), [{ type: 'png', row: 0, col: 3, rowOffset: 0, colOffset: 0, width: 145 + 64, height: 40 + 20 }])
  assert.equal(m.sheets[0].pictures[0].data, PNG1)
  assert.equal(m.lossyFeatures, undefined)
})
await t('xlsx: images that are not pictures on a sheet (or are too big, or of another type) are reported, not dropped silently', async () => {
  const model = { name: 'p', sheets: [{ name: 'A', rowCount: 0, colCount: 0, cells: {}, pictures: [pic()] }] }
  const zip = await JSZip.loadAsync(await writeXlsx(model))
  zip.file('xl/media/background.bmp', Buffer.from('BM')) // for example a sheet background or a picture inside a cell
  const m = await readXlsx(await zip.generateAsync({ type: 'nodebuffer' }), 'x')
  assert.equal(m.sheets[0].pictures.length, 1, 'the picture on the sheet is still carried')
  assert.deepEqual(m.lossyFeatures, ['pictures in cells, backgrounds or formats other than PNG, JPEG and GIF'])
  const big = { name: 'p', sheets: [{ name: 'A', rowCount: 0, colCount: 0, cells: {}, pictures: [pic({ data: Buffer.alloc(13 * 1024 * 1024).toString('base64') })] }] }
  const m2 = await readXlsx(await writeXlsx(big), 'x')
  assert.equal(m2.sheets[0].pictures, undefined)
  assert.deepEqual(m2.lossyFeatures?.sort(), ['pictures beyond the size limit', 'pictures in cells, backgrounds or formats other than PNG, JPEG and GIF'].sort())
})

await t('validation ranges: cells merge back into rectangles', () => {
  assert.deepEqual(coalesceRanges(['C2', 'C3', 'C4']), ['C2:C4'])
  assert.deepEqual(coalesceRanges(['A1', 'B1', 'A2', 'B2']), ['A1:B2'])
  assert.deepEqual(coalesceRanges(['A1', 'C1']).sort(), ['A1', 'C1'])
  assert.deepEqual(coalesceRanges(['D2']), ['D2'])
  assert.deepEqual(coalesceRanges(['A1:A3', 'A2:A5']), ['A1:A5'])
})

// ---------- carried sheet features: round trip through a real xlsx
await t('xlsx: frozen panes, filter range, names, validation and conditional formatting survive a round trip', async () => {
  const model = {
    name: 'f', definedNames: [{ name: 'Sales', ref: 'Data!$A$2:$A$6' }, { name: 'Spaced', ref: "'My Data'!$B$1" }],
    sheets: [{
      name: 'Data', rowCount: 6, colCount: 3, cells: { 0: { 0: { v: 'n' }, 1: { v: 'k' } }, 1: { 0: { v: 7 } } },
      freeze: { rows: 1, cols: 1 }, autoFilter: 'A1:B6',
      validations: [
        { ranges: ['C2:C6'], type: 'list', formula1: '"x,y,z"', allowBlank: true },
        { ranges: ['D2'], type: 'list', formula1: 'Data!$A$2:$A$6' },
        { ranges: ['E2:E6'], type: 'whole', operator: 'between', formula1: '1', formula2: '10', error: 'Enter 1-10', errorTitle: 'Bad' },
        { ranges: ['F2'], type: 'decimal', operator: 'greaterThan', formula1: '0.5' },
        { ranges: ['G2'], type: 'date', operator: 'greaterThan', formula1: '45292' },
        { ranges: ['H2'], type: 'textLength', operator: 'lessThanOrEqual', formula1: '5' },
        { ranges: ['I2'], type: 'custom', formula1: 'I2>1' },
      ],
      conditionalFormats: [
        { ranges: ['A2:A6'], kind: 'cell', operator: 'greaterThan', value: 5, style: { fill: '#FF0000', color: '#FFFFFF', bold: true } },
        { ranges: ['B2:B6'], kind: 'cell', operator: 'between', value: 2, value2: 20, style: { fill: '#FFFF00' } },
        { ranges: ['C2:C6'], kind: 'text', operator: 'containsText', value: 'abc', style: { color: '#0000FF', italic: true } },
        { ranges: ['D2:D6'], kind: 'formula', value: 'D2>AVERAGE($D$2:$D$6)', style: { fill: '#00FF00' } },
        { ranges: ['E2:E6'], kind: 'rank', rank: 3, bottom: true, percent: false, style: { fill: '#FF00FF' } },
        { ranges: ['F2:F6'], kind: 'text', operator: 'beginsWith', value: 'ab', style: { fill: '#CCCCCC' } },
      ],
    }, { name: 'My Data', rowCount: 1, colCount: 1, cells: { 0: { 1: { v: 1 } } } }],
  }
  const back = await readXlsx(await writeXlsx(model), 'f')
  const sh = back.sheets[0]
  assert.deepEqual(sh.freeze, { rows: 1, cols: 1 })
  assert.equal(sh.autoFilter, 'A1:B6')
  assert.deepEqual(back.definedNames, model.definedNames)
  const v = (r) => sh.validations.find((x) => x.ranges.includes(r))
  assert.deepEqual([v('C2:C6').type, v('C2:C6').formula1, v('C2:C6').allowBlank], ['list', '"x,y,z"', true])
  assert.equal(v('D2').formula1, 'Data!$A$2:$A$6')
  assert.deepEqual([v('E2:E6').type, v('E2:E6').operator, v('E2:E6').formula1, v('E2:E6').formula2, v('E2:E6').error, v('E2:E6').errorTitle], ['whole', 'between', '1', '10', 'Enter 1-10', 'Bad'])
  assert.deepEqual([v('F2').type, v('F2').operator, v('F2').formula1], ['decimal', 'greaterThan', '0.5'])
  assert.deepEqual([v('G2').type, v('G2').formula1], ['date', '45292'])
  assert.deepEqual([v('H2').type, v('H2').operator, v('H2').formula1], ['textLength', 'lessThanOrEqual', '5'])
  assert.deepEqual([v('I2').type, v('I2').formula1], ['custom', 'I2>1'])
  const cf = (r) => sh.conditionalFormats.find((x) => x.ranges.includes(r))
  assert.deepEqual([cf('A2:A6').kind, cf('A2:A6').operator, cf('A2:A6').value, cf('A2:A6').style], ['cell', 'greaterThan', 5, { fill: '#FF0000', color: '#FFFFFF', bold: true }])
  assert.deepEqual([cf('B2:B6').operator, cf('B2:B6').value, cf('B2:B6').value2], ['between', 2, 20])
  assert.deepEqual([cf('C2:C6').kind, cf('C2:C6').operator, cf('C2:C6').value, cf('C2:C6').style], ['text', 'containsText', 'abc', { color: '#0000FF', italic: true }])
  assert.deepEqual([cf('D2:D6').kind, cf('D2:D6').value], ['formula', 'D2>AVERAGE($D$2:$D$6)'])
  assert.deepEqual([cf('E2:E6').kind, cf('E2:E6').rank, cf('E2:E6').bottom], ['rank', 3, true])
  assert.equal(cf('F2:F6').kind, 'formula', 'beginsWith is stored as a formula rule that Excel reads natively')
  assert.match(cf('F2:F6').value, /LEFT\(F2,LEN\("ab"\)\)="ab"/)
  assert.equal(back.lossyFeatures, undefined, 'nothing here should trigger the data-loss warning')
})
await t('xlsx: unsupported conditional formatting types are still reported', async () => {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S')
  ws.getCell('A1').value = 1
  ws.addConditionalFormatting({ ref: 'A1:A5', rules: [{ type: 'aboveAverage', aboveAverage: true, priority: 1, style: { font: { bold: true } } }] })
  const m = await readXlsx(Buffer.from(await wb.xlsx.writeBuffer()), 'x')
  assert.ok(m.lossyFeatures?.some((x) => /conditional formatting \(aboveAverage/.test(x)), String(m.lossyFeatures))
})

// ---------- file level
await t('files: save + open through the dispatcher (xlsx and csv), atomic write leaves no temp file', async () => {
  const x = path.join(dir, 'a.xlsx')
  const w = await writeWorkbookFile(x, sample(), 0)
  assert.equal(w.ok, true)
  const r = await readWorkbookFile(x)
  assert.equal(r.ok && r.model.sheets[0].cells[1][2].f, '=B2*1.5')
  const csv = path.join(dir, 'a.csv')
  const w2 = await writeWorkbookFile(csv, sample(), 0)
  assert.equal(w2.ok && /only/.test(w2.note), true, 'multi-sheet CSV save warns that only one sheet is saved')
  const r2 = await readWorkbookFile(csv)
  assert.equal(r2.ok && r2.model.sheets[0].cells[1][2].v, 4.5, 'CSV holds computed values')
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('tmp')), [])
})
await t('files: friendly errors for .xls, unknown types, missing files, bad save type', async () => {
  const xls = path.join(dir, 'old.xls'); fs.writeFileSync(xls, 'x')
  const r = await readWorkbookFile(xls)
  assert.equal(!r.ok && /xlsx/.test(r.error), true)
  assert.equal((await readWorkbookFile(path.join(dir, 'x.pdf'))).ok, false)
  const miss = await readWorkbookFile(path.join(dir, 'missing.xlsx'))
  assert.equal(!miss.ok && /no longer exists/.test(miss.error), true)
  const bad = await writeWorkbookFile(path.join(dir, 'x.pdf'), sample(), 0)
  assert.equal(!bad.ok, true)
})
await t('files: oversize files are refused before reading', async () => {
  const big = path.join(dir, 'big.csv')
  const fd = fs.openSync(big, 'w'); fs.ftruncateSync(fd, 101 * 1024 * 1024); fs.closeSync(fd)
  const r = await readWorkbookFile(big)
  assert.equal(!r.ok && /up to 100 MB/.test(r.error), true)
})

await t('xlsx: notes, links, unlocked cells, protection and colour rules round trip', async () => {
  const model = {
    name: 'x',
    sheets: [
      {
        name: 'Data', rowCount: 3, colCount: 3,
        cells: {
          0: { 0: { v: 'Site', link: { url: 'https://example.com/?q=1&r=2', tooltip: 'Home "page"' } }, 1: { v: 'Jump', link: { url: "#'My sheet'!B2" } }, 2: { v: 7, note: 'seven\nlines', link: { url: 'https://example.com/n' } } },
          1: { 0: { f: '=1+1', v: 2, link: { url: 'mailto:a@example.com' } }, 1: { v: 5, unlocked: true } },
          2: { 0: { note: 'note on an empty cell' } },
        },
        conditionalFormats: [
          { ranges: ['A1:A9'], style: {}, kind: 'colorScale', stops: [{ type: 'min', color: '#F8696B' }, { type: 'percentile', value: 50, color: '#FFEB84' }, { type: 'max', color: '#63BE7B' }] },
          { ranges: ['B1:B9'], style: {}, kind: 'dataBar', bar: { min: { type: 'min' }, max: { type: 'num', value: 100 }, color: '#638EC6', gradient: false, showValue: false } },
          { ranges: ['C1:C9'], style: {}, kind: 'iconSet', icons: { set: '3Arrows', points: [{ type: 'percent', value: 0, gte: true }, { type: 'percent', value: 33, gte: true }, { type: 'percent', value: 67, gte: true }], reverse: true, showValue: false } },
        ],
        protection: { sheet: true, sort: true, selectLockedCells: true, algorithmName: 'SHA-512', hashValue: 'AAAA', saltValue: 'BBBB', spinCount: 100000 },
      },
      { name: 'My sheet', rowCount: 0, colCount: 0, cells: {} },
    ],
  }
  const buf = await writeXlsx(model)
  const zip = await JSZip.loadAsync(buf)
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string')
  assert.match(xml, /<hyperlink ref="B1" location="&apos;My sheet&apos;!B2"\/>/, 'a link inside the workbook is a location, not an outside address')
  assert.match(xml, /<dataBar showValue="0">/)
  assert.ok(xml.indexOf('<hyperlinks>') > xml.lastIndexOf('</conditionalFormatting>'), 'hyperlinks sit between the sheet\'s rules and its margins, not inside a rule')
  assert.ok(xml.indexOf('<hyperlinks>') < xml.indexOf('<pageMargins'))
  const back = await readXlsx(buf, 'x')
  const s = back.sheets[0]
  assert.deepEqual(s.cells[0][0].link, { url: 'https://example.com/?q=1&r=2', tooltip: 'Home "page"' })
  assert.deepEqual(s.cells[0][1].link, { url: "#'My sheet'!B2" })
  assert.equal(s.cells[0][2].v, 7, 'a number with a link stays a number')
  assert.equal(s.cells[0][2].note, 'seven\nlines')
  assert.equal(s.cells[1][0].f, '=1+1', 'a linked formula cell keeps its formula')
  assert.deepEqual(s.cells[1][0].link, { url: 'mailto:a@example.com' })
  assert.equal(s.cells[1][1].unlocked, true)
  assert.equal(s.cells[0][0].unlocked, undefined)
  assert.equal(s.cells[2][0].note, 'note on an empty cell')
  assert.deepEqual([s.protection.sheet, s.protection.sort, s.protection.hashValue, s.protection.spinCount], [true, true, 'AAAA', 100000])
  assert.deepEqual(s.conditionalFormats, model.sheets[0].conditionalFormats)
  assert.equal(back.lossyFeatures, undefined)
  // a second save changes nothing
  assert.deepEqual((await readXlsx(await writeXlsx(back), 'x')).sheets, back.sheets)
})
// ---------- macros (.xlsm)
await t('xlsm: the macro project and the names it uses survive; .xlsx drops them and says so', async () => {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('Data').getCell('A1').value = 1
  wb.addWorksheet('Other').getCell('A1').value = 2
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer())
  const project = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 31) % 256)) // the app never reads it
  zip.file('xl/vbaProject.bin', project)
  const put = async (name, fn) => zip.file(name, fn(await zip.file(name).async('string')))
  await put('xl/workbook.xml', (x) => x.replace('<workbookPr', '<workbookPr codeName="ThisWorkbook"'))
  await put('xl/worksheets/sheet1.xml', (x) => x.replace(/<worksheet\b[^>]*>/, (m) => `${m}<sheetPr codeName="SheetData"/>`).replace(/<sheetPr codeName="SheetData"\/><sheetPr\b/, '<sheetPr codeName="SheetData"'))
  const src = path.join(dir, 'm.xlsm')
  fs.writeFileSync(src, await zip.generateAsync({ type: 'nodebuffer' }))
  const read = await readWorkbookFile(src)
  assert.equal(read.ok, true, read.error)
  assert.equal(read.model.macros.codeName, 'ThisWorkbook')
  assert.equal(read.model.sheets[0].codeName, 'SheetData')
  assert.equal(read.model.lossyFeatures, undefined, 'macros are not reported as lost')

  const out = path.join(dir, 'm-out.xlsm')
  assert.equal((await writeWorkbookFile(out, read.model, 0)).ok, true)
  const z = await JSZip.loadAsync(fs.readFileSync(out))
  assert.deepEqual(await z.file('xl/vbaProject.bin').async('nodebuffer'), project)
  const types = await z.file('[Content_Types].xml').async('string')
  assert.match(types, /application\/vnd\.ms-excel\.sheet\.macroEnabled\.main\+xml/)
  assert.match(types, /Extension="bin" ContentType="application\/vnd\.ms-office\.vbaProject"/)
  assert.match(await z.file('xl/_rels/workbook.xml.rels').async('string'), /relationships\/vbaProject" Target="vbaProject\.bin"/)
  assert.match(await z.file('xl/workbook.xml').async('string'), /<workbookPr codeName="ThisWorkbook"/)
  assert.match(await z.file('xl/worksheets/sheet1.xml').async('string'), /<sheetPr codeName="SheetData"/)
  const again = await readWorkbookFile(out)
  assert.deepEqual([again.model.macros, again.model.sheets.map((s) => s.codeName)], [read.model.macros, ['SheetData', undefined]])
  const check = new ExcelJS.Workbook()
  await check.xlsx.readFile(out)
  assert.equal(check.getWorksheet('Other').getCell('A1').value, 2, 'the result is still a readable workbook')

  const plain = path.join(dir, 'm-out.xlsx')
  const res = await writeWorkbookFile(plain, read.model, 0)
  assert.match(res.note, /macros were not saved/i)
  assert.equal(Object.keys((await JSZip.loadAsync(fs.readFileSync(plain))).files).some((f) => f.includes('vba')), false)
})
await t('xlsx: shapes, form controls and embedded objects are reported', async () => {
  const wb = new ExcelJS.Workbook()
  wb.addWorksheet('S').getCell('A1').value = 1
  const zip = await JSZip.loadAsync(await wb.xlsx.writeBuffer())
  zip.file('xl/drawings/drawing1.xml', '<xdr:wsDr><xdr:twoCellAnchor><xdr:sp macro=""></xdr:sp></xdr:twoCellAnchor></xdr:wsDr>')
  zip.file('xl/ctrlProps/ctrlProp1.xml', '<formControlPr/>')
  zip.file('xl/embeddings/oleObject1.bin', 'x')
  const model = await readXlsx(await zip.generateAsync({ type: 'nodebuffer' }), 'x')
  for (const what of ['shapes and text boxes', 'form controls', 'embedded objects']) assert.ok(model.lossyFeatures.includes(what), what)
})

// ---------- OpenDocument (.ods)
await t('ods: formulas in the file syntax become Excel formulas', () => {
  assert.equal(odfFormula('of:=SUM([.A1:.B2];2)'), '=SUM(A1:B2,2)')
  assert.equal(odfFormula('of:=[$Sheet2.A1]*[$\'My sheet\'.$B$2:.$C$3]'), "=Sheet2!A1*'My sheet'!$B$2:$C$3")
  assert.equal(odfFormula('of:=IF([.A1]>0;"a;b [.A1] ""q""";{1;2|3;4})'), '=IF(A1>0,"a;b [.A1] ""q""",{1,2;3,4})')
  assert.equal(odfFormula('of:=COM.MICROSOFT.XLOOKUP([.A1];[.B:.B];[.C:.C])'), '=XLOOKUP(A1,B:B,C:C)')
  assert.equal(odfFormula('of:=STDEV.S([.A1:.A9])+LEGACY.CHIDIST(1;2)'), '=STDEV.S(A1:A9)+CHIDIST(1,2)')
  assert.equal(odfFormula('oooc:=[.A1]&" x"'), '=A1&" x"')
  assert.equal(odfFormula('msoxl:=SUM(A1,B1)'), '=SUM(A1,B1)')
  assert.equal(odfFormula('of:=ORG.OPENOFFICE.STYLE()'), null)
  assert.equal(odfFormula("of:=['file:///c:/x.ods'#$Sheet1.A1]"), null)
  assert.equal(odfReference("$'It''s'.A1"), "'It''s'!A1")
  assert.equal(odfReference('$A1.B2'), "'A1'!B2", 'a sheet named like a cell is quoted')
})
await t('ods: values, formats, styles, sizes, merges, names, comments, links and frozen panes', async () => {
  const file = path.join(dir, 'book.ods')
  fs.writeFileSync(file, await odsFixture())
  const read = await readWorkbookFile(file)
  assert.equal(read.ok, true, read.error)
  const m = read.model
  assert.deepEqual(m.sheets.map((s) => s.name), ['Sales', 'My sheet'])
  const s = m.sheets[0]
  const at = (a) => { const p = parseAddress(a); return s.cells[p.row]?.[p.col] }
  assert.deepEqual(at('A1'), { v: 'Item', s: { bold: true, fill: '#FFFF00' } })
  assert.equal(at('B2').v, 3)
  assert.deepEqual([at('C2').f, at('C2').v, at('C2').s.fmt], ['=B2*1.5', 4.5, '#,##0.00'])
  assert.deepEqual([at('D2').v, at('D2').s.fmt], [45296, 'yyyy-mm-dd'])
  assert.deepEqual([at('E2').v, at('E2').s.fmt], [0.125, '0.0%'])
  assert.deepEqual([at('F2').v, at('F2').s.fmt], [-1234.5, '$#,##0.00;[Red]-$#,##0.00'])
  assert.deepEqual([at('G2').v, at('G2').s.fmt], [(14 * 60 + 30) / 1440, 'hh:mm'])
  assert.equal(at('H2').v, true)
  assert.equal(at('A3').v, 'two  spaces\nsecond line')
  assert.equal(at('B3').note, 'check this')
  assert.deepEqual(at('B3').v, 12, 'the comment is not mixed into the value')
  assert.deepEqual(at('C3').link, { url: 'https://example.com/a?b=1&c=2' })
  assert.deepEqual(at('D3').link, { url: "#'My sheet'!B2" })
  assert.deepEqual([at('A4').v, at('B4'), at('C4').v], ['wide', undefined, 'after'])
  assert.deepEqual(s.merges, [[3, 0, 3, 1]])
  assert.deepEqual([at('A5').v, at('A6').v, at('C6').v], [1, 1, 1], 'repeated rows and cells are expanded')
  assert.equal(s.rowCount, 6, 'the empty rest of the sheet is not stored')
  assert.equal(s.colCount, 8)
  assert.equal(s.colWidths[0], 151)
  assert.equal(s.rowHeights[0], 38)
  assert.deepEqual(s.freeze, { rows: 1, cols: 0 })
  assert.deepEqual(m.definedNames, [{ name: 'Quantities', ref: 'Sales!$B$2:$B$3' }])
  assert.deepEqual(m.lossyFeatures.sort(), ['conditional formatting', 'some formulas that only LibreOffice has (their results are kept)'])
  assert.deepEqual(s.rowLevels, { 4: 1, 5: 1 }, 'grouped rows')
  assert.equal(m.sheets[1].cells[1][1].v, 'details')
  // and it saves as a normal workbook
  const out = path.join(dir, 'book.xlsx')
  assert.equal((await writeWorkbookFile(out, m, 0)).ok, true)
  const back = (await readWorkbookFile(out)).model
  assert.equal(back.sheets[0].cells[1][2].f, '=B2*1.5')
  assert.equal(back.sheets[0].cells[1][5].s.fmt, '$#,##0.00;[Red]-$#,##0.00')
})
await t('ods: damaged and password-protected files are refused with a reason', async () => {
  await assert.rejects(readOds(Buffer.from('nope'), 'x'), /not a valid \.ods/)
  const zip = await JSZip.loadAsync(await odsFixture())
  zip.file('META-INF/manifest.xml', '<manifest:manifest><manifest:encryption-data/></manifest:manifest>')
  await assert.rejects(readOds(await zip.generateAsync({ type: 'nodebuffer' }), 'x'), /password/)
  zip.remove('META-INF/manifest.xml')
  zip.file('content.xml', '<office:document-content><office:body><office:spreadsheet><table:table')
  await assert.rejects(readOds(await zip.generateAsync({ type: 'nodebuffer' }), 'x'), /could not be read/)
})

// ---------- crash recovery
await t('recovery copies are written, listed, replaced and removed in order', async () => {
  const store = new RecoveryStore(() => path.join(dir, 'recovery'))
  const snap = (id, v, savedAt) => ({ version: 1, id, savedAt, name: 'n', path: null, lossy: [], model: { name: 'n', sheets: [{ name: 'S', rowCount: 1, colCount: 1, cells: { 0: { 0: { v } } } }] } })
  assert.deepEqual(await store.list(), [])
  void store.write(snap('a', 1, '2026-01-02T00:00:00Z'))
  void store.write(snap('a', 2, '2026-01-02T00:00:01Z'))
  await store.write(snap('b', 3, '2026-01-01T00:00:00Z'))
  assert.equal((await store.read('a')).model.sheets[0].cells[0][0].v, 2)
  assert.deepEqual((await store.list()).map((s) => s.id), ['b', 'a'], 'oldest first')
  void store.write(snap('a', 4, '2026-01-03T00:00:00Z'))
  await store.remove('a')
  assert.equal(await store.read('a'), null, 'a slow write cannot bring a removed copy back')
  fs.writeFileSync(path.join(dir, 'recovery', 'broken.json'), '{not json')
  assert.deepEqual((await store.list()).map((s) => s.id), ['b'])
})
await t('xlsx: hidden rows, columns and sheets, and row and column groups (ADR-0042)', async () => {
  const sheet = {
    name: 'Data', rowCount: 8, colCount: 3,
    cells: Object.fromEntries(Array.from({ length: 8 }, (_, r) => [r, { 0: { v: `r${r + 1}` }, 2: { v: r } }])),
    hiddenRows: [2, 3, 12], hiddenCols: [1, 6],
    rowLevels: { 2: 1, 3: 2 }, colLevels: { 4: 1, 5: 1 },
    collapsedRows: [4], collapsedCols: [6],
  }
  const model = { name: 'g', sheets: [sheet, { name: 'Lookup', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 1 } } }, hidden: 'veryHidden' }, { name: 'Notes', rowCount: 0, colCount: 0, cells: {}, hidden: 'hidden' }] }
  const file = path.join(dir, 'groups.xlsx')
  assert.equal((await writeWorkbookFile(file, model, 0)).ok, true)
  const back = (await readWorkbookFile(file)).model
  const [a, b, c] = back.sheets
  assert.deepEqual(a.hiddenRows, [2, 3, 12])
  assert.deepEqual(a.hiddenCols, [1, 6])
  assert.deepEqual(a.rowLevels, { 2: 1, 3: 2 })
  assert.deepEqual(a.colLevels, { 4: 1, 5: 1 })
  assert.deepEqual(a.collapsedRows, [4], 'only the summary row says collapsed')
  assert.deepEqual(a.collapsedCols, [6])
  assert.deepEqual([b.name, b.hidden, c.hidden], ['Lookup', 'veryHidden', 'hidden'])
  assert.ok(!back.lossyFeatures, `nothing reported lost: ${back.lossyFeatures}`)
  const xml = await (await JSZip.loadAsync(fs.readFileSync(file))).file('xl/worksheets/sheet1.xml').async('string')
  assert.match(xml, /<sheetFormatPr[^>]*outlineLevelRow="2" outlineLevelCol="1"/)
  assert.equal((xml.match(/collapsed="1"/g) ?? []).length, 2)
})
await t('csv: the region decides an ambiguous date, dotted dates and decimal commas are read (ADR-0047)', async () => {
  assert.deepEqual(regionOf('en-US'), { dayFirst: false, decimal: '.' })
  assert.deepEqual(regionOf('en-MY'), { dayFirst: true, decimal: '.' })
  assert.deepEqual(regionOf('de-DE'), { dayFirst: true, decimal: ',' })
  assert.deepEqual(regionOf('ja-JP'), { dayFirst: false, decimal: '.' })
  const read = (text) => readCsv(Buffer.from(text), 'f').sheets[0].cells
  const before = getRegion()
  try {
    setRegion(regionOf('en-MY'))
    assert.equal(read('d\n3/4/2026\n')[1][0].v, 46115, '3 April where the day comes first')
    assert.equal(read('d\n12/25/2026\n3/4/2026\n')[2][0].v, 46085, 'a column that shows month first is read so')
    setRegion(regionOf('en-US'))
    assert.equal(read('d\n3/4/2026\n')[1][0].v, 46085, '4 March in the US')
    assert.deepEqual([read('d\n31.12.2026\n')[1][0].v, read('d\n31.12.2026\n')[1][0].s.fmt], [46387, 'd.m.yyyy'])
    const padded = read('d\n03.04.2026\n31.12.2026\n')
    assert.deepEqual([padded[1][0].s.fmt, padded[2][0].s.fmt], ['dd.mm.yyyy', 'dd.mm.yyyy'], 'leading zeros are kept')
    assert.equal(read('d\n12.31.2026\n1.2.2026\n')[2][0].v, '1.2.2026', 'dots that are not all dates stay text')

    // a semicolon file with decimal commas is read as such whatever the region, and written the same way again
    const german = 'item;price;share;big;code\nTea;2,50;12,5 %;1.234,56;007\nPie;10,00;3 %;12.000;012\n'
    const file = path.join(dir, 'de.csv')
    fs.writeFileSync(file, german)
    const opened = await readWorkbookFile(file)
    const cells = opened.model.sheets[0].cells
    assert.deepEqual([cells[1][1].v, cells[1][2].v, cells[1][3].v, cells[2][3].v, cells[1][4].v], [2.5, 0.125, 1234.56, 12000, '007'])
    // what the grid shows (the English way) goes back with the file's own marks
    cells[1][1].d = '2.50'; cells[1][2].d = '12.5%'; cells[1][3].d = '1,234.56'; cells[2][3].d = '12,000'
    assert.equal((await writeWorkbookFile(file, opened.model, 0)).ok, true)
    const saved = fs.readFileSync(file, 'utf8').replace('\ufeff', '').split('\r\n')
    assert.deepEqual(saved.slice(0, 2), ['item;price;share;big;code', 'Tea;2,50;12,5%;1.234,56;007'])
    // thousands commas in a semicolon file do not make it a decimal-comma file
    assert.equal(read('a;b\n1,234;2.5\n')[1][0].v, '1,234')
    // a comma-separated file is not touched by a region with decimal commas
    setRegion(regionOf('de-DE'))
    assert.equal(read('a,b\n"1,234",2.5\n')[1][0].v, 1234)
    const fresh = path.join(dir, 'new.csv')
    await writeWorkbookFile(fresh, readCsv(Buffer.from('a,b\n1.5,x\n'), 'f'), 0)
    assert.match(fs.readFileSync(fresh, 'utf8'), /a;b\r\n1,5;x/, 'a new file is written as the region writes CSV')
  } finally {
    setRegion(before)
  }
})
fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${n} file I/O tests passed`)
