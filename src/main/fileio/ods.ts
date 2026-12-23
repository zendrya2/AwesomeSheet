// Reads OpenDocument spreadsheets (.ods, the format of LibreOffice and Google's "ODS" download). Import only:
// the app saves the result as .xlsx. Carried: values, formulas, number formats, basic cell styling, column widths,
// row heights, merged cells, frozen panes, named ranges, comments and links. Node-only (no Electron).
import JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { LIMITS, emptySheet, setCell, type BorderSide, type CellModel, type CellStyle, type SheetModel, type WorkbookModel } from '../../shared/workbook.ts'
import { FileFormatError } from './xlsx.ts'

interface El {
  name: string
  attrs: Record<string, string>
  children: (El | string)[]
}

interface Handlers {
  /** Elements collected whole (with their content) and given to `element`; everything else is reported as it opens. */
  capture: Set<string>
  open?(name: string, attrs: Record<string, string>): void
  close?(name: string): void
  element(el: El): void
}

/** A streaming walk that only keeps the small subtrees it is asked for, so a large sheet stays cheap. */
function walk(xml: string, h: Handlers): void {
  const parser = new SaxesParser()
  const stack: El[] = []
  parser.on('opentag', (tag) => {
    const attrs = tag.attributes as Record<string, string>
    if (stack.length || h.capture.has(tag.name)) {
      const el: El = { name: tag.name, attrs, children: [] }
      stack.at(-1)?.children.push(el)
      stack.push(el)
    } else h.open?.(tag.name, attrs)
  })
  const text = (t: string): void => { stack.at(-1)?.children.push(t) }
  parser.on('text', text)
  parser.on('cdata', text)
  parser.on('closetag', (tag) => {
    if (stack.length) {
      const el = stack.pop()!
      if (!stack.length) h.element(el)
    } else h.close?.(tag.name)
  })
  parser.write(xml).close()
}

const child = (el: El, name: string): El | undefined => el.children.find((c): c is El => typeof c !== 'string' && c.name === name)
const childrenNamed = (el: El, name: string): El[] => el.children.filter((c): c is El => typeof c !== 'string' && c.name === name)

/** "2.258cm", "0.89in", "12pt" to pixels at 96 dpi. */
function px(length: string | undefined): number | undefined {
  const m = /^(-?[\d.]+)(cm|mm|in|pt|pc|px)$/.exec(length ?? '')
  if (!m) return undefined
  const n = Number(m[1])
  const per: Record<string, number> = { cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72, pc: 16, px: 1 }
  return Math.round(n * per[m[2]!]!)
}

const hex = (c: string | undefined): string | undefined => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toUpperCase() : undefined)

// ---- number formats ---------------------------------------------------------------------------
interface DataStyle {
  format: string
  color?: string
  maps: { condition: string; style: string }[]
}

