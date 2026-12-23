// WorkbookModel <-> Univer snapshot (IWorkbookData). Pure functions with type-only Univer imports, so they
// can be unit-tested in plain Node (scripts/test-convert.mjs).
import type { IStyleData, IWorkbookData, IWorksheetData } from '@univerjs/core'
import type { CellModel, CellStyle, CellValue, SheetModel, WorkbookModel } from '../shared/workbook.ts'
import { GRID } from '../shared/grid.ts'
import { featuresFromUniver, featuresToUniver } from './featuresConvert.ts'

// Univer enum values (kept as literals so this file has no runtime dependency on Univer).
const CELL_STRING = 1
const CELL_NUMBER = 2
const CELL_BOOLEAN = 3
const ALIGN = { left: 1, center: 2, right: 3 } as const
const WRAP = 3
const VALIGN = { top: 1, middle: 2, bottom: 3 } as const
// Excel border style names <-> Univer BorderStyleTypes
const BORDER_STYLES: Record<string, number> = { thin: 1, hair: 2, dotted: 3, dashed: 4, dashDot: 5, dashDotDot: 6, double: 7, medium: 8, mediumDashed: 9, mediumDashDot: 10, mediumDashDotDot: 11, slantDashDot: 12, thick: 13 }
const BORDER_NAMES: Record<number, string> = Object.fromEntries(Object.entries(BORDER_STYLES).map(([k, v]) => [v, k]))
const BORDER_SIDES = { top: 't', right: 'r', bottom: 'b', left: 'l' } as const

type UCell = { v?: string | number | boolean | null; t?: number; f?: string | null; s?: string | IStyleData | null; p?: unknown; custom?: CellCustom | null }
/** What Univer's cells have no field for travels in their `custom` record, which moves with the cell. */
interface CellCustom { unlocked?: true; link?: { url: string; tooltip?: string }; tooltip?: string }
const HYPERLINK_RANGE = 0 // CustomRangeType.HYPERLINK
/** "#'Sheet 2'!A1:B2" or "#Sheet2!A1": a place in this workbook, as xlsx writes it. */
const PLACE = /^#(?:'((?:[^']|'')+)'|([^!'#=&]+))!(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)$/i

/** The rich text Univer uses for a cell whose whole content is one hyperlink. */
function linkDocument(text: string, url: string, id: string): unknown {
  const body = text.replace(/\r\n?|\n/g, ' ')
  return {
    id: 'd', documentStyle: {},
    body: {
      dataStream: `${body}\r\n`, textRuns: [], paragraphs: [{ startIndex: body.length }], sectionBreaks: [{ startIndex: body.length + 1 }],
      customRanges: body ? [{ startIndex: 0, endIndex: body.length - 1, rangeType: HYPERLINK_RANGE, rangeId: id, properties: { url } }] : [],
    },
  }
}

const NUMERIC_TEXT = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/

// ---------------------------------------------------------------------------------------------
// model -> Univer
// ---------------------------------------------------------------------------------------------
function toUniverStyle(s: CellStyle): IStyleData {
  const u: IStyleData = {}
  if (s.bold) u.bl = 1
  if (s.italic) u.it = 1
  if (s.color) u.cl = { rgb: s.color }
  if (s.fill) u.bg = { rgb: s.fill }
  if (s.align) u.ht = ALIGN[s.align]
  if (s.wrap) u.tb = WRAP
  if (s.font) u.ff = s.font
  if (s.size) u.fs = s.size
  if (s.underline) u.ul = { s: 1 } as IStyleData['ul']
  if (s.strike) u.st = { s: 1 } as IStyleData['st']
  if (s.valign) u.vt = VALIGN[s.valign]
  if (s.border) {
    const bd: Record<string, unknown> = {}
    for (const [side, key] of Object.entries(BORDER_SIDES)) {
      const b = s.border[side as keyof typeof BORDER_SIDES]
      if (b && BORDER_STYLES[b.style]) bd[key] = { s: BORDER_STYLES[b.style], cl: { rgb: b.color ?? '#000000' } }
    }
    if (Object.keys(bd).length) u.bd = bd as IStyleData['bd']
  }
  if (s.fmt) u.n = { pattern: s.fmt }
  return u
}

type Line = { w?: number; h?: number; hd?: 1; custom?: { level?: number; collapsed?: true } }

