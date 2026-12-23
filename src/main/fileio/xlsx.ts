// xlsx <-> WorkbookModel using ExcelJS (MIT, ADR-0012). We only use load(buffer) and writeBuffer():
// the streaming readers and anything that extracts to disk are never called.
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import {
  LIMITS, countCells, dateToSerial, emptySheet, formatRange, parseAddress, parseRange, sanitizeSheetNames, setCell,
  type CellModel, type CellStyle, type CellValue, type SheetModel, type WorkbookModel,
} from '../../shared/workbook.ts'
import { addXlfnPrefixes, stripXlfnPrefixes } from '../../shared/xlfn.ts'
import { parseThemePalette, resolveColor } from './themeColors.ts'
import { readSheetFeatures, readWorkbookFeatures, writeSheetFeatures, writeWorkbookFeatures } from './features.ts'
import { PICTURE_LOSS, hasUncarriedMedia, newPictureReadState, readSheetPictures, writeSheetPictures } from './pictures.ts'
import { addHyperlinks, addMacros, readCodeNames, hideDataBarValues, readCollapsed, readComments, readHiddenBars, takeHyperlinks, writeOutline, type SheetLink } from './ooxml.ts'
import { addChartList, addNativeCharts, blankPicture, nativeChart, readChartList, readNativeCharts, type ListedChart, type NativeChart, type Placement } from './nativeCharts.ts'
import { mapSheets } from '../../shared/chartSpec.ts'

export class FileFormatError extends Error {}

/**
 * Looks inside the xlsx package for features we do not carry through (ADR-0012). Names are user-facing.
 * Only searches sheet XML up to 20 MB each; this is a warning aid, not a parser.
 */
export async function detectUnsupported(zip: JSZip): Promise<string[]> {
  const names = Object.keys(zip.files)
  const found = new Set<string>()
  if (names.some((n) => n.startsWith('xl/charts/'))) found.add('charts')
  if (names.some((n) => n.startsWith('xl/pivotTables/'))) found.add('pivot tables')
  // pictures on a sheet are carried (pictures.ts); media that no sheet picture uses is reported after reading
  if (names.some((n) => n.startsWith('xl/tables/'))) found.add('Excel tables')
  // ordinary comments become notes; a threaded conversation keeps its text but not its thread
  if (names.some((n) => n.startsWith('xl/threadedComments'))) found.add('comment threads (their text is kept as notes)')
  if (names.some((n) => n.includes('vbaProject'))) found.add('macros')
  if (names.some((n) => n.startsWith('xl/ctrlProps/'))) found.add('form controls')
  if (names.some((n) => n.startsWith('xl/activeX/'))) found.add('ActiveX controls')
  if (names.some((n) => n.startsWith('xl/embeddings/'))) found.add('embedded objects')
  if (names.some((n) => n.startsWith('customUI/'))) found.add('custom ribbon buttons')
  for (const n of names.filter((x) => /^xl\/drawings\/drawing\d+\.xml$/.test(x))) {
    if (/<xdr:(sp|grpSp|cxnSp)[ >]/.test((await zip.file(n)!.async('string')).slice(0, 4 * 1024 * 1024))) found.add('shapes and text boxes')
  }
  if (names.some((n) => n.startsWith('xl/externalLinks/'))) found.add('links to other workbooks')
  if (names.some((n) => n.startsWith('xl/slicers/'))) found.add('slicers')
  for (const n of names.filter((x) => /^xl\/worksheets\/sheet\d+\.xml$/.test(x))) {
    const entry = zip.file(n)
    if (!entry || ((entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > 20 * 1024 * 1024) continue
    const xml = await entry.async('string')
    // conditional formatting, data validation, frozen panes, filter ranges and named ranges are carried (features.ts)
    if (xml.includes('<filterColumn')) found.add('active filter criteria (the filter range is kept)')
    if (xml.includes('<sparklineGroup')) found.add('sparklines')
    if (xml.includes('<rowBreaks') || xml.includes('<colBreaks')) found.add('page breaks')
  }
  return [...found]
}

/** Rejects zip bombs before ExcelJS inflates anything: sum the declared uncompressed sizes. */
async function guardZip(buf: Buffer, maxUncompressed: number): Promise<JSZip> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(buf)
  } catch {
    throw new FileFormatError('This file is not a valid .xlsx workbook (it could be damaged, password-protected, or an old .xls file).')
  }
  let total = 0
  zip.forEach((_p, entry) => {
    total += (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
  })
  if (total > maxUncompressed) {
    throw new FileFormatError('This workbook expands to more data than AwesomeSheet can safely open.')
  }
  return zip
}

const argbToHex = (argb?: string): string | undefined =>
  argb && /^[0-9A-Fa-f]{8}$/.test(argb) ? `#${argb.slice(2).toUpperCase()}` : argb && /^[0-9A-Fa-f]{6}$/.test(argb) ? `#${argb.toUpperCase()}` : undefined
const hexToArgb = (hex: string): string => `FF${hex.replace('#', '').toUpperCase()}`

function readStyle(cell: ExcelJS.Cell, palette: string[] | undefined): CellStyle | undefined {
  const s: CellStyle = {}
  if (cell.font?.bold) s.bold = true
  if (cell.font?.italic) s.italic = true
  if (cell.font?.underline) s.underline = true
  if (cell.font?.strike) s.strike = true
  // Calibri 11 is Excel's default; recording it for every cell would only bloat the styles
  if (cell.font?.name && cell.font.name !== 'Calibri') s.font = cell.font.name
  if (cell.font?.size && cell.font.size !== 11) s.size = cell.font.size
  const v = cell.alignment?.vertical
  if (v === 'top' || v === 'middle' || v === 'bottom') s.valign = v
  const b = cell.border
  if (b) {
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const bs = b[side]
      const bc = resolveColor(bs?.color, palette)
      if (bs?.style) (s.border ??= {})[side] = { style: bs.style, ...(bc && bc !== '#000000' ? { color: bc } : {}) }
    }
  }
  const color = resolveColor(cell.font?.color, palette)
  if (color && color !== '#000000') s.color = color
  const fill = cell.fill
  if (fill && fill.type === 'pattern' && fill.pattern === 'solid') {
    const bg = resolveColor(fill.fgColor, palette)
    if (bg && bg !== '#FFFFFF') s.fill = bg
  }
  const h = cell.alignment?.horizontal
  if (h === 'left' || h === 'center' || h === 'right') s.align = h
  if (cell.alignment?.wrapText) s.wrap = true
  if (cell.numFmt && cell.numFmt !== 'General') s.fmt = cell.numFmt
  return Object.keys(s).length ? s : undefined
}