const PLAIN = /^[ $\-+/():!^&'~{}<>=]*$/
const literal = (t: string): string => (PLAIN.test(t) ? t : `"${t.replace(/"/g, '""')}"`)

function numberPart(el: El): string {
  const a = el.attrs
  const decimals = a['number:decimal-places']
  const min = Number(a['number:min-decimal-places'] ?? decimals ?? 0)
  const intDigits = Number(a['number:min-integer-digits'] ?? 1)
  let out = '0'.repeat(Math.min(intDigits, 30)) || '#'
  if (a['number:grouping'] === 'true') out = `#,##${out.length ? out : '0'}`
  if (decimals !== undefined && Number(decimals) > 0) out += `.${'0'.repeat(Math.min(min, 30))}${'#'.repeat(Math.max(0, Math.min(Number(decimals), 30) - min))}`
  return out
}

/** One ODF number/date/time style as an Excel format code; undefined = General. */
function formatCode(el: El): string | undefined {
  if (el.name === 'number:text-style') return '@'
  if (el.name === 'number:boolean-style') return undefined
  const percent = el.name === 'number:percentage-style'
  const elapsed = el.attrs['number:truncate-on-overflow'] === 'false'
  let out = ''
  let numbers = false
  for (const c of el.children) {
    if (typeof c === 'string') continue
    const long = c.attrs['number:style'] === 'long'
    switch (c.name) {
      case 'number:number': {
        numbers = true
        if (c.attrs['number:decimal-places'] === undefined && c.attrs['number:grouping'] !== 'true' && el.name === 'number:number-style' && el.children.filter((x) => typeof x !== 'string' && x.name !== 'style:text-properties').length === 1) return undefined // plain "General"
        out += numberPart(c)
        break
      }
      case 'number:scientific-number': {
        numbers = true
        out += `${numberPart(c)}E+${'0'.repeat(Number(c.attrs['number:min-exponent-digits'] ?? 2))}`
        break
      }
      case 'number:fraction': numbers = true; out += `# ${'?'.repeat(Number(c.attrs['number:min-numerator-digits'] ?? 1))}/${c.attrs['number:denominator-value'] ?? '?'.repeat(Number(c.attrs['number:min-denominator-digits'] ?? 1))}`; break
      case 'number:currency-symbol': {
        const symbol = c.children.filter((x): x is string => typeof x === 'string').join('')
        out += symbol === '$' ? '$' : literal(symbol)
        break
      }
      case 'number:text': {
        const t = c.children.filter((x): x is string => typeof x === 'string').join('')
        out += percent ? t.split('%').map(literal).join('%') : literal(t)
        break
      }
      case 'number:year': out += long ? 'yyyy' : 'yy'; break
      case 'number:month': out += c.attrs['number:textual'] === 'true' ? (long ? 'mmmm' : 'mmm') : long ? 'mm' : 'm'; break
      case 'number:day': out += long ? 'dd' : 'd'; break
      case 'number:day-of-week': out += long ? 'dddd' : 'ddd'; break
      case 'number:hours': out += elapsed ? (long ? '[hh]' : '[h]') : long ? 'hh' : 'h'; break
      case 'number:minutes': out += long ? 'mm' : 'm'; break
      case 'number:seconds': {
        const places = Number(c.attrs['number:decimal-places'] ?? 0)
        out += (long ? 'ss' : 's') + (places > 0 ? `.${'0'.repeat(Math.min(places, 3))}` : '')
        break
      }
      case 'number:am-pm': out += 'AM/PM'; break
    }
  }
  return out && (numbers || /[ymdhs]|AM\/PM/.test(out)) ? out : out || undefined
}

/** A style with conditions ("value()>=0 uses the other one") becomes Excel's "positive;negative;zero" sections. */
function excelFormat(name: string, styles: Map<string, DataStyle>): string | undefined {
  const s = styles.get(name)
  if (!s) return undefined
  const red = (code: string, color?: string): string => (color === '#FF0000' ? `[Red]${code}` : code)
  const own = red(s.format, s.color)
  const mapped = (cond: RegExp): string | undefined => {
    const m = s.maps.find((x) => cond.test(x.condition.replace(/\s/g, '')))
    const t = m && styles.get(m.style)
    return t ? red(t.format, t.color) : undefined
  }
  const nonNegative = mapped(/^value\(\)>=0$/)
  if (nonNegative !== undefined) return `${nonNegative};${own}`
  const positive = mapped(/^value\(\)>0$/)
  const negative = mapped(/^value\(\)<0$/)
  if (positive !== undefined && negative !== undefined) return `${positive};${negative};${own}`
  return s.format || undefined
}

// ---- cell styles ------------------------------------------------------------------------------
interface RawStyle {
  parent?: string
  dataStyle?: string
  text: Record<string, string>
  cell: Record<string, string>
  paragraph: Record<string, string>
  column: Record<string, string>
  row: Record<string, string>
}

function border(value: string | undefined): BorderSide | undefined {
  if (!value || value === 'none' || value.startsWith('0')) return undefined
  const [width, line, color] = value.split(/\s+/)
  const w = px(width) ?? 1
  const style = line === 'double' ? 'double' : line === 'dashed' ? 'dashed' : line === 'dotted' ? 'dotted' : w >= 3 ? 'thick' : w >= 2 ? 'medium' : 'thin'
  const c = hex(color)
  return { style, ...(c && c !== '#000000' ? { color: c } : {}) }
}

class Styles {
  readonly raw = new Map<string, RawStyle>()
  readonly data = new Map<string, DataStyle>()
  private cache = new Map<string, CellStyle | undefined>()

  add(el: El): void {
    const name = el.attrs['style:name']
    if (!name) return
    if (el.name !== 'style:style') {
      this.data.set(name, {
        format: formatCode(el) ?? '',
        color: hex(child(el, 'style:text-properties')?.attrs['fo:color']),
        maps: childrenNamed(el, 'style:map').map((m) => ({ condition: m.attrs['style:condition'] ?? '', style: m.attrs['style:apply-style-name'] ?? '' })),
      })
      return
    }
    const props = (n: string): Record<string, string> => child(el, n)?.attrs ?? {}
    this.raw.set(`${el.attrs['style:family']}:${name}`, {
      parent: el.attrs['style:parent-style-name'],
      dataStyle: el.attrs['style:data-style-name'],
      text: props('style:text-properties'),
      cell: props('style:table-cell-properties'),
      paragraph: props('style:paragraph-properties'),
      column: props('style:table-column-properties'),
      row: props('style:table-row-properties'),
    })
  }

  /** The app's style for a cell style name, its parents applied. "Default" is the plain look and adds nothing. */
  cell(name: string | undefined): CellStyle | undefined {
    if (!name || name === 'Default') return undefined
    if (this.cache.has(name)) return this.cache.get(name)
    const chain: RawStyle[] = []
    for (let n: string | undefined = name; n && n !== 'Default' && chain.length < 10; ) {
      const s: RawStyle | undefined = this.raw.get(`table-cell:${n}`)
      if (!s) break
      chain.unshift(s)
      n = s.parent
    }
    const text: Record<string, string> = Object.assign({}, ...chain.map((s) => s.text))
    const cell: Record<string, string> = Object.assign({}, ...chain.map((s) => s.cell))
    const paragraph: Record<string, string> = Object.assign({}, ...chain.map((s) => s.paragraph))
    const dataStyle = chain.map((s) => s.dataStyle).reduce<string | undefined>((a, b) => b ?? a, undefined)

    const out: CellStyle = {}
    if (text['fo:font-weight'] === 'bold') out.bold = true
    if (text['fo:font-style'] === 'italic') out.italic = true
    if (text['style:text-underline-style'] && text['style:text-underline-style'] !== 'none') out.underline = true
    if (text['style:text-line-through-style'] && text['style:text-line-through-style'] !== 'none') out.strike = true
    const color = hex(text['fo:color'])
    if (color && color !== '#000000') out.color = color
    const size = /^([\d.]+)pt$/.exec(text['fo:font-size'] ?? '')
    if (size) out.size = Number(size[1])
    const font = text['style:font-name'] ?? text['fo:font-family']?.replace(/^'|'$/g, '')
    if (font) out.font = font
    const fill = hex(cell['fo:background-color'])
    if (fill) out.fill = fill
    if (cell['fo:wrap-option'] === 'wrap') out.wrap = true
    const valign = cell['style:vertical-align']
    if (valign === 'top' || valign === 'middle' || valign === 'bottom') out.valign = valign
    const align = paragraph['fo:text-align']
    if (align === 'start' || align === 'left') out.align = 'left'
    else if (align === 'center') out.align = 'center'
    else if (align === 'end' || align === 'right') out.align = 'right'
    const sides: NonNullable<CellStyle['border']> = {}
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const b = border(cell[`fo:border-${side}`] ?? cell['fo:border'])
      if (b) sides[side] = b
    }
    if (Object.keys(sides).length) out.border = sides
    const fmt = dataStyle ? excelFormat(dataStyle, this.data) : undefined
    if (fmt && fmt !== 'General') out.fmt = fmt
    const result = Object.keys(out).length ? out : undefined
    this.cache.set(name, result)
    return result
  }

  column(name: string | undefined): number | undefined {
    return px(name ? this.raw.get(`table-column:${name}`)?.column['style:column-width'] : undefined)
  }

  /** Only heights that were set on purpose (rows that fit their content get the grid's own height). */
  row(name: string | undefined): number | undefined {
    const p = name ? this.raw.get(`table-row:${name}`)?.row : undefined
    return p && p['style:use-optimal-row-height'] !== 'true' ? px(p['style:row-height']) : undefined
  }
}

