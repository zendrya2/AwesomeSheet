// Sheet features <-> Univer snapshot (conditional formatting, data validation, auto-filter, named ranges, frozen panes).
// Pure functions, no runtime Univer imports, so they are unit-tested in plain Node (scripts/test-convert.mjs).
// The Univer resource names and shapes were read from real snapshots (see wiki ADR-0019).
import { formatRange, parseRange, type CfPoint, type CondFormat, type PictureModel, type SheetModel, type ValidationRule, type WorkbookModel } from '../shared/workbook.ts'
import { isChartSpec, mapSheets, type ChartSpec } from '../shared/chartSpec.ts'

export const RES = {
  cf: 'SHEET_CONDITIONAL_FORMATTING_PLUGIN',
  dv: 'SHEET_DATA_VALIDATION_PLUGIN',
  filter: 'SHEET_FILTER_PLUGIN',
  names: 'SHEET_DEFINED_NAME_PLUGIN',
  drawing: 'SHEET_DRAWING_PLUGIN',
  note: 'SHEET_NOTE_PLUGIN',
} as const

/** Icon sets Univer lists from the lowest icon up; the others it lists from the highest down (Excel counts from the lowest). */
const ASCENDING_ICONS = new Set(['4Rating', '5Rating'])
/** Univer's icon number for the icon at position `k` of a rule whose entries run from the highest threshold down. */
const iconId = (set: string, k: number, n: number, reverse: boolean): number => (ASCENDING_ICONS.has(set) !== reverse ? n - 1 - k : k)
const uPoint = (p: CfPoint): Json => (p.value === undefined ? { type: p.type } : { type: p.type, value: p.value })
const fromPoint = (v: unknown): CfPoint => {
  const p = (v ?? {}) as { type?: string; value?: unknown }
  const type = (['min', 'max', 'num', 'percent', 'percentile', 'formula'].includes(String(p.type)) ? String(p.type) : 'num') as CfPoint['type']
  return type === 'min' || type === 'max' || p.value === undefined || p.value === '' ? { type } : { type, value: typeof p.value === 'number' ? p.value : Number.isNaN(Number(p.value)) ? String(p.value) : Number(p.value) }
}

type Json = Record<string, unknown>
interface Ids { unitId: string; sheetId: string }

const toRgb = (hex: string): string => { const h = hex.replace('#', ''); return `rgb(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)})` }
function fromRgb(c: unknown): string | undefined {
  if (typeof c !== 'string') return undefined
  const m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c.trim())
  if (m) return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('').toUpperCase()}`
  const h = /^#([0-9a-f]{6})$/i.exec(c.trim())
  return h ? `#${h[1].toUpperCase()}` : undefined
}
const toUniverRange = (a1: string, ids: Ids): Json | null => {
  const r = parseRange(a1)
  if (!r) return null
  return { startRow: r[0], startColumn: r[1], endRow: r[2], endColumn: r[3], rangeType: 0, startAbsoluteRefType: 0, endAbsoluteRefType: 0, unitId: ids.unitId, sheetId: ids.sheetId }
}
const fromUniverRange = (r: Json): string => formatRange([Number(r.startRow), Number(r.startColumn), Number(r.endRow), Number(r.endColumn)]).replace(/^([A-Z]+\d+):\1$/, '$1') // D2:D2 -> D2
const isoFromSerial = (serial: number): string => new Date(Math.round((serial - 25569) * 86_400_000)).toISOString().slice(0, 10)
const serialFromIso = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25569)

