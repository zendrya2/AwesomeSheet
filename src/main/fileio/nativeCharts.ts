// Charts in xlsx files (ADR-0035). A chart the app made is written as a real Excel chart (DrawingML) when Excel can
// show the same thing; one that adds up rows by label stays a picture, and its description goes into a custom XML part
// so that AwesomeSheet can still redraw it. Excel charts of the kinds the app can draw are read back as charts that
// follow their cells. ExcelJS writes neither, so these functions add and read the parts of the package themselves.
import { createHash } from 'node:crypto'
import type JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { CHART_LIMITS, SERIES_COLORS, defaultTitle, parseRangeRef, type ChartType } from '../../shared/chart.ts'
import { isChartSpec, planSpec, type CellsRef, type ChartSpec, type ChartSpecSeries, type RefCells } from '../../shared/chartSpec.ts'
import { quoteSheet } from '../../shared/prompt.ts'
import { columnLabel, type PictureModel, type SheetModel, type WorkbookModel } from '../../shared/workbook.ts'
import { childInsertionPoint, relsOf, sheetPaths } from './ooxml.ts'

const EMU = 9525
const COLUMN_PX = 64
const ROW_PX = 20
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const XDR = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const LIST_NS = 'urn:awesomesheet:charts'
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')

/** The model's own cells, as a chart plans from them. */
export function modelReader(model: WorkbookModel): (ref: CellsRef) => RefCells | null {
  return (ref) => {
    const sheet = model.sheets.find((s) => s.name === ref.sheet)
    if (!sheet) return null
    const [r0, c0, r1, c1] = ref.range
    const cells = []
    for (let r = r0; r <= Math.min(r1, r0 + CHART_LIMITS.maxPoints + 1); r++) {
      for (let c = c0; c <= Math.min(c1, c0 + CHART_LIMITS.maxPoints + 1); c++) cells.push(sheet.cells[r]?.[c])
    }
    const values = cells.map((x) => x?.v ?? null)
    const fmt = cells.find((x) => typeof x?.v === 'number')?.s?.fmt
    return { values, display: values.map((v) => (v === null ? '' : String(v))), format: fmt && fmt !== 'General' ? fmt : null }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------------------------------------------

interface Points { ref: string; format: string; points: (string | number | null)[]; numeric: boolean }
export interface NativeChart {
  type: ChartType
  title: string
  categories: Points | null
  series: { name: { ref: string | null; text: string }; values: Points }[]
}

/**
 * The chart as Excel can draw it, or null when only a picture shows what the app shows (rows added up by label, a pie
 * with values that cannot be slices, cells that are gone). `fileName` is the name a sheet has in the file.
 */
export function nativeChart(model: WorkbookModel, spec: ChartSpec, fileName: (sheet: string) => string): NativeChart | null {
  const read = modelReader(model)
  const plan = planSpec(spec, read)
  if (!plan.ok || (plan.data.duplicates && spec.group) || plan.data.foldedOther) return null
  const refText = (ref: CellsRef): string => {
    const [r0, c0, r1, c1] = ref.range
    const cell = (r: number, c: number): string => `$${columnLabel(c)}$${r + 1}`
    return `${quoteSheet(fileName(ref.sheet))}!${r0 === r1 && c0 === c1 ? cell(r0, c0) : `${cell(r0, c0)}:${cell(r1, c1)}`}`
  }
  const points = (ref: CellsRef): Points | null => {
    const cells = read(ref)
    if (!cells) return null
    const numeric = cells.values.every((v) => v === null || typeof v === 'number') && cells.values.some((v) => typeof v === 'number')
    return { ref: refText(ref), format: cells.format ?? 'General', numeric, points: cells.values.map((v) => (v === null || v === '' ? null : typeof v === 'boolean' ? String(v).toUpperCase() : v)) }
  }
  // the columns the app plots, as positions in the chart's series (the labels, when there are any, come first)
  const used = plan.used.values.map((i) => spec.series[i - (spec.categories ? 1 : 0)]).filter((s): s is ChartSpecSeries => !!s)
  const series: NativeChart['series'] = []
  for (const [k, s] of used.entries()) {
    const values = points(s.values)
    if (!values) return null
    const name = s.name ? String(read(s.name)?.display[0] ?? '') : ''
    series.push({ name: { ref: s.name ? refText(s.name) : null, text: name || s.label || `Series ${k + 1}` }, values: { ...values, numeric: true, points: values.points.map((v) => (typeof v === 'number' ? v : null)) } })
  }
  const categories = spec.categories ? points(spec.categories) : null
  if (!series.length || (spec.categories && !categories)) return null
  if (spec.type === 'pie' && series[0].values.points.some((v) => typeof v === 'number' && v <= 0)) return null
  if (spec.type === 'scatter' && !categories?.numeric) return null
  return { type: spec.type, title: plan.data.title, categories, series }
}

const color = (i: number): string => SERIES_COLORS[i % SERIES_COLORS.length].slice(1).toUpperCase()
const fill = (i: number): string => `<a:solidFill><a:srgbClr val="${color(i)}"/></a:solidFill>`

function cache(tag: string, p: Points): string {
  const items = p.points.map((v, i) => (v === null ? '' : `<c:pt idx="${i}"><c:v>${esc(String(v))}</c:v></c:pt>`)).join('')
  const count = `<c:ptCount val="${p.points.length}"/>`
  return p.numeric
    ? `<c:${tag}><c:numRef><c:f>${esc(p.ref)}</c:f><c:numCache><c:formatCode>${esc(p.format)}</c:formatCode>${count}${items}</c:numCache></c:numRef></c:${tag}>`
    : `<c:${tag}><c:strRef><c:f>${esc(p.ref)}</c:f><c:strCache>${count}${items}</c:strCache></c:strRef></c:${tag}>`
}

function seriesXml(chart: NativeChart, i: number): string {
  const s = chart.series[i]
  const name = s.name.ref
    ? `<c:tx><c:strRef><c:f>${esc(s.name.ref)}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name.text)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
    : `<c:tx><c:v>${esc(s.name.text)}</c:v></c:tx>`
  const head = `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${name}`
  const marker = `<c:marker><c:symbol val="circle"/><c:size val="${chart.type === 'scatter' ? 7 : 5}"/><c:spPr>${fill(i)}</c:spPr></c:marker>`
  const cat = chart.categories ? cache('cat', chart.categories) : ''
  const val = cache('val', s.values)
  switch (chart.type) {
    case 'column':
    case 'bar':
      return `${head}<c:spPr>${fill(i)}</c:spPr><c:invertIfNegative val="0"/>${cat}${val}</c:ser>`
    case 'line':
      return `${head}<c:spPr><a:ln w="28575" cap="rnd">${fill(i)}<a:round/></a:ln></c:spPr>${marker}${cat}${val}<c:smooth val="0"/></c:ser>`
    case 'pie': {
      const slices = s.values.points.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${fill(k)}</c:spPr></c:dPt>`).slice(0, SERIES_COLORS.length).join('')
      return `${head}${slices}${cat}${val}</c:ser>`
    }
    case 'scatter':
      return `${head}<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>${marker}${cache('xVal', chart.categories as Points)}${cache('yVal', s.values)}<c:smooth val="0"/></c:ser>`
  }
}

