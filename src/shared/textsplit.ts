// "Text to Columns": split the text of each cell at delimiters. Pure functions (no DOM), shared by the dialog, the
// paste hint, the assistant and the tests.
import { inferColumn, type Typed } from './infer.ts'

export interface SplitOptions {
  /** Literal delimiter strings. "\n" is a line break (CR LF and CR count as line breaks too). */
  delimiters: string[]
  /** Treat consecutive delimiters as one (Excel's checkbox). */
  consecutiveAsOne?: boolean
  /** Text qualifier: a field that starts with it may contain delimiters; a doubled qualifier inside is one character. '' = none. */
  qualifier?: '"' | "'" | ''
  /** Trim spaces around each piece. */
  trim?: boolean
}

/** Splits one text. Always returns at least one piece. */
export function splitText(text: string, o: SplitOptions): string[] {
  const dels = [...new Set(o.delimiters.filter((d) => d.length > 0))].sort((a, b) => b.length - a.length)
  if (dels.length === 0) return [o.trim ? text.trim() : text]
  const s = dels.includes('\n') ? text.replace(/\r\n?/g, '\n') : text
  const q = o.qualifier ?? ''
  const out: string[] = []
  let field = ''
  let atStart = true
  let quoted = false
  let i = 0
  const delimAt = (k: number): string | undefined => dels.find((d) => s.startsWith(d, k))
  while (i < s.length) {
    const ch = s[i]
    if (quoted) {
      if (ch === q) {
        if (s[i + 1] === q) { field += q; i += 2; continue }
        quoted = false
        i++
        continue
      }
      field += ch
      i++
      continue
    }
    if (q && ch === q && atStart) { quoted = true; atStart = false; i++; continue }
    const d = delimAt(i)
    if (d !== undefined) {
      out.push(field)
      field = ''
      i += d.length
      atStart = true
      if (o.consecutiveAsOne) for (let e = delimAt(i); e !== undefined; e = delimAt(i)) i += e.length
      continue
    }
    field += ch
    atStart = false
    i++
  }
  out.push(field)
  return o.trim ? out.map((x) => x.trim()) : out
}

const CANDIDATES = [',', ';', '\t', '|'] as const

export interface Detected {
  delimiter: string
  /** Most common number of pieces per line. */
  columns: number
  /** Share of lines that have exactly that many pieces (0..1). */
  consistency: number
}

/**
 * Guesses the delimiter of a block of lines: the one that splits most lines into the same number (at least two) of pieces.
 * A space is only tried when none of the usual ones fits (names, "a b c").
 */
export function detectDelimiter(lines: string[], minConsistency = 0.8): Detected | null {
  const sample = lines.filter((l) => l.trim() !== '').slice(0, 200)
  if (sample.length === 0) return null
  const score = (d: string): Detected | null => {
    const counts = new Map<number, number>()
    for (const l of sample) {
      const n = splitText(l, { delimiters: [d], qualifier: '"', consecutiveAsOne: d === ' ' }).length
      counts.set(n, (counts.get(n) ?? 0) + 1)
    }
    let mode = 0
    let modeLines = 0
    for (const [n, c] of counts) if (c > modeLines || (c === modeLines && n > mode)) { mode = n; modeLines = c }
    if (mode < 2) return null
    const consistency = modeLines / sample.length
    return consistency >= minConsistency ? { delimiter: d, columns: mode, consistency } : null
  }
  let best: Detected | null = null
  for (const d of CANDIDATES) {
    const r = score(d)
    if (r && (!best || r.consistency > best.consistency + 0.001 || (Math.abs(r.consistency - best.consistency) <= 0.001 && r.columns > best.columns))) best = r
  }
  return best ?? score(' ')
}

export interface SplitResult {
  /** rows[i] = typed pieces of source cell i (no trailing empty pieces); null = leave the cell empty. */
  rows: (Typed | null)[][]
  /** Width of the widest row (number of columns the result occupies, including the source column). */
  width: number
  /** Raw text pieces, before type conversion (for the preview). */
  pieces: string[][]
}

/**
 * Splits every text. `convert` turns pieces into numbers/dates like Excel's General format; otherwise they stay text.
 * `texts[i]` may be null/empty (the result row is empty).
 */
export function splitColumn(texts: (string | null | undefined)[], o: SplitOptions & { convert?: boolean }): SplitResult {
  const pieces = texts.map((t) => {
    if (t === null || t === undefined || t === '') return []
    const p = splitText(t, o)
    while (p.length > 1 && p[p.length - 1] === '') p.pop() // a trailing delimiter must not claim another column
    return p
  })
  const rows = pieces.map((p) => p.map((x): Typed | null => (x === '' || o.convert ? null : { v: x })))
  if (o.convert) {
    // typed column by column: whether 3/4/2024 is March 4 or April 3 can only be told from the whole column
    const width = widest(pieces)
    for (let c = 0; c < width; c++) {
      const at: number[] = []
      for (let i = 0; i < pieces.length; i++) if (pieces[i][c] !== undefined && pieces[i][c] !== '') at.push(i)
      const typed = inferColumn(at.map((i) => pieces[i][c]))
      at.forEach((i, k) => { rows[i][c] = typed[k] })
    }
  }
  return { rows, pieces, width: widest(rows) }
}

/** Length of the longest row. (Math.max(...lengths) throws a RangeError from about 120,000 rows on.) */
function widest(rows: readonly (readonly unknown[])[]): number {
  let n = 0
  for (const r of rows) if (r.length > n) n = r.length
  return n
}

/** Human names for the delimiter checkboxes (also used by the assistant to read "split by semicolon"). */
export const DELIMITER_NAMES: Record<string, string> = {
  comma: ',',
  semicolon: ';',
  tab: '\t',
  space: ' ',
  'line break': '\n',
  pipe: '|',
  dash: '-',
  hyphen: '-',
  slash: '/',
  colon: ':',
  dot: '.',
  period: '.',
  underscore: '_',
}