// ---------------------------------------------------------------------------------------------------------------
// conditional formatting
// ---------------------------------------------------------------------------------------------------------------
let cfCounter = 0
export function cfToUniver(cf: CondFormat, ids: Ids): Json | null {
  const style: Json = {}
  if (cf.style.fill) style.bg = { rgb: toRgb(cf.style.fill) }
  if (cf.style.color) style.cl = { rgb: toRgb(cf.style.color) }
  if (cf.style.bold) style.bl = 1
  if (cf.style.italic) style.it = 1
  let rule: Json
  if (cf.kind === 'colorScale') {
    if (!cf.stops?.length) return null
    rule = { type: 'colorScale', config: cf.stops.map((s, index) => ({ index, color: toRgb(s.color), value: uPoint(s) })) }
  } else if (cf.kind === 'dataBar') {
    if (!cf.bar) return null
    rule = { type: 'dataBar', isShowValue: cf.bar.showValue, config: { min: uPoint(cf.bar.min), max: uPoint(cf.bar.max), positiveColor: toRgb(cf.bar.color), nativeColor: 'rgb(255,0,0)', isGradient: cf.bar.gradient } }
  } else if (cf.kind === 'iconSet') {
    const icons = cf.icons
    if (!icons) return null
    const n = icons.points.length
    rule = { type: 'iconSet', isShowValue: icons.showValue, config: [...icons.points].reverse().map((p, k) => ({ operator: p.gte ? 'greaterThanOrEqual' : 'greaterThan', value: uPoint(p), iconType: icons.set, iconId: String(iconId(icons.set, k, n, icons.reverse)) })) }
  } else if (cf.kind === 'cell') {
    const a = Number(cf.value), b = Number(cf.value2)
    if (cf.value === undefined || Number.isNaN(a)) return null // comparisons with text or cell references are not supported
    if ((cf.operator === 'between' || cf.operator === 'notBetween') && (cf.value2 === undefined || Number.isNaN(b))) return null
    rule = { type: 'highlightCell', subType: 'number', operator: cf.operator, value: cf.operator === 'between' || cf.operator === 'notBetween' ? [a, b] : a, style }
  } else if (cf.kind === 'text') {
    rule = { type: 'highlightCell', subType: 'text', operator: cf.operator ?? 'containsText', value: String(cf.value ?? ''), style }
  } else if (cf.kind === 'formula') {
    rule = { type: 'highlightCell', subType: 'formula', operator: 'containsText', value: `=${cf.value ?? ''}`, style }
  } else {
    rule = { type: 'highlightCell', subType: 'rank', operator: 'containsText', value: cf.rank ?? 10, isBottom: cf.bottom ?? false, isPercent: cf.percent ?? false, style }
  }
  const ranges = cf.ranges.map((a) => toUniverRange(a, ids)).filter((r): r is Json => !!r)
  if (!ranges.length) return null
  return { rule, ranges, cfId: `cf${(cfCounter++).toString(36)}`, stopIfTrue: false }
}

/** Returns the model rule, or a string naming what could not be converted (so the save can say so). */
export function cfFromUniver(entry: Json): CondFormat | string {
  const rule = entry.rule as Json
  const ranges = ((entry.ranges as Json[]) ?? []).map(fromUniverRange)
  if (rule?.type === 'colorScale') {
    const config = [...((rule.config as { index: number; color: string; value: unknown }[]) ?? [])].sort((a, b) => a.index - b.index)
    return config.length >= 2 ? { ranges, kind: 'colorScale', style: {}, stops: config.map((c) => ({ ...fromPoint(c.value), color: fromRgb(c.color) ?? '#FFFFFF' })) } : 'some color scales'
  }
  if (rule?.type === 'dataBar') {
    const c = (rule.config ?? {}) as { min?: unknown; max?: unknown; positiveColor?: string; isGradient?: boolean }
    return { ranges, kind: 'dataBar', style: {}, bar: { min: fromPoint(c.min), max: fromPoint(c.max), color: fromRgb(c.positiveColor) ?? '#638EC6', gradient: c.isGradient === true, showValue: rule.isShowValue !== false } }
  }
  if (rule?.type === 'iconSet') {
    const config = (rule.config as { operator: string; value: unknown; iconType: string; iconId: string }[]) ?? []
    const set = config[0]?.iconType
    const n = config.length
    if (!set || set.startsWith('_') || n < 3 || config.some((c) => c.iconType !== set)) return 'custom icon sets'
    const reverse = config.every((c, k) => Number(c.iconId) === iconId(set, k, n, true))
    if (!reverse && !config.every((c, k) => Number(c.iconId) === iconId(set, k, n, false))) return 'custom icon sets'
    const points = [...config].reverse().map((c) => ({ ...fromPoint(c.value), gte: c.operator !== 'greaterThan' }))
    return { ranges, kind: 'iconSet', style: {}, icons: { set, points, reverse, showValue: rule.isShowValue !== false } }
  }
  if (!rule || rule.type !== 'highlightCell') return 'some conditional formatting rules'
  const st = (rule.style ?? {}) as { bg?: { rgb?: string }; cl?: { rgb?: string }; bl?: number; it?: number }
  const style: CondFormat['style'] = {}
  const fill = fromRgb(st.bg?.rgb); if (fill) style.fill = fill
  const color = fromRgb(st.cl?.rgb); if (color) style.color = color
  if (st.bl === 1) style.bold = true
  if (st.it === 1) style.italic = true
  switch (rule.subType) {
    case 'number': {
      const v = rule.value
      return Array.isArray(v) ? { ranges, kind: 'cell', operator: String(rule.operator), value: Number(v[0]), value2: Number(v[1]), style } : { ranges, kind: 'cell', operator: String(rule.operator), value: Number(v), style }
    }
    case 'text': return { ranges, kind: 'text', operator: String(rule.operator), value: String(rule.value ?? ''), style }
    case 'formula': return { ranges, kind: 'formula', value: String(rule.value ?? '').replace(/^=/, ''), style }
    case 'rank': return { ranges, kind: 'rank', rank: Number(rule.value), bottom: rule.isBottom === true, percent: rule.isPercent === true, style }
    default: return 'some conditional formatting rules (duplicates, dates, averages)'
  }
}