const text = (size: number, bold: boolean, t: string): string => `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}"/></a:pPr><a:r><a:rPr lang="en-US" sz="${size}" b="${bold ? 1 : 0}"/><a:t>${esc(t)}</a:t></a:r></a:p></c:rich></c:tx>`
const GRIDLINES = '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E7E7E7"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>'
const ticks = (format: string): string => `<c:numFmt formatCode="${esc(format)}" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>`

export function chartXml(chart: NativeChart): string {
  const all = chart.series.map((_, i) => seriesXml(chart, i)).join('')
  const axes = '<c:axId val="50010001"/><c:axId val="50010002"/>'
  const horizontal = chart.type === 'bar'
  const catAxis = (): string => `<c:catAx><c:axId val="50010001"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/>${ticks(chart.categories?.format ?? 'General')}<c:crossAx val="50010002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
  const valAxis = (id: number, cross: number, pos: string, format: string, grid: boolean, crosses: string, between: string): string =>
    `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${grid ? GRIDLINES : ''}${ticks(format)}<c:crossAx val="${cross}"/><c:crosses val="${crosses}"/><c:crossBetween val="${between}"/></c:valAx>`
  const format = chart.series[0].values.format
  let plot: string
  if (chart.type === 'column' || chart.type === 'bar') {
    plot = `<c:barChart><c:barDir val="${horizontal ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${all}<c:gapWidth val="80"/>${axes}</c:barChart>${catAxis()}${valAxis(50010002, 50010001, horizontal ? 'b' : 'l', format, true, horizontal ? 'max' : 'autoZero', 'between')}`
  } else if (chart.type === 'line') {
    plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${all}<c:marker val="1"/>${axes}</c:lineChart>${catAxis()}${valAxis(50010002, 50010001, 'l', format, true, 'autoZero', 'between')}`
  } else if (chart.type === 'pie') {
    plot = `<c:pieChart><c:varyColors val="1"/>${all}<c:firstSliceAng val="0"/></c:pieChart>`
  } else {
    plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${all}${axes}</c:scatterChart>${valAxis(50010001, 50010002, 'b', chart.categories?.format ?? 'General', false, 'autoZero', 'midCat')}${valAxis(50010002, 50010001, 'l', format, true, 'autoZero', 'midCat')}`
  }
  const title = chart.title ? `<c:title>${text(1400, true, chart.title)}<c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>'
  const legend = chart.type === 'pie' || chart.series.length > 1 ? `<c:legend><c:legendPos val="${chart.type === 'pie' ? 'r' : 'b'}"/><c:overlay val="0"/></c:legend>` : ''
  return `${HEADER}<c:chartSpace xmlns:c="${C}" xmlns:a="${A}" xmlns:r="${R}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`
}

