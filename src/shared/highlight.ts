// "Highlight units over 100", "highlight the top 5 sales": which cells get which colouring rule (ADR-0046). Pure and
// unit-tested (scripts/test-highlight.mjs). The result is ordinary conditional formatting, so the engine decides which
// cells are coloured, the colour follows later changes, and the rule is saved with the file.
import { readConditions, type ConditionColumn } from './condition.ts'
import { columnLetter } from './prompt.ts'
import { resolveColumn, type HighlightColor, type Intent } from './intent.ts'
import type { FilterOp } from './summary.ts'

export const HIGHLIGHT_COLORS: Record<HighlightColor, { fill: string; text: string }> = {
  yellow: { fill: '#FFEB9C', text: '#9C5700' },
  red: { fill: '#FFC7CE', text: '#9C0006' },
  green: { fill: '#C6EFCE', text: '#006100' },
  blue: { fill: '#BDD7EE', text: '#1F4E78' },
  orange: { fill: '#FCD5B4', text: '#974706' },
  purple: { fill: '#E4DFEC', text: '#5B2C6F' },
  pink: { fill: '#F8CBE3', text: '#9C0055' },
  grey: { fill: '#D9D9D9', text: '#262626' },
}

export type HighlightIntent = Extract<Intent, { kind: 'highlight' }>
type Value = string | number | boolean | null
type Filter = { column: number; op: FilterOp; value: string | number | [number, number, number] }

/** The table as the rules see it: columns[i] is the sheet column `col + i`; values are the data rows from `row` down. */
export interface HighlightTable {
  columns: ConditionColumn[]
  row: number
  col: number
  /** Column (index into columns) of the active cell, used when the request names none. */
  active?: number
}

export type HighlightRule =
  | { type: 'number'; op: FilterOp; value: number }
  | { type: 'between'; value: number; value2: number }
  | { type: 'textEquals' | 'textContains'; value: string }
  | { type: 'rank'; bottom: boolean; percent: boolean; count: number }
  | { type: 'formula'; formula: string }

export interface HighlightPlan {
  /** [row, column, rows, columns], 0-based. A formula is written for the top-left cell of the first one. */
  ranges: [number, number, number, number][]
  rule: HighlightRule
  /** Whole rows of the table are coloured, not single cells. */
  rows: boolean
  /** How many cells (or rows) meet the rule now. */
  matched: number
  /** What was understood: "Units over 100". */
  words: string
}

const SYMBOL: Record<FilterOp, string> = { eq: '=', ne: '<>', gt: '>', ge: '>=', lt: '<', le: '<=' }
const COMPARISON = /^(?:(?:that|which) )?(?:(?:is|are) )?(?:between\b|>=|<=|<>|!=|=|>|<|at least\b|at most\b|up to\b|no (?:less|more) than\b|over\b|under\b|above\b|below\b|more than\b|less than\b|greater than\b|higher than\b|lower than\b|not equal\b|equals?\b|(?:exactly )?-?\d)/i

const quoted = (s: string): string => `"${s.replace(/"/g, '""')}"`
const dateSerial = ([y, m, d]: [number, number, number]): number => Date.UTC(y, m - 1, d) / 86400000 + 25569
const blank = (v: Value): boolean => v === null || v === undefined || String(v).trim() === ''
const numbers = (c: ConditionColumn): number[] => c.values.filter((v): v is number => typeof v === 'number')
/** A column of numbers that are not dates: what "values over 100" means when no column is named. */
const isNumeric = (c: ConditionColumn): boolean => !c.isDate && numbers(c).length > 0 && c.values.every((v) => blank(v) || typeof v === 'number')

/** True when a cell meets a condition, as the rule's formula decides it. */
export function meets(v: Value, op: FilterOp, value: string | number | [number, number, number]): boolean {
  if (Array.isArray(value) || typeof value === 'number') {
    const b = Array.isArray(value) ? dateSerial(value) : value
    if (typeof v !== 'number') return op === 'ne'
    return op === 'eq' ? v === b : op === 'ne' ? v !== b : op === 'gt' ? v > b : op === 'ge' ? v >= b : op === 'lt' ? v < b : v <= b
  }
  const same = String(v ?? '').toLowerCase() === value.toLowerCase()
  return op === 'ne' ? !same : same
}