/** Reduces whatever ExcelJS hands back for a cell to a plain value. */
function plainValue(v: unknown): CellValue | undefined {
  if (v === null || v === undefined) return undefined
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (v instanceof Date) return dateToSerial(v)
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>
    if (Array.isArray(o.richText)) return (o.richText as { text?: string }[]).map((t) => t.text ?? '').join('')
    if (typeof o.error === 'string') return o.error
    if (o.text !== undefined) return plainValue(o.text)
    if (o.result !== undefined) return plainValue(o.result)
  }
  return undefined
}

/** Puts a hyperlink on each cell it covers (Excel may give one link a whole range). */
function applyLink(sheet: SheetModel, link: SheetLink, lossy: Set<string>): void {
  const range = parseRange(link.ref)
  if (!range) return
  const [r1, c1, r2, c2] = range
  if ((r2 - r1 + 1) * (c2 - c1 + 1) > 2000) { lossy.add('some hyperlinks'); return }
  for (let r = r1; r <= r2; r++) {
    for (let c = c1; c <= c2; c++) {
      const cell = sheet.cells[r]?.[c]
      if (cell) cell.link = { url: link.url, ...(link.tooltip ? { tooltip: link.tooltip } : {}) }
      else if (r === r1 && c === c1) setCell(sheet, r, c, { link: { url: link.url, ...(link.tooltip ? { tooltip: link.tooltip } : {}) } })
    }
  }
}

/** A macro project bigger than this is not carried (real ones are far smaller). */
const MAX_MACRO_BYTES = 20 * 1024 * 1024

