// Charts that follow their data (ADR-0035). A chart is still a picture on the sheet, and the picture carries the
// description of the cells it was made from (drawing.chart, shared/chartSpec.ts). When those cells change it is drawn
// again in place, without an Undo step of its own: undoing the change of the data draws it back, as in Excel.
// Inserted and removed rows and columns move the references as part of the same Undo step, and a copied sheet gets
// charts of its own cells.
import { CommandType, ICommandService, IUndoRedoService, LifecycleStages, type IMutationInfo, type Univer } from '@univerjs/core'
import { SheetInterceptorService } from '@univerjs/sheets'
import { DrawingApplyType, ISheetDrawingService, SetDrawingApplyMutation } from '@univerjs/sheets-drawing'
import { CHART_LIMITS } from '../shared/chart.ts'
import { adjustSpec, isChartSpec, mapSheets, planSpec, type CellsRef, type ChartSpec, type RefCells, type SheetChange } from '../shared/chartSpec.ts'
import { chartToPng } from './chartRender'
import { readCells, type Rect } from './sheetBlocks'
import type { UniverAPI } from './sheet'

/** A picture on a sheet. */
export interface Target {
  unitId: string
  /** The sheet the picture is on. */
  sheetId: string
  drawingId: string
}

export interface LiveChart extends Target {
  spec: ChartSpec
  source: string
  width: number
  height: number
}

export interface LiveCharts {
  /** Every chart picture that knows its cells. */
  charts(): LiveChart[]
  read(ref: CellsRef): RefCells | null
  /** Puts a new picture and description in place of a picture, as one Undo step. False when nothing would change. */
  replace(target: Target, patch: { source: string; chart: ChartSpec; name: string; description: string }): boolean
  /** Draws what has changed, now. */
  refresh(): void
}

const SHEET_COPIED = 'awesomesheet.mutation.chart-sheet-copied'
const CHANGES: Record<string, Pick<SheetChange, 'axis' | 'kind'>> = {
  'sheet.command.insert-row': { axis: 'row', kind: 'insert' },
  'sheet.command.remove-row': { axis: 'row', kind: 'remove' },
  'sheet.command.insert-col': { axis: 'column', kind: 'insert' },
  'sheet.command.remove-col': { axis: 'column', kind: 'remove' },
}

