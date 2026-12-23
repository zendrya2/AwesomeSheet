// Unit tests for model <-> Univer snapshot conversion: node scripts/test-convert.mjs
import assert from 'node:assert/strict'
import { modelToUniver, univerToModel, normalizeColor } from '../src/renderer/workbookConvert.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log('ok  ', name) }

const model = () => ({
  name: 'book',
  sheets: [
    {
      name: 'Sales', rowCount: 3, colCount: 3,
      cells: {
        0: { 0: { v: 'Item', s: { bold: true, fill: '#FFFF00', align: 'center' } }, 1: { v: 'Qty' }, 2: { v: 'Total', s: { italic: true, color: '#FF0000', wrap: true } } },
        1: { 0: { v: '007' }, 1: { v: 3 }, 2: { f: '=B2*1.5', v: 4.5, s: { fmt: '#,##0.00' } } },
        2: { 1: { v: true }, 2: { f: '=SUM(B2:B3)' } },
      },
      colWidths: { 0: 120 }, rowHeights: { 1: 40 }, merges: [[5, 0, 5, 2]],
    },
    { name: 'Notes', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 'héllo' } } } },
  ],
})

t('fuller cell formatting survives model -> Univer -> model', () => {
  const rich = { font: 'Courier New', size: 14, bold: true, underline: true, strike: true, valign: 'middle', border: { top: { style: 'thin' }, bottom: { style: 'double', color: '#FF0000' }, left: { style: 'dashed' }, right: { style: 'thick', color: '#0000FF' } } }
  const m = { name: 'r', sheets: [{ name: 'S', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 1, s: rich } } } }] }
  const u = modelToUniver(m, 'z')
  const st = Object.values(u.styles)[0]
  assert.deepEqual([st.ff, st.fs, st.ul, st.st, st.vt], ['Courier New', 14, { s: 1 }, { s: 1 }, 2])
  assert.deepEqual([st.bd.t.s, st.bd.b.s, st.bd.l.s, st.bd.r.s], [1, 7, 4, 13])
  assert.deepEqual(univerToModel(u, 'fb').sheets[0].cells[0][0].s, rich)
  // Univer's own defaults (Arial 11) are not reported as a font choice
  const plain = univerToModel({ sheetOrder: ['a'], styles: { s1: { ff: 'Arial', fs: 11, bl: 1 } }, sheets: { a: { name: 'A', cellData: { 0: { 0: { v: 1, s: 's1' } } } } } }, 'x')
  assert.deepEqual(plain.sheets[0].cells[0][0].s, { bold: true })
})
t('model -> Univer -> model is lossless', () => {
  const u = modelToUniver(model(), 'x')
  assert.deepEqual(u.sheetOrder, ['sheet-x-1', 'sheet-x-2'])
  assert.deepEqual(univerToModel(u, 'fallback'), model())
})
t('identical styles are shared (deduplicated)', () => {
  const m = { name: 'b', sheets: [{ name: 'S', rowCount: 1, colCount: 3, cells: { 0: { 0: { v: 1, s: { bold: true } }, 1: { v: 2, s: { bold: true } }, 2: { v: 3, s: { italic: true } } } } }] }
  const u = modelToUniver(m, 'y')
  assert.equal(Object.keys(u.styles).length, 2)
})
t('cell types: strings stay text, numbers numbers, booleans booleans', () => {
  const u = modelToUniver(model(), 'x')
  const cells = u.sheets['sheet-x-1'].cellData
  assert.equal(cells[1][0].t, 1); assert.equal(cells[1][0].v, '007')
  assert.equal(cells[1][1].t, 2)
  assert.equal(cells[2][1].t, 3)
  assert.equal(cells[1][2].f, '=B2*1.5')
})
t('grid is larger than the data so users can keep typing', () => {
  const ws = modelToUniver(model(), 'x').sheets['sheet-x-1']
  assert.ok(ws.rowCount >= 1000 && ws.columnCount >= 26)
  assert.deepEqual(ws.mergeData, [{ startRow: 5, startColumn: 0, endRow: 5, endColumn: 2 }])
})
t('Univer snapshot quirks: inline styles, rgb() colours, boolean as 1, rich text, numeric strings, empty cells', () => {
  const snap = {
    name: 'Snap', sheetOrder: ['a'], styles: { s1: { bl: 1, bg: { rgb: 'rgb(255, 0, 0)' }, n: { pattern: 'General' } } },
    sheets: {
      a: {
        name: 'A', cellData: {
          0: {
            0: { v: 'x', s: 's1' },
            1: { v: 1, t: 3 },
            2: { v: '12', t: 2 },
            3: { p: { body: { dataStream: 'rich text\r\n' } } },
            4: { v: null },
            5: { v: '', s: { it: 1, cl: { rgb: '#0f0' } } },
            6: { f: 'SUM(A1:A2)', v: 3 },
          },
        },
      },
    },
  }
  const m = univerToModel(snap, 'fb')
  const c = m.sheets[0].cells[0]
  assert.deepEqual(c[0], { v: 'x', s: { bold: true, fill: '#FF0000' } })
  assert.equal(c[1].v, true)
  assert.equal(c[2].v, 12)
  assert.equal(c[3].v, 'rich text')
  assert.equal(c[4], undefined)
  assert.deepEqual(c[5], { s: { italic: true, color: '#00FF00' } }, 'style-only cell is kept, empty value dropped')
  assert.equal(c[6].f, '=SUM(A1:A2)')
  assert.equal(m.name, 'Snap')
  assert.equal(m.sheets[0].colCount, 7)
})
t('empty snapshot still yields one sheet', () => {
  assert.equal(univerToModel({}, 'x').sheets.length, 1)
})
t('colour normalisation', () => {
  assert.equal(normalizeColor('#abc'), '#AABBCC')
  assert.equal(normalizeColor('rgba(1,2,3,0.5)'), '#010203')
  assert.equal(normalizeColor('red'), undefined)
  assert.equal(normalizeColor(null), undefined)
})

