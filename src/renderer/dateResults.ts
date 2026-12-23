// A formula typed into a plain cell that adds days to a date shows a date, as in Excel (Q35). The format is added to
// the Undo step of the typing, so one Ctrl+Z takes back both.
import type { IMutationInfo } from '@univerjs/core'
import { resultFormat } from '../shared/dateFormula.ts'
import type { UniverAPI } from './sheet'
import { addToLastUndoStep } from './undoBatch'

const MUTATION = 'sheet.mutation.set-range-values'

export function mountDateResults(api: UniverAPI): void {
  api.addEvent(api.Event.SheetEditEnded, (e) => {
    if (!e.isConfirm) return
    const { workbook, worksheet, row, column } = e
    // the typed value is in place (and on the Undo stack) once the edit has finished
    setTimeout(() => {
      const cell = worksheet.getRange(row, column)
      const own = cell.getNumberFormat()
      if (own && own !== 'General') return
      // (a reference past the end of the sheet cannot be asked for, and holds no date anyway)
      const formatOf = (ref: string): string => { try { return worksheet.getRange(ref).getNumberFormat() } catch { return '' } }
      const format = resultFormat(cell.getFormula() ?? '', formatOf)
      if (!format) return
      const unitId = workbook.getId()
      const subUnitId = worksheet.getSheetId()
      const change = (n: { pattern: string } | null): IMutationInfo => ({ id: MUTATION, params: { unitId, subUnitId, cellValue: { [row]: { [column]: { s: { n } } } } } })
      const redo = change({ pattern: format })
      api.syncExecuteCommand(redo.id, redo.params as object)
      addToLastUndoStep(unitId, redo, change(null))
    }, 0)
  })
}