export interface Placement { row: number; col: number; rowOffset: number; colOffset: number; width: number; height: number }

const anchorXml = (p: Placement, relId: string, id: number, name: string): string =>
  `<xdr:oneCellAnchor><xdr:from><xdr:col>${Math.max(0, p.col)}</xdr:col><xdr:colOff>${Math.round(p.colOffset * EMU)}</xdr:colOff><xdr:row>${Math.max(0, p.row)}</xdr:row><xdr:rowOff>${Math.round(p.rowOffset * EMU)}</xdr:rowOff></xdr:from><xdr:ext cx="${Math.round(p.width) * EMU}" cy="${Math.round(p.height) * EMU}"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="${esc(name)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" xmlns:r="${R}" r:id="${relId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`

const relsPath = (part: string): string => part.replace(/([^/]+)$/, '_rels/$1.rels')
async function addRelationship(zip: JSZip, part: string, id: string, type: string, target: string): Promise<void> {
  const path = relsPath(part)
  const xml = (await zip.file(path)?.async('string')) ?? `${HEADER}<Relationships xmlns="${PACKAGE_RELS}"></Relationships>`
  const rel = `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`
  zip.file(path, xml.includes('</Relationships>') ? xml.replace('</Relationships>', () => `${rel}</Relationships>`) : xml.replace(/<Relationships\b([^>]*)\/>/, (_m, attrs: string) => `<Relationships${attrs}>${rel}</Relationships>`))
}
async function addContentType(zip: JSZip, part: string, type: string): Promise<void> {
  const xml = await zip.file('[Content_Types].xml')!.async('string')
  zip.file('[Content_Types].xml', xml.replace('</Types>', () => `<Override PartName="/${part}" ContentType="${type}"/></Types>`))
}
/** Elements of a worksheet that come after <drawing> (schema order). */
const AFTER_DRAWING = ['legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst']

