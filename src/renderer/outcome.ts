// What an operation did, in words. Buttons show it as a toast, the assistant shows it on a card.
export interface Outcome {
  ok: boolean
  message: string
  /** How many presses of Undo take it back (0 = nothing changed). */
  undoSteps: number
  /** A dialog was opened instead, because the request needed a decision. */
  dialog?: boolean
  /** Functions an explanation could not put into words: the function guide may have them. */
  lookUp?: string[]
}

export const done = (message: string, undoSteps = 1): Outcome => ({ ok: true, message, undoSteps })
export const fail = (message: string): Outcome => ({ ok: false, message, undoSteps: 0 })
/** A dialog was opened for the user to decide (the message says why). */
export const opened = (message: string): Outcome => ({ ok: true, dialog: true, undoSteps: 0, message })