const STYLE_ELEMENTS = ['style:style', 'number:number-style', 'number:percentage-style', 'number:currency-style', 'number:date-style', 'number:time-style', 'number:boolean-style', 'number:text-style']

// ---- formulas ---------------------------------------------------------------------------------
/** "$'My sheet'.A1" or ".B2" or "Sheet2.A" split into sheet ("" = this one) and cell part. */
function endpoint(part: string): { sheet: string; at: string } | null {
  const m = /^(?:\$?('(?:[^']|'')+'|[^'.]+)?)\.(\$?[A-Z]{1,3}\$?\d{1,7}|\$?[A-Z]{1,3}|\$?\d{1,7})$/.exec(part)
  if (!m) return null
  const sheet = m[1] ? (m[1].startsWith("'") ? m[1].slice(1, -1).replace(/''/g, "'") : m[1]) : ''
  return { sheet, at: m[2]! }
}

const bare = /^[A-Za-z_][A-Za-z0-9_]*$/
const looksLikeCell = /^([A-Za-z]{1,3}\d+|[Rr]\d*[Cc]\d*)$/
export const quoteSheet = (name: string): string => (bare.test(name) && !looksLikeCell.test(name) ? name : `'${name.replace(/'/g, "''")}'`)

/** An ODF range like ".A1:.B2" or "$'My sheet'.A1" as Excel writes it; null when it points outside the workbook. */
export function odfReference(inner: string): string | null {
  if (inner.includes('#REF!')) return '#REF!'
  if (inner.startsWith("'file:") || inner.includes('#')) return null
  // split at the ":" that is not inside a quoted sheet name
  const parts: string[] = []
  let quoted = false
  let from = 0
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "'") quoted = !quoted
    else if (inner[i] === ':' && !quoted) {
      parts.push(inner.slice(from, i))
      from = i + 1
    }
  }
  parts.push(inner.slice(from))
  const ends = parts.map(endpoint)
  if (ends.length > 2 || ends.some((e) => !e)) return null
  const [a, b] = ends as { sheet: string; at: string }[]
  const sheet = a!.sheet ? (b?.sheet && b.sheet !== a!.sheet ? `${quoteSheet(a!.sheet)}:${quoteSheet(b.sheet)}` : quoteSheet(a!.sheet)) : ''
  return `${sheet ? `${sheet}!` : ''}${a!.at}${b ? `:${b.at}` : ''}`
}

