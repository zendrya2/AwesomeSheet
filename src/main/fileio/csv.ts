// CSV/TSV <-> WorkbookModel using Papa Parse (MIT, ADR-0012).
import Papa from 'papaparse'
import { LIMITS, emptySheet, setCell, type CellModel, type CellStyle, type SheetModel, type WorkbookModel } from '../../shared/workbook.ts'
import { getRegion, inferColumn, inferValue } from '../../shared/infer.ts'

// inferValue lives in shared/ so the renderer's Text to Columns uses exactly the same rules as CSV import
export { inferValue }

/** The grid's default column width (px). A date-time such as 2024-01-05 14:30 is wider and would show as ######## in it. */
const DEFAULT_COLUMN_PX = 88

/** UTF-8 (with or without BOM); falls back to Windows-1252, which is what older Excel exports use. */
export function decodeText(buf: Buffer): string {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  } catch {
    return new TextDecoder('windows-1252').decode(buf)
  }
}

/** How a file separates its fields and writes its decimals, so that saving it can do the same (ADR-0047). */
export interface CsvDialect {
  delimiter: string
  decimal: '.' | ','
}

// only what can be read one way: 12,5 and 1.234,56 (not 1,234); 12.5 and 1,234.56 (not 1.234)
const COMMA_DECIMAL = /^-?(?:[$€£¥] ?)?-?(?:\d{1,3}(?:\.\d{3})+,\d+|\d+,(?:\d{1,2}|\d{4,}))(?: ?[%$€£¥])?$/
const DOT_DECIMAL = /^-?(?:[$€£¥] ?)?-?(?:\d{1,3}(?:,\d{3})+\.\d+|\d+\.(?:\d{1,2}|\d{4,}))(?: ?[%$€£¥])?$/

/** The decimal mark of a file that is not comma-separated: from what it holds, else as the region writes it. */
function decimalOf(columns: string[][]): '.' | ',' {
  let comma = false
  for (const texts of columns) {
    for (const t of texts ?? []) {
      if (DOT_DECIMAL.test(t)) return '.'
      comma ||= COMMA_DECIMAL.test(t)
    }
  }
  return comma ? ',' : getRegion().decimal
}

export function readCsv(buf: Buffer, name: string, delimiterHint?: string): WorkbookModel {
  return readCsvFile(buf, name, delimiterHint).model
}

export function readCsvFile(buf: Buffer, name: string, delimiterHint?: string): { model: WorkbookModel; dialect: CsvDialect } {
  // Trailing newlines are dropped first: Papa's delimiter detection counts the empty last line as a
  // one-field row, which makes small tab/semicolon files undetectable.
  const text = decodeText(buf).replace(/(\r?\n)+$/, '')
  const parsed = Papa.parse<string[]>(text, {
    delimiter: delimiterHint ?? '', // '' = auto-detect among the candidates below
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: false,
  })
  const sheet: SheetModel = emptySheet(name.slice(0, 31) || 'Sheet1')
  // Values are typed column by column: whether 3/4/2024 is March 4 or April 3 can only be told from the whole column.
  // (Two plain arrays per column: an object per cell would cost a few hundred MB on a big file.)
  const rowsOf: number[][] = []
  const textsOf: string[][] = []
  parsed.data.forEach((fields, r) => {
    if (r >= LIMITS.maxRows) return
    fields.forEach((raw, c) => {
      if (c >= LIMITS.maxCols || raw === '') return
      if (!rowsOf[c]) { rowsOf[c] = []; textsOf[c] = [] }
      rowsOf[c].push(r)
      textsOf[c].push(raw)
    })
  })
  const delimiter = delimiterHint ?? parsed.meta.delimiter
  const decimal = delimiter === ',' ? '.' : decimalOf(textsOf)
  // A file that separates fields with ";" is usually from a system that writes one and a quarter as 1,25; so 1,234 is not a thousand there.
  const grouping = delimiter !== ';'
  const styleFor = new Map<string, CellStyle>() // one shared style object per number format, not one per cell
  textsOf.forEach((texts, c) => {
    const typed = inferColumn(texts, { grouping, decimal })
    const rows = rowsOf[c]
    let longest = 0 // longest text that now sits in a formatted cell (the grid shows it as it was written)
    for (let i = 0; i < texts.length; i++) {
      const fmt = typed[i].fmt
      if (!fmt) {
        setCell(sheet, rows[i], c, typed[i]) // { v } is already a cell
        continue
      }
      if (texts[i].length > longest) longest = texts[i].length
      let style = styleFor.get(fmt)
      if (!style) styleFor.set(fmt, (style = { fmt }))
      setCell(sheet, rows[i], c, { v: typed[i].v, s: style })
    }
    const width = Math.min(300, Math.ceil(longest * 7.8) + 6) // about 7.5 px per character of Arial 11 plus padding
    if (width > DEFAULT_COLUMN_PX) (sheet.colWidths ??= {})[c] = width
  })
  return { model: { name, sheets: [sheet] }, dialect: { delimiter, decimal } }
}

/** Excel writes at most 15 significant digits, so =0.1+0.2 is saved as 0.3 and not as 0.30000000000000004. */
function plainNumber(n: number): string {
  return Number.isFinite(n) ? String(Number(n.toPrecision(15))) : ''
}

// a number as the grid writes it (the English way), possibly with a currency sign, a percent sign or brackets
const SHOWN_NUMBER = /^\(?-?(?:[$€£¥] ?)?-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:E[+-]?\d+)?(?: ?[%$€£¥])?\)?$/i
const isDateFormat = (fmt: string | undefined): boolean => !!fmt && /[dmyhs]/i.test(fmt.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))

/** What a cell holds in a CSV file: the text the grid shows for formatted numbers (a date, a percentage, a price), as Excel does. */
function cellText(cell: CellModel | undefined, decimal: '.' | ','): string {
  const v = cell?.v
  if (v === undefined) return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  if (typeof v === 'number') {
    const shown = cell?.d?.trim()
    // "######" is what the grid shows for a value its format cannot display (a negative date): keep the number then
    const text = shown && !/^#+$/.test(shown) ? shown : plainNumber(v)
    if (decimal === '.' || isDateFormat(cell?.s?.fmt) || !SHOWN_NUMBER.test(text)) return text
    return text.replace(/[.,]/g, (mark) => (mark === '.' ? ',' : '.'))
  }
  return v
}

/** Writes one sheet. Formulas are exported as their computed values, formatted numbers as they appear in the sheet. */
export function writeCsv(sheet: SheetModel, delimiter: string = ',', decimal: '.' | ',' = '.'): Buffer {
  const rows: string[][] = []
  for (let r = 0; r < sheet.rowCount; r++) {
    const line: string[] = []
    for (let c = 0; c < sheet.colCount; c++) line.push(cellText(sheet.cells[r]?.[c], decimal))
    rows.push(line)
  }
  const text = Papa.unparse(rows, { delimiter, newline: '\r\n' })
  // BOM so Excel detects UTF-8 and shows accented characters correctly.
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])
}
