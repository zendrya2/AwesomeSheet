// "Check my data" (ADR-0051): what is wrong in a table, found by plain rules, and the changes that fix the findings
// the user ticks. No model and no DOM: renderer/check.ts reads the sheet, shows the findings and writes the changes.
// Nothing that could lose data or rests on a guess is ticked unless the user ticks it.
import { getRegion, inferTyped, properCase, trimSpaces, type Typed } from './infer.ts'
import { columnLetter } from './prompt.ts'

export interface CheckCell {
  v: string | number | boolean | null
  /** Number format of a number cell. */
  fmt?: string
  /** Formulas and rich text are read but never rewritten. */
  locked?: boolean
}

export interface CheckTable {
  /** One per column; '' where a column has no heading. */
  headers: string[]
  /** The rows below the headings. */
  rows: CheckCell[][]
  /** Sheet column (0-based) of the first header and sheet row (1-based) of the first data row, for naming them. */
  firstColumn: number
  firstRow: number
}

export type FindingKind = 'emptyRows' | 'duplicates' | 'spaces' | 'spelling' | 'capitals' | 'numbers' | 'dates' | 'blanks' | 'repeats'
export type DateOrder = 'dmy' | 'mdy'

export interface Finding {
  id: string
  kind: FindingKind
  col?: number
  /** Data rows (0-based) it concerns. */
  rows: number[]
  label: string
  detail?: string
  /** false = only worth knowing; there is nothing to tick. */
  fix: boolean
  /** Ticked when the list opens. */
  on: boolean
  /** A choice that goes with the fix: which spelling to keep, or how to read 3/4/2025. */
  choice?: { options: { value: string; label: string }[]; value: string }
  /** Spelling: the values that are rewritten to the chosen one. */
  variants?: string[]
  /** Spelling: offered on the strength of initials alone. */
  guess?: boolean
}

export interface Fix {
  edits: { row: number; col: number; cell: Typed }[]
  /** Data rows to delete, ascending. */
  remove: number[]
}

const CODE_HEADER = /\b(?:phone|mobile|tel|telephone|fax|zip|post ?code|postal|id|code|account|iban|card|sku|barcode|serial|ref|reference|isbn)\b|#|\bno\.?$/i
const KEY_HEADER = /email|\be mail|\bid\b|\binvoice\b|\border ?(?:no\b|number|id\b|#)|\bsku\b|\baccount\b/i
const PERSON_HEADER = /name/i
const NOT_A_PERSON = /(?:file|user|product|company|business|host|domain|sheet|column|field|brand|item|category|store|shop|model) ?name/i
/** Certainly a person's name, so that "LEE" and "KIM" are names too and not the initials of a firm. */
const GIVEN_NAME = /\b(?:first|last|sur|full|given|family|middle) ?name\b|\bsurname\b/i
/** A heading as words: "customer_id", "zipCode" and "Invoice No." read like "customer id", "zip code", "invoice no". */
const headerWords = (header: string): string => header.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[\s_.-]+/g, ' ').trim()
const NOT_A_CATEGORY = /email|\be mail|\bid\b|\bcode\b|\burl\b|\bweb|\blink\b|\bsku\b|\bref\b/i
/** Share of a column's filled cells that must be numbers (or dates) for its text to be read as such. */
const MOSTLY = 0.7

const blank = (v: CheckCell['v']): boolean => v === null || v === '' || (typeof v === 'string' && v.trim() === '')
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const isDateFormat = (fmt?: string): boolean => !!fmt && /y/i.test(fmt)
const SLASH = /^(\d{1,2})\/(\d{1,2})\/\d{4}$/

/** A cell's text as a number, a date or neither, without deciding how 3/4/2025 is read (both ways give a date). */
function reading(text: string): { kind: 'number' | 'date' | 'text'; typed: Typed } {
  const t = trimSpaces(text)
  const slash = SLASH.exec(t)
  const typed = inferTyped(t, slash ? { slash: Number(slash[1]) > 12 ? 'dmy' : Number(slash[2]) > 12 ? 'mdy' : undefined } : {})
  if (typeof typed.v !== 'number' || (typed.fmt && /h/i.test(typed.fmt) && !isDateFormat(typed.fmt))) return { kind: 'text', typed }
  return { kind: isDateFormat(typed.fmt) ? 'date' : 'number', typed }
}

