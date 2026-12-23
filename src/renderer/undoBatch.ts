// Several changes as one Undo step: a group for changes made together, and adding a follow-up change to the step that caused it.
import { IUndoRedoService, type IDisposable, type IMutationInfo, type Univer } from '@univerjs/core'

let injector: ReturnType<Univer['__getInjector']> | undefined
let groups = 0

export const mountUndoBatching = (univer: Univer): void => { injector = univer.__getInjector() }

/** Makes a change that follows from the last edit part of that edit's Undo step, so one Ctrl+Z takes both back. */
export function addToLastUndoStep(unitId: string, redo: IMutationInfo, undo: IMutationInfo): void {
  const last = injector?.get(IUndoRedoService).pitchTopUndoElement()
  if (!last || last.unitID !== unitId) return
  last.redoMutations.push(redo)
  last.undoMutations.push(undo)
}

/**
 * Every change made until the returned function is called becomes one Undo step, undone in reverse order (Univer's
 * "batching" undoes them first to last, so a later style change brought back the values it had seen).
 */
export function openUndoBatch(unitId: string): () => void {
  let group: IDisposable | undefined
  try {
    group = injector?.get(IUndoRedoService).beginUndoRedoGroup(unitId, `as-group-${++groups}`, 'append')
  } catch {
    group = undefined // already inside a group: the changes join it
  }
  return () => group?.dispose()
}

export function asOneUndoStep<T>(unitId: string, run: () => T): T {
  const close = openUndoBatch(unitId)
  try {
    return run()
  } finally {
    close()
  }
}
