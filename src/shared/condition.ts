// Conditions in plain English ("in 2024", "where status is done", "for North", "excluding West", "over 10"), worked out
// against the columns of a table so that a summary only counts the rows asked for. Nothing is guessed: a phrase that
// does not match the data gives null, and the caller says so. Pure functions, unit-tested (scripts/test-summary.mjs).
import type { FilterOp } from './summary.ts'

export interface ConditionColumn {
  header: string
  values: (string | number | boolean | null)[]
  /** The numbers are dates (Excel serial numbers). */
  isDate: boolean
}

export interface Condition {
  /** Index into the columns given. */
  column: number
  op: FilterOp
  value: string | number | [number, number, number]
}

export interface Conditions {
  filters: Condition[]
  /** What was understood, in words: "Date in 2024 and Region is North". */
  words: string
}

interface Found { filters: Condition[]; words: string }

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH = `(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?`
const flat = (s: unknown): string => String(s ?? '').toLowerCase().replace(/[_\-./]/g, ' ').replace(/\s+/g, ' ').trim()
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const yearOf = (serial: number): number => new Date((serial - 25569) * 86400000).getUTCFullYear()

/** Words in front of a condition that carry no meaning of their own. */
const FILLER = /^(?:(?:but|and|only|just|also|for|where|with|whose|having|when|if|that|which|the ones?|those|rows?|in|during|of|on|the)\b\s*)+/i
const TRAILING = /\s*\b(?:only|rows?|please)$/i

