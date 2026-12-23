// Print and PDF (ADR-0041): the sheet as an HTML page that Chromium prints. Pure code: the renderer hands it what the grid
// shows, the main process renders it in a hidden window with scripts off.
import type { BorderSide, CellModel, CellStyle, PictureModel, SheetModel } from './workbook.ts'

export type Paper = 'A4' | 'Letter' | 'Legal' | 'A3'
/** Inches, portrait. */
export const PAPER_SIZES: Record<Paper, [number, number]> = { A4: [8.27, 11.69], Letter: [8.5, 11], Legal: [8.5, 14], A3: [11.69, 16.54] }
/** Excel's "Normal" and "Narrow": top/bottom and left/right in inches. */
export const MARGINS = { normal: { tb: 0.75, lr: 0.7 }, narrow: { tb: 0.75, lr: 0.25 } } as const

export interface PrintOptions {
  paper: Paper
  landscape: boolean
  /** all columns on one page width, the whole sheet on one page, or as large as on screen */
  scale: 'width' | 'page' | 'actual'
  margins: keyof typeof MARGINS
  gridlines: boolean
  headings: boolean
  /** Print the top rows (the frozen ones, or the first) again on every page. */
  repeatHeader: boolean
}

/** As the grid draws it: `startPoint` is where zero sits (percent of the width), `value` the share of the room on that side. */
export interface DataBar { color: string; value: number; startPoint: number; isGradient?: boolean; isShowValue?: boolean }

/** What is printed of one sheet. */
export interface PrintSheet {
  sheet: SheetModel
  /** [firstRow, firstColumn, lastRow, lastColumn], 0-based and inclusive. */
  area: [number, number, number, number]
  /** Heights and widths in pixels of every row and column of the area; 0 = hidden or filtered out. */
  rowHeights: number[]
  colWidths: number[]
  /** How many rows at the top of the area are headings, repeated on each page when asked (1 when not given). */
  headerRows?: number
  /** Data bars worked out by the grid's conditional formatting, by "row,col". */
  dataBars?: Record<string, DataBar>
}

/** Pixels a sheet of paper has for the table (96 per inch). */
export function printable(o: PrintOptions): { width: number; height: number } {
  const [w, h] = PAPER_SIZES[o.paper]
  const m = MARGINS[o.margins]
  const [pw, ph] = o.landscape ? [h, w] : [w, h]
  return { width: Math.floor((pw - 2 * m.lr) * 96), height: Math.floor((ph - 2 * m.tb) * 96) }
}

/** The part of a sheet that holds anything: cells with a value or formatting, merges and pictures. */
export function printArea(s: SheetModel, colWidth: (c: number) => number, rowHeight: (r: number) => number): [number, number, number, number] | null {
  let lastRow = -1
  let lastCol = -1
  for (const [r, row] of Object.entries(s.cells)) {
    for (const [c, cell] of Object.entries(row)) {
      // a fill or a border shows on paper; an empty bold cell does not
      if (cell.v === undefined && !cell.f && !cell.s?.fill && !cell.s?.border) continue
      if (cell.v === '' && !cell.s?.fill && !cell.s?.border) continue
      lastRow = Math.max(lastRow, Number(r))
      lastCol = Math.max(lastCol, Number(c))
    }
  }
  // a merged title reaches as far as its merge, however far the data goes
  for (const [r1, c1, r2, c2] of s.merges ?? []) {
    const cell = s.cells[r1]?.[c1]
    if (cell && ((cell.v !== undefined && cell.v !== '') || cell.s?.fill || cell.s?.border)) { lastRow = Math.max(lastRow, r2); lastCol = Math.max(lastCol, c2) }
  }
  for (const p of s.pictures ?? []) {
    let right = p.colOffset + p.width
    let c = p.col
    while (right > colWidth(c) && c < p.col + 200) { right -= colWidth(c); c++ }
    let bottom = p.rowOffset + p.height
    let r = p.row
    while (bottom > rowHeight(r) && r < p.row + 2000) { bottom -= rowHeight(r); r++ }
    lastRow = Math.max(lastRow, r)
    lastCol = Math.max(lastCol, c)
  }
  return lastRow < 0 ? null : [0, 0, lastRow, lastCol]
}

