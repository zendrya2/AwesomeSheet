// Number-format awareness for the assistant (roadmap P2). Excel stores a date as a serial number (46027 = 2026-01-05);
// shown raw, a small model cannot tell it is a date. We tell it which columns hold dates/times/percentages/currency and
// show dates as yyyy-mm-dd in the sample rows. The spreadsheet itself is not changed.

export type ColumnKind = 'date' | 'datetime' | 'time' | 'percent' | 'currency'
export const COLUMN_KINDS: readonly ColumnKind[] = ['date', 'datetime', 'time', 'percent', 'currency']

/** Classifies an Excel number-format string; null for General, plain numbers, text and anything unrecognised. */
export function formatKind(format: string | null | undefined): ColumnKind | null {
  if (!format) return null
  // drop quoted literals, escaped characters, [colour]/[condition] blocks and padding/underscore tokens
  const f = format.split(';')[0].replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/_./g, '').replace(/\*./g, '').replace(/\[(?!h|m|s)[^\]]*\]/gi, '').toLowerCase()
  if (/%/.test(f)) return 'percent'
  const hasDate = /y|d/.test(f) || /(^|[^h])m{1,5}(?![:\w]*s)/.test(f) && /y|d/.test(f)
  const hasTime = /h|s|am\/pm|\[h/.test(f)
  if (hasDate && hasTime) return 'datetime'
  if (hasDate) return 'date'
  if (hasTime) return 'time'
  if (/[$€£¥]/.test(format.replace(/"[^"]*"/g, '')) ) return 'currency'
  return null
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Excel serial -> "yyyy-mm-dd", "yyyy-mm-dd hh:mm" or "hh:mm" (1900 date system; UTC maths so the time zone cannot shift it). */
export function serialToText(serial: number, kind: 'date' | 'datetime' | 'time'): string {
  const ms = Math.round((serial - 25569) * 86400000)
  const d = new Date(ms)
  const date = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  return kind === 'date' ? date : kind === 'time' ? time : `${date} ${time}`
}

/** Applies a column's kind to one sample value: dates/times become readable text, everything else is unchanged. */
export function displayForKind(value: string | number | boolean | null, kind: ColumnKind | null | undefined): string | number | boolean | null {
  if (typeof value !== 'number' || !kind) return value
  if (kind === 'date' || kind === 'datetime') return serialToText(value, kind)
  if (kind === 'time') return serialToText(value % 1, 'time')
  return value
}