// ---------------------------------------------------------------------------------------------------------------
// data validation
// ---------------------------------------------------------------------------------------------------------------
let dvCounter = 0
export function dvToUniver(v: ValidationRule, ids: Ids): Json | null {
  const ranges = v.ranges.map((a) => toUniverRange(a, ids)).filter((r): r is Json => !!r)
  if (!ranges.length) return null
  const out: Json = { uid: `dv${(dvCounter++).toString(36)}`, ranges, type: v.type, allowBlank: v.allowBlank ?? false, showErrorMessage: true }
  if (v.error) out.error = v.error
  if (v.errorTitle) out.errorTitle = v.errorTitle
  if (v.prompt) { out.prompt = v.prompt; out.showInputMessage = true }
  if (v.promptTitle) out.promptTitle = v.promptTitle
  if (v.type === 'list') {
    const f = v.formula1 ?? ''
    out.showDropDown = true
    out.formula1 = /^".*"$/.test(f) ? JSON.stringify(f.slice(1, -1).split(',').map((x) => x.trim())) : `=${f}`
  } else if (v.type === 'custom') {
    out.formula1 = `=${v.formula1 ?? ''}`
  } else {
    out.operator = v.operator ?? 'between'
    const conv = (f?: string): string => (f === undefined ? '' : v.type === 'date' && !Number.isNaN(Number(f)) ? isoFromSerial(Number(f)) : f)
    out.formula1 = conv(v.formula1)
    out.formula2 = conv(v.formula2)
  }
  return out
}

export function dvFromUniver(d: Json): ValidationRule | string {
  const type = String(d.type)
  if (!['list', 'whole', 'decimal', 'date', 'textLength', 'custom'].includes(type)) return type === 'checkbox' ? 'checkboxes' : 'some data validation rules'
  const ranges = ((d.ranges as Json[]) ?? []).map(fromUniverRange)
  const base: ValidationRule = { ranges, type: type as ValidationRule['type'], allowBlank: d.allowBlank === true ? true : undefined, error: d.error as string | undefined, errorTitle: d.errorTitle as string | undefined, prompt: d.prompt as string | undefined, promptTitle: d.promptTitle as string | undefined }
  const f1 = String(d.formula1 ?? '')
  if (type === 'list') {
    if (f1.startsWith('[')) {
      try { return { ...base, formula1: `"${(JSON.parse(f1) as string[]).join(',')}"` } } catch { return 'some data validation lists' }
    }
    return { ...base, formula1: f1.replace(/^=/, '').replace(/^\[[^\]]*\]/, '') } // "=[unitId]Sheet1!C1:C3" -> "Sheet1!C1:C3"
  }
  if (type === 'custom') return { ...base, formula1: f1.replace(/^=/, '') }
  const back = (f: string): string | undefined => (f === '' ? undefined : type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(f) ? String(serialFromIso(f)) : f)
  return { ...base, operator: String(d.operator ?? 'between'), formula1: back(f1), formula2: back(String(d.formula2 ?? '')) }
}

// ---------------------------------------------------------------------------------------------------------------
// pictures (and charts, which are pictures: ADR-0024)
// ---------------------------------------------------------------------------------------------------------------
const PICTURE_SOURCE = /^data:image\/(png|jpeg|jpg|gif);base64,/i
const DRAWING_IMAGE = 0 // DrawingTypeEnum.DRAWING_IMAGE

/**
 * What Univer needs to load a picture: the anchor cell and the size. Univer works out the rest (where the picture ends,
 * its position in pixels) itself, which also keeps it right when the sheet's column widths differ.
 */
export function pictureToUniver(p: PictureModel, drawingId: string, ids: Ids, chart?: ChartSpec | null): Json {
  return {
    ...(chart ? { chart } : {}), // the cells a chart shows, by sheet id (ADR-0035)
    drawingId, drawingType: DRAWING_IMAGE, imageSourceType: 'BASE64', source: `data:image/${p.type};base64,${p.data}`, unitId: ids.unitId, subUnitId: ids.sheetId,
    axisAlignSheetTransform: { from: { row: p.row, rowOffset: p.rowOffset, column: p.col, columnOffset: p.colOffset } },
    transform: { left: 0, top: 0, width: p.width, height: p.height, flipY: false, flipX: false, angle: 0, skewX: 0, skewY: 0 },
  }
}