/** How the sheet goes on paper: how much it is shrunk, which columns share a page, and about how many pages it takes. */
export function layout(s: PrintSheet, o: PrintOptions): { zoom: number; groups: number[][]; pages: number } {
  const page = printable(o)
  const [, c0] = s.area
  const cols = s.colWidths.map((_, i) => c0 + i).filter((c) => s.colWidths[c - c0] > 0)
  const margin = o.headings ? HEADING_WIDTH : 0
  const width = cols.reduce((n, c) => n + s.colWidths[c - c0], margin)
  const height = s.rowHeights.reduce((n, h) => n + h, o.headings ? 20 : 0)
  // a hair under the page, so that rounding does not push the last column or row onto a page of its own
  const zoom = o.scale === 'actual' || width === 0 || height === 0 ? 1
    : Math.max(0.1, Math.floor(1000 * Math.min(1, (page.width - 2) / width, o.scale === 'page' ? (page.height - 4) / height : 1)) / 1000)
  // at actual size a wide sheet goes across several pages, a column never split
  const groups: number[][] = []
  let used = 0
  for (const c of cols) {
    const w = s.colWidths[c - c0]
    if (!groups.length || (o.scale === 'actual' && used + w > page.width && groups[groups.length - 1].length)) { groups.push([]); used = margin }
    groups[groups.length - 1].push(c)
    used += w
  }
  return { zoom, groups, pages: groups.length * Math.max(1, Math.ceil((height * zoom) / page.height - 0.01)) }
}

const HEADING_WIDTH = 40

const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i: number): string => (i < 26 ? '' : colName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26))
const colour = (c: string | undefined): string | undefined => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined)

function borderCss(side: BorderSide): string {
  const s = side.style
  const width = s === 'thick' ? 3 : s.startsWith('medium') || s === 'double' ? (s === 'double' ? 3 : 2) : 1
  const line = s === 'double' ? 'double' : /dash/i.test(s) ? 'dashed' : s === 'dotted' || s === 'hair' ? 'dotted' : 'solid'
  return `${width}px ${line} ${colour(side.color) ?? '#000'}`
}

function barGradient(bar: DataBar): string {
  const positive = bar.value > 0
  const zero = Math.max(0, Math.min(100, bar.startPoint))
  const length = Math.max(0, Math.min(100, (positive ? 100 - zero : zero) * Math.abs(bar.value) / 100))
  const from = positive ? zero : zero - length
  const to = from + length
  const [left, right] = bar.isGradient ? (positive ? [bar.color, `${bar.color}20`] : [`${bar.color}20`, bar.color]) : [bar.color, bar.color]
  return `linear-gradient(to right,transparent ${from}%,${left} ${from}%,${right} ${to}%,transparent ${to}%)`
}