/** The grid's row (or column) settings: size, hidden, and outline level (ADR-0042). */
function lines(sizes: Record<number, number> | undefined, key: 'w' | 'h', hidden: number[] | undefined, levels: Record<number, number> | undefined, collapsed: number[] | undefined): Record<number, Line> {
  const out: Record<number, Line> = {}
  const at = (i: number): Line => (out[i] ??= {})
  for (const [i, size] of Object.entries(sizes ?? {})) at(Number(i))[key] = size
  for (const i of hidden ?? []) at(i).hd = 1
  for (const [i, level] of Object.entries(levels ?? {})) at(Number(i)).custom = { level }
  for (const i of collapsed ?? []) at(i).custom = { ...at(i).custom, collapsed: true }
  return out
}

/** The last row or column with a hidden or grouped setting (the grid must reach it). */
const lastOf = (data: Record<number, Line>): number => Object.entries(data).reduce((max, [i, line]) => (line.hd || line.custom ? Math.max(max, Number(i)) : max), -1)

export function modelToUniver(model: WorkbookModel, idSuffix: string): Partial<IWorkbookData> {
  const styles: Record<string, IStyleData> = {}
  const styleIds = new Map<string, string>()
  const styleId = (s: CellStyle): string => {
    const key = JSON.stringify(s)
    let id = styleIds.get(key)
    if (!id) {
      id = `st${styleIds.size + 1}`
      styleIds.set(key, id)
      styles[id] = toUniverStyle(s)
    }
    return id
  }

  const sheets: Record<string, Partial<IWorksheetData>> = {}
  const sheetOrder: string[] = []
  const sheetIds = model.sheets.map((_, i) => `sheet-${idSuffix}-${i + 1}`)
  const feats = featuresToUniver(model, `wb-${idSuffix}`, sheetIds)
  const sheetIdByName = new Map(model.sheets.map((s, i) => [s.name.toLowerCase(), sheetIds[i]]))
  /** An in-workbook link in Univer's form ("#gid=<sheet id>&range=A1"); any other address is left alone. */
  const toUniverUrl = (url: string): string => {
    const m = PLACE.exec(url)
    const target = m && sheetIdByName.get((m[1]?.replace(/''/g, "'") ?? m[2]).toLowerCase())
    return target ? `#gid=${target}&range=${m![3].replace(/\$/g, '')}` : url
  }
  let linkNo = 0
  model.sheets.forEach((sheet, i) => {
    const id = `sheet-${idSuffix}-${i + 1}`
    sheetOrder.push(id)
    const cellData: Record<number, Record<number, UCell>> = {}
    for (const [r, row] of Object.entries(sheet.cells)) {
      const out: Record<number, UCell> = {}
      for (const [c, cell] of Object.entries(row)) {
        const u: UCell = {}
        if (cell.v !== undefined) {
          u.v = cell.v
          u.t = typeof cell.v === 'number' ? CELL_NUMBER : typeof cell.v === 'boolean' ? CELL_BOOLEAN : CELL_STRING
        }
        if (cell.f) u.f = cell.f
        if (cell.s) u.s = styleId(cell.s)
        const custom: CellCustom = {}
        if (cell.unlocked) custom.unlocked = true
        if (cell.link) {
          // a text cell gets Univer's clickable link; a number or formula keeps its value and only carries the link along
          if (typeof cell.v === 'string' && !cell.f) {
            u.p = linkDocument(cell.v, toUniverUrl(cell.link.url), `link-${idSuffix}-${++linkNo}`)
            if (cell.link.tooltip) custom.tooltip = cell.link.tooltip
          } else custom.link = cell.link
        }
        if (Object.keys(custom).length) u.custom = custom
        out[Number(c)] = u
      }
      cellData[Number(r)] = out
    }
    const columnData = lines(sheet.colWidths, 'w', sheet.hiddenCols, sheet.colLevels, sheet.collapsedCols)
    const rowData = lines(sheet.rowHeights, 'h', sheet.hiddenRows, sheet.rowLevels, sheet.collapsedRows)
    const freeze = feats.freeze(i)
    sheets[id] = {
      id,
      name: sheet.name,
      ...(freeze ? { freeze: freeze as unknown as IWorksheetData['freeze'] } : {}),
      rowCount: Math.max(GRID.minRows, sheet.rowCount + 100, lastOf(rowData) + 2),
      columnCount: Math.max(GRID.minCols, sheet.colCount + 5, lastOf(columnData) + 2),
      ...(sheet.hidden ? { hidden: 1 as const } : {}),
      cellData: cellData as IWorksheetData['cellData'],
      columnData: columnData as IWorksheetData['columnData'],
      rowData: rowData as IWorksheetData['rowData'],
      mergeData: (sheet.merges ?? []).map(([r1, c1, r2, c2]) => ({ startRow: r1, startColumn: c1, endRow: r2, endColumn: c2 })),
      ...(sheet.protection || sheet.codeName || sheet.hidden === 'veryHidden'
        ? { custom: { ...(sheet.protection ? { protection: sheet.protection } : {}), ...(sheet.codeName ? { codeName: sheet.codeName } : {}), ...(sheet.hidden === 'veryHidden' ? { veryHidden: true } : {}) } }
        : {}),
    }
  })
  // locale 'enUS' (= LocaleType.EN_US): Univer's default is zhCN, which changes number-format names (dddd, AM/PM)
  return { id: `wb-${idSuffix}`, name: model.name, locale: 'enUS', sheetOrder, sheets, styles, ...(model.macros ? { custom: { macros: model.macros } } : {}), ...(feats.resources.length ? { resources: feats.resources } : {}) } as unknown as Partial<IWorkbookData>
}

