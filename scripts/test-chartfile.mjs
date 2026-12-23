// Charts and xlsx files (ADR-0035), in plain Node: node scripts/test-chartfile.mjs
// Real Excel is not available where this runs, so the chart parts are checked against the element order that the
// DrawingML schema requires, every relationship in the package is followed, and a chart written the way Excel writes
// one is read.
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { readXlsx, writeXlsx } from '../src/main/fileio/xlsx.ts'
import { adjustRef, adjustSpec, isChartSpec, mapSheets, planSpec, specFromColumns } from '../src/shared/chartSpec.ts'
import { modelReader } from '../src/main/fileio/nativeCharts.ts'
import { emptySheet, setCell } from '../src/shared/workbook.ts'

let n = 0
const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name) }

const DATA = [['Region', 'Units', 'Price'], ['North', 5, 2.5], ['South', 8, 3], ['East', 3, 4], ['North', 2, 1]]
const sheetOf = (name, rows = DATA) => {
  const sheet = emptySheet(name)
  rows.forEach((r, i) => r.forEach((v, j) => setCell(sheet, i, j, { v, ...(j === 2 && i ? { s: { fmt: '$#,##0.00' } } : {}) })))
  return sheet
}
/** A chart of A..C (scatter: price against units), rows 1-4 unless said otherwise. */
const spec = (type, o = {}, look = {}) => specFromColumns(
  { sheet: 'My data', firstRow: 0, lastRow: 3, header: true, labelColumn: type === 'scatter' ? 1 : 0, valueColumns: type === 'scatter' ? [2] : [1, 2], ...o },
  { type, title: null, group: true, ...look },
)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const picture = (row, chart) => ({ data: PNG, type: 'png', row, col: 5, rowOffset: 2, colOffset: 3, width: 480, height: 300, ...(chart ? { chart } : {}) })
const model = (charts) => ({ name: 'c', sheets: [{ ...sheetOf('My data'), pictures: charts.map((c, i) => picture(i * 16, c)) }] })
const chartsOf = (m) => m.sheets.flatMap((s) => (s.pictures ?? []).filter((p) => p.chart).map((p) => ({ row: p.row, col: p.col, rowOffset: p.rowOffset, colOffset: p.colOffset, width: p.width, height: p.height, chart: p.chart })))
const byRow = (a, b) => a.row - b.row