export async function readXlsx(buf: Buffer, name: string, opts: { maxUncompressedBytes?: number; macros?: boolean } = {}): Promise<WorkbookModel> {
  const zip = await guardZip(buf, opts.maxUncompressedBytes ?? LIMITS.maxXlsxUncompressedBytes)
  const lossySet = new Set<string>(await detectUnsupported(zip).catch(() => []))
  // an .xlsm keeps its macros: they are carried as they are, and never run
  let macros: WorkbookModel['macros']
  let codeNames: Map<string, string> | undefined
  const project = opts.macros ? await zip.file('xl/vbaProject.bin')?.async('nodebuffer') : undefined
  if (project && project.length <= MAX_MACRO_BYTES) {
    const found = await readCodeNames(zip)
    macros = { project: project.toString('base64'), ...(found.workbook ? { codeName: found.workbook } : {}) }
    codeNames = found.sheets
    lossySet.delete('macros')
  }
  // hyperlinks are read here and removed before ExcelJS sees the file; comments are read here too (ooxml.ts says why)
  const comments = await readComments(zip, 20 * 1024 * 1024)
  const hiddenBars = await readHiddenBars(zip, 40 * 1024 * 1024)
  const collapsed = await readCollapsed(zip, 40 * 1024 * 1024)
  const links = await takeHyperlinks(zip, 40 * 1024 * 1024)
  const data = links.changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }) : buf
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(data as unknown as ExcelJS.Buffer)
  } catch {
    throw new FileFormatError('This workbook could not be read. It may be damaged or use features AwesomeSheet does not support.')
  }
  const palette = parseThemePalette((wb as unknown as { _themes?: Record<string, string> })._themes?.theme1)
  const model: WorkbookModel = { name, sheets: [], ...(macros ? { macros } : {}) }
  const pictureState = newPictureReadState()
  // rows a filter has hidden are shown again: the filter's choices are not kept (they are reported)
  const filtered = lossySet.has('active filter criteria (the filter range is kept)')
  wb.eachSheet((ws) => {
    const sheet: SheetModel = emptySheet(ws.name)
    if (ws.state === 'hidden' || ws.state === 'veryHidden') sheet.hidden = ws.state
    const inFilter = filtered && typeof ws.autoFilter === 'string' ? parseRange(ws.autoFilter) : null
    const code = codeNames?.get(ws.name)
    if (code) sheet.codeName = code
    // every row and cell, empty ones too: a cell can carry only a fill, a border, a comment or an "unlocked" flag
    ws.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      if (rowNumber > LIMITS.maxRows) return
      if (row.height) (sheet.rowHeights ??= {})[rowNumber - 1] = Math.round((row.height * 4) / 3)
      if (row.hidden && !(inFilter && rowNumber - 1 > inFilter[0] && rowNumber - 1 <= inFilter[2])) (sheet.hiddenRows ??= []).push(rowNumber - 1)
      if (row.outlineLevel) (sheet.rowLevels ??= {})[rowNumber - 1] = Math.min(7, row.outlineLevel)
      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber > LIMITS.maxCols) return
        // Merged cells other than the top-left one repeat the master's value; skip them.
        if (cell.isMerged && cell.master !== cell) return
        const out: CellModel = {}
        if (cell.type === ExcelJS.ValueType.Formula && cell.formula) {
          out.f = stripXlfnPrefixes(`=${cell.formula}`) // Excel stores newer functions as _xlfn.NAME; our engine wants NAME
          const r = plainValue(cell.result)
          if (r !== undefined) out.v = r
        } else if (cell.type === ExcelJS.ValueType.Formula && (cell.value as { sharedFormula?: string })?.sharedFormula) {
          const r = plainValue(cell.result)
          if (r !== undefined) out.v = r // shared-formula follower: keep the cached value
        } else {
          const v = plainValue(cell.value)
          if (v !== undefined) out.v = v
        }
        const style = readStyle(cell, palette)
        if (style) out.s = style
        if (cell.protection?.locked === false) out.unlocked = true
        if (out.v !== undefined || out.f || out.s || out.unlocked) setCell(sheet, rowNumber - 1, colNumber - 1, out)
      })
    })
    for (let c = 1; c <= Math.min(ws.columnCount, LIMITS.maxCols); c++) {
      const w = ws.getColumn(c).width
      if (w) (sheet.colWidths ??= {})[c - 1] = Math.round(w * 7 + 5)
    }
    // hidden and grouped columns can lie past the last cell
    ;(ws.columns ?? []).slice(0, LIMITS.maxCols).forEach((column, c) => {
      if (column.hidden) (sheet.hiddenCols ??= []).push(c)
      if (column.outlineLevel) (sheet.colLevels ??= {})[c] = Math.min(7, column.outlineLevel)
    })
    const marks = collapsed.get(ws.name)
    if (marks?.rows.length) sheet.collapsedRows = marks.rows
    if (marks?.cols.length) sheet.collapsedCols = marks.cols
    const merges = (ws.model as { merges?: string[] }).merges ?? []
    for (const m of merges) {
      const r = parseRange(m)
      if (r) (sheet.merges ??= []).push(r)
    }
    readSheetFeatures(ws, sheet, lossySet, palette, hiddenBars.get(ws.name))
    for (const link of links.bySheet.get(ws.name) ?? []) applyLink(sheet, link, lossySet)
    for (const comment of comments.get(ws.name) ?? []) {
      const at = parseAddress(comment.ref)
      if (!at) continue
      const cell = sheet.cells[at.row]?.[at.col]
      if (cell) cell.note = comment.text
      else setCell(sheet, at.row, at.col, { note: comment.text })
    }
    const protection = (ws as unknown as { sheetProtection?: SheetModel['protection'] }).sheetProtection
    if (protection?.sheet) sheet.protection = { ...protection }
    readSheetPictures(wb, ws, sheet, lossySet, pictureState)
    model.sheets.push(sheet)
  })
  if (hasUncarriedMedia(wb, pictureState)) lossySet.add(PICTURE_LOSS.other)
  await readCharts(zip, model, lossySet)
  readWorkbookFeatures(wb, model, lossySet)
  if (model.sheets.length === 0) model.sheets.push(emptySheet('Sheet1'))
  if (lossySet.size) model.lossyFeatures = [...lossySet]
  if (countCells(model) > LIMITS.maxCells) throw new FileFormatError('This workbook has more cells than AwesomeSheet can open (limit 5,000,000).')
  return model
}