/** What two rows must share to count as the same: capitals, extra spaces and how a number or date is written do not matter. */
function sameAs(c: CheckCell): string {
  if (blank(c.v)) return ''
  if (typeof c.v !== 'string') return `n${String(c.v)}`
  const r = reading(c.v)
  return r.kind === 'text' ? `s${trimSpaces(c.v).toLowerCase()}` : `n${String(r.typed.v)}`
}

/** The same value however it is spaced, capitalised or dotted: "New York", "new-york", "NEW YORK". A dot or space
 * between two digits stays, so "v1.5" is not "v15". */
const spellingKey = (s: string): string => s.toLowerCase().replace(/(?<!\d)[\s._'\u2019,-]+|[\s._'\u2019,-]+(?!\d)/g, '')
const initials = (s: string): string => {
  const words = s.trim().split(/[\s-]+/).filter(Boolean)
  return words.length > 1 ? words.map((w) => w[0]).join('').toLowerCase() : ''
}
/** Written the way people mean it: not all small letters and not all capitals. */
const mixedCase = (s: string): boolean => s !== s.toLowerCase() && s !== s.toUpperCase()

interface Column {
  col: number
  name: string
  /** The heading as words, for the rules that go by what a column is called. */
  words: string
  /** Data rows that hold anything at all (empty rows are their own finding). */
  filled: number[]
  values: CheckCell[]
}

function spaces(c: Column): Finding[] {
  const rows = c.filled.filter((r) => { const x = c.values[r]; return !x.locked && typeof x.v === 'string' && trimSpaces(x.v) !== x.v })
  return rows.length ? [{ id: `spaces:${c.col}`, kind: 'spaces', col: c.col, rows, fix: true, on: true, label: `${c.name}: remove extra spaces in ${plural(rows.length, 'cell')}` }] : []
}

function numbersAndDates(c: Column): Finding[] {
  const filled = c.filled.filter((r) => !blank(c.values[r].v))
  if (!filled.length) return []
  const numberRows: number[] = []
  const dateRows: number[] = []
  let numbers = 0
  let dates = 0
  for (const r of filled) {
    const x = c.values[r]
    if (typeof x.v === 'number') { if (isDateFormat(x.fmt)) dates++; else numbers++; continue }
    if (typeof x.v !== 'string') continue
    const got = reading(x.v)
    if (got.kind === 'date') { dates++; if (!x.locked) dateRows.push(r) }
    // "+44 ..." and "+4477..." are phone numbers, not sums
    else if (got.kind === 'number' && !x.v.trim().startsWith('+')) { numbers++; if (!x.locked) numberRows.push(r) }
  }
  const out: Finding[] = []
  if (numberRows.length && numbers / filled.length >= MOSTLY && !CODE_HEADER.test(c.words)) {
    out.push({ id: `numbers:${c.col}`, kind: 'numbers', col: c.col, rows: numberRows, fix: true, on: true, label: `${c.name}: turn ${plural(numberRows.length, 'number')} stored as text into numbers` })
  }
  if (dateRows.length && dates / filled.length >= MOSTLY) out.push(...dateFinding(c, dateRows))
  return out
}

function dateFinding(c: Column, textRows: number[]): Finding[] {
  let dayFirst = 0
  let monthFirst = 0
  let either: string | null = null
  const slashRows = new Set<number>()
  for (const r of textRows) {
    const m = SLASH.exec(trimSpaces(String(c.values[r].v)))
    if (!m) continue
    slashRows.add(r)
    const [a, b] = [Number(m[1]), Number(m[2])]
    if (a > 12) dayFirst++
    else if (b > 12) monthFirst++
    else if (a !== b) either ??= `${a}/${b}`
  }
  // written both ways in one column: the slash dates stay as they are rather than be guessed
  const mixed = dayFirst > 0 && monthFirst > 0
  const rows = mixed ? textRows.filter((r) => !slashRows.has(r)) : textRows
  if (!rows.length) return [{ id: `dates:${c.col}`, kind: 'dates', col: c.col, rows: textRows, fix: false, on: false, label: `${c.name}: some dates are written day first and some month first, so they are left as text` }]
  const finding: Finding = {
    id: `dates:${c.col}`, kind: 'dates', col: c.col, rows, fix: true, on: true,
    label: `${c.name}: turn ${plural(rows.length, 'date')} written as text into dates`,
    ...(mixed ? { detail: 'Dates like 3/4/2025 are written both ways here, so those stay as text.' } : {}),
  }
  const known: DateOrder | null = dayFirst ? 'dmy' : monthFirst ? 'mdy' : null
  if (!mixed && !known && either) {
    const [a, b] = either.split('/').map(Number)
    const month = (n: number): string => ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][n - 1]
    finding.choice = {
      options: [{ value: 'dmy', label: `${either} means ${a} ${month(b)}` }, { value: 'mdy', label: `${either} means ${month(a)} ${b}` }],
      value: getRegion().dayFirst ? 'dmy' : 'mdy',
    }
    finding.detail = 'These could be read two ways. Check the choice.'
  } else if (known) finding.choice = { options: [{ value: known, label: known === 'dmy' ? 'Read as day/month/year' : 'Read as month/day/year' }], value: known }
  return [finding]
}

