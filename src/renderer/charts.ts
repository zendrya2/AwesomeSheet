// Insert > Chart (ADR-0024): a dialog that turns cells into a Chart.js picture placed over the grid with Univer's
// drawing plugin, plus the same thing without a dialog for the assistant ("make a bar chart of units by region").
// The picture remembers the cells it was made from and is redrawn when they change (liveCharts.ts, ADR-0035). In
// xlsx files it is saved as a real Excel chart where Excel can express it (main/fileio/nativeCharts.ts).
import {
  CHART_LIMITS, CHART_SIZE, CHART_TYPES, CHART_TYPE_NAMES, defaultChartType, describeChart, detectLayout, planChart,
  type CellBlock, type ChartData, type ChartType,
} from '../shared/chart.ts'
import { planSpec, specFromColumns, type ChartSpec } from '../shared/chartSpec.ts'
import { columnLetter } from '../shared/prompt.ts'
import { chartToPng, drawChart } from './chartRender'
import { checkbox, field, h, hideHint, openDialog } from './dialog'
import type { LiveCharts } from './liveCharts'
import { done, fail, type Outcome } from './outcome'
import { defaultRect, describeRect, plural, readCells, readColumns, resolveRangeText, selectionRect, type Rect, type TableInfo } from './sheetBlocks'
import { activeSheet, type Sheet, type UniverAPI } from './sheet'
import { say } from './toast'

// ---------------------------------------------------------------------------------------------------------
// pictures

interface Spot { row: number; column: number; rowOffset: number; columnOffset: number }
interface Placed extends Spot { width: number; height: number }

const DRAWING_IMAGE = 0
const ANCHOR_POSITION = '0' // SheetDrawingAnchorType.Position: moves with its cell, keeps its size
const PREVIEW = { width: 420, height: 262 } as const // the picture's shape (480 x 300), a little smaller
/** Sharp on a high-resolution screen, without drawing more pixels than needed. */
const previewScale = (): number => Math.max(1, Math.min(2, window.devicePixelRatio || 1))

let live: LiveCharts
/** Set once, before any chart is made. */
export const setLiveCharts = (charts: LiveCharts): void => { live = charts }

const newDrawingId = (): string => `chart-${Math.random().toString(36).slice(2, 10)}`

function insertPicture(api: UniverAPI, sheet: Sheet, dataUrl: string, at: Placed, name: string, description: string, chart: ChartSpec): string {
  const wb = api.getActiveWorkbook()
  if (!wb) throw new Error('No workbook is open.')
  const id = newDrawingId()
  sheet.insertImages([{
    drawingId: id, drawingType: DRAWING_IMAGE, imageSourceType: 'BASE64', source: dataUrl, unitId: wb.getId(), subUnitId: sheet.getSheetId(), name, description,
    axisAlignSheetTransform: { from: { row: at.row, rowOffset: at.rowOffset, column: at.column, columnOffset: at.columnOffset } },
    transform: { left: 0, top: 0, width: at.width, height: at.height, flipY: false, flipX: false, angle: 0, skewX: 0, skewY: 0 },
    chart,
  } as never])
  return id
}

/** Where a picture sits (cell, offset and size), whatever way it is anchored. Null when that cannot be told. */
function placementOf(api: UniverAPI, sheet: Sheet, id: string): Placed | null {
  try {
    const image = sheet.getImageById(id)
    if (!image) return null
    let p = image.getPlacement() as unknown as { kind: string; from?: Spot; width?: number; height?: number }
    if (p.kind !== ANCHOR_POSITION) {
      const bounds = sheet.getDrawingLayout().drawings.find((d) => d.drawingId === id)?.bounds
      if (!bounds) return null
      p = sheet.resolveDrawingPlacement({ kind: api.Enum.SheetDrawingAnchorType.Position, bounds } as never) as unknown as typeof p
    }
    return p.from && p.width && p.height ? { ...p.from, width: p.width, height: p.height } : null
  } catch {
    return null
  }
}

/** Where a picture is on the sheet in pixels from the top-left of the grid: [left, top, right, bottom]. */
function pixelRect(sheet: Sheet, p: Placed): [number, number, number, number] {
  let x = p.columnOffset
  let y = p.rowOffset
  for (let c = 0; c < p.column; c++) x += sheet.getColumnWidth(c)
  for (let r = 0; r < p.row; r++) y += sheet.getRowHeight(r)
  return [x, y, x + p.width, y + p.height]
}