/**
 * An ODF formula ("of:=SUM([.A1:.B2];2)") in Excel's form ("=SUM(A1:B2,2)"). Returns null when it cannot be
 * translated (functions only LibreOffice has, links to other files): the stored result is kept instead.
 */
export function odfFormula(source: string): string | null {
  if (source.startsWith('msoxl:')) return source.slice(6).startsWith('=') ? source.slice(6) : `=${source.slice(6)}`
  const s = source.replace(/^(of|oooc):/, '')
  if (!s.startsWith('=')) return null
  let out = ''
  let braces = 0
  for (let i = 0; i < s.length; ) {
    const c = s[i]!
    if (c === '"') {
      let j = i + 1
      while (j < s.length && !(s[j] === '"' && s[j + 1] !== '"')) j += s[j] === '"' ? 2 : 1
      out += s.slice(i, j + 1)
      i = j + 1
    } else if (c === '[') {
      let j = i + 1
      let quoted = false
      while (j < s.length && (quoted || s[j] !== ']')) {
        if (s[j] === "'") quoted = !quoted
        j++
      }
      const ref = odfReference(s.slice(i + 1, j))
      if (ref === null) return null
      out += ref
      i = j + 1
    } else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z0-9_.]+/.exec(s.slice(i))![0]
      if (s[i + word.length] === '(') {
        const fn = word.replace(/^(COM\.MICROSOFT\.|_xlfn\.|LEGACY\.)/i, '')
        if (/^(ORG|COM)\./i.test(fn)) return null
        out += fn
      } else out += word
      i += word.length
    } else {
      if (c === '{') braces++
      if (c === '}') braces--
      out += c === ';' ? ',' : c === '|' && braces > 0 ? ';' : c === '~' ? ',' : c === '!' ? ' ' : c
      i++
    }
  }
  return out
}