/** The drawing part of a worksheet, made if it has none yet. */
async function drawingOf(zip: JSZip, sheetPath: string, sheetNumber: number): Promise<string | null> {
  const existing = [...(await relsOf(zip, sheetPath)).values()].find((r) => r.type.endsWith('/drawing'))
  if (existing) return existing.target.startsWith('/') ? existing.target.slice(1) : new URL(existing.target, `zip:/${sheetPath}`).pathname.slice(1)
  const path = `xl/drawings/drawing${1000 + sheetNumber}.xml`
  let xml = await zip.file(sheetPath)?.async('string')
  if (!xml) return null
  if (!/xmlns:r=/.test(xml)) xml = xml.replace(/<worksheet\b/, `<worksheet xmlns:r="${R}"`)
  const at = childInsertionPoint(xml, AFTER_DRAWING)
  if (at < 0) return null
  zip.file(sheetPath, `${xml.slice(0, at)}<drawing r:id="rIdAsDrawing"/>${xml.slice(at)}`)
  await addRelationship(zip, sheetPath, 'rIdAsDrawing', `${R}/drawing`, `../drawings/drawing${1000 + sheetNumber}.xml`)
  zip.file(path, `${HEADER}<xdr:wsDr xmlns:xdr="${XDR}" xmlns:a="${A}"></xdr:wsDr>`)
  await addContentType(zip, path, 'application/vnd.openxmlformats-officedocument.drawing+xml')
  return path
}

const hash = (xml: string): string => createHash('sha1').update(xml).digest('hex')

/**
 * Adds real charts to a written package. `sheetNumber` is the worksheet's part number (sheet1.xml = 1). Returns a hash of
 * each chart part, which is how a chart that nobody has restyled since is recognised when the file is opened again.
 */