/** Charts that follow their cells: Excel charts, and pictures that AwesomeSheet listed when it saved them (ADR-0035). */
async function readCharts(zip: JSZip, model: WorkbookModel, lossy: Set<string>): Promise<void> {
  const limit = 20 * 1024 * 1024
  const list = await readChartList(zip, limit)
  const sheetNamed = (name: string): SheetModel | undefined => model.sheets.find((s) => s.name === name)
  for (const c of list.pictures) {
    const p = sheetNamed(c.sheet)?.pictures?.find((x) => !x.chart && x.row === c.row && x.col === c.col && x.rowOffset === c.rowOffset && x.colOffset === c.colOffset)
    const spec = mapSheets(c.spec, (s) => (sheetNamed(s) ? s : undefined))
    if (p && spec) p.chart = spec
  }
  const native = await readNativeCharts(zip, model, limit, list.written)
  for (const c of native.charts) (sheetNamed(c.sheet)!.pictures ??= []).push(blankPicture(c.place, c.spec))
  if (!native.unread) lossy.delete('charts')
  for (const what of native.simplified) lossy.add(what)
}

export async function writeXlsx(model: WorkbookModel, opts: { macros?: boolean } = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'AwesomeSheet'
  const names = sanitizeSheetNames(model.sheets.map((s) => s.name))
  const imageIds = new Map<string, number>()
  /** What has to be added to the package after ExcelJS has written it, by sheet number (ExcelJS names them sheet1.xml...). */
  const after: { links: SheetLink[]; hiddenBars: number[] }[] = []
  const charts: { sheetNumber: number; place: Placement; chart: NativeChart }[] = []
  const listed: ListedChart[] = []
  const fileName = (name: string): string => names[model.sheets.findIndex((s) => s.name === name)] ?? name
  model.sheets.forEach((sheet, i) => {
    const ws = wb.addWorksheet(names[i], sheet.hidden ? { state: sheet.hidden } : undefined)
    const links: SheetLink[] = []
    for (const [rKey, row] of Object.entries(sheet.cells)) {
      for (const [cKey, cell] of Object.entries(row)) {
        const target = ws.getCell(Number(rKey) + 1, Number(cKey) + 1)
        if (cell.f) target.value = { formula: addXlfnPrefixes(cell.f).replace(/^=/, ''), result: cell.v as ExcelJS.CellFormulaValue['result'] }
        else if (cell.v !== undefined) target.value = cell.v
        if (cell.note) target.note = cell.note
        if (cell.unlocked) target.protection = { locked: false }
        if (cell.link) links.push({ ref: formatRange([Number(rKey), Number(cKey), Number(rKey), Number(cKey)]).split(':')[0], url: cell.link.url, tooltip: cell.link.tooltip })
        const s = cell.s
        if (s) {
          if (s.bold || s.italic || s.color || s.underline || s.strike || s.font || s.size) {
            target.font = {
              ...(s.bold ? { bold: true } : {}), ...(s.italic ? { italic: true } : {}), ...(s.underline ? { underline: true } : {}), ...(s.strike ? { strike: true } : {}),
              ...(s.color ? { color: { argb: hexToArgb(s.color) } } : {}), ...(s.font ? { name: s.font } : {}), ...(s.size ? { size: s.size } : {}),
            }
          }
          if (s.border) {
            const side = (b?: { style: string; color?: string }): ExcelJS.Border | undefined => (b ? ({ style: b.style as ExcelJS.BorderStyle, color: { argb: hexToArgb(b.color ?? '#000000') } }) : undefined)
            target.border = { top: side(s.border.top), right: side(s.border.right), bottom: side(s.border.bottom), left: side(s.border.left) }
          }
          if (s.fill) target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(s.fill) } }
          if (s.align || s.wrap || s.valign) target.alignment = { ...(s.align ? { horizontal: s.align } : {}), ...(s.valign ? { vertical: s.valign } : {}), ...(s.wrap ? { wrapText: true } : {}) }
          if (s.fmt) target.numFmt = s.fmt
        }
      }
    }
    for (const [c, px] of Object.entries(sheet.colWidths ?? {})) ws.getColumn(Number(c) + 1).width = Math.max(1, (px - 5) / 7)
    for (const [r, px] of Object.entries(sheet.rowHeights ?? {})) ws.getRow(Number(r) + 1).height = (px * 3) / 4
    // ExcelJS leaves out a row with no cells and no height, so a hidden or grouped one is given the usual height
    const rowAt = (r: number): ExcelJS.Row => {
      const row = ws.getRow(r + 1)
      if (!row.height && !row.cellCount) row.height = 15
      return row
    }
    for (const r of sheet.hiddenRows ?? []) rowAt(r).hidden = true
    for (const [r, level] of Object.entries(sheet.rowLevels ?? {})) rowAt(Number(r)).outlineLevel = level
    const columnAt = (c: number): ExcelJS.Column => {
      const column = ws.getColumn(c + 1)
      if (!column.width) column.width = 9.140625
      return column
    }
    for (const c of sheet.hiddenCols ?? []) columnAt(c).hidden = true
    for (const [c, level] of Object.entries(sheet.colLevels ?? {})) columnAt(Number(c)).outlineLevel = level
    for (const c of sheet.collapsedCols ?? []) columnAt(c)
    for (const r of sheet.collapsedRows ?? []) rowAt(r)
    const hiddenBars = writeSheetFeatures(ws, sheet)
    if (sheet.protection) (ws as unknown as { sheetProtection: unknown }).sheetProtection = { ...sheet.protection }
    after.push({ links, hiddenBars })
    // a chart Excel can draw becomes an Excel chart; the others stay pictures, with their description listed
    const pictures = (sheet.pictures ?? []).filter((p) => {
      if (!p.chart) return true
      const chart = nativeChart(model, p.chart, fileName)
      if (chart) {
        charts.push({ sheetNumber: i + 1, place: p, chart })
        return false
      }
      const spec = mapSheets(p.chart, (s) => (model.sheets.some((x) => x.name === s) ? fileName(s) : undefined))
      if (spec) listed.push({ sheet: names[i], row: Math.max(0, p.row), col: Math.max(0, p.col), rowOffset: Math.round(p.rowOffset), colOffset: Math.round(p.colOffset), spec })
      return true
    })
    writeSheetPictures(wb, ws, { ...sheet, pictures }, imageIds)
    for (const m of sheet.merges ?? []) {
      try {
        ws.mergeCells(formatRange(m))
      } catch {
        /* overlapping merge in the source: skip it rather than fail the whole save */
      }
    }
  })
  // a workbook needs a sheet that shows
  if (model.sheets.every((s) => s.hidden) && wb.worksheets[0]) wb.worksheets[0].state = 'visible'
  writeWorkbookFeatures(wb, model)
  const written = Buffer.from(await wb.xlsx.writeBuffer())
  const macros = opts.macros ? model.macros : undefined
  const grouped = model.sheets.map((s) => !!(s.rowLevels || s.colLevels || s.collapsedRows || s.collapsedCols))
  if (!macros && !charts.length && !listed.length && !grouped.some(Boolean) && !after.some((a) => a.links.length || a.hiddenBars.length)) return written
  const zip = await JSZip.loadAsync(written)
  for (const [i, a] of after.entries()) {
    await addHyperlinks(zip, `xl/worksheets/sheet${i + 1}.xml`, a.links)
    await hideDataBarValues(zip, `xl/worksheets/sheet${i + 1}.xml`, a.hiddenBars)
    const s = model.sheets[i]
    if (grouped[i]) await writeOutline(zip, `xl/worksheets/sheet${i + 1}.xml`, { rowDepth: Math.max(0, ...Object.values(s.rowLevels ?? {})), colDepth: Math.max(0, ...Object.values(s.colLevels ?? {})), collapsedRows: s.collapsedRows ?? [], collapsedCols: s.collapsedCols ?? [] })
  }
  if (macros) {
    const sheets = model.sheets.flatMap((s, i) => (s.codeName ? [{ path: `xl/worksheets/sheet${i + 1}.xml`, codeName: s.codeName }] : []))
    await addMacros(zip, Buffer.from(macros.project, 'base64'), macros.codeName, sheets)
  }
  await addChartList(zip, { pictures: listed, written: await addNativeCharts(zip, charts) })
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}