/** The tests for one cell, written for a formula. An empty cell is not a number, so it meets no comparison. */
function testFormula(ref: string, op: FilterOp, value: string | number | [number, number, number]): string[] {
  if (typeof value === 'string') return [`${ref}${SYMBOL[op]}${quoted(value)}`]
  const right = Array.isArray(value) ? `DATE(${value.join(',')})` : String(value)
  return op === 'ne' ? [`${ref}<>${right}`] : [`ISNUMBER(${ref})`, `${ref}${SYMBOL[op]}${right}`]
}

const all = (parts: string[]): string => {
  const list = [...new Set(parts)]
  return list.length === 1 ? list[0] : `AND(${list.join(',')})`
}
const any = (parts: string[]): string => (parts.length === 1 ? parts[0] : `OR(${parts.join(',')})`)

export function planHighlight(intent: HighlightIntent, table: HighlightTable): HighlightPlan | { error: string } {
  const { columns, row, col } = table
  const n = columns[0]?.values.length ?? 0
  if (!n) return { error: 'There are no rows under the titles to highlight yet.' }
  const headers = columns.map((c) => c.header)
  const letter = (i: number): string => columnLetter(col + i)
  const rowRef = (i: number): string => `$${letter(i)}${row + 1}` // this row, always that column
  const whole = (i: number): string => `$${letter(i)}$${row + 1}:$${letter(i)}$${row + n}`
  const cells = (i: number): [number, number, number, number] => [row, col + i, n, 1]
  const tableRange = (): [number, number, number, number] => [row, col, n, columns.length]
  const rows = !!intent.rows
  const countRows = (test: (r: number) => boolean): number => Array.from({ length: n }, (_, r) => r).filter(test).length

  let named: number | undefined
  if (intent.column) {
    const at = resolveColumn(intent.column, headers, col)
    if (at === null || at < col || at >= col + columns.length) {
      return { error: 'letters' in intent.column ? `Column ${intent.column.letters} is not part of the table.` : `I could not find a column called "${intent.column.header}".` }
    }
    named = at - col
  }
  /** The one column a ranking, average or duplicate check is about. */
  const only = (numeric: boolean): number | { error: string } => {
    if (named !== undefined) return !numeric || numbers(columns[named]).length ? named : { error: `"${headers[named]}" has no numbers to compare.` }
    const fits = columns.map((c, i) => ({ c, i })).filter((x) => !numeric || isNumeric(x.c))
    if (table.active !== undefined && fits.some((x) => x.i === table.active)) return table.active
    if (fits.length === 1) return fits[0].i
    return { error: `Say which column, for example "highlight ${numeric ? 'the top 5' : 'duplicates in'} ${headers[fits[0]?.i ?? 0]}".` }
  }
  const single = (i: number, rule: HighlightRule, formula: string, match: (v: Value, r: number) => boolean, words: string): HighlightPlan => ({
    ranges: [rows ? tableRange() : cells(i)], rows,
    rule: rows ? { type: 'formula', formula } : rule,
    matched: countRows((r) => match(columns[i].values[r], r)), words,
  })

  switch (intent.test) {
    case 'top': case 'bottom': {
      const i = only(true)
      if (typeof i !== 'number') return i
      const bottom = intent.test === 'bottom'
      const sorted = numbers(columns[i]).sort((a, b) => (bottom ? a - b : b - a))
      const percent = !!intent.percent
      const count = Math.max(1, intent.count ?? 10)
      const take = Math.min(sorted.length, percent ? Math.max(1, Math.floor((sorted.length * count) / 100)) : count)
      const edge = sorted[take - 1]
      const k = percent ? `MAX(1,INT(COUNT(${whole(i)})*${count}/100))` : `MIN(${count},COUNT(${whole(i)}))`
      const formula = `AND(ISNUMBER(${rowRef(i)}),${rowRef(i)}${bottom ? '<=' : '>='}${bottom ? 'SMALL' : 'LARGE'}(${whole(i)},${k}))`
      const words = count === 1 && !percent ? `the ${bottom ? 'lowest' : 'highest'} ${headers[i]}` : `the ${bottom ? 'bottom' : 'top'} ${count}${percent ? '%' : ''} of ${headers[i]}`
      return single(i, { type: 'rank', bottom, percent, count }, formula, (v) => typeof v === 'number' && (bottom ? v <= edge : v >= edge), words)
    }
    case 'above': case 'below': {
      const i = only(true)
      if (typeof i !== 'number') return i
      const list = numbers(columns[i])
      const mean = list.reduce((a, b) => a + b, 0) / list.length
      const above = intent.test === 'above'
      const formula = `AND(ISNUMBER(${rowRef(i)}),${rowRef(i)}${above ? '>' : '<'}AVERAGE(${whole(i)}))`
      return single(i, { type: 'formula', formula }, formula, (v) => typeof v === 'number' && (above ? v > mean : v < mean), `${headers[i]} ${above ? 'above' : 'below'} average`)
    }
    case 'duplicates': {
      const i = only(false)
      if (typeof i !== 'number') return i
      const key = (v: Value): string => String(v).toLowerCase()
      const seen = new Map<string, number>()
      for (const v of columns[i].values) if (!blank(v)) seen.set(key(v), (seen.get(key(v)) ?? 0) + 1)
      const formula = `AND(${rowRef(i)}<>"",COUNTIF(${whole(i)},${rowRef(i)})>1)`
      return single(i, { type: 'formula', formula }, formula, (v) => !blank(v) && (seen.get(key(v)) ?? 0) > 1, `repeated values in ${headers[i]}`)
    }
    case 'blanks': {
      if (named !== undefined) {
        const formula = `TRIM(${rowRef(named)})=""`
        return single(named, { type: 'formula', formula }, formula, blank, `${headers[named]} is empty`)
      }
      if (rows) {
        const formula = any(columns.map((_, i) => `TRIM(${rowRef(i)})=""`))
        return { ranges: [tableRange()], rows, rule: { type: 'formula', formula }, matched: countRows((r) => columns.some((c) => blank(c.values[r]))), words: 'a cell is empty' }
      }
      return { ranges: [tableRange()], rows, rule: { type: 'formula', formula: `TRIM(${letter(0)}${row + 1})=""` }, matched: columns.reduce((sum, c) => sum + c.values.filter(blank).length, 0), words: 'the cell is empty' }
    }
    case 'contains': {
      const text = (intent.text ?? '').trim()
      if (!text) return { error: 'Say which text to look for, for example: highlight cells containing "urgent".' }
      const has = (v: Value): boolean => String(v ?? '').toLowerCase().includes(text.toLowerCase())
      const at = named !== undefined ? [named] : columns.map((_, i) => i)
      const words = `${named !== undefined ? headers[named] : 'a cell'} contains "${text}"`
      if (rows) {
        const formula = any(at.map((i) => `ISNUMBER(SEARCH(${quoted(text)},${rowRef(i)}))`))
        return { ranges: [tableRange()], rows, rule: { type: 'formula', formula }, matched: countRows((r) => at.some((i) => has(columns[i].values[r]))), words }
      }
      return { ranges: [named !== undefined ? cells(named) : tableRange()], rows, rule: { type: 'textContains', value: text }, matched: at.reduce((sum, i) => sum + columns[i].values.filter(has).length, 0), words }
    }
    case 'condition': break
    default: return { error: 'I could not tell what to highlight.' }
  }

  // ---- a condition in the user's words
  let text = (intent.condition ?? '').trim()
  if (!text) return { error: `Say which cells to highlight, for example "highlight values over 100" or "highlight rows where ${headers[0]} is ...".` }
  const between = /\bbetween\s+(\S+)\s+and\s+(\S+)$/i.exec(text)
  if (between) {
    const before = text.slice(0, between.index).trim().replace(/\s+(?:is|are)$/i, '')
    const subject = before || (named !== undefined ? headers[named] : '')
    text = subject ? `${subject} at least ${between[1]} and ${subject} at most ${between[2]}` : `at least ${between[1]} and at most ${between[2]}`
  }

  // "over 100" says nothing about a column: the one named ("column C"), or else every column of numbers
  const bare = COMPARISON.test(text)
  const parts = (): string[] => text.split(/\s+and\s+/i).map((p) => p.replace(/^(?:that|which)\s+/i, ''))
  if (bare && named !== undefined) text = parts().map((p) => `${headers[named]} ${p}`).join(' and ')
  const anyColumn = bare && named === undefined

  let filters: Filter[]
  let words: string
  let targets: number[]
  if (anyColumn) {
    targets = columns.map((c, i) => ({ c, i })).filter((x) => isNumeric(x.c)).map((x) => x.i)
    if (!targets.length) return { error: 'There is no column of numbers to compare.' }
    const read = readConditions(parts().map((p) => `Value ${p}`).join(' and '), [{ header: 'Value', values: targets.flatMap((i) => columns[i].values), isDate: false }])
    if (!read || read.filters.some((f) => typeof f.value !== 'number')) return { error: `I could not read "${text}" as a comparison. Try "highlight values over 100".` }
    filters = read.filters
    words = read.words.replace(/Value /g, 'numbers ')
  } else {
    const read = readConditions(text, columns)
    if (!read) {
      const example = columns[0].values.find((v) => !blank(v))
      return { error: `I could not match "${text}" to this table. Name a column and a value it holds, for example "highlight ${headers[0]} is ${String(example ?? '')}".` }
    }
    filters = read.filters
    words = read.words
    targets = [...new Set(filters.map((f) => f.column))]
  }

  // conditions on two different columns can only mean rows; numbers with no column named are compared cell by cell
  const asRows = rows || (!anyColumn && targets.length > 1)
  const cellMeets = (v: Value): boolean => filters.every((f) => meets(v, f.op, f.value))
  const matched = asRows
    ? countRows((r) => (anyColumn ? targets.some((i) => cellMeets(columns[i].values[r])) : filters.every((f) => meets(columns[f.column].values[r], f.op, f.value))))
    : targets.reduce((sum, i) => sum + columns[i].values.filter(cellMeets).length, 0)

  if (asRows) {
    const formula = anyColumn
      ? any(targets.map((i) => all(filters.flatMap((f) => testFormula(rowRef(i), f.op, f.value)))))
      : all(filters.flatMap((f) => testFormula(rowRef(f.column), f.op, f.value)))
    return { ranges: [tableRange()], rows: true, rule: { type: 'formula', formula }, matched, words }
  }

  // single cells: a rule of Excel's own kinds where there is one, so its list of rules reads naturally
  const [first, second] = filters
  let rule: HighlightRule
  if (filters.length === 1 && typeof first.value === 'number') rule = { type: 'number', op: first.op, value: first.value }
  else if (filters.length === 1 && typeof first.value === 'string' && first.op === 'eq') rule = { type: 'textEquals', value: first.value }
  else if (filters.length === 2 && first.op === 'ge' && second.op === 'le' && typeof first.value === 'number' && typeof second.value === 'number') {
    rule = { type: 'between', value: first.value, value2: second.value }
    words = `${anyColumn ? 'numbers' : headers[first.column]} between ${first.value} and ${second.value}`
  }
  else {
    // a formula is relative: written for the first cell, it moves along to the other columns of the rule
    const ref = targets.length > 1 ? `${letter(targets[0])}${row + 1}` : rowRef(targets[0])
    rule = { type: 'formula', formula: all(filters.flatMap((f) => testFormula(ref, f.op, f.value))) }
  }
  return { ranges: targets.map(cells), rows: false, rule, matched, words }
}
