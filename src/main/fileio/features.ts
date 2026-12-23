// ExcelJS <-> model for the sheet features we carry through: frozen panes, auto-filter range, named ranges,
// data validation and conditional formatting (ADR-0019). Anything of those families that we cannot represent is
// reported back so the "this file contains things AwesomeSheet cannot keep" warning stays truthful.
import type ExcelJS from 'exceljs'
import { dateToSerial, formatRange, parseRange, type CfPoint, type CondFormat, type SheetModel, type ValidationRule, type WorkbookModel } from '../../shared/workbook.ts'
import { resolveColor } from './themeColors.ts'

const argbToHex = (argb?: string): string | undefined =>
  argb && /^[0-9A-Fa-f]{8}$/.test(argb) ? `#${argb.slice(2).toUpperCase()}` : argb && /^[0-9A-Fa-f]{6}$/.test(argb) ? `#${argb.toUpperCase()}` : undefined
const hexToArgb = (hex: string): string => `FF${hex.replace('#', '').toUpperCase()}`
const colName = (i: number): string => { let n = i; let s = ''; do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1 } while (n >= 0); return s }
const asText = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : v instanceof Date ? String(Math.round(dateToSerial(v) * 1e6) / 1e6) : String(v))
const splitRefs = (ref: string): string[] => ref.trim().split(/\s+/).filter(Boolean)

const NUM_OPS = new Set(['between', 'notBetween', 'equal', 'notEqual', 'greaterThan', 'greaterThanOrEqual', 'lessThan', 'lessThanOrEqual'])
const DV_TYPES = new Set(['list', 'whole', 'decimal', 'date', 'textLength', 'custom'])

/**
 * ExcelJS hands data validations back one cell at a time, even when the file stores a range. Merge cells that carry the
 * same rule back into rectangles (rows into runs, equal runs on consecutive rows into blocks).
 */
export function coalesceRanges(refs: string[]): string[] {
  const cells = new Map<number, Set<number>>() // row -> columns
  for (const ref of refs) {
    const r = parseRange(ref)
    if (!r) continue
    const [r1, c1, r2, c2] = r
    if ((r2 - r1 + 1) * (c2 - c1 + 1) > 2_000_000) return refs // absurdly large: keep as given
    for (let row = r1; row <= r2; row++) { const set = cells.get(row) ?? new Set<number>(); for (let c = c1; c <= c2; c++) set.add(c); cells.set(row, set) }
  }
  const runs = new Map<string, number[]>() // "c1-c2" -> rows containing exactly that run
  for (const [row, set] of cells) {
    const cols = [...set].sort((a, b) => a - b)
    let start = cols[0]
    for (let i = 0; i < cols.length; i++) {
      if (i === cols.length - 1 || cols[i + 1] !== cols[i] + 1) {
        const key = `${start}-${cols[i]}`
        ;(runs.get(key) ?? runs.set(key, []).get(key)!).push(row)
        start = cols[i + 1]
      }
    }
  }
  const out: string[] = []
  for (const [key, rows] of runs) {
    const [c1, c2] = key.split('-').map(Number)
    rows.sort((a, b) => a - b)
    let r1 = rows[0]
    for (let i = 0; i < rows.length; i++) {
      if (i === rows.length - 1 || rows[i + 1] !== rows[i] + 1) {
        out.push(r1 === rows[i] && c1 === c2 ? formatRange([r1, c1, r1, c1]).split(':')[0] : formatRange([r1, c1, rows[i], c2]))
        r1 = rows[i + 1]
      }
    }
  }
  return out
}

// ---------------------------------------------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------------------------------------------
/** ExcelJS drops the `text` attribute of a "contains text" rule; recover it from NOT(ISERROR(SEARCH("text",A1))). */
function containsTextOf(rule: Record<string, unknown>, formulae: unknown[]): string | undefined {
  if (typeof rule.text === 'string') return rule.text
  const m = /^NOT\(ISERROR\(SEARCH\("((?:[^"]|"")*)",\s*\$?[A-Z]{1,3}\$?\d+\)\)\)$/.exec(String(formulae[0] ?? ''))
  return m ? m[1].replace(/""/g, '"') : undefined
}