// ---- cells ------------------------------------------------------------------------------------
/** Days since Excel's day 0, from "2024-03-09" or "2024-03-09T14:30:00". */
function dateSerial(value: string): number | undefined {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d):(\d\d(?:\.\d+)?))?/.exec(value)
  if (!m) return undefined
  const [, y, mo, d, h = '0', mi = '0', sec = '0'] = m
  const days = (Date.UTC(Number(y), Number(mo) - 1, Number(d)) - Date.UTC(1899, 11, 30)) / 86_400_000
  return days + (Number(h) * 3600 + Number(mi) * 60 + Number(sec)) / 86_400
}

/** "PT14H30M00S" as a fraction of a day. */
function timeSerial(value: string): number | undefined {
  const m = /^-?P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/.exec(value)
  if (!m) return undefined
  const [, d = '0', h = '0', mi = '0', s = '0'] = m
  return (value.startsWith('-') ? -1 : 1) * (Number(d) + (Number(h) * 3600 + Number(mi) * 60 + Number(s)) / 86_400)
}

interface Text {
  text: string
  link?: string
}

/** The words of a cell (or a comment): paragraphs become lines; spaces, tabs and breaks are put back. */
function paragraphs(el: El): Text {
  const found: Text = { text: '' }
  const read = (node: El | string): void => {
    if (typeof node === 'string') { found.text += node; return }
    if (node.name === 'text:s') found.text += ' '.repeat(Math.min(Number(node.attrs['text:c'] ?? 1), 1000))
    else if (node.name === 'text:tab') found.text += '\t'
    else if (node.name === 'text:line-break') found.text += '\n'
    else if (node.name !== 'office:annotation') {
      if (node.name === 'text:a') found.link ??= node.attrs['xlink:href']
      node.children.forEach(read)
    }
  }
  childrenNamed(el, 'text:p').forEach((p, i) => {
    if (i) found.text += '\n'
    p.children.forEach(read)
  })
  return found
}

/** A link inside the file ("#Sheet2.B3" or "#$'My sheet'.A1") as the app writes places; anything else unchanged. */
function linkTarget(href: string): string {
  if (!href.startsWith('#')) return href
  const e = endpoint(href.slice(1))
  return e && e.sheet ? `#'${e.sheet.replace(/'/g, "''")}'!${e.at}` : href
}

/** More repeats of an empty, merely styled cell or row than this is "the rest of the sheet", not content. */
const STYLE_REPEAT_CAP = 200
const HIDDEN_CAP = 20_000

interface TableState {
  sheet: SheetModel
  columns: { style?: string; cellStyle?: string; repeat: number; hidden?: boolean; level?: number }[]
  /** Open row and column groups (true = collapsed), and whether the current row is hidden. */
  rowGroups: boolean[]
  colGroups: boolean[]
  rowHidden: boolean
  row: number
  col: number
  rowStyle?: string
  rowRepeat: number
  cells: { col: number; repeat: number; cell: CellModel; span?: [number, number]; content: boolean }[]
}

