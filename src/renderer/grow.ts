// Keeps room ahead of the user: adds rows and columns as the end of a sheet comes into view (ADR-0030).
import { grownSize } from '../shared/grid.ts'
import type { UniverAPI } from './sheet'

export function mountGrowingGrid(api: UniverAPI): void {
  let pending = 0

  const grow = (): void => {
    pending = 0
    const workbook = api.getActiveWorkbook()
    const sheet = workbook?.getActiveSheet()
    if (!workbook || !sheet) return
    const size = { rows: sheet.getMaxRows(), cols: sheet.getMaxColumns() }
    const view = sheet.getVisibleRange() // null until the sheet has been drawn
    const next = grownSize(size, view?.endRow ?? 0, view?.endColumn ?? 0)
    const ids = { unitId: workbook.getId(), subUnitId: sheet.getSheetId() }
    // The mutations, not the commands, so that empty room is never something to undo. `fromGrow` tells isCellEdit
    // that nothing in the file changed.
    const options = { fromGrow: true }
    if (next.rows > size.rows) void api.executeCommand('sheet.mutation.set-worksheet-row-count', { ...ids, rowCount: next.rows }, options)
    if (next.cols > size.cols) void api.executeCommand('sheet.mutation.set-worksheet-column-count', { ...ids, columnCount: next.cols }, options)
  }

  /** At most one check per moment, however many events arrive (scrolling sends one per frame). */
  const soon = (): void => { pending ||= window.setTimeout(grow, 30) }
  /** For events that can come before the sheet is drawn: look again a little later too. */
  const soonAndAgain = (): void => { soon(); window.setTimeout(soon, 600) }

  api.addEvent(api.Event.Scroll, soon) // wheel, scroll bar, arrow keys, Ctrl+arrow, jumping to a cell
  api.addEvent(api.Event.SheetZoomChanged, soon)
  api.addEvent(api.Event.ActiveSheetChanged, soonAndAgain) // another tab, or a new one made with +
  api.addEvent(api.Event.SheetSkeletonChanged, soon) // rows or columns were added or removed
  api.addEvent(api.Event.WorkbookCreated, soonAndAgain) // a file was opened
  api.addEvent(api.Event.LifeCycleChanged, soonAndAgain) // the first time the sheet is drawn
  window.addEventListener('resize', soonAndAgain) // a bigger window shows more of the sheet
  soonAndAgain()
}
