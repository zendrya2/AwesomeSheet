// Text -> typed cell value: what Excel's "General" conversion does when text is split, pasted or imported.
// Pure functions, no DOM and no Node APIs, so main (CSV import), the renderer (Text to Columns, clean-up tools)
// and the unit tests can all use them.
import type { CellValue } from './workbook.ts'

export interface Typed {
  v: CellValue
  /** Number format to apply (dates, times, percentages, currency); absent = General. */
  fmt?: string
}

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
const GROUPED_RE = /^([-+]?)(\d{1,3}(?:,\d{3})+)(\.\d+)?$/
const PERCENT_RE = /^([-+]?(?:\d+\.?\d*|\.\d+))%$/
const CURRENCY_RE = /^(\(|-)?\s?([$€£¥])\s?(-)?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\)?$/
// year first, so there is only one way to read it: 2024-01-05 and 2024/01/05 (the second is what Univer's TODAY() shows)
const ISO_DATE_RE = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/
const ISO_DATETIME_RE = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?$/
// year last: 1/5/2024 is January 5 in the US and May 1 almost everywhere else
const SLASH_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
const LEADING_ZERO = /^0\d$/
// dates with a month name: 5-Jan-24, 5 January 2024, Jan 5, 2024, Monday, December 21, 2026 (what the grid shows for the long date formats)
const MONTH = '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)'
const WEEKDAY = '(Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)'
// groups: 1 weekday, 2 comma after it, 3 day, 4 separator, 5 month, 6 year
const DAY_MONTH_YEAR_RE = new RegExp(`^(?:${WEEKDAY}(,?)\\s+)?(\\d{1,2})([- ])${MONTH}\\.?\\4(\\d{4}|\\d{2})$`, 'i')
// groups: 1 weekday, 2 comma after it, 3 month, 4 day, 5 comma after the day, 6 year
const MONTH_DAY_YEAR_RE = new RegExp(`^(?:${WEEKDAY}(,?)\\s+)?${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(,?)\\s+(\\d{4})$`, 'i')
const MONTH_KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
// Cheap tests that rule a pattern out before it runs (a CSV can hold millions of values, most of them plain text or numbers).
const isCurrencySymbol = (c: number): boolean => c === 36 || c === 0xa3 || c === 0xa5 || c === 0x20ac // $ £ ¥ €
const isDateSeparator = (c: number): boolean => c === 45 || c === 47 // - /
const TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s?([AaPp][Mm]))?$/

/**
 * Plain text -> value. Numbers become numbers, but identifiers must stay text: leading zeros ("007"),
 * very long digit strings (card/order numbers lose precision as doubles) and anything with spaces.
 */
export function inferValue(raw: string): CellValue {
  if (!NUMBER_RE.test(raw)) {
    if (raw === 'TRUE') return true
    if (raw === 'FALSE') return false
    return raw
  }
  const digits = raw.replace(/[^0-9]/g, '')
  if (digits.length > 15) return raw
  if (/^[-+]?0\d/.test(raw)) return raw // "007", "-012"
  const n = Number(raw)
  return Number.isFinite(n) ? n : raw
}

const decimalsOf = (s: string): number => (s.includes('.') ? s.length - s.indexOf('.') - 1 : 0)
const zeros = (n: number): string => (n > 0 ? '.' + '0'.repeat(n) : '')

/** Excel date serial (1900 system) or null when the date is invalid or before 1900-03-01 (where Excel's serials differ). */
export function dateSerial(y: number, m: number, d: number): number | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null
  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1) return null
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
  if (d > (m === 2 && leap ? 29 : DAYS_IN_MONTH[m - 1])) return null
  // days since 1970-01-01 by integer arithmetic (Howard Hinnant's days_from_civil): this runs once per date in a CSV, and a
  // Date object per call was most of the time spent reading a file with a few date columns
  const yy = m <= 2 ? y - 1 : y
  const era = Math.floor(yy / 400)
  const yoe = yy - era * 400
  const doy = Math.floor((153 * ((m + 9) % 12) + 2) / 5) + d - 1
  const serial = era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468 + 25569
  return serial >= 61 ? serial : null
}
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const timeFraction = (h: number, mi: number, s: number): number => (h * 3600 + mi * 60 + s) / 86400