export interface OdsNotes {
  lossy: Set<string>
}

function columnAt(columns: TableState['columns'], col: number): { style?: string; cellStyle?: string } {
  let at = 0
  for (const c of columns) {
    at += c.repeat
    if (col < at) return c
  }
  return {}
}

function readCell(el: El, state: TableState, styles: Styles, lossy: Set<string>): void {
  const a = el.attrs
  const repeat = Math.max(1, Number(a['table:number-columns-repeated'] ?? 1))
  const col = state.col
  state.col += repeat
  if (el.name === 'table:covered-table-cell') return
  const cell: CellModel = {}
  const type = a['office:value-type']
  const words = paragraphs(el)
  if (type === 'float' || type === 'percentage' || type === 'currency') {
    const n = Number(a['office:value'])
    if (Number.isFinite(n)) cell.v = n
  } else if (type === 'date') {
    const n = dateSerial(a['office:date-value'] ?? '')
    if (n !== undefined) cell.v = n
  } else if (type === 'time') {
    const n = timeSerial(a['office:time-value'] ?? '')
    if (n !== undefined) cell.v = n
  } else if (type === 'boolean') cell.v = a['office:boolean-value'] === 'true'
  else if (type === 'string' || words.text) cell.v = a['office:string-value'] ?? words.text
  if (typeof cell.v === 'string' && !cell.v) delete cell.v

  const formula = a['table:formula']
  if (formula) {
    const excel = odfFormula(formula)
    if (excel) cell.f = excel
    else lossy.add('some formulas that only LibreOffice has (their results are kept)')
  }
  const note = child(el, 'office:annotation')
  if (note) {
    const t = paragraphs(note).text
    if (t) cell.note = t
  }
  if (words.link) cell.link = { url: linkTarget(words.link) }
  if (child(el, 'draw:frame')) lossy.add('pictures and charts')

  const content = cell.v !== undefined || !!cell.f || !!cell.note || !!cell.link
  const styleName = a['table:style-name'] ?? columnAt(state.columns, col).cellStyle
  const style = styles.cell(styleName)
  if (style) cell.s = style
  // a date or time without a format would show as a bare number
  if ((type === 'date' || type === 'time') && !cell.s?.fmt) cell.s = { ...cell.s, fmt: type === 'date' ? 'yyyy-mm-dd' : 'hh:mm:ss' }
  if (!content && !cell.s) return
  const rows = Number(a['table:number-rows-spanned'] ?? 1)
  const cols = Number(a['table:number-columns-spanned'] ?? 1)
  state.cells.push({ col, repeat, cell, content, ...(rows > 1 || cols > 1 ? { span: [rows, cols] as [number, number] } : {}) })
}

function endRow(state: TableState, styles: Styles, count: { cells: number }): void {
  const { sheet } = state
  const rows = state.cells.some((c) => c.content) ? state.rowRepeat : Math.min(state.rowRepeat, state.cells.length && state.rowRepeat <= STYLE_REPEAT_CAP ? state.rowRepeat : 0)
  const height = styles.row(state.rowStyle)
  for (let r = 0; r < rows; r++) {
    const row = state.row + r
    if (row >= LIMITS.maxRows) break
    for (const c of state.cells) {
      const cols = c.content || c.repeat <= STYLE_REPEAT_CAP ? c.repeat : 0
      for (let k = 0; k < cols && c.col + k < LIMITS.maxCols; k++) {
        if (++count.cells > LIMITS.maxCells) throw new FileFormatError(`This workbook has more than ${LIMITS.maxCells.toLocaleString('en-US')} cells, which is more than AwesomeSheet can open.`)
        setCell(sheet, row, c.col + k, c.cell)
        sheet.rowCount = Math.max(sheet.rowCount, row + 1)
        sheet.colCount = Math.max(sheet.colCount, c.col + k + 1)
      }
      if (c.span && r === 0) {
        const [spanRows, spanCols] = c.span
        ;(sheet.merges ??= []).push([row, c.col, row + spanRows - 1, c.col + spanCols - 1])
      }
    }
    if (height && height !== 17) (sheet.rowHeights ??= {})[row] = height
  }
  // hidden and grouped rows, also empty ones; a run to the end of the sheet is cut short
  if (state.rowHidden || state.rowGroups.length) {
    for (let row = state.row; row < state.row + Math.min(state.rowRepeat, HIDDEN_CAP) && row < LIMITS.maxRows; row++) {
      if (state.rowHidden) (sheet.hiddenRows ??= []).push(row)
      if (state.rowGroups.length) (sheet.rowLevels ??= {})[row] = Math.min(7, state.rowGroups.length)
    }
  }
  state.row += state.rowRepeat
}