// ------------------------------------------------------------------------------------------------ descriptions
await t('a description is made from columns, with or without a header row', () => {
  const s = spec('column')
  assert.deepEqual(s.categories, { sheet: 'My data', range: [1, 0, 3, 0] })
  assert.deepEqual(s.categoryName, { sheet: 'My data', range: [0, 0, 0, 0] })
  assert.deepEqual(s.series.map((x) => [x.name.range, x.values.range]), [[[0, 1, 0, 1], [1, 1, 3, 1]], [[0, 2, 0, 2], [1, 2, 3, 2]]])
  const bare = specFromColumns({ sheet: 'x', firstRow: 1, lastRow: 3, header: false, labelColumn: null, valueColumns: [1] }, { type: 'line', title: 'T', group: false })
  assert.equal(bare.categories, null)
  assert.deepEqual(bare.series, [{ name: null, label: 'Column B', values: { sheet: 'x', range: [1, 1, 3, 1] } }])
  const plan = planSpec(s, modelReader(model([])))
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.data.labels, ['North', 'South', 'East'])
  assert.equal(plan.data.title, 'Units and Price by Region')
})
await t('inserted and removed rows and columns move, stretch and shrink a reference, as in Excel', () => {
  const ref = { sheet: 's', range: [3, 1, 6, 1] }
  const at = (kind, start, count, axis = 'row') => adjustRef(ref, { sheet: 's', axis, kind, start, count })?.range ?? null
  assert.deepEqual(at('insert', 0, 2), [5, 1, 8, 1]) // above
  assert.deepEqual(at('insert', 3, 1), [4, 1, 7, 1]) // at its first row: moves
  assert.deepEqual(at('insert', 4, 2), [3, 1, 8, 1]) // inside: grows
  assert.deepEqual(at('insert', 7, 2), [3, 1, 6, 1]) // below
  assert.deepEqual(at('remove', 0, 2), [1, 1, 4, 1])
  assert.deepEqual(at('remove', 2, 2), [2, 1, 4, 1]) // one above, one inside
  assert.deepEqual(at('remove', 4, 2), [3, 1, 4, 1])
  assert.deepEqual(at('remove', 3, 4), null)
  assert.deepEqual(at('insert', 0, 1, 'column'), [3, 2, 6, 2])
  assert.deepEqual(at('remove', 1, 1, 'column'), null)
  assert.equal(adjustRef(ref, { sheet: 'other', axis: 'row', kind: 'insert', start: 0, count: 1 }), ref)
})
await t('a chart loses a series with its column, and everything with all of them', () => {
  const s = spec('column')
  const change = (kind, start, count) => adjustSpec(s, { sheet: 'My data', axis: 'column', kind, start, count })
  assert.equal(change('insert', 9, 1), s, 'unchanged is the same object')
  assert.deepEqual(change('remove', 1, 1).series.map((x) => x.values.range), [[1, 1, 3, 1]])
  assert.equal(change('remove', 1, 2), null)
  assert.equal(mapSheets(s, () => 'id-1').series[0].values.sheet, 'id-1')
  assert.equal(mapSheets(s, () => undefined), null)
})
await t('a description from a file is checked before it is trusted', () => {
  assert.equal(isChartSpec(spec('pie')), true)
  for (const bad of [null, {}, { ...spec('pie'), type: 'radar' }, { ...spec('pie'), series: [] }, { ...spec('pie'), series: [{ name: null, values: { sheet: 's', range: [0, 0, 5, 5] } }] }, { ...spec('pie'), categories: { sheet: 's', range: [-1, 0, 2, 0] } }]) {
    assert.equal(isChartSpec(bad), false, JSON.stringify(bad)?.slice(0, 80))
  }
})

// ------------------------------------------------------------------------------------------------ the package
const sample = model([spec('column'), spec('bar'), spec('line'), spec('pie', { valueColumns: [1] }), spec('scatter'), spec('column', { lastRow: 4 }), undefined])
const written = await writeXlsx(sample)
const zip = await JSZip.loadAsync(written)
const text = (p) => zip.file(p).async('string')

await t('charts Excel can draw are Excel charts; one that adds up rows stays a picture', async () => {
  const parts = Object.keys(zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p))
  assert.equal(parts.length, 5)
  const anchors = (await text('xl/drawings/drawing1.xml')).match(/<xdr:oneCellAnchor[\s\S]*?<\/xdr:oneCellAnchor>/g)
  assert.equal(anchors.length, 7)
  assert.equal(anchors.filter((a) => a.includes('<xdr:pic>')).length, 2)
  const column = await text('xl/charts/chart1.xml')
  assert.match(column, /<c:barDir val="col"\/>/)
  assert.ok(column.includes("<c:f>'My data'!$B$2:$B$4</c:f>"), 'values are references, with the sheet name quoted')
  assert.ok(column.includes("<c:f>'My data'!$A$2:$A$4</c:f>"), 'and so are the labels')
  assert.ok(column.includes('<c:v>North</c:v>') && column.includes('<c:v>8</c:v>'), 'with the values cached')
  assert.ok(column.includes('<c:formatCode>$#,##0.00</c:formatCode>'))
  assert.match(await text('xl/charts/chart2.xml'), /<c:barDir val="bar"\/>/)
  assert.match(await text('xl/charts/chart3.xml'), /<c:lineChart>/)
  assert.match(await text('xl/charts/chart4.xml'), /<c:pieChart>/)
  assert.match(await text('xl/charts/chart5.xml'), /<c:scatterChart>/)
})