const strip = (x) => JSON.parse(JSON.stringify(x)) // drops keys that are undefined

// ---------- sheet features <-> Univer snapshot
const featureModel = () => ({
  name: 'f', definedNames: [{ name: 'Sales', ref: 'Data!$A$2:$A$6' }],
  sheets: [{
    name: 'Data', rowCount: 6, colCount: 3, cells: { 0: { 0: { v: 'n' } } }, freeze: { rows: 1, cols: 2 }, autoFilter: 'A1:C6',
    validations: [
      { ranges: ['C2:C6'], type: 'list', formula1: '"x,y,z"', allowBlank: true },
      { ranges: ['D2'], type: 'list', formula1: 'Data!$A$2:$A$6' },
      { ranges: ['E2:E6'], type: 'whole', operator: 'between', formula1: '1', formula2: '10', error: 'Enter 1-10', errorTitle: 'Bad' },
      { ranges: ['G2'], type: 'date', operator: 'greaterThan', formula1: '45292' },
      { ranges: ['I2'], type: 'custom', formula1: 'I2>1' },
    ],
    conditionalFormats: [
      { ranges: ['A2:A6', 'C2:C6'], kind: 'cell', operator: 'greaterThan', value: 5, style: { fill: '#FF0000', color: '#FFFFFF', bold: true } },
      { ranges: ['B2:B6'], kind: 'cell', operator: 'between', value: 2, value2: 20, style: { fill: '#FFFF00' } },
      { ranges: ['C2:C6'], kind: 'text', operator: 'containsText', value: 'abc', style: { color: '#0000FF', italic: true } },
      { ranges: ['D2:D6'], kind: 'formula', value: 'D2>AVERAGE($D$2:$D$6)', style: { fill: '#00FF00' } },
      { ranges: ['E2:E6'], kind: 'rank', rank: 3, bottom: true, percent: false, style: { fill: '#FF00FF' } },
    ],
  }],
})
t('features: model -> Univer -> model keeps validation, conditional formatting, filter, freeze and names', () => {
  const u = modelToUniver(featureModel(), 'x')
  assert.deepEqual(u.sheets['sheet-x-1'].freeze, { startRow: 1, startColumn: 2, ySplit: 1, xSplit: 2 })
  assert.deepEqual(u.resources.map((r) => r.name).sort(), ['SHEET_CONDITIONAL_FORMATTING_PLUGIN', 'SHEET_DATA_VALIDATION_PLUGIN', 'SHEET_DEFINED_NAME_PLUGIN', 'SHEET_FILTER_PLUGIN'])
  const back = univerToModel(u, 'fb')
  assert.deepEqual(back.sheets[0].freeze, { rows: 1, cols: 2 })
  assert.equal(back.sheets[0].autoFilter, 'A1:C6')
  assert.deepEqual(back.definedNames, [{ name: 'Sales', ref: 'Data!$A$2:$A$6' }])
  assert.deepEqual(strip(back.sheets[0].validations), strip(featureModel().sheets[0].validations))
  assert.deepEqual(strip(back.sheets[0].conditionalFormats), strip(featureModel().sheets[0].conditionalFormats))
  assert.equal(back.lossyFeatures, undefined)
})
t('features: Univer shapes as stored by the real app (list formats, rgb() colours, [unitId] prefix)', () => {
  const snap = {
    name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } },
    resources: [
      { name: 'SHEET_DATA_VALIDATION_PLUGIN', data: JSON.stringify({ a: [{ ranges: [{ startRow: 0, startColumn: 3, endRow: 0, endColumn: 3 }], type: 'list', formula1: '=[T8VZ44]Sheet1!C1:C3', showDropDown: true }, { ranges: [{ startRow: 1, startColumn: 3, endRow: 1, endColumn: 3 }], type: 'date', formula1: '2024-01-01', operator: 'greaterThan', formula2: '' }, { ranges: [{ startRow: 2, startColumn: 3, endRow: 2, endColumn: 3 }], type: 'list', formula1: '["a","b"]' }] }) },
      { name: 'SHEET_CONDITIONAL_FORMATTING_PLUGIN', data: JSON.stringify({ a: [{ rule: { type: 'highlightCell', subType: 'formula', operator: 'containsText', value: '=A1>5', style: { bg: { rgb: 'rgb(0,255,0)' }, bl: 1 } }, ranges: [{ startRow: 0, startColumn: 0, endRow: 4, endColumn: 0 }] }, { rule: { type: 'highlightCell', subType: 'duplicateValues', style: {} }, ranges: [] }] }) },
    ],
  }
  const m = univerToModel(snap, 'x')
  assert.equal(m.sheets[0].validations[0].formula1, 'Sheet1!C1:C3', '[unitId] marker removed')
  assert.deepEqual([m.sheets[0].validations[1].type, m.sheets[0].validations[1].operator, m.sheets[0].validations[1].formula1, m.sheets[0].validations[1].formula2], ['date', 'greaterThan', '45292', undefined])
  assert.equal(m.sheets[0].validations[2].formula1, '"a,b"')
  assert.deepEqual(m.sheets[0].conditionalFormats[0], { ranges: ['A1:A5'], kind: 'formula', value: 'A1>5', style: { fill: '#00FF00', bold: true } })
  assert.deepEqual(m.lossyFeatures, ['some conditional formatting rules (duplicates, dates, averages)'], 'a rule type that xlsx export cannot carry is reported, not silently dropped')
})
t('content that xlsx export cannot carry (drawing objects, links to named ranges) is reported; notes and links are carried', () => {
  const linked = (v, text, url) => ({ v, p: { body: { dataStream: `${text}\r\n`, customRanges: [{ startIndex: 0, endIndex: text.length - 1, rangeType: 0, rangeId: 'x', properties: { url } }] } } })
  const snap = {
    name: 'S', sheetOrder: ['a'], styles: {},
    sheets: { a: { name: 'A', cellData: { 0: { 0: linked('old', 'site', 'https://example.com'), 1: linked('x', 'x', '#rangeid=abc') } } } },
    resources: [{ name: 'SHEET_NOTE_PLUGIN', data: JSON.stringify({ a: { 1: { 1: { note: 'hi' } } } }) }, { name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ a: { data: { d1: {} } } }) }, { name: 'SHEET_DEFINED_NAME_PLUGIN', data: '{}' }],
  }
  const m = univerToModel(snap, 'x')
  assert.deepEqual(m.lossyFeatures.sort(), ['links to named ranges', 'shapes and other drawing objects'])
  assert.deepEqual(m.sheets[0].cells[0][0], { v: 'site', link: { url: 'https://example.com' } }, 'a linked cell keeps what it shows and its address')
  assert.deepEqual(m.sheets[0].cells[1][1], { note: 'hi' })
  const empty = { name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } }, resources: [{ name: 'SHEET_NOTE_PLUGIN', data: '{}' }, { name: 'SHEET_DRAWING_PLUGIN', data: '{}' }] }
  assert.equal(univerToModel(empty, 'x').lossyFeatures, undefined, 'empty plugin data raises no warning')
})
t('features: rules we cannot represent are skipped, not turned into wrong ones', () => {
  const model = featureModel()
  model.sheets[0].conditionalFormats = [{ ranges: ['A1'], kind: 'cell', operator: 'greaterThan', value: 'B1', style: {} }]
  const u = modelToUniver(model, 'y')
  assert.equal(u.resources.find((r) => r.name === 'SHEET_CONDITIONAL_FORMATTING_PLUGIN'), undefined)
})
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='
const withPictures = () => ({ name: 'p', sheets: [
  { name: 'A', rowCount: 1, colCount: 1, cells: { 0: { 0: { v: 'x' } } }, pictures: [
    { data: PNG, type: 'png', row: 3, col: 5, rowOffset: 7, colOffset: 12, width: 480, height: 300 },
    { data: PNG, type: 'gif', row: 0, col: 0, rowOffset: 0, colOffset: 0, width: 20, height: 10 }] },
  { name: 'B', rowCount: 0, colCount: 0, cells: {}, pictures: [{ data: PNG, type: 'jpeg', row: 9, col: 2, rowOffset: 0, colOffset: 3, width: 64, height: 48 }] },
] })
t('pictures: model -> Univer -> model keeps position, size and image, sheet by sheet', () => {
  const u = modelToUniver(withPictures(), 'z')
  const res = u.resources.find((r) => r.name === 'SHEET_DRAWING_PLUGIN')
  assert.ok(res, 'a drawing resource is written')
  const data = JSON.parse(res.data)
  assert.deepEqual(Object.keys(data), ['sheet-z-1', 'sheet-z-2'])
  const first = data['sheet-z-1'].data[data['sheet-z-1'].order[0]]
  assert.equal(first.drawingType, 0); assert.equal(first.imageSourceType, 'BASE64')
  assert.equal(first.unitId, 'wb-z'); assert.equal(first.subUnitId, 'sheet-z-1')
  assert.equal(first.source, 'data:image/png;base64,' + PNG)
  assert.deepEqual(first.axisAlignSheetTransform.from, { row: 3, rowOffset: 7, column: 5, columnOffset: 12 })
  assert.equal(first.transform.width, 480); assert.equal(first.transform.height, 300)
  const back = univerToModel(u, 'p')
  assert.deepEqual(back.sheets[0].pictures, withPictures().sheets[0].pictures)
  assert.deepEqual(back.sheets[1].pictures, withPictures().sheets[1].pictures)
  assert.equal(back.lossyFeatures, undefined, 'nothing is lost')
})
t('pictures: a sheet without pictures writes no drawing resource', () => {
  assert.equal(modelToUniver(model(), 'z').resources?.find((r) => r.name === 'SHEET_DRAWING_PLUGIN'), undefined)
})
t('pictures: what Univer stores after the user inserts one (anchor from, size in transform) is read', () => {
  const stored = { drawingId: 'abc', drawingType: 0, imageSourceType: 'BASE64', source: 'data:image/jpeg;base64,' + PNG, unitId: 'u', subUnitId: 'a', axisAlignSheetTransform: { from: { row: 2, rowOffset: 0.4, column: 5, columnOffset: 10.6 }, to: { row: 9, rowOffset: 11, column: 8, columnOffset: 36 } }, transform: { left: 486, top: 68, width: 299.6, height: 180, flipY: false, flipX: false, angle: 0, skewX: 0, skewY: 0 }, name: 'Chart', description: 'alt' }
  const snap = { name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } }, resources: [{ name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ a: { data: { abc: stored }, order: ['abc'] } }) }] }
  assert.deepEqual(univerToModel(snap, 'x').sheets[0].pictures, [{ data: PNG, type: 'jpeg', row: 2, col: 5, rowOffset: 0, colOffset: 11, width: 300, height: 180 }])
})
t('pictures: older snapshots used sheetTransform instead of axisAlignSheetTransform', () => {
  const stored = { drawingId: 'abc', drawingType: 0, imageSourceType: 'BASE64', source: 'data:image/png;base64,' + PNG, sheetTransform: { from: { row: 1, rowOffset: 0, column: 1, columnOffset: 0 } }, transform: { width: 50, height: 40 } }
  const snap = { name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } }, resources: [{ name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ a: { data: { abc: stored } } }) }] }
  assert.deepEqual(univerToModel(snap, 'x').sheets[0].pictures, [{ data: PNG, type: 'png', row: 1, col: 1, rowOffset: 0, colOffset: 0, width: 50, height: 40 }])
})
t('pictures: what cannot be carried is named, the rest is still saved', () => {
  const good = { drawingId: 'g', drawingType: 0, imageSourceType: 'BASE64', source: 'data:image/png;base64,' + PNG, axisAlignSheetTransform: { from: { row: 0, rowOffset: 0, column: 0, columnOffset: 0 } }, transform: { width: 10, height: 10 } }
  const webp = { ...good, drawingId: 'w', source: 'data:image/webp;base64,AAAA' }
  const url = { ...good, drawingId: 'u', imageSourceType: 'URL', source: 'https://example.com/a.png' }
  const shape = { ...good, drawingId: 's', drawingType: 1 }
  const rotated = { ...good, drawingId: 'r', transform: { width: 10, height: 10, angle: 30 } }
  const noPlace = { drawingId: 'n', drawingType: 0, imageSourceType: 'BASE64', source: 'data:image/png;base64,' + PNG, transform: { width: 10, height: 10 } }
  const snap = { name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } }, resources: [{ name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ a: { data: { g: good, w: webp, u: url, s: shape, r: rotated, n: noPlace }, order: ['g', 'w', 'u', 's', 'r', 'n'] } }) }] }
  const m = univerToModel(snap, 'x')
  assert.equal(m.sheets[0].pictures.length, 1)
  assert.deepEqual(m.lossyFeatures.sort(), ['pictures that are not PNG, JPEG or GIF files', 'pictures whose position is not known', 'rotated pictures', 'shapes and other drawing objects'])
})
t('pictures: a drawing resource with no pictures in it raises no warning', () => {
  const snap = { name: 'S', sheetOrder: ['a'], styles: {}, sheets: { a: { name: 'A', cellData: {} } }, resources: [{ name: 'SHEET_DRAWING_PLUGIN', data: JSON.stringify({ a: { data: {}, order: [] } }) }] }
  const m = univerToModel(snap, 'x')
  assert.equal(m.lossyFeatures, undefined); assert.equal(m.sheets[0].pictures, undefined)
})
const extras = () => ({
  name: 'x',
  sheets: [
    {
      name: 'Data', rowCount: 3, colCount: 3,
      cells: {
        0: { 0: { v: 'Site', link: { url: 'https://example.com/?q=1&r=2', tooltip: 'Home' } }, 1: { v: 'Jump', link: { url: "#'My sheet'!B2" } }, 2: { v: 7, note: 'seven\nlines' } },
        1: { 0: { f: '=1+1', v: 2, link: { url: 'mailto:a@example.com' } }, 1: { v: 5, unlocked: true }, 2: { note: 'note on an empty cell' } },
        2: { 0: { unlocked: true } },
      },
      protection: { sheet: true, sort: true, algorithmName: 'SHA-512', hashValue: 'abc=', saltValue: 'def=', spinCount: 100000 },
      conditionalFormats: [
        { ranges: ['A1:A9'], style: {}, kind: 'colorScale', stops: [{ type: 'min', color: '#F8696B' }, { type: 'percentile', value: 50, color: '#FFEB84' }, { type: 'max', color: '#63BE7B' }] },
        { ranges: ['B1:B9'], style: {}, kind: 'dataBar', bar: { min: { type: 'min' }, max: { type: 'num', value: 100 }, color: '#638EC6', gradient: false, showValue: false } },
        { ranges: ['C1:C9'], style: {}, kind: 'iconSet', icons: { set: '3Arrows', points: [{ type: 'percent', value: 0, gte: true }, { type: 'percent', value: 33, gte: true }, { type: 'percent', value: 67, gte: false }], reverse: false, showValue: true } },
        { ranges: ['C1:C9'], style: {}, kind: 'iconSet', icons: { set: '4Rating', points: [{ type: 'percent', value: 0, gte: true }, { type: 'percent', value: 25, gte: true }, { type: 'percent', value: 50, gte: true }, { type: 'percent', value: 75, gte: true }], reverse: true, showValue: false } },
      ],
    },
    { name: 'My sheet', rowCount: 0, colCount: 0, cells: {} },
  ],
})
t('notes, links, unlocked cells, protection and colour rules survive model -> Univer -> model', () => {
  const u = modelToUniver(extras(), 'e')
  const data = u.sheets['sheet-e-1']
  // a text link becomes Univer rich text; the workbook link points at the other sheet by id
  assert.equal(data.cellData[0][0].p.body.customRanges[0].properties.url, 'https://example.com/?q=1&r=2')
  assert.equal(data.cellData[0][1].p.body.customRanges[0].properties.url, '#gid=sheet-e-2&range=B2')
  assert.deepEqual(data.cellData[1][0].custom.link, { url: 'mailto:a@example.com' })
  // Univer lists an icon rule from the highest threshold down, with icon 0 the highest icon
  const rules = JSON.parse(u.resources.find((r) => r.name === 'SHEET_CONDITIONAL_FORMATTING_PLUGIN').data)['sheet-e-1']
  assert.deepEqual(rules[2].rule.config.map((c) => [c.value.value, c.iconId, c.operator]), [[67, '0', 'greaterThan'], [33, '1', 'greaterThanOrEqual'], [0, '2', 'greaterThanOrEqual']])
  // the reversed 4-rating: Univer lists 4Rating from the lowest icon, so reversed means the highest value gets icon 0
  assert.deepEqual(rules[3].rule.config.map((c) => [c.value.value, c.iconId]), [[75, '0'], [50, '1'], [25, '2'], [0, '3']])
  assert.deepEqual(univerToModel(u, 'fb'), extras())
})
console.log(`\n${n} converter tests passed (incl. features)`)
