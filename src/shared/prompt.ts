// Prompt for the formula assistant. This is the exact format validated by the benchmark
// (ADR-0010): system prompt + sheet context first (stable, so llama.cpp can reuse its KV cache), the
// request last. Output is constrained to one raw line starting with "=" (ADR-0005 addendum).
import { COLUMN_KINDS, type ColumnKind } from './formats.ts'
import type { CellScalar, ChatRequest, FormulaRequest, SheetContext, SheetData, SheetSummary } from './api'

export const SYSTEM_PROMPT = `You are the formula assistant inside a spreadsheet app (Excel-compatible).
Reply with ONLY the formula on a single line, starting with "=". No explanation, no code fences.
Rules: use standard Excel functions and A1 references. Use the data extent given (use explicit ranges like D2:D13, not whole columns). Do not compute values yourself; write the formula.
Examples:
Request: Count the non-empty cells in column C
=COUNTA(C2:C13)
Request: Add 10% tax to the price in E3
=E3*1.1`

/** The help chat (ADR-0038): answers in words only; it never changes the sheet and never states values. */
export const CHAT_SYSTEM_PROMPT = `You are the help inside AwesomeSheet, a free desktop spreadsheet app that works much like Excel and runs offline.
Answer in plain English, briefly: a few short sentences, or numbered steps. No tables and no headings.
You cannot see the values in the user's sheet and you cannot change anything. Never calculate, count or guess a value from their data: for a result, tell them to ask the Calculation agent, which writes a formula.
What the app can do:
- Formulas like Excel; formats, colours, borders, merged cells, conditional formatting, data validation, comments, links, images.
- Data: sort, filter, find and replace, Text to Columns, Remove Duplicates, Clean up (trim spaces, capitals, text to numbers, delete empty rows), Summary table (like a pivot table), Get data from a web address.
- Insert: charts, work plans. Freeze panes. Open and save .xlsx and .csv files; open .ods files.
- File menu: Print (Ctrl+P) and Export as PDF, with paper size, fit to page, gridlines and headings. Data > Protect locks a sheet except for unlocked cells.
- The assistant box colours cells by a rule without a model: "highlight units over 100", "highlight rows where status is done", "remove highlighting".
- Data > Group (Alt+Shift+Right or Left arrow) groups rows or columns so they can be collapsed. View > Appearance picks light or dark; View > Language translates the spreadsheet's menus.
- It cannot make Excel tables (Ctrl+T) or pivot tables, run macros or open old .xls files.
- The assistant: the Calculation agent writes a formula from a request ("total units in the North region"); it can fill a column ("price times units for each row"), fill down, add a total row, explain a formula, summarise a table and tidy data ("split column A by comma", "sort by price", "make a bar chart of units by region"). The Planner drafts work plans.
If you are not sure the app can do something, say that you are not sure.`

export function buildChatPrompt(req: Pick<ChatRequest, 'question' | 'headers'>, reference = ''): string {
  const columns = req.headers.filter(Boolean).slice(0, 20).map((h) => h.replace(/\s+/g, ' ').slice(0, 40))
  return `${columns.length ? `The open sheet has these columns: ${columns.join(', ')}.\n` : ''}${reference ? `${reference}\n` : ''}Question: ${req.question.trim()}`
}

/** The model's answer as plain text: the chat shows no Markdown. */
export function plainAnswer(text: string): string {
  return text.replace(/```[a-z]*\n?/gi, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[*]\s+/gm, '- ').replace(/\n{3,}/g, '\n\n').trim()
}

/** GBNF grammar: exactly one line that starts with "=". */
export const FORMULA_GRAMMAR = 'root ::= "=" [^\\n\\r]+\n'

export function columnLetter(index: number): string {
  let n = index
  let s = ''
  do {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return s
}

const cell = (v: CellScalar): string => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').slice(0, 40))

/** Sheet names that contain anything other than letters, digits, "_" and "." (or look like a cell) need quotes. */
export function needsQuotes(name: string): boolean {
  return !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) || /^[A-Za-z]{1,3}\d+$/.test(name)
}

export function quoteSheet(name: string): string {
  return needsQuotes(name) ? `'${name.replace(/'/g, "''")}'` : name
}

const kindOf = (c: SheetData, i: number): ColumnKind | null => {
  const k = c.columnKinds?.[i]
  return k && (COLUMN_KINDS as readonly string[]).includes(k) ? (k as ColumnKind) : null
}

function describeColumns(c: SheetData): string {
  return c.headers.map((h, i) => `${columnLetter(c.firstColumn + i)}=${cell(h)}${kindOf(c, i) ? ` (${kindOf(c, i)})` : ''}`).join(' | ')
}

const hasKind = (c: SheetData, kinds: ColumnKind[]): boolean => c.headers.some((_, i) => { const k = kindOf(c, i); return !!k && kinds.includes(k) })

function describeRows(c: SheetData): string {
  return c.sampleRows.map((r, i) => `${c.headerRow + 1 + i}: ${r.map(cell).join(' | ')}`).join('\n')
}