function capitals(c: Column): Finding[] {
  if (!PERSON_HEADER.test(c.words) || NOT_A_PERSON.test(c.words)) return []
  const shortest = GIVEN_NAME.test(c.words) ? 3 : 4
  const rows = c.filled.filter((r) => {
    const x = c.values[r]
    if (x.locked || typeof x.v !== 'string') return false
    const t = trimSpaces(x.v)
    // one word written properly ("John van der Berg", "IBM Ltd") and the name was typed with care: leave it
    if (!/\p{L}{2}/u.test(t) || t.split(/[\s,.]+/).some(mixedCase)) return false
    // short all-capitals words are usually names of firms or initials (IBM, AJ)
    return t === t.toLowerCase() || t.length >= shortest || t.includes(' ')
  })
  return rows.length ? [{ id: `capitals:${c.col}`, kind: 'capitals', col: c.col, rows, fix: true, on: true, label: `${c.name}: use Capital First Letters in ${plural(rows.length, 'cell')} written all in capitals or small letters` }] : []
}

function spelling(c: Column): Finding[] {
  if (NOT_A_CATEGORY.test(c.words)) return []
  const text = c.filled.filter((r) => { const x = c.values[r]; return typeof x.v === 'string' && !blank(x.v) && reading(x.v).kind === 'text' })
  const filled = c.filled.filter((r) => !blank(c.values[r].v))
  if (!text.length || text.length / filled.length < MOSTLY) return []
  const groups = new Map<string, Map<string, number[]>>()
  for (const r of text) {
    const value = trimSpaces(String(c.values[r].v))
    if (value.includes('@')) return []
    const key = spellingKey(value)
    if (!key || /^\d+$/.test(key)) continue
    const group = groups.get(key) ?? new Map<string, number[]>()
    const list = group.get(value)
    if (list) list.push(r)
    else group.set(value, [r])
    groups.set(key, group)
  }
  // a column of categories: few values, each used again and again
  if (groups.size > 200 || text.length < groups.size * 2) return []
  const best = (g: Map<string, number[]>): string => [...g.keys()].sort((a, b) => Number(mixedCase(b)) - Number(mixedCase(a)) || g.get(b)!.length - g.get(a)!.length || b.length - a.length)[0]
  const out: Finding[] = []
  const finding = (id: string, variants: string[], keep: string, options: string[], rows: number[], guess: boolean): Finding => ({
    id, kind: 'spelling', col: c.col, rows: rows.sort((a, b) => a - b), fix: true, on: !guess, variants,
    label: `${c.name}: write ${variants.filter((v) => v !== keep).map((v) => `\u201C${v}\u201D`).join(', ')} as \u201C${keep}\u201D (${plural(rows.length, 'cell')})`,
    ...(guess ? { guess, detail: 'A guess from the initials: tick it only if they mean the same.' } : {}),
    choice: { options: options.map((v) => ({ value: v, label: `Keep \u201C${v}\u201D` })), value: keep },
  })
  for (const [key, group] of groups) {
    if (group.size < 2) continue
    const keep = best(group)
    const rows = [...group].filter(([v]) => v !== keep).flatMap(([, r]) => r)
    out.push(finding(`spelling:${c.col}:${key}`, [...group.keys()], keep, [...group.keys()], rows, false))
  }
  // "NY" beside "New York": offered, never ticked
  for (const [longKey, long] of groups) {
    const short = initials(best(long))
    const other = short && short !== longKey ? groups.get(short) : undefined
    if (!other) continue
    const keep = best(long)
    out.push(finding(`spelling:${c.col}:${short}>${longKey}`, [...other.keys(), keep], keep, [keep, ...other.keys()], [...other.values()].flat(), true))
  }
  return out
}