export async function addNativeCharts(zip: JSZip, charts: { sheetNumber: number; place: Placement; chart: NativeChart }[]): Promise<string[]> {
  const written: string[] = []
  let n = 0
  for (const { sheetNumber, place, chart } of charts) {
    const sheetPath = `xl/worksheets/sheet${sheetNumber}.xml`
    const drawing = await drawingOf(zip, sheetPath, sheetNumber)
    if (!drawing) continue
    n++
    const part = `xl/charts/chart${n}.xml`
    const body = chartXml(chart)
    written.push(hash(body))
    zip.file(part, body)
    await addContentType(zip, part, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml')
    await addRelationship(zip, drawing, `rIdAsChart${n}`, `${R}/chart`, `../charts/chart${n}.xml`)
    const xml = await zip.file(drawing)!.async('string')
    zip.file(drawing, xml.replace(/<\/(\w+:)?wsDr>\s*$/, (end) => `${anchorXml(place, `rIdAsChart${n}`, 2000 + n, chart.title ? `Chart: ${chart.title}` : `Chart ${n}`)}${end}`))
  }
  return written
}

// ---------------------------------------------------------------------------------------------------------------
// the descriptions of charts that are saved as pictures
// ---------------------------------------------------------------------------------------------------------------

export interface ListedChart { sheet: string; row: number; col: number; rowOffset: number; colOffset: number; spec: ChartSpec }
export interface ChartList {
  /** Charts saved as pictures, found again by their place. */
  pictures: ListedChart[]
  /** Hashes of the Excel chart parts as they were written. */
  written: string[]
}

export async function addChartList(zip: JSZip, list: ChartList): Promise<void> {
  if (!list.pictures.length && !list.written.length) return
  zip.file('customXml/item1.xml', `${HEADER}<charts xmlns="${LIST_NS}">${esc(JSON.stringify(list))}</charts>`)
  zip.file('customXml/itemProps1.xml', `${HEADER}<ds:datastoreItem ds:itemID="{8C1F3B52-6E0A-4B7B-9D2E-3B8E6A4F5C21}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${LIST_NS}"/></ds:schemaRefs></ds:datastoreItem>`)
  await addRelationship(zip, 'customXml/item1.xml', 'rId1', `${R}/customXmlProps`, 'itemProps1.xml')
  await addContentType(zip, 'customXml/itemProps1.xml', 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml')
  await addRelationship(zip, 'xl/workbook.xml', 'rIdAsCharts', `${R}/customXml`, '../customXml/item1.xml')
}

export async function readChartList(zip: JSZip, maxXmlBytes: number): Promise<ChartList> {
  const none: ChartList = { pictures: [], written: [] }
  for (const name of Object.keys(zip.files).filter((n) => /^customXml\/item\d*\.xml$/.test(n))) {
    const file = zip.file(name)
    if (!file || ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > maxXmlBytes) continue
    const root = parseXml(await file.async('string'))
    if (!root || root.name !== 'charts' || root.attrs.xmlns !== LIST_NS) continue
    try {
      const list = JSON.parse(root.text) as Partial<ChartList>
      return {
        pictures: Array.isArray(list?.pictures) ? list.pictures.filter((c) => typeof c?.sheet === 'string' && isChartSpec(c.spec)) : [],
        written: Array.isArray(list?.written) ? list.written.filter((h) => typeof h === 'string') : [],
      }
    } catch {
      return none
    }
  }
  return none
}

// ---------------------------------------------------------------------------------------------------------------
// reading Excel charts
// ---------------------------------------------------------------------------------------------------------------

interface Node { name: string; attrs: Record<string, string>; children: Node[]; text: string }

/** A small tree of an XML part; element names without their prefix. Null when it is not well formed. */
function parseXml(xml: string): Node | null {
  const parser = new SaxesParser()
  const root: Node = { name: '', attrs: {}, children: [], text: '' }
  const stack = [root]
  parser.on('opentag', (tag) => {
    const node: Node = { name: tag.name.replace(/^.*:/, ''), attrs: tag.attributes as Record<string, string>, children: [], text: '' }
    stack[stack.length - 1].children.push(node)
    stack.push(node)
  })
  parser.on('text', (t) => { stack[stack.length - 1].text += t })
  parser.on('cdata', (t) => { stack[stack.length - 1].text += t })
  parser.on('closetag', () => { stack.pop() })
  try {
    parser.write(xml).close()
  } catch {
    return null
  }
  return root.children[0] ?? null
}

const child = (n: Node | undefined, ...path: string[]): Node | undefined => path.reduce<Node | undefined>((at, name) => at?.children.find((c) => c.name === name), n)
const childrenOf = (n: Node | undefined, name: string): Node[] => n?.children.filter((c) => c.name === name) ?? []
const textsOf = (n: Node, name: string): string[] => [...(n.name === name ? [n.text] : []), ...n.children.flatMap((c) => textsOf(c, name))]
const relationId = (n: Node): string | undefined => Object.entries(n.attrs).find(([k]) => /:id$/.test(k))?.[1]

interface ReadSeries { name: { ref: string | null; text: string }; categories: string | null; values: string }
interface ParsedChart { type: ChartType; series: ReadSeries[]; title: string | null; titleDeleted: boolean; simplified: string[] }

const KINDS: Record<string, ChartType> = { barChart: 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'line', area3DChart: 'line', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'pie', scatterChart: 'scatter' }

/** What an Excel chart shows, or null for kinds the app cannot draw (combinations, radar, bubble, pivot charts...). */
export function parseChart(xml: string): ParsedChart | null {
  const space = parseXml(xml)
  if (!space || space.name !== 'chartSpace' || child(space, 'pivotSource')) return null
  const chart = child(space, 'chart')
  const kinds = (child(chart, 'plotArea')?.children ?? []).filter((n) => /Chart$/.test(n.name))
  if (!chart || kinds.length !== 1 || !KINDS[kinds[0].name]) return null
  const plot = kinds[0]
  let type = KINDS[plot.name]
  if (type === 'column' && child(plot, 'barDir')?.attrs.val === 'bar') type = 'bar'
  const simplified: string[] = []
  if (/stacked/i.test(child(plot, 'grouping')?.attrs.val ?? '')) simplified.push('stacking in charts (they are shown side by side)')
  if (plot.name.startsWith('area')) simplified.push('area charts (they are shown as line charts)')
  if (plot.name === 'doughnutChart') simplified.push('doughnut charts (they are shown as pies)')
  const formula = (n: Node | undefined): string | null => {
    const ref = child(n, 'numRef') ?? child(n, 'strRef') ?? child(n, 'multiLvlStrRef')
    return child(ref, 'f')?.text.trim() || null
  }
  const series: ReadSeries[] = []
  for (const s of childrenOf(plot, 'ser')) {
    const tx = child(s, 'tx')
    const values = formula(child(s, type === 'scatter' ? 'yVal' : 'val'))
    if (!values) return null
    series.push({
      name: { ref: formula(tx), text: child(tx, 'strRef', 'strCache', 'pt', 'v')?.text ?? child(tx, 'v')?.text ?? '' },
      categories: formula(child(s, type === 'scatter' ? 'xVal' : 'cat')),
      values,
    })
  }
  if (!series.length) return null
  const titleNode = child(chart, 'title')
  const rich = child(titleNode, 'tx', 'rich')
  const title = rich ? childrenOf(rich, 'p').map((p) => textsOf(p, 't').join('')).join(' ').trim() : child(titleNode, 'tx', 'strRef', 'strCache', 'pt', 'v')?.text ?? null
  const titleDeleted = ['1', 'true'].includes(child(chart, 'autoTitleDeleted')?.attrs.val ?? '') && !titleNode
  return { type, series, title, titleDeleted, simplified }
}

/** The description of an Excel chart in this workbook, or null when its cells cannot be followed. */
export function specFromParsed(model: WorkbookModel, parsed: ParsedChart): ChartSpec | null {
  const toRef = (formula: string): CellsRef | null => {
    // the sheet name is taken apart here: Excel leaves names such as Données unquoted
    const m = /^(?:'((?:[^']|'')+)'|([^'!]+))!([^!]+)$/.exec(formula.replace(/^\((.*)\)$/, '$1'))
    const ref = m && parseRangeRef(m[3])
    if (!m || !ref) return null
    const named = (m[1]?.replace(/''/g, "'") ?? m[2]).toLowerCase()
    const sheet = model.sheets.find((s) => s.name.toLowerCase() === named)
    const [r0, c0, r1, c1] = ref.range
    return sheet && r1 >= 0 && (r0 === r1 || c0 === c1) ? { sheet: sheet.name, range: [r0, c0, r1, c1] } : null
  }
  const series: ChartSpecSeries[] = []
  for (const [i, s] of parsed.series.entries()) {
    const values = toRef(s.values)
    if (!values) return null
    const name = s.name.ref ? toRef(s.name.ref) : null
    series.push({ name, ...(name ? {} : { label: s.name.text || `Series ${i + 1}` }), values })
  }
  const catText = parsed.series[0].categories
  const categories = catText ? toRef(catText) : null
  if (catText && !categories) return null
  // the heading over the labels (beside them, for labels in a row), when there is one
  let categoryName: CellsRef | null = null
  if (categories) {
    const [r0, c0, r1] = categories.range
    const at: [number, number] = r0 === r1 ? [r0, c0 - 1] : [r0 - 1, c0]
    const v = model.sheets.find((s) => s.name === categories.sheet)?.cells[at[0]]?.[at[1]]?.v
    if (at[0] >= 0 && at[1] >= 0 && typeof v === 'string' && v.trim() !== '') categoryName = { sheet: categories.sheet, range: [at[0], at[1], at[0], at[1]] }
  }
  const spec: ChartSpec = { type: parsed.type, title: null, categories, categoryName, series: series.slice(0, CHART_LIMITS.maxSeries), group: false }
  // Excel names a chart with one series after it, and draws no title when it was deleted
  const plan = planSpec(spec, modelReader(model))
  const names = plan.ok ? plan.data.series.map((s) => s.name) : []
  const automatic = defaultTitle(names, plan.ok ? plan.data.categoryName : '', spec.type === 'scatter' ? 'vs' : 'by')
  spec.title = parsed.title !== null ? (parsed.title === automatic ? null : parsed.title) : parsed.titleDeleted || names.length !== 1 ? '' : names[0]
  return spec
}

