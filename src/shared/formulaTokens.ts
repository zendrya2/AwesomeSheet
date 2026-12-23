// Splits an Excel formula into its parts, and moves its relative references the way filling down does. Pure code: used by
// fill down (ADR-0038) and by the formula explanations (explain.ts).
import { columnLetter } from './prompt.ts'

export type TokenType = 'num' | 'str' | 'ref' | 'func' | 'name' | 'op' | 'open' | 'close' | 'sep' | 'err' | 'space'

export interface Token {
  type: TokenType
  text: string
}

const SHEET = String.raw`(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!`
const CELL = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`
/** A cell, a range, whole columns (A:C) or whole rows (2:5), with a sheet name in front or not. */
const REF = new RegExp(String.raw`^(?:${SHEET})?(?:${CELL}(?::${CELL})?|\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}|\$?\d{1,7}:\$?\d{1,7})(?![\p{L}\p{N}_(!])`, 'u')
const PATTERNS: [TokenType, RegExp][] = [
  ['space', /^\s+/],
  ['str', /^"(?:[^"]|"")*"/],
  ['err', /^#(?:REF!|DIV\/0!|N\/A|NAME\?|VALUE!|NUM!|NULL!|SPILL!|CALC!)/i],
  ['ref', REF],
  ['num', /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/],
  ['func', /^[\p{L}_][\p{L}\p{N}_.]*(?=\()/u],
  ['name', /^(?:(?:'(?:[^']|'')+'|[\p{L}_][\p{L}\p{N}_.]*)!)?[\p{L}_\\][\p{L}\p{N}_.]*/u],
  ['op', /^(?:<>|<=|>=|[+\-*/^&=<>%:])/],
  ['open', /^[({]/],
  ['close', /^[)}]/],
  ['sep', /^[,;]/],
]

/** The parts of a formula (without its leading "="), or null when something in it cannot be read. */
export function tokenize(formula: string): Token[] | null {
  let rest = formula.replace(/^\s*=/, '')
  const out: Token[] = []
  while (rest) {
    const hit = PATTERNS.map(([type, re]) => ({ type, m: re.exec(rest) })).find((p) => p.m)
    if (!hit?.m) return null
    out.push({ type: hit.type, text: hit.m[0] })
    rest = rest.slice(hit.m[0].length)
  }
  return out
}

export const columnIndex = (letters: string): number => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/** The sheet name in front of a reference (unquoted), and the rest. */
export function splitSheet(ref: string): { sheet?: string; range: string } {
  const bang = ref.lastIndexOf('!')
  if (bang < 0) return { range: ref }
  const name = ref.slice(0, bang)
  return { sheet: name.startsWith("'") ? name.slice(1, -1).replace(/''/g, "'") : name, range: ref.slice(bang + 1) }
}

const MAX_ROW = 1048576
const MAX_COL = 16384

/** One end of a reference moved by whole rows and columns; null when it would leave the sheet. */
function moveEnd(end: string, rows: number, cols: number): string | null {
  const m = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(end)
  if (!m) return end
  let [, dollarCol, letters, dollarRow, digits] = m
  if (letters === '' && dollarCol === '$' && dollarRow === '') { dollarRow = '$'; dollarCol = '' } // "$2" of whole rows
  let col = letters
  if (letters && !dollarCol) {
    const i = columnIndex(letters) + cols
    if (i < 0 || i >= MAX_COL) return null
    col = columnLetter(i)
  }
  let row = digits
  if (digits && !dollarRow) {
    const i = Number(digits) + rows
    if (i < 1 || i > MAX_ROW) return null
    row = String(i)
  }
  return `${dollarCol}${col}${dollarRow}${row}`
}

/**
 * The formula as it would read `rows` further down and `cols` further right: relative references move, "$" ones stay.
 * Null when the formula cannot be read; a reference pushed off the sheet becomes #REF!.
 */
export function shiftFormula(formula: string, rows: number, cols = 0): string | null {
  const tokens = tokenize(formula)
  if (!tokens) return null
  const body = tokens.map((t) => {
    if (t.type !== 'ref') return t.text
    const bang = t.text.lastIndexOf('!')
    const sheet = t.text.slice(0, bang + 1)
    const ends = t.text.slice(bang + 1).split(':').map((e) => moveEnd(e, rows, cols))
    return ends.some((e) => e === null) ? '#REF!' : sheet + ends.join(':')
  })
  return `=${body.join('')}`
}

/** Does this formula add up cells above (col, row) in its own column, as a total at the foot of a column does? */
export function sumsAbove(formula: string, col: number, row: number): boolean {
  return !!tokenize(formula)?.some((t) => {
    if (t.type !== 'ref' || t.text.includes('!')) return false
    const m = /^\$?([A-Za-z]{1,3})\$?(\d+):\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(t.text)
    if (!m) return false
    const [c0, c1] = [columnIndex(m[1]), columnIndex(m[3])]
    const [r0, r1] = [Number(m[2]), Number(m[4])]
    return col >= c0 && col <= c1 && r1 < row && r1 > r0
  })
}

/** The table a row formula is copied down: 1-based rows of the data, 0-based columns. */
export interface FillTable {
  firstRow: number
  lastRow: number
  firstCol: number
  lastCol: number
}

/**
 * A formula written for the first data row, made safe to copy down: a range over several rows (a whole column of the table,
 * a lookup table) and a cell outside the table (a rate, a limit) are pinned with "$". References to the row itself move.
 */
export function anchorForFill(formula: string, t: FillTable): string | null {
  const tokens = tokenize(formula)
  if (!tokens) return null
  const pin = (end: string): string => end.replace(/^\$?([A-Za-z]{1,3})\$?(\d+)$/, '$$$1$$$2')
  const body = tokens.map((token) => {
    if (token.type !== 'ref' || token.text.includes('$')) return token.text
    const bang = token.text.lastIndexOf('!')
    const sheet = token.text.slice(0, bang + 1)
    const ends = token.text.slice(bang + 1).split(':')
    const cells = ends.map((e) => /^([A-Za-z]{1,3})(\d+)$/.exec(e))
    if (cells.some((c) => !c)) return token.text // whole columns and rows do not move down
    const rows = cells.map((c) => Number(c![2]))
    const cols = cells.map((c) => columnIndex(c![1]))
    const fixed = ends.length > 1
      ? rows[0] !== rows[1]
      : sheet ? rows[0] !== t.firstRow
        : rows[0] < t.firstRow || rows[0] > t.lastRow || cols[0] < t.firstCol || cols[0] > t.lastCol
    return fixed ? sheet + ends.map(pin).join(':') : token.text
  })
  return `=${body.join('')}`
}
