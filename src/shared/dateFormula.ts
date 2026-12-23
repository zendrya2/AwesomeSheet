// "=A2+1" where A2 is a date: Excel shows the result as a date, the engine shows its serial number (Q35). This finds
// the cells a simple sum is made of, so the app can give the formula cell the same format. Pure and unit-tested.

export interface Term {
  /** A cell of the same sheet, "B7". */
  ref: string
  sign: 1 | -1
}

const CELL = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i

/** The cells added and taken away in a formula made only of cells and numbers, or null when it is anything else. */
export function sumTerms(formula: string): Term[] | null {
  const body = /^=\s*\+?(.+)$/s.exec(formula)?.[1]
  if (!body) return null
  const parts = body.split(/\s*([+-])\s*/)
  const terms: Term[] = []
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i].trim()
    const cell = CELL.exec(part)
    if (cell) terms.push({ ref: `${cell[1].toUpperCase()}${cell[2]}`, sign: parts[i - 1] === '-' ? -1 : 1 })
    else if (!/^\d+(?:\.\d+)?$/.test(part)) return null
  }
  return terms.length ? terms : null
}

export const isDateFormat = (format: string | null | undefined): boolean =>
  !!format && format !== 'General' && /[dmyhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))

/**
 * The format the result should take: that of the one date left over ("date + days" is a date, "date - date" a number
 * of days), or null to leave the cell alone.
 */
export function resultFormat(formula: string, formatOf: (ref: string) => string): string | null {
  let left = 0
  let format: string | null = null
  for (const term of sumTerms(formula) ?? []) {
    const f = formatOf(term.ref)
    if (!isDateFormat(f)) continue
    left += term.sign
    if (term.sign > 0) format ??= f
  }
  return left === 1 ? format : null
}