function blanks(c: Column, rowsWithData: number): Finding[] {
  const rows = c.filled.filter((r) => blank(c.values[r].v))
  if (!rows.length || rows.length === rowsWithData) return []
  const values = c.filled.filter((r) => !blank(c.values[r].v)).map((r) => c.values[r].v)
  const distinct = new Set(values.map((v) => String(v).trim().toLowerCase())).size
  // a report export writes each group's name once, down its first column
  const grouped = c.col === 0 && rows.length >= values.length
  const category = values.every((v) => typeof v === 'string') && !blank(c.values[c.filled[0]].v) && (grouped || (distinct <= 30 && values.length >= distinct * 2))
  // a column that is mostly empty (notes, a middle name) is not something to report
  if (!category && rows.length * 2 > rowsWithData) return []
  return [{
    id: `blanks:${c.col}`, kind: 'blanks', col: c.col, rows, fix: category, on: false,
    label: category ? `${c.name}: fill ${plural(rows.length, 'blank cell')} with the value above` : `${c.name}: ${plural(rows.length, 'blank cell')}`,
    ...(category ? { detail: 'Only if a blank means \u201Csame as above\u201D.' } : {}),
  }]
}

export function checkTable(table: CheckTable): Finding[] {
  const { rows, headers } = table
  const empty = rows.map((row) => row.every((c) => blank(c.v)))
  const lastData = empty.lastIndexOf(false)
  const filled = rows.map((_, r) => r).filter((r) => !empty[r])
  const rowNumber = (r: number): number => r + table.firstRow
  const listed = (list: number[]): string => `${list.length === 1 ? 'Row' : 'Rows'} ${list.slice(0, 8).map(rowNumber).join(', ')}${list.length > 8 ? '\u2026' : ''}`
  const out: Finding[] = []

  const emptyRows = rows.map((_, r) => r).filter((r) => empty[r] && r < lastData)
  if (emptyRows.length) {
    // words under a blank row, in a column of figures, are most likely the headings of a second table
    const words = (c: CheckCell): boolean => typeof c.v === 'string' && !blank(c.v) && reading(c.v).kind === 'text'
    const above = filled.filter((r) => r < emptyRows[0])
    const figures = headers.map((_, col) => {
      const cells = above.map((r) => rows[r][col]).filter((c) => !blank(c.v))
      return cells.length > 0 && cells.filter((c) => !words(c)).length / cells.length >= MOSTLY
    })
    const another = emptyRows.some((r) => !empty[r + 1] && rows[r + 1].every((c) => blank(c.v) || words(c)) && rows[r + 1].some((c, col) => figures[col] && words(c)))
    out.push({
      id: 'emptyRows', kind: 'emptyRows', rows: emptyRows, fix: true, on: !another, label: `Delete ${plural(emptyRows.length, 'empty row')}`,
      detail: another ? `${listed(emptyRows)}. What follows looks like a second table, so this is not ticked.` : listed(emptyRows),
    })
  }

  const seen = new Set<string>()
  const repeated: number[] = []
  for (const r of filled) {
    const key = JSON.stringify(rows[r].map(sameAs))
    if (seen.has(key)) repeated.push(r)
    else seen.add(key)
  }
  const repeats = new Set(repeated)
  if (repeated.length) {
    out.push({ id: 'duplicates', kind: 'duplicates', rows: repeated, fix: true, on: false, label: `Delete ${plural(repeated.length, 'row')} that ${repeated.length === 1 ? 'repeats' : 'repeat'} an earlier row`, detail: `${listed(repeated)}. Capitals and extra spaces are ignored.` })
  }

  headers.forEach((header, col) => {
    const letter = columnLetter(table.firstColumn + col)
    const words = headerWords(header)
    const column: Column = { col, words, name: header.trim() || `Column ${letter}`, filled, values: rows.map((row) => row[col] ?? { v: null }) }
    out.push(...spaces(column), ...spelling(column), ...capitals(column), ...numbersAndDates(column), ...blanks(column, filled.length))
    if (!KEY_HEADER.test(words)) return
    const counts = new Map<string, number>()
    for (const r of filled) {
      if (repeats.has(r) || blank(column.values[r].v)) continue
      const key = String(column.values[r].v).trim().toLowerCase()
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    const twice = [...counts.values()].filter((n) => n > 1).length
    if (twice) out.push({ id: `repeats:${col}`, kind: 'repeats', col, rows: [], fix: false, on: false, label: `${column.name}: ${plural(twice, 'value appears', 'values appear')} more than once in rows that differ, so nothing is removed` })
  })
  return out
}

/** The changes for the ticked findings. `picks` holds the chosen option of findings that have a choice. */
export function planFix(table: CheckTable, findings: Finding[], ticked: ReadonlySet<string>, picks: Record<string, string> = {}): Fix {
  const chosen = findings.filter((f) => f.fix && ticked.has(f.id))
  const by = (kind: FindingKind, col: number): Finding[] => chosen.filter((f) => f.kind === kind && f.col === col)
  const edits: Fix['edits'] = []
  table.headers.forEach((_, col) => {
    const trimRows = new Set(by('spaces', col).flatMap((f) => f.rows))
    const respell = new Map<string, string>()
    // the guesses come after the certain ones in the list, so one choice can build on another
    for (const f of by('spelling', col)) {
      let keep = picks[f.id] ?? f.choice!.value
      // "NY" beside "New York": keeping the long name means however it was chosen to write that name
      if (f.guess && keep === f.choice!.value) keep = respell.get(keep) ?? keep
      for (const [from, to] of respell) if (f.variants!.includes(to)) respell.set(from, keep)
      for (const v of f.variants!) respell.set(v, keep)
    }
    const proper = new Set(by('capitals', col).flatMap((f) => f.rows))
    const numberRows = new Set(by('numbers', col).flatMap((f) => f.rows))
    const date = by('dates', col)[0]
    const dateRows = new Set(date?.rows ?? [])
    const fillRows = new Set(by('blanks', col).flatMap((f) => f.rows))
    const order = (date ? picks[date.id] ?? date.choice?.value : undefined) as DateOrder | undefined

    const next: (Typed | null)[] = table.rows.map((row, r) => {
      const was = row[col] ?? { v: null }
      if (was.locked || typeof was.v !== 'string') return null
      let text = was.v
      if (trimRows.has(r)) text = trimSpaces(text)
      const spelled = respell.get(trimSpaces(text))
      if (spelled !== undefined) text = spelled
      if (proper.has(r)) text = properCase(text)
      if (numberRows.has(r) || dateRows.has(r)) {
        const typed = inferTyped(trimSpaces(text), order ? { slash: order } : {})
        if (typeof typed.v === 'number') return typed
      }
      return text === was.v ? null : { v: text }
    })

    // dates written in different ways come out in one: year-month-day, which cannot be misread
    if (date && dateRows.size) {
      const formats = new Set<string>()
      const dated = table.rows.map((row, r) => {
        const made = next[r]
        const cell = made && typeof made.v === 'number' && isDateFormat(made.fmt) ? made : typeof row[col]?.v === 'number' && isDateFormat(row[col].fmt) ? { v: row[col].v as number, fmt: row[col].fmt } : null
        if (cell) formats.add(cell.fmt!)
        return cell
      })
      if (formats.size > 1) {
        const fmt = [...formats].some((f) => /h/i.test(f)) ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd'
        dated.forEach((cell, r) => { if (cell && !table.rows[r][col].locked) next[r] = { v: cell.v, fmt } })
      }
    }
    next.forEach((cell, r) => { if (cell) edits.push({ row: r, col, cell }) })

    // a blank takes what the cell above will hold, so this comes after everything else in the column
    let above: Typed | null = null
    table.rows.forEach((row, r) => {
      const was = row[col] ?? { v: null }
      if (!blank(was.v)) above = next[r] ?? { v: was.v as Typed['v'], ...(was.fmt ? { fmt: was.fmt } : {}) }
      else if (fillRows.has(r) && above && !was.locked) edits.push({ row: r, col, cell: above })
    })
  })
  const remove = new Set(chosen.filter((f) => f.kind === 'emptyRows' || f.kind === 'duplicates').flatMap((f) => f.rows))
  return { edits, remove: [...remove].sort((a, b) => a - b) }
}