/** Widths of the columns the sheet actually uses (a file sets a width for every column it has). */
function columnWidths(state: TableState, styles: Styles): void {
  let at = 0
  for (const c of state.columns) {
    if (c.hidden || c.level) {
      for (let col = at; col < at + Math.min(c.repeat, HIDDEN_CAP) && col < LIMITS.maxCols; col++) {
        if (c.hidden) (state.sheet.hiddenCols ??= []).push(col)
        if (c.level) (state.sheet.colLevels ??= {})[col] = Math.min(7, c.level)
      }
    }
    at += c.repeat
  }
  let col = 0
  for (const c of state.columns) {
    const width = styles.column(c.style)
    for (let k = 0; k < c.repeat && col < Math.max(state.sheet.colCount, 1); k++, col++) {
      if (width && Math.abs(width - 85) > 2) (state.sheet.colWidths ??= {})[col] = width
    }
    if (col >= state.sheet.colCount) break
  }
}

// ---- frozen panes (settings.xml) ----------------------------------------------------------------
function readFreeze(xml: string): Map<string, { rows: number; cols: number }> {
  const out = new Map<string, { rows: number; cols: number }>()
  walk(xml, {
    capture: new Set(['config:config-item-map-named']),
    element(el) {
      if (el.attrs['config:name'] !== 'Tables') return
      for (const table of childrenNamed(el, 'config:config-item-map-entry')) {
        const item = new Map(childrenNamed(table, 'config:config-item').map((i) => [i.attrs['config:name'], i.children.join('')]))
        const cols = item.get('HorizontalSplitMode') === '2' ? Number(item.get('HorizontalSplitPosition') ?? 0) : 0
        const rows = item.get('VerticalSplitMode') === '2' ? Number(item.get('VerticalSplitPosition') ?? 0) : 0
        if (rows || cols) out.set(table.attrs['config:name'] ?? '', { rows, cols })
      }
    },
  })
  return out
}

