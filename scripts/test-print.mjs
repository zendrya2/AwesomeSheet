// Unit test of the page layout for Print and Export as PDF (ADR-0041): node --experimental-strip-types scripts/test-print.mjs
import assert from 'node:assert/strict'
import { layout, printArea, printHtml, printable } from '../src/shared/printHtml.ts'

let n = 0
const test = (name, fn) => {
  fn()
  n++
  console.log(`ok  ${name}`)
}

const sheet = (cells, extra = {}) => ({ name: 'S', rowCount: 0, colCount: 0, cells, ...extra })
const options = { paper: 'A4', landscape: false, scale: 'width', margins: 'normal', gridlines: false, headings: false, repeatHeader: false }
const page = (s, extra = {}, o = options) => ({ sheet: s, area: [0, 0, extra.rows - 1, extra.cols - 1], rowHeights: Array(extra.rows).fill(20), colWidths: Array(extra.cols).fill(extra.width ?? 80), ...extra })
const flat = () => 80

test('the area covers values, fills, merged titles and pictures, not empty formatting', () => {
  assert.equal(printArea(sheet({}), flat, flat), null)
  assert.equal(printArea(sheet({ 0: { 0: { s: { bold: true } } } }), flat, flat), null)
  assert.deepEqual(printArea(sheet({ 2: { 1: { v: 'x' } }, 5: { 3: { s: { fill: '#FF0000' } } } }), flat, flat), [0, 0, 5, 3])
  assert.deepEqual(printArea(sheet({ 0: { 0: { v: 'Title' } } }, { merges: [[0, 0, 0, 7]] }), flat, flat), [0, 0, 0, 7])
  assert.deepEqual(printArea(sheet({ 0: { 0: { v: 1 } } }, { pictures: [{ data: '', type: 'png', row: 2, col: 1, rowOffset: 0, colOffset: 0, width: 200, height: 100 }] }), flat, () => 20), [0, 0, 6, 3])
})

test('fit to width shrinks, actual size splits columns over pages', () => {
  const wide = page(sheet({}), { rows: 10, cols: 20 })
  const width = printable(options).width
  assert.ok(width > 600 && width < 700)
  const fitted = layout(wide, options)
  assert.ok(fitted.zoom < 0.5 && fitted.zoom * 1600 <= width)
  assert.equal(fitted.groups.length, 1)
  assert.equal(fitted.pages, 1)
  const actual = layout(wide, { ...options, scale: 'actual' })
  assert.equal(actual.zoom, 1)
  assert.equal(actual.groups.flat().length, 20)
  assert.ok(actual.groups.length === 3 && actual.groups.every((g) => g.length * 80 <= width))
  const tall = layout(page(sheet({}), { rows: 200, cols: 3 }), options)
  assert.equal(tall.zoom, 1)
  assert.equal(tall.pages, 5)
  assert.equal(layout(page(sheet({}), { rows: 200, cols: 3 }), { ...options, scale: 'page' }).pages, 1)
  assert.ok(printable({ ...options, landscape: true }).width > width)
})

