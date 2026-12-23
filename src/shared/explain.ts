// "Explain this formula" in plain English, worked out from the formula itself (no model, so it cannot make things up,
// ADR-0038). Pure code with unit tests. Functions without a phrasing of their own are listed so the caller can look them
// up in the function guide.
import { columnIndex, splitSheet, tokenize, type Token } from './formulaTokens.ts'

export type Node =
  | { t: 'value'; text: string }
  | { t: 'str'; value: string }
  | { t: 'ref'; text: string }
  | { t: 'name'; text: string }
  | { t: 'err'; text: string }
  | { t: 'call'; name: string; args: (Node | null)[] }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'neg'; a: Node }
  | { t: 'pct'; a: Node }
  | { t: 'array'; text: string }

const PRECEDENCE: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5, ':': 7 }

/** The formula as a tree, or null when it cannot be read. */
export function parseFormula(formula: string): Node | null {
  const tokens = tokenize(formula)?.filter((t) => t.type !== 'space')
  if (!tokens?.length) return null
  let at = 0
  const peek = (): Token | undefined => tokens[at]
  const next = (): Token => tokens[at++]
  const fail = (): never => { throw new Error('unreadable') }

  const primary = (): Node => {
    const t = next() ?? fail()
    if (t.type === 'op' && t.text === '-') return { t: 'neg', a: expression(6) }
    if (t.type === 'op' && t.text === '+') return expression(6)
    if (t.type === 'num') return { t: 'value', text: t.text }
    if (t.type === 'str') return { t: 'str', value: t.text.slice(1, -1).replace(/""/g, '"') }
    if (t.type === 'ref') return { t: 'ref', text: t.text }
    if (t.type === 'err') return { t: 'err', text: t.text.toUpperCase() }
    if (t.type === 'name') return /^(?:true|false)$/i.test(t.text) ? { t: 'value', text: t.text.toUpperCase() } : { t: 'name', text: t.text }
    if (t.type === 'func') {
      next() // the "("
      const args: (Node | null)[] = []
      if (peek()?.text === ')') { next(); return { t: 'call', name: t.text.toUpperCase().replace(/^_XLFN\.(?:_XLWS\.)?/, ''), args } }
      for (;;) {
        args.push(peek()?.type === 'sep' || peek()?.text === ')' ? null : expression(0))
        const after = next() ?? fail()
        if (after.text === ')') break
        if (after.type !== 'sep') fail()
      }
      return { t: 'call', name: t.text.toUpperCase().replace(/^_XLFN\.(?:_XLWS\.)?/, ''), args }
    }
    if (t.text === '(') {
      const inner = expression(0)
      if (next()?.text !== ')') fail()
      return inner
    }
    if (t.text === '{') {
      let text = '{'
      for (;;) { const x = next() ?? fail(); text += x.text; if (x.text === '}') return { t: 'array', text } }
    }
    return fail()
  }

  const expression = (floor: number): Node => {
    let left = primary()
    for (;;) {
      const t = peek()
      if (t?.type === 'op' && t.text === '%') { next(); left = { t: 'pct', a: left }; continue }
      const power = t?.type === 'op' ? PRECEDENCE[t.text] : undefined
      if (power === undefined || power <= floor) return left
      next()
      left = { t: 'bin', op: t!.text, a: left, b: expression(power) }
    }
  }

  try {
    const tree = expression(0)
    return at === tokens.length ? tree : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------------------------------------
// naming references

export interface TableNames {
  /** 0-based column of the first heading. */
  firstColumn: number
  headers: string[]
  /** 1-based row of the headings, and of the last row of data. */
  headerRow: number
  lastRow: number
}

/** "the Units column (C2:C9)", "C2 (Units)" or the reference as written, using the headings of the sheet it points at. */
export function nameReference(ref: string, tables: (sheet?: string) => TableNames | undefined): string {
  const { sheet, range } = splitSheet(ref)
  const where = sheet ? ` on ${sheet}` : ''
  const table = tables(sheet)
  const header = (col: number): string => table?.headers[col - table.firstColumn]?.trim() ?? ''
  const cell = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(range)
  if (cell) {
    const col = columnIndex(cell[1])
    const row = Number(cell[2])
    const name = header(col)
    if (table && name && row === table.headerRow) return `the heading "${name}"${where}`
    const written = `${range.replace(/\$/g, '')}${where}`
    return table && name && row > table.headerRow && row <= table.lastRow ? `${written} (${name})` : written
  }
  const block = /^\$?([A-Za-z]{1,3})\$?(\d*):\$?([A-Za-z]{1,3})\$?(\d*)$/.exec(range)
  if (block) {
    const [c0, c1] = [columnIndex(block[1]), columnIndex(block[3])]
    const whole = !block[2]
    const data = table && (whole || (Number(block[2]) <= table.headerRow + 1 && Number(block[4]) >= table.lastRow))
    if (c0 === c1 && header(c0) && data) return `the ${header(c0)} column${where} (${range.replace(/\$/g, '')})`
    if (header(c0) && header(c1) && c0 !== c1) return `${range.replace(/\$/g, '')}${where} (${header(c0)} to ${header(c1)})`
    if (c0 === c1 && header(c0)) return `${range.replace(/\$/g, '')}${where} (part of ${header(c0)})`
  }
  return `${range.replace(/\$/g, '')}${where}`
}

// ---------------------------------------------------------------------------------------------------------
// phrases

const list = (parts: string[]): string => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`)
const COMPARE: Record<string, string> = { '=': 'equals', '<>': 'is not', '<': 'is less than', '>': 'is more than', '<=': 'is at most', '>=': 'is at least' }
const JOIN: Record<string, string> = { '+': 'plus', '-': 'minus', '*': 'times', '/': 'divided by', '^': 'to the power of', '&': 'joined with', ':': 'through' }
const CRITERION: Record<string, string> = { '=': 'is', '<>': 'is not', '<': 'is under', '>': 'is over', '<=': 'is at most', '>=': 'is at least' }

export interface Explanation {
  /** One or two sentences. */
  text: string
  /** Functions that have no phrasing here. */
  unknown: string[]
}

export function explainFormula(formula: string, name: (ref: string) => string): Explanation | null {
  const tree = parseFormula(formula)
  if (!tree) return null
  const unknown: string[] = []

  const say = (n: Node | null): string => {
    if (!n) return 'nothing'
    switch (n.t) {
      case 'value': return n.text
      case 'str': return n.value === '' ? 'an empty text' : `"${n.value}"`
      case 'ref': return name(n.text)
      case 'name': return `the name ${n.text}`
      case 'err': return n.text
      case 'array': return `the list ${n.text}`
      case 'neg': return `minus ${say(n.a)}`
      case 'pct': return `${say(n.a)} percent`
      case 'bin': {
        const word = COMPARE[n.op] ?? JOIN[n.op]
        const wrap = (x: Node): string => (x.t === 'bin' && (PRECEDENCE[x.op] ?? 9) < (PRECEDENCE[n.op] ?? 0) ? `(${say(x)})` : say(x))
        return `${wrap(n.a)} ${word} ${wrap(n.b)}`
      }
      case 'call': return call(n.name, n.args)
    }
  }

  /** A SUMIFS-style criterion: "is over 5", "is "North"", "is over B1". */
  const criterion = (n: Node | null): string => {
    if (!n) return 'is empty'
    if (n.t === 'str') {
      const m = /^(<>|<=|>=|=|<|>)(.*)$/.exec(n.value)
      if (m) return m[2] === '' ? (m[1] === '<>' ? 'is not empty' : m[1] === '=' ? 'is empty' : `${CRITERION[m[1]]} nothing`) : `${CRITERION[m[1]]} ${m[2]}`
      return /[*?]/.test(n.value) ? `matches "${n.value}"` : `is "${n.value}"`
    }
    if (n.t === 'bin' && n.op === '&' && n.a.t === 'str' && /^(?:<>|<=|>=|=|<|>)$/.test(n.a.value)) return `${CRITERION[n.a.value]} ${say(n.b)}`
    return `is ${say(n)}`
  }

  const pairs = (args: (Node | null)[]): string => list(Array.from({ length: Math.floor(args.length / 2) }, (_, i) => `${say(args[i * 2])} ${criterion(args[i * 2 + 1])}`))
  const exact = (n: Node | null | undefined, fallback: boolean): boolean => (n === undefined ? fallback : n === null || (n.t === 'value' && /^(?:0|FALSE)$/.test(n.text)))

  const call = (fn: string, args: (Node | null)[]): string => {
    const [a, b, c, d] = args
    const all = (): string => list(args.map(say))
    switch (fn) {
      case 'SUM': return `the total of ${all()}`
      case 'AVERAGE': return `the average of ${all()}`
      case 'MIN': return `the smallest of ${all()}`
      case 'MAX': return `the largest of ${all()}`
      case 'MEDIAN': return `the middle value of ${all()}`
      case 'PRODUCT': return `${all()} multiplied together`
      case 'COUNT': return `how many numbers there are in ${all()}`
      case 'COUNTA': return `how many filled cells there are in ${all()}`
      case 'COUNTBLANK': return `how many empty cells there are in ${all()}`
      case 'COUNTIF': return `how many cells have ${say(a)} where it ${criterion(b)}`
      case 'COUNTIFS': return `how many rows have ${pairs(args)}`
      case 'SUMIF': return `the total of ${say(c ?? a)} for the rows where ${say(a)} ${criterion(b)}`
      case 'AVERAGEIF': return `the average of ${say(c ?? a)} for the rows where ${say(a)} ${criterion(b)}`
      case 'SUMIFS': return `the total of ${say(a)} for the rows where ${pairs(args.slice(1))}`
      case 'AVERAGEIFS': return `the average of ${say(a)} for the rows where ${pairs(args.slice(1))}`
      case 'MINIFS': return `the smallest of ${say(a)} for the rows where ${pairs(args.slice(1))}`
      case 'MAXIFS': return `the largest of ${say(a)} for the rows where ${pairs(args.slice(1))}`
      case 'SUMPRODUCT': return args.length === 1 ? `the total of ${say(a)}` : `${all()} multiplied row by row, then added up`
      case 'IF': return `${say(b)} if ${say(a)}, otherwise ${args.length > 2 ? say(c) : 'FALSE'}`
      case 'IFS': return `the value for the first true test: ${list(Array.from({ length: Math.floor(args.length / 2) }, (_, i) => `${say(args[i * 2 + 1])} if ${say(args[i * 2])}`))}`
      case 'IFERROR': return `${say(a)}, or ${say(b)} if that gives an error`
      case 'IFNA': return `${say(a)}, or ${say(b)} if nothing is found`
      case 'AND': return `true only if all of these are true: ${args.map(say).join('; ')}`
      case 'OR': return `true if at least one of these is true: ${args.map(say).join('; ')}`
      case 'NOT': return `the opposite of (${say(a)})`
      case 'VLOOKUP': return `${say(a)} looked up in the first column of ${say(b)}, giving the value from its column ${say(c)}${exact(d, false) ? ' (exact match only)' : ' (closest match if it is not there: the column must be sorted)'}`
      case 'HLOOKUP': return `${say(a)} looked up in the first row of ${say(b)}, giving the value from its row ${say(c)}${exact(d, false) ? ' (exact match only)' : ' (closest match: the row must be sorted)'}`
      case 'XLOOKUP': return `the value from ${say(c)} next to ${say(a)} found in ${say(b)}${d ? `, or ${say(d)} if it is not there` : ''}`
      case 'INDEX': return args.length > 2 ? `the value in row ${say(b)}, column ${say(c)} of ${say(a)}` : `the value at position ${say(b)} of ${say(a)}`
      case 'MATCH': return `the position of ${say(a)} in ${say(b)}`
      case 'XMATCH': return `the position of ${say(a)} in ${say(b)}`
      case 'CHOOSE': return `the choice number ${say(a)} from ${list(args.slice(1).map(say))}`
      case 'ROUND': return `${say(a)} rounded to ${say(b)} decimal places`
      case 'ROUNDUP': return `${say(a)} rounded up to ${say(b)} decimal places`
      case 'ROUNDDOWN': return `${say(a)} rounded down to ${say(b)} decimal places`
      case 'INT': return `the whole-number part of ${say(a)}`
      case 'ABS': return `${say(a)} without its minus sign`
      case 'SQRT': return `the square root of ${say(a)}`
      case 'MOD': return `what is left over when ${say(a)} is divided by ${say(b)}`
      case 'CEILING': case 'CEILING.MATH': return `${say(a)} rounded up to a multiple of ${say(b ?? null)}`
      case 'FLOOR': case 'FLOOR.MATH': return `${say(a)} rounded down to a multiple of ${say(b ?? null)}`
      case 'LARGE': return `the value ranked ${say(b)} from the top of ${say(a)}`
      case 'SMALL': return `the value ranked ${say(b)} from the bottom of ${say(a)}`
      case 'RANK': case 'RANK.EQ': return `the rank of ${say(a)} among ${say(b)}`
      case 'LEN': return `the number of characters in ${say(a)}`
      case 'LEFT': return `the first ${b ? say(b) : '1'} characters of ${say(a)}`
      case 'RIGHT': return `the last ${b ? say(b) : '1'} characters of ${say(a)}`
      case 'MID': return `${say(c)} characters of ${say(a)}, starting at character ${say(b)}`
      case 'TRIM': return `${say(a)} without extra spaces`
      case 'UPPER': return `${say(a)} in capital letters`
      case 'LOWER': return `${say(a)} in small letters`
      case 'PROPER': return `${say(a)} with each word capitalised`
      case 'CONCAT': case 'CONCATENATE': return `${all()} joined together`
      case 'TEXTJOIN': return `${list(args.slice(2).map(say))} joined with ${say(a)} between them`
      case 'SUBSTITUTE': return `${say(a)} with ${say(b)} replaced by ${say(c)}`
      case 'FIND': case 'SEARCH': return `the position where ${say(a)} appears in ${say(b)}`
      case 'TEXT': return `${say(a)} written in the format ${say(b)}`
      case 'VALUE': return `${say(a)} turned into a number`
      case 'TODAY': return `today's date`
      case 'NOW': return `the date and time now`
      case 'DATE': return `the date made from year ${say(a)}, month ${say(b)} and day ${say(c)}`
      case 'YEAR': return `the year of ${say(a)}`
      case 'MONTH': return `the month of ${say(a)}`
      case 'DAY': return `the day of the month of ${say(a)}`
      case 'WEEKDAY': return `the day of the week of ${say(a)} as a number`
      case 'EOMONTH': return `the last day of the month ${say(b)} months after ${say(a)}`
      case 'EDATE': return `the date ${say(b)} months after ${say(a)}`
      case 'DATEDIF': return `the time from ${say(a)} to ${say(b)}, counted in ${say(c)}`
      case 'DAYS': return `the number of days from ${say(b)} to ${say(a)}`
      case 'WORKDAY': case 'WORKDAY.INTL': return `the date ${say(b)} working days after ${say(a)}`
      case 'NETWORKDAYS': case 'NETWORKDAYS.INTL': return `the number of working days from ${say(a)} to ${say(b)}`
      case 'UNIQUE': return `each different value of ${say(a)}, once`
      case 'SORT': return `${say(a)} sorted${c && say(c) === '-1' ? ' from largest to smallest' : ''}`
      case 'SORTBY': return `${say(a)} sorted by ${say(b)}`
      case 'FILTER': return `the rows of ${say(a)} where ${say(b)}`
      case 'SEQUENCE': return `a list of ${say(a)} numbers in order`
      case 'ROWS': return `the number of rows in ${say(a)}`
      case 'COLUMNS': return `the number of columns in ${say(a)}`
      default:
        if (!unknown.includes(fn)) unknown.push(fn)
        return `${fn} of ${args.length ? all() : 'nothing'}`
    }
  }

  const phrase = say(tree)
  return { text: `It shows ${phrase}.`, unknown }
}

/** What an error value usually means. */
export const ERROR_MEANINGS: Record<string, string> = {
  '#DIV/0!': 'it divides by zero, or by an empty cell',
  '#N/A': 'a lookup found no match',
  '#NAME?': 'it uses a function or name that is not known: check the spelling and the quotes around text',
  '#REF!': 'it points at a cell that no longer exists, for example after deleting rows',
  '#VALUE!': 'a value is the wrong kind, such as text where a number is needed',
  '#NUM!': 'a number is too large, too small or not possible',
  '#NULL!': 'two ranges that do not cross were intersected (often a missing comma)',
  '#SPILL!': 'the results need empty cells next to or below it, and something is in the way',
  '#CALC!': 'there is nothing to return, for example a FILTER with no matching rows',
}