// ---------------------------------------------------------------------------------------------
// Univer -> model
// ---------------------------------------------------------------------------------------------
/** Accepts "#rgb", "#rrggbb" and "rgb(r, g, b)"; returns "#RRGGBB" or undefined. */
export function normalizeColor(c: unknown): string | undefined {
  if (typeof c !== 'string') return undefined
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((x) => x + x).join('') : hex[1]
    return `#${h.toUpperCase()}`
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(c.trim())
  if (rgb) return `#${[rgb[1], rgb[2], rgb[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
  return undefined
}

export function fromUniverStyle(u: IStyleData | null | undefined): CellStyle | undefined {
  if (!u) return undefined
  const s: CellStyle = {}
  if (u.bl === 1) s.bold = true
  if (u.it === 1) s.italic = true
  const color = normalizeColor(u.cl?.rgb)
  if (color && color !== '#000000') s.color = color
  const fill = normalizeColor(u.bg?.rgb)
  if (fill && fill !== '#FFFFFF') s.fill = fill
  if (u.ht === 1) s.align = 'left'
  else if (u.ht === 2) s.align = 'center'
  else if (u.ht === 3) s.align = 'right'
  if (u.tb === WRAP) s.wrap = true
  if (u.ff && u.ff !== 'Arial' && u.ff !== 'Calibri') s.font = u.ff // Arial is Univer's default, Calibri Excel's: neither needs recording
  if (u.fs && u.fs !== 11) s.size = u.fs
  if ((u.ul as { s?: number } | undefined)?.s === 1) s.underline = true
  if ((u.st as { s?: number } | undefined)?.s === 1) s.strike = true
  if (u.vt === 1) s.valign = 'top'
  else if (u.vt === 2) s.valign = 'middle'
  else if (u.vt === 3) s.valign = 'bottom'
  if (u.bd) {
    for (const [side, key] of Object.entries(BORDER_SIDES)) {
      const b = (u.bd as Record<string, { s?: number; cl?: { rgb?: string } } | null | undefined>)[key]
      const name = b?.s ? BORDER_NAMES[b.s] : undefined
      if (name) {
        const color = normalizeColor(b?.cl?.rgb)
        ;(s.border ??= {})[side as keyof typeof BORDER_SIDES] = { style: name, ...(color && color !== '#000000' ? { color } : {}) }
      }
    }
  }
  const pattern = u.n?.pattern
  if (pattern && pattern !== 'General') s.fmt = pattern
  return Object.keys(s).length ? s : undefined
}

function richTextToPlain(p: unknown): string | undefined {
  const ds = (p as { body?: { dataStream?: string } } | undefined)?.body?.dataStream
  return typeof ds === 'string' ? ds.replace(/\r\n?$/, '').replace(/\r/g, '\n') : undefined
}

function toValue(c: UCell): CellValue | undefined {
  let v = c.v
  if (v === null || v === undefined) {
    const plain = richTextToPlain(c.p)
    return plain === undefined || plain === '' ? undefined : plain
  }
  if (c.t === CELL_BOOLEAN) return v === true || v === 1 || String(v).toUpperCase() === 'TRUE'
  if (c.t === CELL_NUMBER && typeof v === 'string' && NUMERIC_TEXT.test(v)) return Number(v)
  if (v === '') return undefined
  return v as CellValue
}

export function univerToModel(snapshot: Partial<IWorkbookData>, fallbackName: string): WorkbookModel {
  const styles = (snapshot.styles ?? {}) as Record<string, IStyleData | null | undefined>
  const order = snapshot.sheetOrder?.length ? snapshot.sheetOrder : Object.keys(snapshot.sheets ?? {})
  const sheets: SheetModel[] = []
  const dropped = new Set<string>()
  /** Univer's "#gid=<id>&range=A1" back to "#'Name'!A1"; undefined when it points somewhere xlsx cannot say. */
  const toPlace = (url: string): string | undefined => {
    if (!url.startsWith('#')) return url
    const m = /^#gid=([^&]+)(?:&range=([A-Z0-9:$]+))?$/i.exec(url)
    if (!m) return PLACE.test(url) ? url : undefined
    const name = snapshot.sheets?.[m[1]]?.name
    return name ? `#'${name.replace(/'/g, "''")}'!${m[2] || 'A1'}` : undefined
  }
  for (const id of order) {
    const ws = snapshot.sheets?.[id]
    if (!ws) continue
    const sheet: SheetModel = { name: ws.name ?? `Sheet${sheets.length + 1}`, rowCount: 0, colCount: 0, cells: {} }
    const cellData = (ws.cellData ?? {}) as Record<string, Record<string, UCell | null>>
    for (const [r, row] of Object.entries(cellData)) {
      for (const [c, cell] of Object.entries(row ?? {})) {
        if (!cell) continue
        const out: CellModel = {}
        const ranges = ((cell.p as { body?: { customRanges?: { rangeType?: number; properties?: { url?: string } }[] } } | undefined)?.body?.customRanges ?? [])
          .filter((r) => r.rangeType === HYPERLINK_RANGE && r.properties?.url)
        if (ranges.length > 1) dropped.add('more than one hyperlink in a cell (the first is kept)')
        // a linked cell shows its rich text; the plain value underneath may be an older one
        const v = ranges.length && !cell.f ? richTextToPlain(cell.p) : toValue(cell)
        if (v !== undefined) out.v = v
        if (ranges.length) {
          const url = toPlace(String(ranges[0].properties!.url))
          if (url) out.link = { url, ...(cell.custom?.tooltip ? { tooltip: cell.custom.tooltip } : {}) }
          else dropped.add('links to named ranges')
        } else if (cell.custom?.link) out.link = cell.custom.link
        if (cell.custom?.unlocked) out.unlocked = true
        if (cell.f) out.f = cell.f.startsWith('=') ? cell.f : `=${cell.f}`
        const style = fromUniverStyle(typeof cell.s === 'string' ? styles[cell.s] : cell.s)
        if (style) out.s = style
        if (out.v === undefined && !out.f && !out.s && !out.link && !out.unlocked) continue
        const ri = Number(r)
        const ci = Number(c)
        ;(sheet.cells[ri] ??= {})[ci] = out
        sheet.rowCount = Math.max(sheet.rowCount, ri + 1)
        sheet.colCount = Math.max(sheet.colCount, ci + 1)
      }
    }
    for (const [c, col] of Object.entries((ws.columnData ?? {}) as Record<string, Line | null>)) {
      const i = Number(c)
      if (col?.w) (sheet.colWidths ??= {})[i] = Math.round(col.w)
      if (col?.hd) (sheet.hiddenCols ??= []).push(i)
      if (col?.custom?.level) (sheet.colLevels ??= {})[i] = col.custom.level
      if (col?.custom?.collapsed) (sheet.collapsedCols ??= []).push(i)
    }
    for (const [r, row] of Object.entries((ws.rowData ?? {}) as Record<string, Line | null>)) {
      const i = Number(r)
      if (row?.h) (sheet.rowHeights ??= {})[i] = Math.round(row.h)
      if (row?.hd) (sheet.hiddenRows ??= []).push(i)
      if (row?.custom?.level) (sheet.rowLevels ??= {})[i] = row.custom.level
      if (row?.custom?.collapsed) (sheet.collapsedRows ??= []).push(i)
    }
    for (const m of ws.mergeData ?? []) {
      ;(sheet.merges ??= []).push([m.startRow, m.startColumn, m.endRow, m.endColumn])
    }
    const custom = ws.custom as { protection?: SheetModel['protection']; codeName?: string; veryHidden?: boolean } | undefined
    if (custom?.protection) sheet.protection = custom.protection
    if (ws.hidden) sheet.hidden = custom?.veryHidden ? 'veryHidden' : 'hidden'
    // a copied sheet brings its macro name along; only the first may keep it
    if (custom?.codeName && !sheets.some((s) => s.codeName === custom.codeName)) sheet.codeName = custom.codeName
    sheets.push(sheet)
  }
  if (sheets.length === 0) sheets.push({ name: 'Sheet1', rowCount: 0, colCount: 0, cells: {} })
  const out: WorkbookModel = { name: snapshot.name || fallbackName, sheets }
  const macros = (snapshot.custom as { macros?: WorkbookModel['macros'] } | undefined)?.macros
  if (macros) out.macros = macros
  featuresFromUniver(snapshot as Parameters<typeof featuresFromUniver>[0], order.filter((id) => snapshot.sheets?.[id]), out, dropped)
  // features the xlsx writer cannot express: reported so saving can tell the user
  if (dropped.size) out.lossyFeatures = [...dropped]
  return out
}