test('text is escaped, numbers show as displayed and align right, styles carry over', () => {
  const s = sheet({ 0: { 0: { v: '<b>&"x"' }, 1: { v: 0.5, d: '50%', s: { bold: true, fill: '#FFFF00', color: '#FF0000', fmt: '0%' } }, 2: { v: true } }, 1: { 0: { v: 'a\nb', s: { wrap: true, font: 'x";}', border: { bottom: { style: 'thick' } } } } } })
  const html = printHtml([page(s, { rows: 2, cols: 3 })], options, '<T>')
  assert.ok(html.includes('&lt;b&gt;&amp;&quot;x&quot;'))
  assert.ok(!html.includes('<b>'))
  assert.ok(html.includes('<title>&lt;T&gt;</title>'))
  assert.match(html, /font-weight:bold;color:#FF0000;background-color:#FFFF00;text-align:right">50%</)
  assert.match(html, /text-align:center">TRUE</)
  assert.ok(html.includes('border-bottom:3px solid #000'))
  assert.ok(!html.includes('x";}'), 'a font name cannot break out of the style')
  assert.ok(html.includes("default-src 'none'"))
  assert.ok(html.includes('@page{size:8.27in 11.69in;margin:0.75in 0.7in}'))
})

test('hidden rows and columns are left out, merges span what is shown', () => {
  const s = sheet({ 0: { 0: { v: 'title' } }, 1: { 0: { v: 'hidden-row' } }, 2: { 0: { v: 'a' }, 1: { v: 'hidden-col' }, 2: { v: 'c' } } }, { merges: [[0, 0, 0, 2]] })
  const html = printHtml([{ sheet: s, area: [0, 0, 2, 2], rowHeights: [20, 0, 20], colWidths: [80, 0, 80] }], options, 't')
  assert.ok(!html.includes('hidden-row') && !html.includes('hidden-col'))
  assert.match(html, /<td colspan="2">title<\/td><\/tr>/)
  assert.equal((html.match(/<tr /g) ?? []).length, 2)
})

test('headings, gridlines and a repeated first row', () => {
  const s = sheet({ 0: { 0: { v: 'h' } }, 1: { 0: { v: 1 } } })
  const plain = printHtml([page(s, { rows: 2, cols: 1 })], options, 't')
  assert.ok(!plain.includes('<th>') && !plain.includes('<thead>') && !plain.includes('border:1px solid #c6c6c6}\nth'))
  const all = printHtml([page(s, { rows: 2, cols: 1 })], { ...options, headings: true, gridlines: true, repeatHeader: true }, 't')
  assert.ok(all.includes('<th>A</th>') && all.includes('<th>2</th>'))
  assert.match(all, /<thead><tr class="letters">.*<tr style="height:20px"><th>1<\/th><td[^>]*>h<\/td><\/tr><\/thead><tbody><tr style="height:20px"><th>2<\/th>/)
  assert.match(all, /line-height:1\.2;border:1px solid #c6c6c6/)
  const two = printHtml([{ ...page(sheet({}), { rows: 4, cols: 1 }), headerRows: 2 }], { ...options, repeatHeader: true }, 't')
  assert.match(two, /<thead>(<tr [^>]*>.*?<\/tr>){2}<\/thead>/)
  const logo = { data: 'iVBORw0KGgo=', type: 'png', row: 0, col: 0, rowOffset: 5, colOffset: 0, width: 50, height: 90 }
  const moved = printHtml([{ ...page(sheet({}, { pictures: [logo] }), { rows: 4, cols: 1 }), headerRows: 2 }], { ...options, repeatHeader: true }, 't')
  assert.ok(!/<thead>.*<img.*<\/thead>/.test(moved), 'not in the repeated part')
  assert.match(moved, /<tbody><tr [^>]*><td class="anchor"><img alt="" style="left:0px;top:-35px/)
})

test('pictures sit in their cell, data bars become a background, each sheet starts a page', () => {
  const s = sheet({ 1: { 1: { v: 5 } } }, { pictures: [{ data: 'iVBORw0KGgo=', type: 'png', row: 0, col: 0, rowOffset: 3, colOffset: 4, width: 50, height: 40 }, { data: '"><script>', type: 'png', row: 0, col: 1, rowOffset: 0, colOffset: 0, width: 5, height: 5 }] })
  const html = printHtml([{ ...page(s, { rows: 2, cols: 2 }), dataBars: { '1,1': { color: '#00aa00', value: 50, startPoint: 0 } } }, page(sheet({ 0: { 0: { v: 'second' } } }), { rows: 1, cols: 1 })], options, 't')
  assert.match(html, /<td class="anchor"><img alt="" style="left:4px;top:3px;width:50px;height:40px" src="data:image\/png;base64,iVBORw0KGgo=">/)
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('linear-gradient(to right,transparent 0%,#00aa00 0%,#00aa00 50%,transparent 50%)'))
  assert.equal((html.match(/<section>/g) ?? []).length, 2)
})

console.log(`\n${n} print layout checks passed.`)