/** A spot beside the data where the new picture covers no other picture (a second chart goes below the first, not on top of it). */
function freeSpot(api: UniverAPI, sheet: Sheet, wanted: Spot): Spot {
  const others: [number, number, number, number][] = []
  for (const img of sheet.getImages()) {
    const at = placementOf(api, sheet, img.getId())
    if (at) others.push(pixelRect(sheet, at))
  }
  let spot = { ...wanted }
  for (let i = 0; i < 40; i++) {
    const r = pixelRect(sheet, { ...spot, width: CHART_SIZE.width, height: CHART_SIZE.height })
    if (!others.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) break
    spot = { ...spot, row: spot.row + 14 }
  }
  return spot
}

const selectedPicture = (sheet: Sheet): string | null => {
  try {
    const active = sheet.getActiveImages()
    return active.length === 1 ? active[0].getId() : null
  } catch { return null }
}

/** The same kind of chart of the same cells. */
const sameCells = (a: ChartSpec, b: ChartSpec): boolean => {
  const key = (s: ChartSpec): string => JSON.stringify([s.type, s.categories, s.series.map((v) => [v.name, v.values])])
  return key(a) === key(b)
}
/** A chart already on this sheet that shows these cells this way. */
const earlierChart = (sheet: Sheet, spec: ChartSpec): string | null => live.charts().find((c) => c.sheetId === sheet.getSheetId() && sameCells(c.spec, spec))?.drawingId ?? null
/** The very same chart, title and all. */
const identicalChart = (sheet: Sheet, spec: ChartSpec): string | null => live.charts().find((c) => c.sheetId === sheet.getSheetId() && sameCells(c.spec, spec) && c.spec.title === spec.title && c.spec.group === spec.group)?.drawingId ?? null
const isChart = (id: string): boolean => live.charts().some((c) => c.drawingId === id)

const typeWord = (t: ChartType): string => `${CHART_TYPE_NAMES[t].toLowerCase()} chart`
const A1 = (spot: Spot): string => `${columnLetter(spot.column)}${spot.row + 1}`

/** Draws, then inserts the picture or puts it in place of an earlier one. Returns where it went and how many Undo steps it took. */
function putChart(api: UniverAPI, sheet: Sheet, data: ChartData, source: string, spec: ChartSpec, wanted: Spot, replaceId: string | null): { spot: Placed; undoSteps: number; replaced: boolean } {
  const old = replaceId ? placementOf(api, sheet, replaceId) : null
  const spot: Placed = old ?? { ...freeSpot(api, sheet, wanted), width: CHART_SIZE.width, height: CHART_SIZE.height }
  const url = chartToPng(data, { width: spot.width, height: spot.height, scale: 2 })
  const name = data.title.trim() !== '' ? `Chart: ${data.title.trim()}` : `${CHART_TYPE_NAMES[data.type]} chart`
  const description = describeChart(data, source)
  if (replaceId && old) {
    const target = { unitId: api.getActiveWorkbook()!.getId(), sheetId: sheet.getSheetId(), drawingId: replaceId }
    const changed = live.replace(target, { source: url, chart: spec, name, description })
    return { spot, undoSteps: changed ? 1 : 0, replaced: true }
  }
  insertPicture(api, sheet, url, spot, name, description, spec)
  return { spot, undoSteps: 1, replaced: false }
}

// ---------------------------------------------------------------------------------------------------------
// the assistant: "make a bar chart of units by region"

export interface ChartRequest {
  type?: ChartType
  /** Columns to plot (0-based). */
  values: number[]
  /** The column that names the points (scatter: the X column). */
  by?: number
}