/**
 * A date written with a month name. A weekday has to be the right one for the date (otherwise the text is not a date),
 * and a two-digit year follows Excel: 00-29 is 2000-2029, 30-99 is 1930-1999. The number format reproduces the text:
 * 5-Jan-24 -> d-mmm-yy, January 5, 2024 -> mmmm d, yyyy, Monday, January 5, 2024 -> dddd, mmmm d, yyyy.
 */
function monthNameDate(raw: string, weekday: string | undefined, weekdayComma: string, day: string, month: string, year: string, layout: { dayFirst: true; sep: string } | { dayFirst: false; comma: string }): Typed {
  const y = year.length === 2 ? (+year < 30 ? 2000 : 1900) + +year : +year
  const s = dateSerial(y, MONTH_KEYS.indexOf(month.slice(0, 3).toLowerCase()) + 1, +day)
  if (s === null) return { v: raw }
  if (weekday && WEEKDAY_KEYS[(s - 1) % 7] !== weekday.slice(0, 3).toLowerCase()) return { v: raw }
  const dd = LEADING_ZERO.test(day) ? 'dd' : 'd'
  const mmm = month.length > 3 && month.toLowerCase() !== 'sept' ? 'mmmm' : 'mmm'
  const yyyy = year.length === 2 ? 'yy' : 'yyyy'
  const lead = weekday ? `${weekday.length >= 6 ? 'dddd' : 'ddd'}${weekdayComma} ` : ''
  const fmt = layout.dayFirst ? `${lead}${dd}${layout.sep}${mmm}${layout.sep}${yyyy}` : `${lead}${mmm} ${dd}${layout.comma} ${yyyy}`
  return { v: s, fmt }
}

/** How the user's region writes dates and numbers: what an ambiguous 3/4/2026 means, and whether 1,5 is one and a half. */
export interface Region {
  dayFirst: boolean
  decimal: '.' | ','
}

let region: Region = { dayFirst: false, decimal: '.' }
/** Called once at start-up with the Windows region (ADR-0047). Without it, the US way is assumed. */
export const setRegion = (r: Region): void => { region = r }
export const getRegion = (): Region => region