const OPERATORS: [RegExp, FilterOp][] = [
  [/^(?:(?:is|are) not|isn'?t|not equal(?: to)?|not|!=|<>)(?![a-z])/, 'ne'],
  [/^(?:(?:is|are) )?(?:>=|at least|no less than)(?![a-z])/, 'ge'],
  [/^(?:(?:is|are) )?(?:<=|at most|up to|no more than)(?![a-z])/, 'le'],
  [/^(?:(?:is|are) )?(?:>|over|above|more than|greater than|higher than)(?![a-z])/, 'gt'],
  [/^(?:(?:is|are) )?(?:<|under|below|less than|lower than)(?![a-z])/, 'lt'],
  [/^(?:is|are|==|=|equals?|of)(?![a-z])/, 'eq'],
]

const WORDS: Record<FilterOp, string> = { eq: 'is', ne: 'is not', gt: 'over', ge: 'at least', lt: 'under', le: 'at most' }

/** "1,200", "$5", "10%" -> numbers; anything else null. */
function numberOf(text: string): number | null {
  const m = /^[$€£]?\s*(-?\d{1,3}(?:,\d{3})+|-?\d+)(\.\d+)?\s*(%)?$/.exec(text.trim())
  if (!m) return null
  const n = Number(m[1].replace(/,/g, '') + (m[2] ?? ''))
  return m[3] ? n / 100 : n
}

function compare(column: number, header: string, op: FilterOp, value: string | number): Found {
  return { filters: [{ column, op, value }], words: `${header} ${WORDS[op]} ${value}` }
}

/** A comparison of a date column with a whole year: "after 2023" starts on 1 January 2024, so times of day count too. */
const byYear = (column: number, op: FilterOp, year: number): Condition =>
  op === 'gt' ? { column, op: 'ge', value: [year + 1, 1, 1] } : op === 'le' ? { column, op: 'lt', value: [year + 1, 1, 1] } : { column, op, value: [year, 1, 1] }

/** A whole year or month on a date column: from its first day to before the next one's. */
function period(column: number, header: string, year: number, month?: number): Found {
  const filters: Condition[] = month === undefined
    ? [byYear(column, 'ge', year), byYear(column, 'le', year)]
    : [{ column, op: 'ge', value: [year, month + 1, 1] }, { column, op: 'lt', value: month === 11 ? [year + 1, 1, 1] : [year, month + 2, 1] }]
  const name = month === undefined ? '' : `${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} `
  return { filters, words: `${header} in ${name}${year}` }
}

const has = (c: ConditionColumn, value: string | number): boolean => c.values.some((v) => (typeof value === 'number' ? v === value || flat(v) === String(value) : flat(v) === flat(value)))
/** The value as the column writes it ("north" -> "North"). */
const asWritten = (c: ConditionColumn, value: string): string | number => {
  const hit = c.values.find((v) => flat(v) === flat(value))
  return typeof hit === 'number' ? hit : hit === undefined ? value : String(hit)
}

/** A value named on its own ("North", "the north region", "status done" is handled by the column form). */
function findValue(text: string, columns: ConditionColumn[]): { column: number; value: string | number } | null {
  const exact = columns.map((c, i) => ({ c, i })).filter(({ c }) => !c.isDate && c.values.some((v) => typeof v === 'string' && flat(v) === flat(text)))
  if (exact.length === 1) return { column: exact[0].i, value: asWritten(exact[0].c, text) }
  if (exact.length > 1) return null // in two columns: which one is meant cannot be told
  // "<value> <column>": "the north region", "done status"
  for (const [i, c] of columns.entries()) {
    const m = new RegExp(`^(.+?)\\s+${escapeRe(flat(c.header))}s?$`).exec(flat(text))
    if (m && has(c, m[1])) return { column: i, value: asWritten(c, m[1]) }
  }
  return null
}

/** A year, a month, or a year with "since", "before", "after". */
function readPeriod(p: string, columns: ConditionColumn[]): Found | null {
  const dates = columns.findIndex((c) => c.isDate && c.values.some((v) => typeof v === 'number'))
  const bound = /^(?:(since|from|starting|before|after|until|through|up to) )?(?:the )?(?:year )?((?:19|20)\d\d)(?: (?:on|onwards?))?$/.exec(p)
  if (bound) {
    const [, word, digits] = bound
    const year = Number(digits)
    const yearColumn = columns.findIndex((c) => /\byear\b/.test(flat(c.header)))
    const op: FilterOp = !word ? 'eq' : word === 'before' ? 'lt' : word === 'after' ? 'gt' : /until|through|up to/.test(word) ? 'le' : 'ge'
    if (yearColumn >= 0) {
      return op !== 'eq' || has(columns[yearColumn], year) ? compare(yearColumn, columns[yearColumn].header, op, year) : null
    }
    if (dates < 0) return null
    if (op === 'eq') return period(dates, columns[dates].header, year)
    return { filters: [byYear(dates, op, year)], words: `${columns[dates].header} ${word} ${year}` }
  }
  const m = new RegExp(`^(?:the month of )?${MONTH}(?: (?:of )?((?:19|20)\\d\\d))?$`).exec(p)
  if (!m) return null
  const month = MONTHS.findIndex((x) => x.startsWith(m[1].slice(0, 3)))
  const year = m[2] ? Number(m[2]) : undefined
  const monthColumn = columns.findIndex((c) => /\bmonth\b/.test(flat(c.header)) && !c.isDate)
  if (monthColumn >= 0) {
    const c = columns[monthColumn]
    const hit = c.values.find((v) => typeof v === 'string' && (flat(v) === MONTHS[month] || flat(v) === MONTHS[month].slice(0, 3)))
    if (hit === undefined) return null
    const found = compare(monthColumn, c.header, 'eq', String(hit))
    if (year === undefined) return found
    const rest = readPeriod(String(year), columns.filter((x) => x !== c))
    // (the year's column is found among the others, so its place has to be counted again)
    if (!rest) return null
    const others = columns.map((_, i) => i).filter((i) => i !== monthColumn)
    return { filters: [...found.filters, ...rest.filters.map((f) => ({ ...f, column: others[f.column] }))], words: `${found.words} and ${rest.words}` }
  }
  if (dates < 0) return null
  const years = [...new Set(columns[dates].values.filter((v): v is number => typeof v === 'number').map(yearOf))]
  if (year === undefined && years.length !== 1) return null // "in March" of which year?
  return period(dates, columns[dates].header, year ?? years[0], month)
}

/** One condition. */
function readOne(text: string, columns: ConditionColumn[]): Found | null {
  const cleaned = text.trim().replace(/[?.!]+$/, '').replace(TRAILING, '').trim()
  const bare = cleaned.replace(FILLER, '').trim()
  if (!bare) return null
  const p = flat(bare)

  const when = readPeriod(bare.toLowerCase().replace(/\s+/g, ' '), columns)
  if (when) return when

  // "excluding West", "except the north region", "not done"
  const not = /^(?:excluding|except(?: for)?|without|other than|not(?: including| counting| in)?) (?:the )?(.+)$/i.exec(bare)
  if (not) {
    const hit = findValue(not[1], columns)
    if (hit) return { filters: [{ column: hit.column, op: 'ne', value: hit.value }], words: `${columns[hit.column].header} is not ${hit.value}` }
  }

  // "<column> <comparison> <value>", longest column name first
  const byLength = columns.map((c, i) => ({ c, i, h: flat(c.header) })).filter((x) => x.h).sort((a, b) => b.h.length - a.h.length)
  for (const { c, i, h } of byLength) {
    const m = new RegExp(`^(?:the )?${escapeRe(h)}(?:'?s)?(?![a-z0-9])`, 'i').exec(bare.toLowerCase().replace(/[_\-./](?=[a-z])/gi, ' '))
    if (!m) continue
    let rest = bare.slice(m[0].length).trim()
    let op: FilterOp = 'eq'
    for (const [re, o] of OPERATORS) {
      const hit = re.exec(rest.toLowerCase())
      if (hit) {
        op = o
        rest = rest.slice(hit[0].length).trim()
        break
      }
    }
    rest = rest.replace(/^["'“‘]|["'”’]$/g, '').trim()
    if (!rest) break
    // "date in 2026", "order date during March 2025"
    const during = c.isDate && /^(?:in|during) (.+)$/i.exec(rest)
    if (during) {
      const found = readPeriod(during[1].toLowerCase(), [c])
      if (found) return { ...found, filters: found.filters.map((f) => ({ ...f, column: i })) }
      break
    }
    const n = numberOf(rest)
    if (c.isDate) {
      if (n === null || n < 1900 || n > 2099) break
      if (op === 'ne') break
      return op === 'eq' ? period(i, c.header, n) : { filters: [byYear(i, op, n)], words: `${c.header} ${WORDS[op]} ${n}` }
    }
    if (op === 'eq' || op === 'ne') {
      if (n !== null && has(c, n)) return compare(i, c.header, op, n)
      if (has(c, rest)) return compare(i, c.header, op, asWritten(c, rest))
      break // no row has that value: better to say so than to make an empty table
    }
    if (n === null) break
    return compare(i, c.header, op, n)
  }

  const value = findValue(bare, columns)
  return value ? { filters: [{ column: value.column, op: 'eq', value: value.value }], words: `${columns[value.column].header} is ${value.value}` } : null
}

/** Several conditions joined by "and", commas or one after another ("in 2024 for North"). Null unless every part is understood. */
export function readConditions(text: string, columns: ConditionColumn[]): Conditions | null {
  const whole = readOne(text, columns)
  if (whole) return whole
  const parts = text.split(/\s+and\s+|\s*[,;]\s*|\s+(?=(?:in|for|during|where|with|without|excluding|except|since|before|after|until)\b)/i).filter((x) => x.trim())
  if (parts.length < 2) return null
  const found: Found[] = []
  for (const part of parts) {
    const one = readOne(part, columns)
    if (!one) return null
    found.push(one)
  }
  return { filters: found.flatMap((f) => f.filters), words: found.map((f) => f.words).join(' and ') }
}