/** The picture, or a string naming what could not be carried (so the save can say so). */
export function pictureFromUniver(d: Json): PictureModel | string {
  if (d.drawingType !== DRAWING_IMAGE) return 'shapes and other drawing objects'
  const source = typeof d.source === 'string' ? d.source : ''
  const head = PICTURE_SOURCE.exec(source)
  if (d.imageSourceType !== 'BASE64' || !head) return 'pictures that are not PNG, JPEG or GIF files'
  const place = (d.axisAlignSheetTransform ?? d.sheetTransform) as { from?: Json } | undefined
  const from = place?.from
  const t = (d.transform ?? {}) as Json
  const width = Number(t.width ?? d.width)
  const height = Number(t.height ?? d.height)
  if (!from || !(width >= 1) || !(height >= 1)) return 'pictures whose position is not known'
  if (Math.abs(Number(t.angle) || 0) > 0.5) return 'rotated pictures'
  const kind = head[1].toLowerCase()
  return {
    ...(isChartSpec(d.chart) ? { chart: d.chart } : {}), // (still by sheet id; the caller turns ids into names)
    data: source.slice(head[0].length), type: kind === 'gif' ? 'gif' : kind === 'png' ? 'png' : 'jpeg',
    row: Math.max(0, Number(from.row) || 0), col: Math.max(0, Number(from.column) || 0),
    rowOffset: Math.round(Number(from.rowOffset) || 0), colOffset: Math.round(Number(from.columnOffset) || 0),
    width: Math.round(width), height: Math.round(height),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// workbook level
// ---------------------------------------------------------------------------------------------------------------
export interface FeatureResources {
  resources: { name: string; data: string }[]
  freeze: (sheetIndex: number) => Json | undefined
}

export function featuresToUniver(model: WorkbookModel, unitId: string, sheetIds: string[]): FeatureResources {
  const cf: Record<string, Json[]> = {}
  const dv: Record<string, Json[]> = {}
  const filter: Record<string, Json> = {}
  const drawings: Record<string, { data: Record<string, Json>; order: string[] }> = {}
  model.sheets.forEach((sheet, i) => {
    const ids = { unitId, sheetId: sheetIds[i] }
    ;(sheet.pictures ?? []).forEach((p, k) => {
      const drawingId = `pic-${ids.sheetId}-${k + 1}`
      const entry = (drawings[ids.sheetId] ??= { data: {}, order: [] })
      const chart = p.chart && mapSheets(p.chart, (name) => sheetIds[model.sheets.findIndex((s) => s.name === name)])
      entry.data[drawingId] = pictureToUniver(p, drawingId, ids, chart)
      entry.order.push(drawingId)
    })
    const cfs = (sheet.conditionalFormats ?? []).map((c) => cfToUniver(c, ids)).filter((x): x is Json => !!x)
    if (cfs.length) cf[ids.sheetId] = cfs
    const dvs = (sheet.validations ?? []).map((v) => dvToUniver(v, ids)).filter((x): x is Json => !!x)
    if (dvs.length) dv[ids.sheetId] = dvs
    const fr = sheet.autoFilter ? parseRange(sheet.autoFilter) : null
    if (fr) filter[ids.sheetId] = { ref: { startRow: fr[0], startColumn: fr[1], endRow: fr[2], endColumn: fr[3], rangeType: 0 }, filterColumns: [], cachedFilteredOut: [] }
  })
  const notes: Record<string, Record<number, Record<number, Json>>> = {}
  model.sheets.forEach((sheet, i) => {
    let k = 0
    for (const [r, row] of Object.entries(sheet.cells)) {
      for (const [c, cell] of Object.entries(row)) {
        if (!cell.note) continue
        ;((notes[sheetIds[i]] ??= {})[Number(r)] ??= {})[Number(c)] = { id: `nt-${i + 1}-${++k}`, row: Number(r), col: Number(c), width: 160, height: 80, note: cell.note }
      }
    }
  })
  const names: Record<string, Json> = {}
  ;(model.definedNames ?? []).forEach((n, i) => { names[`nm${i}`] = { id: `nm${i}`, name: n.name, formulaOrRefString: n.ref, localSheetId: 'AllDefaultWorkbook' } })
  const resources: { name: string; data: string }[] = []
  if (Object.keys(cf).length) resources.push({ name: RES.cf, data: JSON.stringify(cf) })
  if (Object.keys(dv).length) resources.push({ name: RES.dv, data: JSON.stringify(dv) })
  if (Object.keys(filter).length) resources.push({ name: RES.filter, data: JSON.stringify(filter) })
  if (Object.keys(names).length) resources.push({ name: RES.names, data: JSON.stringify(names) })
  if (Object.keys(drawings).length) resources.push({ name: RES.drawing, data: JSON.stringify(drawings) })
  if (Object.keys(notes).length) resources.push({ name: RES.note, data: JSON.stringify(notes) })
  return {
    resources,
    freeze: (i) => {
      const f = model.sheets[i]?.freeze
      return f && (f.rows > 0 || f.cols > 0) ? { startRow: f.rows, startColumn: f.cols, ySplit: f.rows, xSplit: f.cols } : undefined
    },
  }
}

const REF = /^(?:'[^']+'|[A-Za-z0-9_.]+)!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/

/** Fills `sheets[i].conditionalFormats/validations/autoFilter/freeze` and `model.definedNames` from the snapshot. */
export function featuresFromUniver(
  snapshot: { resources?: { name: string; data: string }[]; sheets?: Record<string, { freeze?: { ySplit?: number; xSplit?: number } }> },
  sheetOrder: string[],
  model: WorkbookModel,
  dropped: Set<string>,
): void {
  const res = (name: string): Record<string, unknown> => {
    const r = snapshot.resources?.find((x) => x.name === name)
    if (!r || !r.data) return {}
    try { return JSON.parse(r.data) as Record<string, unknown> } catch { return {} }
  }
  const cf = res(RES.cf), dv = res(RES.dv), filter = res(RES.filter), names = res(RES.names), drawings = res(RES.drawing)
  const notes = res(RES.note) as Record<string, Record<string, Record<string, { note?: string }>>>
  // content that exists in the workbook but that xlsx export does not carry yet: named at save time, never silently dropped
  sheetOrder.forEach((id, i) => {
    const sheet: SheetModel | undefined = model.sheets[i]
    if (!sheet) return
    for (const [r, row] of Object.entries(notes[id] ?? {})) {
      for (const [c, n] of Object.entries(row ?? {})) {
        if (!n?.note) continue
        const cell = ((sheet.cells[Number(r)] ??= {})[Number(c)] ??= {})
        cell.note = n.note
        sheet.rowCount = Math.max(sheet.rowCount, Number(r) + 1)
        sheet.colCount = Math.max(sheet.colCount, Number(c) + 1)
      }
    }
    for (const e of (cf[id] as Json[] | undefined) ?? []) {
      const r = cfFromUniver(e)
      if (typeof r === 'string') dropped.add(r)
      else if (r.ranges.length) (sheet.conditionalFormats ??= []).push(r)
    }
    for (const d of (dv[id] as Json[] | undefined) ?? []) {
      const r = dvFromUniver(d)
      if (typeof r === 'string') dropped.add(r)
      else (sheet.validations ??= []).push(r)
    }
    const f = filter[id] as { ref?: Json } | undefined
    if (f?.ref) sheet.autoFilter = fromUniverRange(f.ref)
    const drawn = drawings[id] as { data?: Record<string, Json>; order?: string[] } | undefined
    for (const key of drawn?.order?.length ? drawn.order : Object.keys(drawn?.data ?? {})) {
      const item = drawn?.data?.[key]
      if (!item) continue
      const pic = pictureFromUniver(item)
      if (typeof pic === 'string') {
        dropped.add(pic)
        continue
      }
      if (pic.chart) {
        // a chart of a sheet that is gone stays as the picture it last was
        const named = mapSheets(pic.chart, (sheetId) => model.sheets[sheetOrder.indexOf(sheetId)]?.name)
        if (named) pic.chart = named
        else delete pic.chart
      }
      ;(sheet.pictures ??= []).push(pic)
    }
    const fz = snapshot.sheets?.[id]?.freeze
    if (fz && ((fz.ySplit ?? 0) > 0 || (fz.xSplit ?? 0) > 0)) sheet.freeze = { rows: fz.ySplit ?? 0, cols: fz.xSplit ?? 0 }
  })
  for (const n of Object.values(names) as { name?: string; formulaOrRefString?: string }[]) {
    if (!n?.name) continue
    const ref = String(n.formulaOrRefString ?? '').replace(/^=/, '')
    if (REF.test(ref)) (model.definedNames ??= []).push({ name: n.name, ref })
    else dropped.add('named formulas')
  }
}