export function buildSheetContext(c: SheetContext): string {
  const others = c.others ?? []
  let out = ''
  if (others.length > 0) out += `Active sheet: ${quoteSheet(c.sheetName ?? 'Sheet1')} (write its references without a sheet name)\n`
  out += `Columns: ${describeColumns(c)}\nData is in ${c.extent} (row ${c.headerRow} = headers, ${c.dataRows} data rows).\nFirst rows:\n${describeRows(c)}`
  if (others.length > 0) {
    out += `\nOther sheets (to use one, put its name before the range, e.g. ${quoteSheet(others[0].name)}!B2:B5):`
    for (const o of others) {
      out += `\n- ${quoteSheet(o.name)}: data in ${o.extent} (row ${o.headerRow} = headers, ${o.dataRows} data rows). Columns: ${describeColumns(o)}`
      const rows = describeRows(o)
      if (rows) out += `\n${rows}`
    }
  }
  // Only when dates exist, so the prompt of date-free sheets (and its cache prefix) is unchanged
  if ([c, ...others].some((d) => hasKind(d, ['date', 'datetime']))) {
    out += '\nColumns marked (date) hold real dates (shown here as yyyy-mm-dd). Compare them with DATE(year,month,day), e.g. ">="&DATE(2026,2,1); never write dates as text.'
  }
  return out
}

/** `reference` is the block the function wiki produced for this request (see knowledge.ts); it goes between the sheet and the request. */
export function buildUserPrompt(req: FormulaRequest, reference = ''): string {
  let p = `${buildSheetContext(req.context)}\n\n${reference ? `${reference}\n\n` : ''}Target cell: ${req.target}\nRequest: ${req.request.trim()}`
  // one formula for a whole column (ADR-0038): the app copies it down, so it must speak of this row only
  if (req.fill) p += `\nThe formula is copied down to every row: write it for row ${/\d+$/.exec(req.target)?.[0] ?? '2'} only, using the cells of that row.`
  if (req.retry) {
    p += `\nYour previous formula ${req.retry.formula} gave the error ${req.retry.error}. Write a corrected formula.`
  }
  return p
}

/** Returns the formula from the model's raw reply, or null if it is not a single "=..." line. */
export function extractFormula(raw: string | null | undefined): string | null {
  if (!raw) return null
  const line = raw.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 0)
  return line && line.startsWith('=') && line.length <= 500 ? line : null
}

/**
 * Guard rail (ADR-0010): small models often stop a range at the last *sample* row they were shown
 * (e.g. A2:E6 when the data runs to row 13). Extend such ranges to the real last data row. Works for
 * ranges on other sheets too (`Targets!B2:B4`), using that sheet's own extent (ADR-0014).
 * Skipped when the request explicitly talks about "first"/"top"/specific rows, and inside string literals.
 */
export function expandSampleRanges(
  formula: string,
  ctx: Pick<SheetContext, 'headerRow' | 'dataRows' | 'sampleRows' | 'sheetName'> & { others?: Pick<SheetSummary, 'name' | 'headerRow' | 'dataRows' | 'sampleRows'>[] },
  request: string,
): { formula: string; note?: string } {
  if (/\b(first|top|rows?\s*\d+)\b/i.test(request)) return { formula }
  const changes: string[] = []
  const unquote = (raw: string): string => (raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw)
  const dataFor = (sheet: string | null): Pick<SheetData, 'headerRow' | 'dataRows' | 'sampleRows'> | null => {
    if (sheet === null || (ctx.sheetName !== undefined && sheet.toLowerCase() === ctx.sheetName.toLowerCase())) return ctx
    return ctx.others?.find((o) => o.name.toLowerCase() === sheet.toLowerCase()) ?? null
  }
  const out = formula
    .split(/("(?:[^"]|"")*")/)
    .map((part) => {
      if (part.startsWith('"')) return part
      return part.replace(
        /((?:'(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_.]*)!)?(\$?[A-Z]{1,3}\$?)(\d+):(\$?[A-Z]{1,3}\$?)(\d+)/g,
        (m, prefix: string | undefined, c1: string, r1: string, c2: string, r2: string) => {
          const data = dataFor(prefix ? unquote(prefix.slice(0, -1)) : null)
          if (!data) return m
          const lastSample = data.headerRow + data.sampleRows.length
          const lastData = data.headerRow + data.dataRows
          if (lastData <= lastSample || Number(r2) !== lastSample || Number(r1) > data.headerRow + 1) return m
          const fixed = `${prefix ?? ''}${c1}${r1}:${c2}${lastData}`
          changes.push(`${m} → ${fixed}`)
          return fixed
        },
      )
    })
    .join('')
  return changes.length ? { formula: out, note: `Extended range to the full data: ${changes.join(', ')}` } : { formula }
}

/**
 * Guard rail (ADR-0014): small models often write `Region Targets!B2` without the quotes Excel requires for
 * names with spaces. Add them for the sheets we know about (outside string literals).
 */
export function quoteSheetNames(formula: string, sheetNames: string[]): { formula: string; note?: string } {
  const names = sheetNames.filter(needsQuotes).sort((a, b) => b.length - a.length)
  if (names.length === 0) return { formula }
  const fixedNames = new Set<string>()
  const out = formula
    .split(/("(?:[^"]|"")*")/)
    .map((part) => {
      if (part.startsWith('"')) return part
      let p = part
      for (const name of names) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const re = new RegExp(`(?<![\\w'.])${escaped}!`, 'g')
        p = p.replace(re, () => { fixedNames.add(name); return `${quoteSheet(name)}!` })
      }
      return p
    })
    .join('')
  return fixedNames.size ? { formula: out, note: `Added quotes around sheet name${fixedNames.size > 1 ? 's' : ''} ${[...fixedNames].join(', ')}` } : { formula }
}