export function mountLiveCharts(univer: Univer, api: UniverAPI): LiveCharts {
  const injector = univer.__getInjector()
  const commands = injector.get(ICommandService)
  // the pictures' service exists once the grid has started, so it is looked up when it is used
  let pictures: ISheetDrawingService | undefined
  const drawings = (): ISheetDrawingService => (pictures ??= injector.get(ISheetDrawingService))

  /** What each picture was last drawn from, so it is only drawn when that changes. */
  const drawn = new Map<string, string>()

  function charts(): LiveChart[] {
    const wb = api.getActiveWorkbook()
    try { drawings() } catch { return [] } // the grid is still starting
    if (!wb) return []
    const unitId = wb.getId()
    return wb.getSheets().flatMap((sheet) => {
      const sheetId = sheet.getSheetId()
      const data = (drawings().getDrawingData(unitId, sheetId) ?? {}) as unknown as Record<string, { chart?: unknown; source?: string; transform?: { width?: number; height?: number } }>
      return Object.entries(data).flatMap(([drawingId, d]) => (isChartSpec(d.chart)
        ? [{ unitId, sheetId, drawingId, spec: d.chart, source: d.source ?? '', width: Math.round(d.transform?.width ?? 480), height: Math.round(d.transform?.height ?? 300) }]
        : []))
    })
  }

  function read(ref: CellsRef): RefCells | null {
    const sheet = api.getActiveWorkbook()?.getSheetBySheetId(ref.sheet)
    if (!sheet) return null
    try {
      // one row or column, at most as many cells as a chart can show
      const [r0, c0] = ref.range
      const rect: Rect = [r0, c0, Math.min(ref.range[2], r0 + CHART_LIMITS.maxPoints + 1), Math.min(ref.range[3], c0 + CHART_LIMITS.maxPoints + 1)]
      const block = readCells(sheet, rect)
      return { values: block.values.flat(), display: block.display.flat(), format: block.formats.find((f) => f !== null) ?? null }
    } catch {
      return null
    }
  }

  const mutation = (c: Target, op: unknown, objects: unknown): IMutationInfo => ({ id: SetDrawingApplyMutation.id, params: { unitId: c.unitId, subUnitId: c.sheetId, op, objects, type: DrawingApplyType.UPDATE } })

  /** The redo and undo mutations that change one picture; null when nothing differs. */
  function change(c: Target, patch: Record<string, unknown>): { redo: IMutationInfo; undo: IMutationInfo } | null {
    const ops = drawings().getBatchUpdateOp([{ unitId: c.unitId, subUnitId: c.sheetId, drawingId: c.drawingId, ...patch } as never])
    return ops.redo ? { redo: mutation(c, ops.redo, ops.objects), undo: mutation(c, ops.undo, ops.objects) } : null
  }
  /** Changes a picture outside Undo (and without marking the document as edited, see isCellEdit). */
  function apply(c: LiveChart, patch: Record<string, unknown>): void {
    const m = change(c, patch)
    if (m) commands.syncExecuteCommand(m.redo.id, m.redo.params as object, { fromChart: true })
  }

  const signature = (c: LiveChart, data: unknown): string => JSON.stringify([data, c.width, c.height])

  function draw(c: LiveChart): void {
    const plan = planSpec(c.spec, read)
    // nothing to draw (the cells were cleared, or the sheet is gone): the picture stays as it was
    if (!plan.ok) return
    const now = signature(c, plan.data)
    if (drawn.get(c.drawingId) === now) return
    drawn.set(c.drawingId, now)
    const source = chartToPng(plan.data, { width: c.width, height: c.height, scale: 2 })
    if (source !== c.source) apply(c, { source })
  }

  function refresh(): void {
    clearTimeout(timer)
    for (const c of charts()) {
      try { draw(c) } catch (e) { console.error('A chart could not be redrawn', e) }
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = (): void => { clearTimeout(timer); timer = setTimeout(refresh, 150) }
  api.addEvent(api.Event.CommandExecuted, (e) => {
    const c = e as { type?: number; id?: string; options?: { fromChart?: boolean } }
    if (c.type === CommandType.MUTATION && c.id?.startsWith('sheet.mutation.') && !c.options?.fromChart) soon()
  })

  let started = false
  const start = (): void => {
    if (started) return
    started = true
    listenForStructure()
    soon()
  }
  api.addEvent(api.Event.LifeCycleChanged, (e) => { if ((e as { stage?: number }).stage === LifecycleStages.Steady) start(); soon() })
  api.addEvent(api.Event.WorkbookCreated, soon) // charts read from a file are drawn when it opens
  setTimeout(start, 4000) // (in case that stage is already behind us)

  // a copied sheet: its charts read the copy (runs after the pictures themselves have been copied, and again on redo)
  commands.registerCommand({
    id: SHEET_COPIED,
    type: CommandType.MUTATION,
    handler: (_accessor, params?: { from: string; to: string }) => {
      if (!params) return false
      for (const c of charts().filter((x) => x.sheetId === params.to)) {
        const next = mapSheets(c.spec, (s) => (s === params.from ? params.to : s))
        if (next) apply(c, { chart: next })
      }
      return true
    },
  })

  function listenForStructure(): void {
    injector.get(SheetInterceptorService).interceptCommand({
      priority: -1, // after the pictures' own handling
      getMutations: (info) => {
        const redos: IMutationInfo[] = []
        const undos: IMutationInfo[] = []
        const p = (info.params ?? {}) as { subUnitId?: string; targetSubUnitId?: string; range?: { startRow: number; endRow: number; startColumn: number; endColumn: number } }
        if (info.id === 'sheet.command.copy-sheet' && p.subUnitId && p.targetSubUnitId) {
          redos.push({ id: SHEET_COPIED, params: { from: p.subUnitId, to: p.targetSubUnitId } })
          return { redos, undos }
        }
        const kind = CHANGES[info.id]
        const sheet = p.subUnitId ?? api.getActiveWorkbook()?.getActiveSheet()?.getSheetId()
        if (!kind || !p.range || !sheet) return { redos, undos }
        const [start, end] = kind.axis === 'row' ? [p.range.startRow, p.range.endRow] : [p.range.startColumn, p.range.endColumn]
        for (const c of charts()) {
          const next = adjustSpec(c.spec, { sheet, ...kind, start, count: end - start + 1 })
          if (next === c.spec) continue
          // nothing left to plot: the picture stays, and no longer follows anything
          const m = change(c, { chart: next })
          if (m) { redos.push(m.redo); undos.push(m.undo) }
        }
        return { redos, undos }
      },
    })
  }

  return {
    charts,
    read,
    refresh,
    replace(c, patch) {
      const m = change(c, patch)
      if (!m) return false
      commands.syncExecuteCommand(m.redo.id, m.redo.params as object)
      injector.get(IUndoRedoService).pushUndoRedo({ unitID: c.unitId, redoMutations: [m.redo], undoMutations: [m.undo] })
      drawn.delete(c.drawingId)
      return true
    },
  }
}