export function chartFromColumns(api: UniverAPI, t: TableInfo, req: ChartRequest): Outcome {
  const first = t.headerRow
  const dataStart = t.hasHeader ? first + 1 : first
  if (t.lastRow < dataStart) return fail('There is no data to chart yet.')
  if (req.type === 'scatter' && req.by === undefined) return fail('A scatter chart needs an X column too, for example: "plot price against units".')
  const cols = [...(req.by !== undefined ? [req.by] : []), ...req.values.filter((c) => c !== req.by)]
  if (cols.length === 0 || (req.by !== undefined && cols.length === 1)) return fail('I could not tell which columns to chart. Say for example "make a bar chart of units by region".')
  const block = readColumns(t.sheet, first, t.lastRow, cols, CHART_LIMITS.maxPoints + 2)
  const type = req.type ?? defaultChartType(block)
  const plan = planChart(block, { type, header: t.hasHeader, labelColumn: req.by !== undefined })
  if (!plan.ok) return fail(plan.error)
  const spec = specFromColumns({
    sheet: t.sheet.getSheetId(), firstRow: first, lastRow: t.lastRow, header: t.hasHeader,
    labelColumn: plan.used.label >= 0 ? cols[plan.used.label] : null,
    valueColumns: plan.used.values.map((i) => cols[i]),
  }, { type, title: null, group: true })
  const now = planSpec(spec, live.read)
  const data = now.ok ? now.data : plan.data
  const range = `${t.sheet.getSheetName()}: ${cols.map((c) => columnLetter(c)).join(', ')}`
  const wanted: Spot = { row: first, column: t.lastCol + 2, rowOffset: 0, columnOffset: 0 }
  const notes = plan.data.notes.length ? ` ${plan.data.notes.join(' ')}` : ''
  const what = data.title ? `: ${data.title}` : ''
  // asked for again: it is there already, and it follows its cells, so nothing is added
  const same = identicalChart(t.sheet, spec)
  const there = same ? placementOf(api, t.sheet, same) : null
  if (there) return done(`That chart${what} is already on the sheet at ${A1(there)}. It is redrawn when those numbers change.`, 0)
  const placed = putChart(api, t.sheet, data, range, spec, wanted, null)
  return done(`Inserted a ${typeWord(type)}${what} at ${A1(placed.spot)}. It is redrawn when those numbers change.${notes}`, placed.undoSteps)
}

// ---------------------------------------------------------------------------------------------------------
// the dialog