// ---- the file -----------------------------------------------------------------------------------
export async function readOds(buf: Buffer, name: string, opts: { maxUncompressedBytes?: number } = {}): Promise<WorkbookModel> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    throw new FileFormatError('This file is not a valid .ods spreadsheet (it may be damaged).')
  }
  let total = 0
  zip.forEach((_p, entry) => { total += (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0 })
  if (total > (opts.maxUncompressedBytes ?? LIMITS.maxXlsxUncompressedBytes)) throw new FileFormatError('This workbook expands to more data than AwesomeSheet can safely open.')
  const manifest = (await zip.file('META-INF/manifest.xml')?.async('string')) ?? ''
  if (manifest.includes('encryption-data')) throw new FileFormatError('This .ods file is protected with a password. Remove the password in LibreOffice, save it and open it again.')
  const content = await zip.file('content.xml')?.async('string')
  if (!content || !content.includes('<office:spreadsheet')) throw new FileFormatError('This file is not a .ods spreadsheet.')

  const styles = new Styles()
  const lossy = new Set<string>()
  const model: WorkbookModel = { name, sheets: [] }
  const count = { cells: 0 }
  let table: TableState | null = null
  try {
    const named = await zip.file('styles.xml')?.async('string')
    if (named) walk(named, { capture: new Set(STYLE_ELEMENTS), element: (el) => styles.add(el) })
    walk(content, {
      capture: new Set([...STYLE_ELEMENTS, 'table:table-cell', 'table:covered-table-cell', 'table:named-range', 'table:shapes', 'table:content-validations', 'calcext:conditional-formats', 'table:database-ranges']),
      open(tag, attrs) {
        if (tag === 'table:table') {
          const sheet = emptySheet(attrs['table:name'] ?? `Sheet${model.sheets.length + 1}`)
          table = { sheet, columns: [], row: 0, col: 0, rowRepeat: 1, cells: [], rowGroups: [], colGroups: [], rowHidden: false }
          model.sheets.push(sheet)
        } else if (!table) return
        else if (tag === 'table:table-column') {
          // hidden by the user ("filter" would be hidden by a filter, whose choices are not kept: shown again)
          table.columns.push({ style: attrs['table:style-name'], cellStyle: attrs['table:default-cell-style-name'], repeat: Math.max(1, Number(attrs['table:number-columns-repeated'] ?? 1)), hidden: attrs['table:visibility'] === 'collapse', level: table.colGroups.length })
        }
        else if (tag === 'table:table-row') {
          table.col = 0
          table.cells = []
          table.rowStyle = attrs['table:style-name']
          table.rowRepeat = Math.max(1, Number(attrs['table:number-rows-repeated'] ?? 1))
          table.rowHidden = attrs['table:visibility'] === 'collapse'
        } else if (tag === 'table:table-row-group') table.rowGroups.push(attrs['table:display'] === 'false')
        else if (tag === 'table:table-column-group') table.colGroups.push(attrs['table:display'] === 'false')
      },
      close(tag) {
        if (tag === 'table:table-row' && table) endRow(table, styles, count)
        else if (tag === 'table:table-row-group' && table) {
          if (table.rowGroups.pop()) (table.sheet.collapsedRows ??= []).push(table.row)
        } else if (tag === 'table:table-column-group' && table) {
          if (table.colGroups.pop()) (table.sheet.collapsedCols ??= []).push(table.columns.reduce((n, c) => n + c.repeat, 0))
        }
        else if (tag === 'table:table' && table) {
          columnWidths(table, styles)
          table = null
        }
      },
      element(el) {
        if (el.name === 'table:table-cell' || el.name === 'table:covered-table-cell') {
          if (table) readCell(el, table, styles, lossy)
        } else if (el.name === 'table:named-range') {
          const ref = odfReference(el.attrs['table:cell-range-address'] ?? '')
          if (ref && el.attrs['table:name']) (model.definedNames ??= []).push({ name: el.attrs['table:name'], ref })
        } else if (el.name === 'table:shapes') lossy.add('pictures and charts')
        else if (el.name === 'table:content-validations') lossy.add('data validation')
        else if (el.name === 'calcext:conditional-formats') lossy.add('conditional formatting')
        else if (el.name === 'table:database-ranges') lossy.add('filters')
        else styles.add(el)
      },
    })
  } catch (e) {
    if (e instanceof FileFormatError) throw e
    throw new FileFormatError('This .ods file could not be read. It may be damaged.')
  }
  if (!model.sheets.length) model.sheets.push(emptySheet('Sheet1'))
  const settings = await zip.file('settings.xml')?.async('string')
  if (settings) {
    try {
      const freeze = readFreeze(settings)
      for (const sheet of model.sheets) {
        const f = freeze.get(sheet.name)
        if (f) sheet.freeze = f
      }
    } catch { /* the view settings are not worth failing the open for */ }
  }
  if (lossy.size) model.lossyFeatures = [...lossy]
  return model
}
