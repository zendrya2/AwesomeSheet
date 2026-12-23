// Print and Export as PDF (ADR-0041): collects what the grid shows, asks how to lay it out on paper and hands the
// finished page to the main process, which prints it from a hidden window.
import { layout, printArea, printHtml, type DataBar, type PrintOptions, type PrintSheet } from '../shared/printHtml.ts'
import type { SheetModel } from '../shared/workbook'
import { checkbox, field, h, openDialog } from './dialog'
import { attachDisplayText } from './displayText'
import { normalizePictures } from './pictureFormats'
import type { Sheet, UniverAPI } from './sheet'
import { say } from './toast'
import { fromUniverStyle, univerToModel } from './workbookConvert'

/** More than this would be hundreds of pages, and slow to lay out. */
const MAX_CELLS = 200_000
const SETTINGS = 'awesomesheet.print'

type Scope = 'sheet' | 'selection' | 'all'
type Box = [number, number, number, number]
type Settings = PrintOptions

function defaults(): Settings {
  // Letter where it is the usual paper, A4 elsewhere
  const letter = /^(en-US|en-CA|es-US|es-MX|fr-CA|en-PH)$/i.test(navigator.language)
  return { paper: letter ? 'Letter' : 'A4', landscape: false, scale: 'width', margins: 'normal', gridlines: false, headings: false, repeatHeader: false }
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS) ?? '{}') as Partial<Settings>
    const d = defaults()
    const pick = <K extends keyof Settings>(k: K, allowed: readonly Settings[K][]): Settings[K] => (allowed.includes(saved[k] as Settings[K]) ? (saved[k] as Settings[K]) : d[k])
    return {
      paper: pick('paper', ['A4', 'Letter', 'Legal', 'A3']), landscape: pick('landscape', [true, false]), scale: pick('scale', ['width', 'page', 'actual']),
      margins: pick('margins', ['normal', 'narrow']), gridlines: pick('gridlines', [true, false]), headings: pick('headings', [true, false]), repeatHeader: false,
    }
  } catch {
    return defaults()
  }
}

/** The cells, sizes and colours of one sheet as the grid shows them; null when there is nothing to print. */
async function collect(api: UniverAPI, sheet: Sheet, model: SheetModel, selection?: Box): Promise<PrintSheet | 'too big' | null> {
  const core = sheet.getSheet()
  const found = selection ?? printArea(model, (c) => core.getColumnWidth(c), (r) => core.getRowHeight(r))
  if (!found) return null
  const [r0, c0] = found
  const r1 = Math.min(found[2], sheet.getMaxRows() - 1)
  const c1 = Math.min(found[3], sheet.getMaxColumns() - 1)
  if ((r1 - r0 + 1) * (c1 - c0 + 1) > MAX_CELLS) return 'too big'
  attachDisplayText(sheet, model)

  const dataBars: Record<string, DataBar> = {}
  if (model.conditionalFormats?.length) {
    // colours, fills and data bars that conditional formatting works out; some rules are worked out on first asking
    const styles = api.getActiveWorkbook()!.getWorkbook().getStyles()
    const each = (fn: (r: number, c: number) => void): void => { for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r, c) }
    each((r, c) => { core.getCell(r, c) })
    await new Promise((done) => setTimeout(done, 300))
    each((r, c) => {
      const shown = core.getCell(r, c) as ({ s?: unknown; dataBar?: DataBar }) | null | undefined
      if (!shown) return
      const style = fromUniverStyle(styles.get(shown.s as never) as Parameters<typeof fromUniverStyle>[0])
      if (style) {
        const cell = ((model.cells[r] ??= {})[c] ??= {})
        cell.s = { ...cell.s, ...style }
      }
      if (shown.dataBar) dataBars[`${r},${c}`] = shown.dataBar
    })
  }
  return {
    sheet: model,
    area: [r0, c0, r1, c1],
    rowHeights: Array.from({ length: r1 - r0 + 1 }, (_, i) => (core.getRowVisible(r0 + i) ? core.getRowHeight(r0 + i) : 0)),
    colWidths: Array.from({ length: c1 - c0 + 1 }, (_, i) => (core.getColVisible(c0 + i) ? core.getColumnWidth(c0 + i) : 0)),
    dataBars,
    headerRows: selection ? 1 : core.getFreeze().ySplit || 1,
  }
}

function choice(name: string, label: string, options: [string, string][], value: string, onChange: () => void): { row: HTMLElement; input: HTMLSelectElement } {
  const input = h('select', { class: 'dlg-select', 'data-name': name }, ...options.map(([v, text]) => h('option', { value: v }, text)))
  input.value = value
  input.addEventListener('change', onChange)
  return { row: field(label, [input]), input }
}