/** The order the schema gives the children of each element written here (ECMA-376 part 1, DrawingML charts). */
const ORDER = {
  chartSpace: ['roundedCorners', 'chart'],
  chart: ['title', 'autoTitleDeleted', 'plotArea', 'legend', 'plotVisOnly', 'dispBlanksAs'],
  title: ['tx', 'overlay'],
  plotArea: ['layout', 'barChart', 'lineChart', 'pieChart', 'scatterChart', 'valAx', 'catAx'],
  barChart: ['barDir', 'grouping', 'varyColors', 'ser', 'gapWidth', 'axId'],
  lineChart: ['grouping', 'varyColors', 'ser', 'marker', 'axId'],
  pieChart: ['varyColors', 'ser', 'firstSliceAng'],
  scatterChart: ['scatterStyle', 'varyColors', 'ser', 'axId'],
  ser: ['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'marker', 'dPt', 'cat', 'val', 'xVal', 'yVal', 'smooth'],
  dPt: ['idx', 'bubble3D', 'spPr'],
  marker: ['symbol', 'size', 'spPr'],
  catAx: ['axId', 'scaling', 'delete', 'axPos', 'majorGridlines', 'numFmt', 'majorTickMark', 'minorTickMark', 'tickLblPos', 'crossAx', 'crosses', 'auto', 'lblAlgn', 'lblOffset', 'noMultiLvlLbl'],
  valAx: ['axId', 'scaling', 'delete', 'axPos', 'majorGridlines', 'numFmt', 'majorTickMark', 'minorTickMark', 'tickLblPos', 'crossAx', 'crosses', 'crossBetween'],
  legend: ['legendPos', 'overlay'],
}
const outOfOrder = (xml) => {
  const problems = []
  const stack = []
  const parser = new SaxesParser()
  parser.on('opentag', (tag) => {
    const name = tag.name.replace(/^.*:/, '')
    const parent = stack[stack.length - 1]
    const order = parent && tag.name.startsWith('c:') && parent.tag.startsWith('c:') ? ORDER[parent.name] : null
    if (order) {
      const at = order.indexOf(name)
      // (the two value axes of a scatter chart, and the axis after the plot, are the one allowed step back)
      if (at < 0 || (at < parent.at && !(parent.name === 'plotArea' && /Ax$/.test(name)))) problems.push(`${parent.name} > ${name}`)
      parent.at = at
    }
    stack.push({ name, tag: tag.name, at: 0 })
  })
  parser.on('closetag', () => stack.pop())
  parser.write(xml).close()
  return problems
}
await t('every chart part is well formed and keeps the order the schema asks for', async () => {
  assert.deepEqual(outOfOrder('<c:chart xmlns:c="c"><c:legend/><c:title/></c:chart>'), ['chart > title'], 'the check itself finds a wrong order')
  for (let i = 1; i <= 5; i++) assert.deepEqual(outOfOrder(await text(`xl/charts/chart${i}.xml`)), [], `chart${i}`)
})
await t('every relationship leads to a part that is there, and every part has a type', async () => {
  const types = await text('[Content_Types].xml')
  const defaults = [...types.matchAll(/<Default Extension="([^"]+)"/g)].map((m) => m[1])
  for (const p of Object.keys(zip.files).filter((x) => !zip.files[x].dir)) {
    assert.ok(types.includes(`PartName="/${p}"`) || defaults.includes(p.split('.').pop()), `no content type for ${p}`)
    if (!p.endsWith('.rels')) continue
    const from = p.replace('_rels/', '').replace(/\.rels$/, '')
    for (const m of (await text(p)).matchAll(/<Relationship\b[^>]*>/g)) {
      if (/TargetMode="External"/.test(m[0])) continue
      const target = /Target="([^"]+)"/.exec(m[0])[1]
      const to = target.startsWith('/') ? target.slice(1) : new URL(target, `zip:/${from}`).pathname.slice(1)
      assert.ok(zip.file(to), `${p}: ${target} is missing`)
    }
  }
  const sheet = await text('xl/worksheets/sheet1.xml')
  assert.equal(sheet.match(/<drawing /g).length, 1)
})
await t('a sheet with no picture of its own gets a drawing, placed where the schema wants it', async () => {
  const m = model([spec('column')])
  m.sheets[0].cells[0][0].note = 'a note'
  const out = await JSZip.loadAsync(await writeXlsx(m))
  const sheet = await out.file('xl/worksheets/sheet1.xml').async('string')
  assert.ok(sheet.indexOf('<drawing ') > 0 && sheet.indexOf('<drawing ') < sheet.indexOf('<legacyDrawing '), 'drawing comes before legacyDrawing')
  const back = await readXlsx(Buffer.from(await out.generateAsync({ type: 'nodebuffer' })), 'c')
  assert.equal(chartsOf(back).length, 1)
})
await t('ExcelJS, which knows nothing of charts, still opens the file', async () => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(written)
  assert.equal(wb.getWorksheet('My data').getImages().length, 2)
})
await t('read back, every chart follows the same cells at the same place, with nothing reported lost', async () => {
  const back = await readXlsx(written, 'c')
  assert.equal(back.lossyFeatures, undefined)
  assert.equal(back.sheets[0].pictures.length, 7)
  const got = chartsOf(back).sort(byRow)
  const want = chartsOf(sample).sort(byRow)
  assert.deepEqual(got, want)
  // and it survives a second round
  const again = await readXlsx(await writeXlsx(back), 'c')
  assert.deepEqual(chartsOf(again).sort(byRow), want)
})
await t('a title of your own, no title at all, and a choice not to add rows up are kept', async () => {
  const mine = [spec('column', {}, { title: 'My own <title> & more' }), spec('line', {}, { title: '' }), spec('column', { lastRow: 4 }, { group: false })]
  const back = await readXlsx(await writeXlsx(model(mine)), 'c')
  assert.deepEqual(chartsOf(back).sort(byRow).map((c) => [c.chart.title, c.chart.group]), [['My own <title> & more', true], ['', true], [null, false]])
})
await t('sheet names that the file cannot hold are renamed in the references too', async () => {
  const m = model([spec('column')])
  m.sheets[0].name = 'a/b'
  const s = m.sheets[0].pictures[0].chart
  m.sheets[0].pictures[0].chart = mapSheets(s, () => 'a/b')
  const back = await readXlsx(await writeXlsx(m), 'c')
  assert.notEqual(back.sheets[0].name, 'a/b')
  assert.equal(chartsOf(back)[0].chart.series[0].values.sheet, back.sheets[0].name)
})