const POINT_TYPES = new Set(['min', 'max', 'num', 'percent', 'percentile', 'formula'])
/** A "cfvo" of a colour scale, data bar or icon set. */
function point(v: Record<string, unknown> | undefined): CfPoint {
  const type = POINT_TYPES.has(String(v?.type)) ? (String(v?.type) as CfPoint['type']) : 'num'
  const raw = v?.value
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? (Number.isNaN(Number(raw)) ? raw : Number(raw)) : undefined
  return type === 'min' || type === 'max' || value === undefined ? { type } : { type, value }
}

export function readSheetFeatures(ws: ExcelJS.Worksheet, sheet: SheetModel, lossy: Set<string>, palette?: string[], hiddenBars?: Set<number>): void {
  // frozen panes
  const view = ws.views?.[0] as { state?: string; xSplit?: number; ySplit?: number } | undefined
  if (view?.state === 'frozen' && ((view.ySplit ?? 0) > 0 || (view.xSplit ?? 0) > 0)) sheet.freeze = { rows: view.ySplit ?? 0, cols: view.xSplit ?? 0 }

  // auto-filter range
  const af = ws.autoFilter as unknown
  if (typeof af === 'string') sheet.autoFilter = af
  else if (af && typeof af === 'object' && 'from' in af && 'to' in af) {
    const { from, to } = af as { from: { row: number; column: number }; to: { row: number; column: number } }
    if (from?.row && to?.row) sheet.autoFilter = formatRange([from.row - 1, from.column - 1, to.row - 1, to.column - 1])
  }

  // data validation (merged back into ranges after reading)
  const dvGroups = new Map<string, ValidationRule>()
  const dvs = (ws as unknown as { dataValidations?: { model?: Record<string, Record<string, unknown>> } }).dataValidations?.model ?? {}
  for (const [ref, r] of Object.entries(dvs)) {
    const type = r.type as string
    if (!DV_TYPES.has(type)) { lossy.add('data validation (some rule types)'); continue }
    const f = (r.formulae as unknown[] | undefined) ?? []
    const rule: ValidationRule = {
      ranges: splitRefs(ref), type: type as ValidationRule['type'],
      operator: type === 'list' || type === 'custom' ? undefined : (r.operator as string | undefined) ?? 'between',
      formula1: asText(f[0]), formula2: asText(f[1]),
      allowBlank: r.allowBlank === true ? true : undefined,
      error: r.error as string | undefined, errorTitle: r.errorTitle as string | undefined,
      prompt: r.prompt as string | undefined, promptTitle: r.promptTitle as string | undefined,
    }
    const key = JSON.stringify({ ...rule, ranges: undefined })
    const group = dvGroups.get(key)
    if (group) group.ranges.push(...rule.ranges)
    else dvGroups.set(key, rule)
  }
  for (const rule of dvGroups.values()) (sheet.validations ??= []).push({ ...rule, ranges: coalesceRanges(rule.ranges) })

  // conditional formatting
  const cfs = (ws as unknown as { conditionalFormattings?: { ref: string; rules: Record<string, unknown>[] }[] }).conditionalFormattings ?? []
  for (const cf of cfs) {
    for (const rule of cf.rules ?? []) {
      const style = (rule.style ?? {}) as { fill?: { bgColor?: { argb?: string }; fgColor?: { argb?: string } }; font?: { bold?: boolean; italic?: boolean; color?: { argb?: string } } }
      const out: CondFormat['style'] = {}
      const fill = argbToHex(style.fill?.bgColor?.argb) ?? argbToHex(style.fill?.fgColor?.argb)
      if (fill) out.fill = fill
      const color = argbToHex(style.font?.color?.argb)
      if (color) out.color = color
      if (style.font?.bold) out.bold = true
      if (style.font?.italic) out.italic = true
      const f = (rule.formulae as unknown[] | undefined) ?? []
      const base = { ranges: splitRefs(cf.ref), style: out }
      const num = (v: unknown): string | number | undefined => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : asText(v))
      if (rule.type === 'cellIs' && NUM_OPS.has(String(rule.operator))) (sheet.conditionalFormats ??= []).push({ ...base, kind: 'cell', operator: rule.operator as string, value: num(f[0]), value2: num(f[1]) })
      else if (rule.type === 'expression' && f.length) (sheet.conditionalFormats ??= []).push({ ...base, kind: 'formula', value: asText(f[0]) })
      else if (rule.type === 'containsText' && rule.operator === 'containsText' && containsTextOf(rule, f)) (sheet.conditionalFormats ??= []).push({ ...base, kind: 'text', operator: 'containsText', value: containsTextOf(rule, f) })
      else if (rule.type === 'top10') (sheet.conditionalFormats ??= []).push({ ...base, kind: 'rank', rank: Number(rule.rank ?? 10), bottom: rule.bottom === true, percent: rule.percent === true })
      else if (rule.type === 'colorScale') {
        const points = (rule.cfvo as Record<string, unknown>[] | undefined) ?? []
        const colors = (rule.color as { argb?: string; theme?: number; tint?: number }[] | undefined) ?? []
        const stops = points.map((p, i) => ({ ...point(p), color: resolveColor(colors[i] as never, palette) ?? '#FFFFFF' }))
        if (stops.length >= 2) (sheet.conditionalFormats ??= []).push({ ranges: base.ranges, style: {}, kind: 'colorScale', stops })
      } else if (rule.type === 'dataBar') {
        const [min, max] = (rule.cfvo as Record<string, unknown>[] | undefined) ?? []
        const color = resolveColor(rule.color as never, palette) ?? '#638EC6'
        ;(sheet.conditionalFormats ??= []).push({ ranges: base.ranges, style: {}, kind: 'dataBar', bar: { min: point(min), max: point(max), color, gradient: rule.gradient !== false, showValue: !hiddenBars?.has(Number(rule.priority)) } })
      } else if (rule.type === 'iconSet') {
        const points = ((rule.cfvo as Record<string, unknown>[] | undefined) ?? []).map((p) => ({ ...point(p), gte: p.gte !== false && p.gte !== '0' }))
        if (points.length >= 3) (sheet.conditionalFormats ??= []).push({ ranges: base.ranges, style: {}, kind: 'iconSet', icons: { set: String(rule.iconSet ?? '3TrafficLights1'), points, reverse: rule.reverse === true, showValue: rule.showValue !== false } })
        else lossy.add('some icon sets')
      }
      else lossy.add(`conditional formatting (${String(rule.type)} rules)`)
    }
  }
}