const SVG = 'http://www.w3.org/2000/svg'
function icon(type: ChartType): SVGElement {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '22')
  svg.setAttribute('height', '22')
  svg.setAttribute('aria-hidden', 'true')
  const add = (tag: string, attrs: Record<string, string>): void => {
    const e = document.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    svg.append(e)
  }
  const fill = { fill: 'currentColor' }
  if (type === 'column') { add('rect', { x: '3', y: '11', width: '4', height: '9', rx: '1', ...fill }); add('rect', { x: '10', y: '4', width: '4', height: '16', rx: '1', ...fill }); add('rect', { x: '17', y: '8', width: '4', height: '12', rx: '1', ...fill }) }
  else if (type === 'bar') { add('rect', { x: '4', y: '3', width: '9', height: '4', rx: '1', ...fill }); add('rect', { x: '4', y: '10', width: '16', height: '4', rx: '1', ...fill }); add('rect', { x: '4', y: '17', width: '12', height: '4', rx: '1', ...fill }) }
  else if (type === 'line') add('polyline', { points: '3,18 9,10 14,14 21,5', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  else if (type === 'pie') { add('path', { d: 'M12 3a9 9 0 1 0 9 9h-9z', ...fill }); add('path', { d: 'M14 2.2a9 9 0 0 1 7.8 7.8H14z', ...fill, opacity: '0.55' }) }
  else for (const [cx, cy] of [[6, 17], [10, 11], [14, 14], [18, 6], [8, 7]]) add('circle', { cx: String(cx), cy: String(cy), r: '2', ...fill })
  return svg
}

export interface ChartPreset {
  type?: ChartType
  /** Range text such as "A1:C10" (default: the selection, or the table around the active cell). */
  range?: string
}

export function openChartDialog(api: UniverAPI, preset: ChartPreset = {}): void {
  const sheet = activeSheet(api)
  if (!sheet) { say('Open a sheet first.', 'warn'); return }
  const startRect = preset.range ? null : defaultRect(sheet)
  if (!preset.range && !startRect) { say('There is no data to chart yet. Type some numbers (with a title above each column) and try again.', 'warn'); return }
  hideHint()

  let type: ChartType = preset.type ?? 'column'
  let titleTouched = false
  let headerTouched = false
  let labelsTouched = false
  let data: ChartData | null = null
  let spec: ChartSpec | null = null
  let rect: Rect | null = null
  let from: Sheet = sheet // the sheet the numbers are on (the picture goes on the active sheet)

  const typeButtons = new Map<ChartType, HTMLButtonElement>()
  const types = h('div', { class: 'dlg-types', role: 'group', 'aria-label': 'Chart type' })
  for (const ct of CHART_TYPES) {
    const b = h('button', { type: 'button', class: 'dlg-type', 'data-name': `type-${ct}`, 'aria-pressed': String(ct === type), title: `${CHART_TYPE_NAMES[ct]} chart` }, h('span', { class: 'dlg-type-icon' }), CHART_TYPE_NAMES[ct])
    b.querySelector('.dlg-type-icon')!.append(icon(ct))
    b.addEventListener('click', () => { type = ct; refreshTypes(); refresh() })
    typeButtons.set(ct, b)
    types.append(b)
  }
  const refreshTypes = (): void => { for (const [ct, b] of typeButtons) b.setAttribute('aria-pressed', String(ct === type)) }

  const rangeInput = h('input', { type: 'text', class: 'dlg-input dlg-wide-input', 'data-name': 'range', 'aria-label': 'Data range', spellcheck: 'false', autocomplete: 'off' })
  rangeInput.value = preset.range ?? describeRect(sheet, startRect as Rect, false)
  const header = checkbox('header', 'First row has titles', true)
  const labels = checkbox('labels', 'First column has labels', true)
  const group = checkbox('group', 'Add up rows that have the same label', true)
  const groupRow = h('div', { class: 'dlg-options dlg-sub', 'data-name': 'group-row' }, group.root)
  groupRow.style.display = 'none'
  const titleInput = h('input', { type: 'text', class: 'dlg-input dlg-wide-input', 'data-name': 'title', 'aria-label': 'Chart title', maxlength: '120', autocomplete: 'off' })
  const info = h('div', { class: 'dlg-info', 'data-name': 'chart-info' })
  const canvas = h('canvas', { class: 'dlg-chart', 'data-name': 'chart-preview', role: 'img', 'aria-label': 'Preview of the chart' })
  canvas.width = PREVIEW.width
  canvas.height = PREVIEW.height
  const notes = h('div', { class: 'dlg-more', 'data-name': 'chart-notes' })
  const error = h('div', { class: 'dlg-warn', role: 'alert', 'data-name': 'chart-error' })
  const replace = checkbox('replace', '', true)
  const replaceNote = h('div', { 'data-name': 'replace-row' }, replace.root)
  replaceNote.style.display = 'none'
  const pictureNote = h('div', { class: 'dlg-more dlg-picture-note', 'data-name': 'picture-note' },
    'The chart is redrawn when these cells change.')

  info.classList.add('dlg-sub')
  const body = h('div', {},
    types,
    field('Data range', [rangeInput]), info,
    h('div', { class: 'dlg-options dlg-row dlg-sub' }, header.root, labels.root), groupRow,
    field('Title', [titleInput]),
    h('div', { class: 'dlg-chart-box' }, canvas),
    notes, error, replaceNote, pictureNote)

  let release: (() => void) | null = null
  const clearPreview = (): void => { release?.(); release = null; canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height) }

  /** The picture the chart can take the place of: the one selected on the sheet, or a chart of the same cells. */
  let replaceId: string | null = null
  let offered: string | null = null // the picture the checkbox was last set up for: the user's own choice is not reset while it stays the same
  const findReplaceable = (): void => {
    replaceId = null
    if (!rect) { replaceNote.style.display = 'none'; return }
    const picked = selectedPicture(sheet)
    const earlier = spec ? earlierChart(sheet, spec) : null
    const label = replace.root.querySelector('span')!
    replaceId = picked ?? earlier
    if (replaceId !== offered) { offered = replaceId; replace.input.checked = picked ? isChart(picked) : true }
    if (picked) label.textContent = isChart(picked) ? 'Replace the selected chart with this one' : 'Replace the selected picture with this chart'
    else if (earlier) label.textContent = 'Replace the chart already made from these cells'
    replaceNote.style.display = replaceId ? '' : 'none'
  }

  const refresh = (): void => {
    const resolved = resolveRangeText(api, sheet, rangeInput.value)
    clearPreview()
    data = null
    spec = null
    if ('error' in resolved) {
      rect = null
      error.textContent = resolved.error
      info.textContent = ''
      notes.textContent = ''
      dialog.primary.disabled = true
      findReplaceable()
      return
    }
    rect = resolved.rect
    from = resolved.sheet
    const rowsInRange = rect[2] - rect[0] + 1
    const block: CellBlock = readCells(from, rect, CHART_LIMITS.maxPoints + 2)
    const layout = detectLayout(block)
    if (!headerTouched) header.input.checked = layout.header
    if (!labelsTouched) labels.input.checked = layout.labelColumn
    labels.input.disabled = type === 'scatter'
    if (type === 'scatter') labels.input.checked = true
    info.textContent = `${from.getSheetName()}: ${plural(rowsInRange, 'row')} \u00D7 ${plural(rect[3] - rect[1] + 1, 'column')}`
    const plan = planChart(block, { type, header: header.input.checked, labelColumn: labels.input.checked, title: titleTouched ? titleInput.value : undefined, group: group.input.checked })
    if (plan.ok) {
      spec = specFromColumns({
        sheet: from.getSheetId(), firstRow: rect[0], lastRow: rect[2], header: header.input.checked,
        labelColumn: plan.used.label >= 0 ? rect[1] + plan.used.label : null,
        valueColumns: plan.used.values.map((i) => rect![1] + i),
      }, { type, title: titleTouched ? titleInput.value : null, group: group.input.checked })
    }
    findReplaceable()
    if (!plan.ok) {
      error.textContent = plan.error
      notes.textContent = ''
      groupRow.style.display = 'none'
      dialog.primary.disabled = true
      return
    }
    error.textContent = ''
    // the preview names the series as the chart on the sheet will (columns without a title by their sheet letter)
    const drawnAs = planSpec(spec!, live.read)
    data = drawnAs.ok ? { ...drawnAs.data, notes: plan.data.notes } : plan.data
    groupRow.style.display = data.duplicates ? '' : 'none'
    if (!titleTouched) titleInput.value = data.title
    const extra = rowsInRange > CHART_LIMITS.maxPoints + 1 ? [`Only the first ${CHART_LIMITS.maxPoints} rows are charted.`] : []
    notes.textContent = [...extra, ...data.notes].join(' ')
    release = drawChart(canvas, data, { width: PREVIEW.width, height: PREVIEW.height, scale: previewScale() })
    dialog.primary.disabled = false
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (): void => { clearTimeout(timer); timer = setTimeout(refresh, 80) }
  rangeInput.addEventListener('input', () => { headerTouched = false; labelsTouched = false; soon() })
  header.input.addEventListener('change', () => { headerTouched = true; refresh() })
  labels.input.addEventListener('change', () => { labelsTouched = true; refresh() })
  group.input.addEventListener('change', refresh)
  titleInput.addEventListener('input', () => {
    titleTouched = true
    if (data) { data = { ...data, title: titleInput.value }; clearPreview(); release = drawChart(canvas, data, { width: PREVIEW.width, height: PREVIEW.height, scale: previewScale() }) }
  })

  const dialog = openDialog({
    title: 'Insert chart',
    body,
    primaryLabel: 'Insert chart',
    wide: true,
    onClose: () => { clearTimeout(timer); clearPreview() },
    onPrimary: () => {
      if (!data || !rect || !spec) return false
      const finalData: ChartData = { ...data, title: titleInput.value }
      const finalSpec: ChartSpec = { ...spec, title: titleTouched ? titleInput.value : null }
      const useReplace = replaceId !== null && replaceNote.style.display !== 'none' && replace.input.checked
      try {
        const here = selectionRect(sheet)
        const wanted: Spot = from === sheet || !here ? { row: rect[0], column: rect[3] + 2, rowOffset: 0, columnOffset: 0 } : { row: here[0], column: here[1], rowOffset: 0, columnOffset: 0 }
        const placed = putChart(api, sheet, finalData, describeRect(from, rect, true), finalSpec, wanted, useReplace ? replaceId : null)
        say(placed.undoSteps === 0 ? `The chart at ${A1(placed.spot)} is already like that.` : `${placed.replaced ? 'Replaced the chart' : 'Inserted the chart'} at ${A1(placed.spot)}. It is redrawn when its cells change. Press Ctrl+Z to undo.`)
        return true
      } catch (e) {
        error.textContent = `The chart could not be inserted: ${e instanceof Error ? e.message : String(e)}`
        return false
      }
    },
  })
  refresh()
}

// ---------------------------------------------------------------------------------------------------------
// registration

/** The Insert tab gets a Chart button. */
export function mountCharts(api: UniverAPI): { openDialog(preset?: ChartPreset): void } {
  const open = (preset?: ChartPreset): void => openChartDialog(api, preset)
  // No icon on purpose (see mountDataTools): the title is shown as the button text
  api.createMenu({
    id: 'as.insert-chart', title: 'Chart',
    tooltip: 'Insert a chart: column, bar, line, pie or scatter chart of the selected cells; it is redrawn when they change',
    action: () => { open(); return true },
  }).appendTo(['ribbon.insert', 'ribbon.insert.media'])
  return { openDialog: open }
}