// ------------------------------------------------------------------------------------------------ charts made elsewhere
/** A package with one chart written the way Excel writes it: two-cell anchor, its own extensions, rich title. */
async function excelMade(plot, { title = true, sheetName = 'Données' } = {}) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet(sheetName)
  DATA.slice(0, 4).forEach((r) => ws.addRow(r))
  const z = await JSZip.loadAsync(await wb.xlsx.writeBuffer())
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const rels = (type, target) => `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/></Relationships>`
  z.file('xl/worksheets/sheet1.xml', (await z.file('xl/worksheets/sheet1.xml').async('string')).replace('</worksheet>', '<drawing r:id="rId9"/></worksheet>'))
  z.file('xl/worksheets/_rels/sheet1.xml.rels', rels('drawing', '../drawings/drawing1.xml'))
  z.file('xl/drawings/drawing1.xml', `${head}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor><xdr:from><xdr:col>4</xdr:col><xdr:colOff>9525</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>10</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>16</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId9"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`)
  z.file('xl/drawings/_rels/drawing1.xml.rels', rels('chart', '../charts/chart1.xml'))
  const titleXml = title ? '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Sales </a:t></a:r><a:r><a:t>by area</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>' : '<c:autoTitleDeleted val="0"/>'
  z.file('xl/charts/chart1.xml', `${head}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:date1904 val="0"/><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Fallback><c:style val="2"/></mc:Fallback></mc:AlternateContent><c:chart>${titleXml}<c:plotArea><c:layout/>${plot}<c:catAx/><c:valAx/></c:plotArea><c:legend><c:legendPos val="r"/></c:legend></c:chart></c:chartSpace>`)
  return Buffer.from(await z.generateAsync({ type: 'nodebuffer' }))
}
const ser = (column, extra = '') => `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Données!$${column}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Units</c:v></c:pt></c:strCache></c:strRef></c:tx>${extra}<c:cat><c:strRef><c:f>Données!$A$2:$A$4</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>Données!$${column}$2:$${column}$4</c:f></c:numRef></c:val></c:ser>`