/** Where a drawing anchor puts something, in cells and pixels. */
function placement(anchor: Node, sheet: SheetModel): Placement | null {
  const num = (n: Node | undefined): number => Number(n?.text ?? 0) || 0
  const columnPx = (c: number): number => sheet.colWidths?.[c] ?? COLUMN_PX
  const rowPx = (r: number): number => sheet.rowHeights?.[r] ?? ROW_PX
  const corner = (n: Node | undefined) => (n ? { col: num(child(n, 'col')), colOffset: Math.round(num(child(n, 'colOff')) / EMU), row: num(child(n, 'row')), rowOffset: Math.round(num(child(n, 'rowOff')) / EMU) } : null)
  const ext = child(anchor, 'ext')
  const size = ext ? { width: Math.round(Number(ext.attrs.cx) / EMU), height: Math.round(Number(ext.attrs.cy) / EMU) } : null
  if (anchor.name === 'absoluteAnchor') {
    const pos = child(anchor, 'pos')
    let x = Math.round(Number(pos?.attrs.x ?? 0) / EMU)
    let y = Math.round(Number(pos?.attrs.y ?? 0) / EMU)
    let col = 0
    let row = 0
    while (col < 16383 && x >= columnPx(col)) x -= columnPx(col++)
    while (row < 1_048_575 && y >= rowPx(row)) y -= rowPx(row++)
    return size ? { col, colOffset: x, row, rowOffset: y, ...size } : null
  }
  const from = corner(child(anchor, 'from'))
  if (!from) return null
  if (size) return { ...from, ...size }
  const to = corner(child(anchor, 'to'))
  if (!to) return null
  let width = to.colOffset - from.colOffset
  for (let c = from.col; c < Math.min(to.col, from.col + 200); c++) width += columnPx(c)
  let height = to.rowOffset - from.rowOffset
  for (let r = from.row; r < Math.min(to.row, from.row + 2000); r++) height += rowPx(r)
  return { ...from, width, height }
}