export async function openPrintDialog(api: UniverAPI, mode: 'print' | 'pdf', docName: string): Promise<void> {
  const wb = api.getActiveWorkbook()
  const active = wb?.getActiveSheet()
  if (!wb || !active) return
  const range = active.getActiveRange()?.getRange()
  const selection: Box | null = range && (range.endRow > range.startRow || range.endColumn > range.startColumn) ? [range.startRow, range.startColumn, range.endRow, range.endColumn] : null
  const sheets = wb.getSheets()
  const settings = loadSettings()
  // a frozen top row is usually the headings
  settings.repeatHeader = active.getSheet().getFreeze().ySplit > 0

  const snapshot = wb.save()
  await normalizePictures(snapshot)
  const model = univerToModel(snapshot, docName)

  const collected = new Map<Scope, Promise<PrintSheet[] | 'too big'>>()
  const gather = (scope: Scope): Promise<PrintSheet[] | 'too big'> => {
    let result = collected.get(scope)
    if (!result) {
      result = (async () => {
        const wanted = scope === 'all' ? sheets : [active]
        const out: PrintSheet[] = []
        for (const sheet of wanted) {
          const sheetModel = model.sheets.find((s) => s.name === sheet.getSheetName())
          if (!sheetModel) continue
          const one = await collect(api, sheet, structuredClone(sheetModel), scope === 'selection' ? selection! : undefined)
          if (one === 'too big') return one
          if (one) out.push(one)
        }
        return out
      })()
      collected.set(scope, result)
    }
    return result
  }

  const info = h('div', { class: 'dlg-info', 'data-name': 'pages' }, '\u00a0')
  const changed = (): void => { void update() }
  const what = choice('what', 'What', [['sheet', 'This sheet'], ...(selection ? [['selection', 'Selected cells']] as [string, string][] : []), ...(sheets.length > 1 ? [['all', 'All sheets']] as [string, string][] : [])], 'sheet', changed)
  const paper = choice('paper', 'Paper', [['A4', 'A4'], ['Letter', 'Letter'], ['Legal', 'Legal'], ['A3', 'A3']], settings.paper, changed)
  const orientation = choice('orientation', 'Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']], settings.landscape ? 'landscape' : 'portrait', changed)
  const scale = choice('scale', 'Size', [['width', 'All columns on one page width'], ['page', 'Whole sheet on one page'], ['actual', 'Actual size']], settings.scale, changed)
  const margins = choice('margins', 'Margins', [['normal', 'Normal'], ['narrow', 'Narrow']], settings.margins, changed)
  const gridlines = checkbox('gridlines', 'Gridlines', settings.gridlines, changed)
  const headings = checkbox('headings', 'Row and column headings', settings.headings, changed)
  const frozen = active.getSheet().getFreeze().ySplit
  const repeat = checkbox('repeat', frozen > 1 ? `Repeat the ${frozen} frozen rows on every page` : 'Repeat the first row on every page', settings.repeatHeader, changed)

  const read = (): Settings => ({
    paper: paper.input.value as Settings['paper'], landscape: orientation.input.value === 'landscape', scale: scale.input.value as Settings['scale'],
    margins: margins.input.value as Settings['margins'], gridlines: gridlines.input.checked, headings: headings.input.checked, repeatHeader: repeat.input.checked,
  })

  async function update(): Promise<PrintSheet[] | null> {
    const o = read()
    localStorage.setItem(SETTINGS, JSON.stringify(o))
    const found = await gather(what.input.value as Scope)
    if (found === 'too big') { info.textContent = 'That is too much to print at once. Select the cells you need first.'; return null }
    if (!found.length) { info.textContent = 'There is nothing to print here yet.'; return null }
    const pages = found.reduce((n, s) => n + layout(s, o).pages, 0)
    info.textContent = `About ${pages} page${pages === 1 ? '' : 's'}.`
    return found
  }

  openDialog({
    title: mode === 'pdf' ? 'Export as PDF' : 'Print',
    body: h('div', {}, what.row, paper.row, orientation.row, scale.row, margins.row, gridlines.root, headings.root, repeat.root, info),
    primaryLabel: mode === 'pdf' ? 'Save PDF\u2026' : 'Print\u2026',
    onPrimary: async () => {
      const found = await update()
      if (!found) return false
      const name = what.input.value === 'all' || sheets.length === 1 ? docName : `${docName} - ${active.getSheetName()}`
      const result = await window.awesomesheet.print.run({ mode, name, html: printHtml(found, read(), name) })
      if (result.ok) say(mode === 'pdf' ? `Saved ${result.path}` : 'Sent to the printer.')
      else if (result.error) { info.textContent = result.error; return false }
      else return false // cancelled: stay, so the settings are not lost
    },
  })
  void update()
}