function cellCss(cell: CellModel | undefined, spills: boolean): string {
  const st: CellStyle = cell?.s ?? {}
  const css: string[] = []
  if (st.bold) css.push('font-weight:bold')
  if (st.italic) css.push('font-style:italic')
  const lines = [st.underline ? 'underline' : '', st.strike ? 'line-through' : ''].filter(Boolean)
  if (lines.length) css.push(`text-decoration:${lines.join(' ')}`)
  if (st.font && /^[\w \-]+$/.test(st.font)) css.push(`font-family:'${st.font}',Arial,sans-serif`)
  if (st.size && st.size > 0 && st.size < 400) css.push(`font-size:${st.size}pt`)
  if (colour(st.color)) css.push(`color:${st.color}`)
  if (colour(st.fill)) css.push(`background-color:${st.fill}`)
  // as the grid does: numbers to the right, TRUE/FALSE and errors in the middle, text to the left
  const v = cell?.v
  const align = st.align ?? (typeof v === 'number' ? 'right' : typeof v === 'boolean' || (typeof v === 'string' && /^#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|NULL!|SPILL!|CALC!)$/.test(v)) ? 'center' : undefined)
  if (align) css.push(`text-align:${align}`)
  if (st.valign) css.push(`vertical-align:${st.valign}`)
  if (st.wrap) css.push('white-space:pre-wrap', 'overflow-wrap:break-word')
  else if (spills) css.push('overflow:visible')
  for (const [side, value] of Object.entries(st.border ?? {})) if (value) css.push(`border-${side}:${borderCss(value)}`)
  return css.join(';')
}

/** What the cell says on paper. */
export function cellText(cell: CellModel | undefined): string {
  if (!cell || cell.v === undefined) return ''
  if (cell.d !== undefined) return cell.d
  if (typeof cell.v === 'number') return String(Number(cell.v.toPrecision(11)))
  if (typeof cell.v === 'boolean') return cell.v ? 'TRUE' : 'FALSE'
  return cell.v
}

function picture(p: PictureModel): string {
  const type = p.type === 'jpeg' || p.type === 'gif' ? p.type : 'png'
  if (!/^[A-Za-z0-9+/=]*$/.test(p.data)) return ''
  return `<img alt="" style="left:${Math.round(p.colOffset)}px;top:${Math.round(p.rowOffset)}px;width:${Math.round(p.width)}px;height:${Math.round(p.height)}px" src="data:image/${type};base64,${p.data}">`
}

/** One page-wide set of columns of a sheet, as a table. */
function table(s: PrintSheet, o: PrintOptions, cols: number[], zoom: number): string {
  const [r0, c0, r1] = s.area
  const rows = Array.from({ length: r1 - r0 + 1 }, (_, i) => r0 + i).filter((r) => s.rowHeights[r - r0] > 0)
  if (!cols.length || !rows.length) return ''
  // merges: the first visible cell of each covers the rest
  const spans = new Map<string, { rows: number; cols: number; value: CellModel | undefined }>()
  const covered = new Set<string>()
  for (const [mr0, mc0, mr1, mc1] of s.sheet.merges ?? []) {
    const inRows = rows.filter((r) => r >= mr0 && r <= mr1)
    const inCols = cols.filter((c) => c >= mc0 && c <= mc1)
    if (!inRows.length || !inCols.length) continue
    // a merge cut by a page break keeps its text on the first page only
    const first = s.sheet.cells[mr0]?.[mc0]
    spans.set(`${inRows[0]},${inCols[0]}`, { rows: inRows.length, cols: inCols.length, value: inCols[0] === mc0 || mc0 < c0 ? first : first && { s: first.s } })
    for (const r of inRows) for (const c of inCols) if (r !== inRows[0] || c !== inCols[0]) covered.add(`${r},${c}`)
  }
  const repeat = o.repeatHeader && rows.length > 1 ? Math.min(Math.max(1, s.headerRows ?? 1), rows.length - 1) : 0
  const pictures = new Map<string, PictureModel[]>()
  for (const p of s.sheet.pictures ?? []) {
    // a picture is printed with the page that holds its top left corner
    if (p.row < r0 || p.row > r1 || p.col < cols[0] || p.col > cols[cols.length - 1]) continue
    let at = rows.findIndex((x) => x >= p.row)
    if (at < 0) at = rows.length - 1
    let placed = p
    // one that starts in the repeated rows hangs from the first row below them, or every page would show it again
    if (at < repeat) {
      placed = { ...p, rowOffset: p.rowOffset - rows.slice(at, repeat).reduce((n, x) => n + s.rowHeights[x - r0], 0) }
      at = repeat
    }
    const key = `${rows[at]},${cols.find((x) => x >= p.col) ?? cols[cols.length - 1]}`
    pictures.set(key, [...(pictures.get(key) ?? []), placed])
  }
  const tr = (r: number): string => {
    const out: string[] = [`<tr style="height:${Math.round(s.rowHeights[r - r0])}px">`]
    if (o.headings) out.push(`<th>${r + 1}</th>`)
    cols.forEach((c, i) => {
      const key = `${r},${c}`
      if (covered.has(key)) return
      const span = spans.get(key)
      const cell = span ? span.value : s.sheet.cells[r]?.[c]
      const next = cols[i + 1]
      // long text runs into an empty neighbour, as in the grid
      const spills = typeof cell?.v === 'string' && !span && next !== undefined && !s.sheet.cells[r]?.[next]?.v && !covered.has(`${r},${next}`)
      const bar = s.dataBars?.[key]
      let style = cellCss(cell, spills)
      if (bar && colour(bar.color)) style += `;background-image:${barGradient(bar)}`
      const attrs = `${span ? `${span.rows > 1 ? ` rowspan="${span.rows}"` : ''}${span.cols > 1 ? ` colspan="${span.cols}"` : ''}` : ''}${style ? ` style="${style}"` : ''}`
      const text = bar?.isShowValue === false ? '' : escape(cellText(cell))
      const shown = cell?.link ? `<span class="link">${text}</span>` : text
      const here = pictures.get(key)
      out.push(here ? `<td${attrs} class="anchor">${shown}${here.map(picture).join('')}</td>` : `<td${attrs}>${shown}</td>`)
    })
    out.push('</tr>')
    return out.join('')
  }
  const head: string[] = []
  if (o.headings) head.push(`<tr class="letters"><th></th>${cols.map((c) => `<th>${colName(c)}</th>`).join('')}</tr>`)
  head.push(...rows.slice(0, repeat).map(tr))
  const width = cols.reduce((n, c) => n + s.colWidths[c - c0], 0) + (o.headings ? HEADING_WIDTH : 0)
  return `<table style="width:${Math.round(width)}px;zoom:${zoom}">` +
    `<colgroup>${o.headings ? `<col style="width:${HEADING_WIDTH}px">` : ''}${cols.map((c) => `<col style="width:${Math.round(s.colWidths[c - c0])}px">`).join('')}</colgroup>` +
    `${head.length ? `<thead>${head.join('')}</thead>` : ''}<tbody>${rows.slice(repeat).map(tr).join('')}</tbody></table>`
}

export function printHtml(sheets: PrintSheet[], o: PrintOptions, title: string): string {
  const [w, h] = PAPER_SIZES[o.paper]
  const m = MARGINS[o.margins]
  const size = o.landscape ? `${h}in ${w}in` : `${w}in ${h}in`
  const css = `@page{size:${size};margin:${m.tb}in ${m.lr}in}
html,body{margin:0;padding:0;background:#fff;color:#000;font-family:Arial,sans-serif;font-size:11pt;-webkit-print-color-adjust:exact;print-color-adjust:exact}
section{overflow-x:clip;width:${printable(o).width}px}
section+section{break-before:page}
table{border-collapse:collapse;table-layout:fixed}
tr{break-inside:avoid}
td,th{box-sizing:border-box;padding:0 3px;overflow:hidden;white-space:pre;vertical-align:bottom;line-height:1.2${o.gridlines ? ';border:1px solid #c6c6c6' : ''}}
th{font-weight:normal;font-size:9pt;text-align:center;vertical-align:middle;background:#f2f2f2;border:1px solid #c6c6c6}
td.anchor{position:relative;overflow:visible}
td.anchor img{position:absolute;z-index:1}
.link{color:#1155cc;text-decoration:underline}`
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
    `<title>${escape(title)}</title><style>${css}</style></head><body>${sheets.map((s) => {
      const { zoom, groups } = layout(s, o)
      return groups.map((cols) => `<section>${table(s, o, cols, zoom)}</section>`).join('')
    }).join('')}</body></html>`
}