export interface ReadCharts {
  charts: { sheet: string; place: Placement; spec: ChartSpec }[]
  /** Charts the app cannot draw from the file's cells. */
  unread: number
  /** What was drawn differently from Excel. */
  simplified: string[]
}

/** The Excel charts of every worksheet. `written`: hashes of the parts AwesomeSheet itself wrote (nothing is lost there). */
export async function readNativeCharts(zip: JSZip, model: WorkbookModel, maxXmlBytes: number, written: readonly string[]): Promise<ReadCharts> {
  const ours = new Set(written)
  const out: ReadCharts = { charts: [], unread: 0, simplified: [] }
  const read = async (path: string): Promise<string | null> => {
    const file = zip.file(path)
    return file && ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) <= maxXmlBytes ? file.async('string') : null
  }
  const resolve = (from: string, target: string): string => (target.startsWith('/') ? target.slice(1) : new URL(target, `zip:/${from}`).pathname.slice(1))
  let listed = 0
  for (const [name, sheetPath] of await sheetPaths(zip)) {
    const sheet = model.sheets.find((s) => s.name === name)
    const rel = [...(await relsOf(zip, sheetPath)).values()].find((r) => r.type.endsWith('/drawing'))
    if (!sheet || !rel) continue
    const drawingPath = resolve(sheetPath, rel.target)
    const drawing = parseXml((await read(drawingPath)) ?? '')
    if (!drawing) continue
    const rels = await relsOf(zip, drawingPath)
    for (const anchor of drawing.children.filter((n) => /Anchor$/.test(n.name))) {
      const ref = child(anchor, 'graphicFrame', 'graphic', 'graphicData', 'chart')
      if (!ref) continue
      listed++
      const target = rels.get(relationId(ref) ?? '')?.target
      const xml = target ? await read(resolve(drawingPath, target)) : null
      const parsed = xml ? parseChart(xml) : null
      const spec = parsed ? specFromParsed(model, parsed) : null
      const place = placement(anchor, sheet)
      if (!parsed || !spec || !place) continue
      out.charts.push({ sheet: name, place: { ...place, width: Math.min(2000, Math.max(80, place.width)), height: Math.min(2000, Math.max(60, place.height)) }, spec })
      out.simplified.push(...parsed.simplified)
      if (!ours.has(hash(xml!))) out.simplified.push('custom chart formatting (charts are drawn in AwesomeSheet\'s own style)')
      else {
        // our own chart, unchanged: it was saved as an Excel chart either because no labels repeat or because the rows
        // were not to be added up, and the data says which
        const plan = planSpec(spec, modelReader(model))
        spec.group = !(plan.ok && plan.data.duplicates)
      }
    }
  }
  // charts that are not on a worksheet (chart sheets) or in shapes of their own cannot be shown either
  const parts = Object.keys(zip.files).filter((n) => /^xl\/charts\/chart(Ex)?\d*\.xml$/.test(n)).length
  out.unread = Math.max(parts, listed) - out.charts.length
  out.simplified = [...new Set(out.simplified)]
  return out
}

/** A picture-sized description of a chart read from a file, for the app to draw. */
export const blankPicture = (place: Placement, spec: ChartSpec): PictureModel => ({
  data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  type: 'png',
  ...place,
  chart: spec,
})