export function regionOf(locale: string): Region {
  try {
    const parts = new Intl.DateTimeFormat(locale, { calendar: 'gregory', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(2000, 10, 22))
    const at = (type: string): number => parts.findIndex((p) => p.type === type)
    const decimal = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value === ',' ? ',' : '.'
    return { dayFirst: at('day') < at('month'), decimal }
  } catch {
    return { dayFirst: false, decimal: '.' } // not a locale name
  }
}

// 31.12.2026: written with dots, a date is always day first
const DOT_DATE_RE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/
// with a decimal comma: 12,5   1.234,56   12,5 %   € 1.234,56   12,50 €
const COMMA_RE = /^(-)?(?:([$€£¥]) ?)?(-)?(\d{1,3}(?:\.\d{3})+|\d+)(,\d+)?(?: ?([%$€£¥]))?$/

const currencyFormat = (symbol: string): string => (symbol === '$' ? '$' : `[$${symbol}-${symbol === '€' ? '407' : symbol === '£' ? '809' : '411'}]`)

/** A number written with a decimal comma (and dots between thousands), or null when the text is something else. */
function commaNumber(raw: string): Typed | null {
  const m = COMMA_RE.exec(raw)
  if (!m) return null
  const [, minus, before, minus2, whole, fraction, after] = m
  const grouped = whole.includes('.')
  const percent = after === '%'
  const symbol = before ?? (percent ? undefined : after)
  if (before && after) return null // two symbols
  if (!grouped && !fraction && !percent && !symbol) return null // a plain whole number: the usual rules (007 stays text)
  if (/^0\d/.test(whole) || (whole + (fraction ?? '')).replace(/\D/g, '').length > 15) return null
  const decimals = fraction ? fraction.length - 1 : 0
  const size = Number(whole.replace(/\./g, '') + (fraction ?? '').replace(',', '.'))
  const signed = minus || minus2 ? -size : size
  const pattern = `#,##0${zeros(decimals)}`
  if (percent) return { v: Math.round((signed / 100) * 1e12) / 1e12, fmt: `0${zeros(decimals)}%` }
  if (symbol) return { v: signed, fmt: before ? `${currencyFormat(symbol)}${pattern}` : `${pattern} ${currencyFormat(symbol)}` }
  if (grouped) return { v: signed, fmt: pattern }
  return fraction!.endsWith('0') ? { v: signed, fmt: `0${zeros(decimals)}` } : { v: signed }
}

export interface InferOptions {
  /** How "a/b/yyyy" is read: month first ('mdy'), day first ('dmy'), or not at all ('none': stays text). Default: the region's way. */
  slash?: 'mdy' | 'dmy' | 'none'
  /** false = "31.12.2026" stays text (a column where some of them are no day-first date). Default true. */
  dotted?: boolean
  /** ',' = "1,5" is one and a half and "1.234" a thousand and something. Default: the region's way. */
  decimal?: '.' | ','
  /** Show 1-digit months and days of a slash date with a leading zero (mm/dd/yyyy). Default: as the text itself does, per value. */
  pad?: boolean
  /** false = "1,234" and "$1,234" stay text. A semicolon-separated file usually writes 1,234 for one and a quarter. Default true. */
  grouping?: boolean
}

/**
 * Like inferValue, plus what Excel also converts: grouped numbers (1,234.50), percentages (12%), currency ($1,234.50,
 * ($5.00)), ISO dates (2024-01-05, 2024/01/05), date-times, dates with the year last (1/5/2024), dates with a month
 * name (5-Jan-24, Jan 5, 2024, Monday, January 5, 2024) and times (14:30, 2:30 PM). Anything ambiguous or invalid stays text. The number format that makes the cell show the same text
 * comes back in `fmt`.
 */
export function inferTyped(raw: string, opts: InferOptions = {}): Typed {
  if ((opts.decimal ?? region.decimal) === ',') {
    const written = commaNumber(raw)
    if (written) return written
  }
  if (NUMBER_RE.test(raw) || raw === 'TRUE' || raw === 'FALSE') return { v: inferValue(raw) }
  let m: RegExpExecArray | null
  const first = raw.charCodeAt(0)
  if ((first >= 65 && first <= 90) || (first >= 97 && first <= 122)) {
    // text; only a date with a month name may start with a letter ("Jan 5, 2024", "Monday, 5 January 2024")
    const last = raw.charCodeAt(raw.length - 1)
    if (raw.length > 40 || last < 48 || last > 57) return { v: raw }
    if ((m = MONTH_DAY_YEAR_RE.exec(raw))) return monthNameDate(raw, m[1], m[2], m[4], m[3], m[6], { dayFirst: false, comma: m[5] })
    if ((m = DAY_MONTH_YEAR_RE.exec(raw))) return monthNameDate(raw, m[1], m[2], m[3], m[5], m[6], { dayFirst: true, sep: m[4] })
    return { v: raw }
  }
  // only these characters can start a grouped number, percentage, currency amount, date or time: names, e-mail
  // addresses and most other text leave here without running the patterns below
  if (!/^[\d+\-.($€£¥]/.test(raw)) return { v: raw }
  const grouping = opts.grouping !== false

  if (raw.indexOf(',') > 0 && (m = GROUPED_RE.exec(raw))) {
    if (!grouping) return { v: raw }
    const n = Number(m[1] + m[2].replace(/,/g, '') + (m[3] ?? ''))
    return Number.isFinite(n) ? { v: n, fmt: '#,##0' + zeros(m[3] ? m[3].length - 1 : 0) } : { v: raw }
  }
  if (raw.charCodeAt(raw.length - 1) === 37 && (m = PERCENT_RE.exec(raw))) {
    const n = Number(m[1]) / 100
    return Number.isFinite(n) ? { v: Math.round(n * 1e12) / 1e12, fmt: '0' + zeros(decimalsOf(m[1])) + '%' } : { v: raw }
  }
  if ((isCurrencySymbol(raw.charCodeAt(0)) || isCurrencySymbol(raw.charCodeAt(1)) || isCurrencySymbol(raw.charCodeAt(2))) && (m = CURRENCY_RE.exec(raw))) {
    if (!grouping && m[4].includes(',')) return { v: raw }
    const negative = m[1] === '(' ? raw.endsWith(')') : m[1] === '-' || m[3] === '-'
    if (m[1] === '(' && !raw.endsWith(')')) return { v: raw }
    const n = Number(m[4].replace(/,/g, ''))
    const dec = decimalsOf(m[4])
    const symbol = m[2] === '$' ? '$' : `[$${m[2]}-${m[2] === '€' ? '407' : m[2] === '£' ? '809' : '411'}]`
    return Number.isFinite(n) ? { v: negative ? -n : n, fmt: `${symbol}#,##0${zeros(dec)}` } : { v: raw }
  }
  if (isDateSeparator(raw.charCodeAt(4)) && (m = ISO_DATE_RE.exec(raw))) {
    const s = dateSerial(+m[1], +m[3], +m[4])
    return s === null ? { v: raw } : { v: s, fmt: `yyyy${m[2]}mm${m[2]}dd` }
  }
  if (isDateSeparator(raw.charCodeAt(4)) && (m = ISO_DATETIME_RE.exec(raw))) {
    const s = dateSerial(+m[1], +m[3], +m[4])
    const h = +m[5]; const mi = +m[6]; const sec = m[7] === undefined ? 0 : +m[7]
    if (s === null || h > 23 || mi > 59 || sec > 59) return { v: raw }
    return { v: Math.round((s + timeFraction(h, mi, sec)) * 1e9) / 1e9, fmt: `yyyy${m[2]}mm${m[2]}dd ${m[7] === undefined ? 'hh:mm' : 'hh:mm:ss'}` }
  }
  if (raw.charCodeAt(raw.length - 5) === 47 && (m = SLASH_DATE_RE.exec(raw))) {
    const order = opts.slash ?? (region.dayFirst ? 'dmy' : 'mdy')
    if (order === 'none') return { v: raw }
    const [first, second] = [+m[1], +m[2]]
    const s = order === 'mdy' ? dateSerial(+m[3], first, second) : dateSerial(+m[3], second, first)
    if (s === null) return { v: raw }
    // 03/14/2024 must show its leading zero again, 3/14/2024 must not
    const padded = opts.pad ?? (LEADING_ZERO.test(m[1]) || LEADING_ZERO.test(m[2]))
    return { v: s, fmt: order === 'mdy' ? (padded ? 'mm/dd/yyyy' : 'm/d/yyyy') : padded ? 'dd/mm/yyyy' : 'd/m/yyyy' }
  }
  if (opts.dotted !== false && raw.charCodeAt(raw.length - 5) === 46 && (m = DOT_DATE_RE.exec(raw))) {
    const s = dateSerial(+m[3], +m[2], +m[1])
    if (s === null) return { v: raw }
    return { v: s, fmt: (opts.pad ?? (LEADING_ZERO.test(m[1]) || LEADING_ZERO.test(m[2]))) ? 'dd.mm.yyyy' : 'd.m.yyyy' }
  }
  if (raw.indexOf(':') > 0 && (m = TIME_RE.exec(raw))) {
    let h = +m[1]; const mi = +m[2]; const sec = m[3] === undefined ? 0 : +m[3]
    const ampm = m[4]?.toLowerCase()
    if (mi > 59 || sec > 59) return { v: raw }
    if (ampm) {
      if (h < 1 || h > 12) return { v: raw }
      h = (h % 12) + (ampm === 'pm' ? 12 : 0)
    } else if (h > 23) return { v: raw }
    const fmt = (m[3] === undefined ? 'h:mm' : 'h:mm:ss') + (ampm ? ' AM/PM' : '')
    return { v: Math.round(timeFraction(h, mi, sec) * 1e9) / 1e9, fmt }
  }
  if (raw.length >= 8 && raw.length <= 24 && (m = DAY_MONTH_YEAR_RE.exec(raw))) return monthNameDate(raw, undefined, '', m[3], m[5], m[6], { dayFirst: true, sep: m[4] })
  return { v: raw }
}

/**
 * inferTyped for a whole column of texts. The one thing a single cell cannot tell is whether 3/4/2024 is March 4 or
 * April 3, but a column can: a 13 in the first place means day first, a 13 in the second place means month first, and
 * a column with both (or with a date that is neither) keeps its slash dates as text rather than guess wrong.
 * With no evidence at all (every part is 12 or less) the order of the user's region is used, as Excel does.
 */
export function inferColumn(raws: readonly string[], opts: InferOptions = {}): Typed[] {
  let slash = opts.slash
  let pad = opts.pad
  if (slash === undefined || pad === undefined) {
    let anyPadded = false
    let monthFirstOnly = 0
    let dayFirstOnly = 0
    let neither = 0
    for (const raw of raws) {
      // the second slash (or dot) of a/b/yyyy is always 5 characters from the end: most values fail this test and never
      // reach a pattern
      const sep = raw.charCodeAt(raw.length - 5)
      if (sep !== 47 && sep !== 46) continue
      const m = (sep === 47 ? SLASH_DATE_RE : DOT_DATE_RE).exec(raw)
      if (!m) continue
      if (LEADING_ZERO.test(m[1]) || LEADING_ZERO.test(m[2])) anyPadded = true
      if (sep !== 47) continue // dotted dates are day first: only their zeros matter here
      const monthFirst = dateSerial(+m[3], +m[1], +m[2]) !== null
      const dayFirst = dateSerial(+m[3], +m[2], +m[1]) !== null
      if (monthFirst && !dayFirst) monthFirstOnly++
      else if (dayFirst && !monthFirst) dayFirstOnly++
      else if (!monthFirst && !dayFirst) neither++
    }
    slash ??= neither > 0 || (monthFirstOnly > 0 && dayFirstOnly > 0) ? 'none'
      : dayFirstOnly > 0 ? 'dmy' : monthFirstOnly > 0 ? 'mdy' : region.dayFirst ? 'dmy' : 'mdy'
    pad ??= anyPadded
  }
  // one dotted value that is no day-first date (12.31.2026) means the column's dots are something else
  const dotted = opts.dotted ?? raws.every((raw) => {
    const m = raw.charCodeAt(raw.length - 5) === 46 ? DOT_DATE_RE.exec(raw) : null
    return !m || dateSerial(+m[3], +m[2], +m[1]) !== null
  })
  const o = { ...opts, slash, pad, dotted }
  return raws.map((raw) => inferTyped(raw, o))
}

// ---------------------------------------------------------------------------------------------------------
// Clean-up helpers (Data > Clean up). They only change text; numbers, dates and formulas are left alone.

/** Trims both ends and collapses runs of spaces, tabs and non-breaking spaces into one space. Line breaks are kept. */
export function trimSpaces(s: string): string {
  return s.replace(/[ \t\u00A0\u2007\u202F\u3000]+/g, ' ').replace(/ ?(\r\n|\r|\n) ?/g, '$1').replace(/^ | $/g, '')
}

/** Replaces line breaks with a space and removes other control characters, then trims. */
export function cleanText(s: string): string {
  return trimSpaces(s.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001F\u007F]/g, ''))
}

/**
 * Capitalises the first letter of each word and lower-cases the rest. Like Excel's PROPER, except that an apostrophe
 * only starts a new word after a single letter (O'Brien, D'Angelo) so "don't" does not become "Don'T".
 */
export function properCase(s: string): string {
  const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1)
  // a word = letters, optionally "'" + letters; it must not directly follow a letter or digit ("3rd" stays "3rd")
  return s.toLowerCase().replace(/(?<![\p{L}\p{N}])\p{L}+(?:'\p{L}+)?/gu, (word) => {
    const [head, tail] = word.split("'")
    if (tail === undefined) return cap(head)
    return `${cap(head)}'${head.length === 1 ? cap(tail) : tail}`
  })
}

export type CleanOp = 'trim' | 'clean' | 'upper' | 'lower' | 'proper'

export function applyCleanOp(op: CleanOp, s: string): string {
  switch (op) {
    case 'trim': return trimSpaces(s)
    case 'clean': return cleanText(s)
    case 'upper': return s.toUpperCase()
    case 'lower': return s.toLowerCase()
    case 'proper': return properCase(s)
  }
}