await t('a chart made in Excel follows its cells, and its own styling is reported as not kept', async () => {
  const back = await readXlsx(await excelMade(`<c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/>${ser('B')}${ser('C')}<c:axId val="1"/></c:barChart>`), 'x')
  const [chart] = chartsOf(back)
  assert.equal(chart.chart.type, 'bar')
  assert.equal(chart.chart.title, 'Sales by area')
  assert.equal(chart.chart.group, false)
  assert.deepEqual(chart.chart.series.map((s) => s.values), [{ sheet: 'Données', range: [1, 1, 3, 1] }, { sheet: 'Données', range: [1, 2, 3, 2] }])
  assert.deepEqual(chart.chart.categoryName, { sheet: 'Données', range: [0, 0, 0, 0] })
  assert.deepEqual([chart.row, chart.col, chart.colOffset, chart.width, chart.height], [1, 4, 1, 6 * 64 - 1, 15 * 20])
  assert.deepEqual(back.lossyFeatures, ['custom chart formatting (charts are drawn in AwesomeSheet\'s own style)'])
})
await t('a chart with one series and no title of its own is titled after the series, as Excel does', async () => {
  const back = await readXlsx(await excelMade(`<c:lineChart><c:grouping val="standard"/>${ser('B')}<c:axId val="1"/></c:lineChart>`, { title: false }), 'x')
  assert.equal(chartsOf(back)[0].chart.title, 'Units')
})
await t('stacked, area and doughnut charts are drawn another way, and the file says so', async () => {
  const stacked = await readXlsx(await excelMade(`<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/>${ser('B')}</c:barChart>`), 'x')
  assert.ok(stacked.lossyFeatures.some((x) => /stacking/.test(x)))
  const area = await readXlsx(await excelMade(`<c:areaChart><c:grouping val="standard"/>${ser('B')}</c:areaChart>`), 'x')
  assert.equal(chartsOf(area)[0].chart.type, 'line')
  assert.ok(area.lossyFeatures.some((x) => /area charts/.test(x)))
  const ring = await readXlsx(await excelMade(`<c:doughnutChart>${ser('B')}</c:doughnutChart>`), 'x')
  assert.equal(chartsOf(ring)[0].chart.type, 'pie')
  assert.ok(ring.lossyFeatures.some((x) => /doughnut/.test(x)))
})
await t('charts that cannot be drawn are reported, not guessed', async () => {
  for (const plot of [
    `<c:radarChart>${ser('B')}</c:radarChart>`,
    `<c:barChart><c:barDir val="col"/>${ser('B')}</c:barChart><c:lineChart>${ser('C')}</c:lineChart>`, // two kinds together
    '<c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:val><c:numLit><c:ptCount val="1"/></c:numLit></c:val></c:ser></c:barChart>', // typed numbers
    `<c:barChart><c:barDir val="col"/>${ser('B').replaceAll('Données', '[1]Other')}</c:barChart>`, // another workbook
  ]) {
    const back = await readXlsx(await excelMade(plot), 'x')
    assert.equal(chartsOf(back).length, 0, plot.slice(0, 60))
    assert.deepEqual(back.lossyFeatures, ['charts'], plot.slice(0, 60))
  }
})
await t('a damaged list of charts is ignored', async () => {
  const z = await JSZip.loadAsync(written)
  z.file('customXml/item1.xml', '<charts xmlns="urn:awesomesheet:charts">{not json</charts>')
  const back = await readXlsx(Buffer.from(await z.generateAsync({ type: 'nodebuffer' })), 'c')
  assert.equal(chartsOf(back).length, 5, 'the Excel charts are still read; the grouped one stays a picture')
})

console.log(`\n${n} chart file tests passed`)