export function readWorkbookFeatures(wb: ExcelJS.Workbook, model: WorkbookModel, lossy: Set<string>): void {
  const names = (wb.definedNames as unknown as { model?: { name: string; ranges: string[] }[] }).model ?? []
  for (const n of names) {
    if (!n.name || n.name.startsWith('_xlnm')) continue
    // only plain references are carried (a name defined as a formula such as =SUM(A1:A3) is not)
    if (n.ranges?.length === 1 && /^(?:'[^']+'|[A-Za-z0-9_.]+)!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/.test(n.ranges[0])) (model.definedNames ??= []).push({ name: n.name, ref: n.ranges[0] })
    else lossy.add('named formulas')
  }
}

// ---------------------------------------------------------------------------------------------------------------
// writing
// ---------------------------------------------------------------------------------------------------------------
/** Returns the priorities of the data bars that hide their value (ooxml.ts finishes those off). */
export function writeSheetFeatures(ws: ExcelJS.Worksheet, sheet: SheetModel): number[] {
  const hiddenBars: number[] = []
  if (sheet.freeze) {
    ws.views = [{ state: 'frozen', xSplit: sheet.freeze.cols, ySplit: sheet.freeze.rows, topLeftCell: `${colName(sheet.freeze.cols)}${sheet.freeze.rows + 1}` } as ExcelJS.WorksheetView]
  }
  if (sheet.autoFilter) ws.autoFilter = sheet.autoFilter

  for (const v of sheet.validations ?? []) {
    const formulae: (string | number)[] = []
    for (const f of [v.formula1, v.formula2]) {
      if (f === undefined || f === '') continue
      // ExcelJS wants real Date objects for date rules (a bare number is read back as milliseconds)
      if (v.type === 'date' && !Number.isNaN(Number(f))) formulae.push(new Date(Math.round((Number(f) - 25569) * 86_400_000)) as unknown as number)
      else formulae.push(v.type === 'list' || v.type === 'custom' ? f : Number.isNaN(Number(f)) ? f : Number(f))
    }
    const rule = {
      type: v.type, operator: v.operator, formulae, allowBlank: v.allowBlank ?? false,
      showErrorMessage: true, errorTitle: v.errorTitle, error: v.error,
      showInputMessage: !!(v.prompt || v.promptTitle), promptTitle: v.promptTitle, prompt: v.prompt,
    }
    ;(ws as unknown as { dataValidations: { add(a: string, r: unknown): void } }).dataValidations.add(v.ranges.join(' '), rule)
  }

  let priority = 1
  for (const cf of sheet.conditionalFormats ?? []) {
    const style: Record<string, unknown> = {}
    if (cf.style.fill) style.fill = { type: 'pattern', pattern: 'solid', bgColor: { argb: hexToArgb(cf.style.fill) }, fgColor: { argb: hexToArgb(cf.style.fill) } }
    const font: Record<string, unknown> = {}
    if (cf.style.color) font.color = { argb: hexToArgb(cf.style.color) }
    if (cf.style.bold) font.bold = true
    if (cf.style.italic) font.italic = true
    if (Object.keys(font).length) style.font = font
    const topLeft = cf.ranges[0]?.split(':')[0] ?? 'A1'
    const cfvo = (p: CfPoint): Record<string, unknown> => (p.value === undefined ? { type: p.type } : { type: p.type, value: p.value })
    let rule: Record<string, unknown>
    if (cf.kind === 'colorScale') {
      if (!cf.stops?.length) continue
      rule = { type: 'colorScale', cfvo: cf.stops.map(cfvo), color: cf.stops.map((s) => ({ argb: hexToArgb(s.color) })) }
    } else if (cf.kind === 'dataBar') {
      if (!cf.bar) continue
      rule = { type: 'dataBar', cfvo: [cfvo(cf.bar.min), cfvo(cf.bar.max)], color: { argb: hexToArgb(cf.bar.color) }, gradient: cf.bar.gradient }
      if (!cf.bar.showValue) hiddenBars.push(priority)
    } else if (cf.kind === 'iconSet') {
      if (!cf.icons) continue
      rule = { type: 'iconSet', iconSet: cf.icons.set, reverse: cf.icons.reverse, showValue: cf.icons.showValue, cfvo: cf.icons.points.map(cfvo) }
    } else if (cf.kind === 'cell') rule = { type: 'cellIs', operator: cf.operator, formulae: [cf.value, ...(cf.value2 !== undefined ? [cf.value2] : [])], style }
    else if (cf.kind === 'formula') rule = { type: 'expression', formulae: [cf.value], style }
    else if (cf.kind === 'rank') rule = { type: 'top10', rank: cf.rank ?? 10, percent: cf.percent ?? false, bottom: cf.bottom ?? false, style }
    else if (cf.operator === 'containsText') rule = { type: 'containsText', operator: 'containsText', text: String(cf.value ?? ''), style }
    else {
      // beginsWith / endsWith / notContainsText / equal / notEqual are written as formula rules, which Excel reads natively
      const t = JSON.stringify(String(cf.value ?? ''))
      const expr = cf.operator === 'beginsWith' ? `LEFT(${topLeft},LEN(${t}))=${t}`
        : cf.operator === 'endsWith' ? `RIGHT(${topLeft},LEN(${t}))=${t}`
        : cf.operator === 'notContainsText' ? `ISERROR(SEARCH(${t},${topLeft}))`
        : cf.operator === 'notEqual' ? `${topLeft}<>${t}` : `${topLeft}=${t}`
      rule = { type: 'expression', formulae: [expr], style }
    }
    rule.priority = priority++
    ws.addConditionalFormatting({ ref: cf.ranges.join(' '), rules: [rule as never] })
  }
  return hiddenBars
}

export function writeWorkbookFeatures(wb: ExcelJS.Workbook, model: WorkbookModel): void {
  for (const n of model.definedNames ?? []) {
    try {
      ;(wb.definedNames as unknown as { add(ref: string, name: string): void }).add(n.ref, n.name)
    } catch {
      /* a name that ExcelJS cannot parse is skipped rather than failing the save */
    }
  }
}
