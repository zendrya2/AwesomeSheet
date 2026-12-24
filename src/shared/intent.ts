// Plain-English requests for everyday sheet operations ("split column A by comma", "remove duplicates",
// "sort by price descending"). Recognised by rules, not by the model: instant, works without a downloaded model,
// and it can never invent a number (ADR-0005). Anything not recognised returns null and goes to the model.
// The patterns are deliberately narrow: a request has to START with the operation's verb, so formula requests such as
// "total units sold in the North region" or "divide column B by column C" are never taken for an operation.
import type { ChartType } from './chart.ts'
import type { CleanOp } from './infer.ts'
import type { SummaryFn } from './summary.ts'

export type ColRef = { letters: string } | { header: string }
export type FormatKind = 'currency' | 'percent' | 'date' | 'number' | 'integer' | 'text'
export type HighlightColor = 'yellow' | 'red' | 'green' | 'blue' | 'orange' | 'purple' | 'pink' | 'grey'
export type HighlightTest = 'condition' | 'contains' | 'duplicates' | 'blanks' | 'top' | 'bottom' | 'above' | 'below' | 'column' | 'header' | 'clear'

export type Intent =
  | { kind: 'split'; column?: ColRef; delimiters?: string[] }
  | { kind: 'dedupe'; column?: ColRef }
  | { kind: 'clean'; op: CleanOp; column?: ColRef }
  | { kind: 'numbers'; column?: ColRef }
  | { kind: 'emptyRows' }
  | { kind: 'sort'; column?: ColRef; descending: boolean }
  | { kind: 'freeze'; rows: number; cols: number }
  | { kind: 'autofit' }
  | { kind: 'bold'; target: 'header' | 'column'; column?: ColRef }
  | { kind: 'format'; column?: ColRef; format: FormatKind }
  | { kind: 'filter'; on: boolean }
  /** values = what to plot (one or more columns), by = the labels along the axis (scatter: the X column). */
  | { kind: 'chart'; chart?: ChartType; values?: ColRef[]; by?: ColRef; condition?: string }
  /** value = the column to summarise, rows = the field down the side, cols = the field across the top. condition = which
   * rows to count, in the user's words ("in 2024"); it is worked out against the data (shared/condition.ts). */
  | { kind: 'summary'; fn?: SummaryFn; value?: ColRef; rows?: ColRef; cols?: ColRef; condition?: string }
  /** Plan work (ADR-0025): goal = what the user wants planned, in their words (may be empty). */
  | { kind: 'plan'; goal: string }
  // help with the sheet itself (ADR-0038), no model needed
  | { kind: 'fillDown'; to?: number }
  | { kind: 'explain'; cell?: string; formula?: string }
  | { kind: 'overview' }
  | { kind: 'totals' }
  /** Data > Check my data (ADR-0051). */
  | { kind: 'check' }
  /** Get data (ADR-0026): url = the address to read (may be empty: the dialog asks). */
  | { kind: 'getdata'; url: string }
  /** Colour cells by a rule, or take the rules off (ADR-0046). condition = which cells, in the user's words ("units over
   * 100"), worked out against the data (shared/highlight.ts); rows = colour the whole row. */
  | { kind: 'highlight'; test: HighlightTest; column?: ColRef; condition?: string; text?: string; count?: number; percent?: boolean; rows?: boolean; color?: HighlightColor }
  /** Print or Export as PDF (ADR-0041): opens the dialog. */
  | { kind: 'print'; pdf: boolean }

const norm = (s: string): string => s.toLowerCase().replace(/[_\-./]+/g, ' ').replace(/\s+/g, ' ').trim()

const PREAMBLE = /^(?:please|pls|plz|hey|hi|hello|ok|okay|now|then|also|and|so|just|kindly|go ahead and|can you(?: please)?|could you(?: please)?|would you(?: please)?|will you(?: please)?|i(?:'d| would) like(?: you)? to|i want(?: you)? to|i need(?: you)? to|let'?s|help me(?: to)?|you should|you can|try to)\b[\s,:-]*/i

/** Quotes straightened, trailing punctuation and polite openings removed; letter case is kept. */
function tidyKeepCase(request: string): string {
  let s = request.trim().replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ')
  s = s.replace(/[?!.\s]+$/, '')
  for (let i = 0; i < 5; i++) {
    const next = s.replace(PREAMBLE, '')
    if (next === s) break
    s = next
  }
  return s
}

/** Lower-case, quotes straightened, trailing punctuation and polite openings removed. */
function tidy(request: string): string {
  return tidyKeepCase(request).toLowerCase()
}

const WORD_STOP = new Set(['by', 'to', 'in', 'on', 'at', 'as', 'of', 'or', 'and', 'the', 'for', 'if', 'is', 'it', 'with', 'from', 'into', 'that', 'this', 'when', 'has', 'have', 'are', 'was', 'all', 'any', 'not', 'but', 'each', 'every', 'than', 'then', 'so', 'my', 'our', 'its', 'new', 'old', 'one', 'two', 'can', 'you', 'who', 'how', 'what', 'out', 'off', 'up', 'down', 'now', 'use', 'via', 'per'])

/** "column B", "col c" -> letters; otherwise a header mentioned by name ("the email column", "by price"). */
export function findColumn(request: string, headers: string[] = []): ColRef | undefined {
  const m = /\bcol(?:umn)?s?\s+([A-Za-z]{1,3})\b/.exec(request)
  if (m && (m[1].length === 1 || !WORD_STOP.has(m[1].toLowerCase()))) {
    const asHeader = headers.find((h) => norm(h) === norm(m[1]))
    if (asHeader !== undefined && m[1] !== m[1].toUpperCase()) return { header: asHeader }
    return { letters: m[1].toUpperCase() }
  }
  // a header named in the request: the longest one, earliest in the text
  const text = ` ${norm(request)} `
  let best: { header: string; len: number; at: number } | null = null
  for (const header of headers) {
    const h = norm(header)
    if (h.length < 2) continue
    const escaped = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const hit = new RegExp(`(?<![a-z0-9])${escaped}s?(?![a-z0-9])`).exec(text)
    if (!hit) continue
    if (!best || h.length > best.len || (h.length === best.len && hit.index < best.at)) best = { header, len: h.length, at: hit.index }
  }
  return best ? { header: best.header } : undefined
}

/** 0-based column index of a reference ("firstColumn" = index of the first header). */
export function resolveColumn(ref: ColRef, headers: string[], firstColumn = 0): number | null {
  if ('letters' in ref) {
    const n = [...ref.letters].reduce((acc, ch) => acc * 26 + ch.charCodeAt(0) - 64, 0) - 1
    return n >= 0 && n < 16384 ? n : null
  }
  const i = headers.findIndex((h) => norm(h) === norm(ref.header))
  return i < 0 ? null : firstColumn + i
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every column a phrase mentions ("units and price", "column B and column C"), in the order they appear. */
export function findColumns(text: string, headers: string[] = []): ColRef[] {
  const hits: { at: number; end: number; ref: ColRef }[] = []
  const free = (at: number, end: number): boolean => !hits.some((h) => at < h.end && end > h.at)
  const letters = /\bcol(?:umn)?s?\s+([A-Za-z]{1,3})\b/gi
  for (let m = letters.exec(text); m; m = letters.exec(text)) {
    if (m[1].length > 1 && WORD_STOP.has(m[1].toLowerCase())) continue
    const asHeader = headers.find((h) => norm(h) === norm(m[1]))
    const ref: ColRef = asHeader !== undefined && m[1] !== m[1].toUpperCase() ? { header: asHeader } : { letters: m[1].toUpperCase() }
    hits.push({ at: m.index, end: m.index + m[0].length, ref })
  }
  const flat = text.toLowerCase().replace(/[_\-./]/g, ' ')
  const named = headers
    .map((h) => ({ h, words: norm(h).split(' ').filter(Boolean) }))
    .filter((x) => x.words.join(' ').length >= 2)
    .sort((a, b) => b.words.join(' ').length - a.words.join(' ').length) // the longest name first: "unit price" before "price"
  for (const { h, words } of named) {
    const re = new RegExp(`(?<![a-z0-9])${words.map(escapeRe).join('\\s+')}s?(?![a-z0-9])`, 'g')
    for (let m = re.exec(flat); m; m = re.exec(flat)) {
      if (free(m.index, m.index + m[0].length)) hits.push({ at: m.index, end: m.index + m[0].length, ref: { header: h } })
    }
  }
  const keyOf = (r: ColRef): string => ('letters' in r ? `L${r.letters}` : `H${norm(r.header)}`)
  const out: ColRef[] = []
  for (const hit of hits.sort((a, b) => a.at - b.at)) if (!out.some((r) => keyOf(r) === keyOf(hit.ref))) out.push(hit.ref)
  return out
}

const NOISE = new Set(['the', 'a', 'an', 'all', 'of', 'my', 'our', 'total', 'totals', 'sum', 'count', 'number', 'average', 'avg', 'mean', 'min', 'max', 'minimum', 'maximum', 'highest', 'lowest', 'largest', 'smallest', 'biggest', 'each', 'every', 'amount', 'amounts', 'values', 'data', 'column', 'columns', 'field'])

/** A header that is only part of what was said: "units" for a column called "Units Sold" (only when it is unambiguous). */
function looseColumn(part: string, headers: string[]): ColRef | undefined {
  const words = norm(part).split(' ').filter((w) => w && !NOISE.has(w))
  if (words.length !== 1) return undefined
  const w = words[0].replace(/s$/, '')
  const hits = headers.filter((h) => norm(h).split(' ').some((x) => x.replace(/s$/, '') === w))
  return hits.length === 1 ? { header: hits[0] } : undefined
}

const columnsOf = (part: string, headers: string[]): ColRef[] => {
  const found = findColumns(part, headers)
  if (found.length > 0) return found
  const loose = looseColumn(part, headers)
  return loose ? [loose] : []
}

const LEADING_WORDS = /^\s*(?:of|for|showing|that shows?|which shows?|with|from|on|about|comparing|using|me|to show|to compare|that compares|the|a|an|my|our|table|report)\b\s*/i

function stripLeading(text: string): string {
  let rest = text
  for (let i = 0; i < 4; i++) {
    const m = LEADING_WORDS.exec(rest)
    if (!m) break
    rest = rest.slice(m[0].length)
  }
  return rest
}

// ---- conditions: "units by region in 2024", "sales for North by month", "... where status is done"
const CONDITION_LEAD = /,|\b(?:in|for|during|where|with|without|excluding|except|only|since|before|after|until|over|under|above|below|from|when|whose|having|if|not|other than)\b/
const CONDITION_YEAR = /\b(?:19|20)\d\d\b/
/** Words that say how to lay something out, not which rows to take ("with product across the top", "on a new sheet"). */
const LAYOUT_WORDS = /\b(?:with|and|as|in|on|at|from|of|the|a|an|across|down|top|side|columns?|rows?|each|every|per|by|for|split|broken|grouped|too|also|please|table|sheet|new|another|tab|me|us|summary|data|my|this|our|only|just|is|are|pivot|chart|graph|list|view|format|report|meeting|presentation)\b/g

/** A phrase cut into the part that names columns and the part that says which rows to take. */
function splitCondition(phrase: string, headers: string[]): { head: string; tail: string } {
  const none = { head: phrase, tail: '' }
  let masked = phrase.toLowerCase().replace(/[_\-./]/g, ' ')
  if (masked.length !== phrase.length) return none
  // column names are blanked out first: "Time in Role" is a column, not a condition
  for (const header of [...headers].sort((a, b) => b.length - a.length)) {
    const words = norm(header).split(' ').filter(Boolean)
    if (words.join(' ').length < 2) continue
    masked = masked.replace(new RegExp(`(?<![a-z0-9])${words.map(escapeRe).join('\\s+')}s?(?![a-z0-9])`, 'g'), (m) => ' '.repeat(m.length))
  }
  const lead = CONDITION_LEAD.exec(masked)
  const year = CONDITION_YEAR.exec(masked)
  // a year with nothing in front ("2024 units by region") is a condition on its own; otherwise all that follows the word
  const [start, end] = year && (!lead || year.index < lead.index) ? [year.index, year.index + year[0].length] : lead ? [lead.index, phrase.length] : [-1, -1]
  if (start < 0 || !masked.slice(start, end).replace(LAYOUT_WORDS, ' ').replace(/[^a-z0-9<>=$%]+/g, '')) return none
  return { head: `${phrase.slice(0, start)} ${phrase.slice(end)}`, tail: phrase.slice(start, end).replace(/^[\s,]+|[\s,]+$/g, '') }
}

// ---- charts: "make a bar chart of units by region", "pie chart of sales", "plot price against units"
const CHART_NOUN = '(?:chart|graph|plot|diagram)s?'
const CHART_ADJ = '(?:column|bar|line|pie|scatter|xy|x-y|area|simple|quick|new|small|big|nice|pretty|basic|horizontal|vertical|stacked|clustered|colou?rful|clean|separate|another)'
const CHART_VERBS = '(?:make|create|draw|insert|add|build|generate|produce|show|display|give|get|set up|do|put|prepare|plot|graph|chart|visuali[sz]e)'
const CHART_START = new RegExp(`^(?:${CHART_VERBS}\\b(?: me| us)?(?: (?:a|an|the|some|one))?(?: ${CHART_ADJ}){0,3} ${CHART_NOUN}\\b|(?:an? |the )?(?:${CHART_ADJ} ){0,3}${CHART_NOUN}\\b)`)
const CHART_VERB_ONLY = /^(?:plot|graph|chart|visuali[sz]e)\b/
// "show units by region as a pie chart", "turn this into a chart"
const CHART_AS = new RegExp(`^(?:show|display|make|draw|present|turn|put|give me)\\b(?: me| us)?\\s+(.*?)\\s+(?:as|in|into|using|with|on)\\s+(?:an? |the )?(?:${CHART_ADJ} ){0,3}${CHART_NOUN}$`, 'i')
const CHART_SEP = /\s+(?:by|per|for each|for every|across|against|vs\.?|versus|over|grouped by|split by|broken down by|compared (?:to|with)|with respect to)\s+/i

function chartTypeOf(s: string): ChartType | undefined {
  if (/\b(?:scatter|xy|x-y)\b/.test(s)) return 'scatter'
  if (/\bpie\b/.test(s)) return 'pie'
  if (/\bline (?:chart|graph|plot|diagram)/.test(s)) return 'line'
  if (/\bvertical bars?\b|\bcolumns? (?:chart|graph|plot|diagram)/.test(s)) return 'column'
  if (/\bbars?\b/.test(s)) return 'bar'
  return undefined
}

function parseChart(raw: string, s: string, headers: string[]): Intent | null {
  const start = CHART_START.exec(s) ?? CHART_VERB_ONLY.exec(s)
  const as = start ? null : CHART_AS.exec(raw)
  if (!start && !as) return null
  const rest = stripLeading(start ? raw.slice(start[0].length) : (as as RegExpExecArray)[1])
  const sep = CHART_SEP.exec(rest)
  const left = sep ? rest.slice(0, sep.index) : rest
  const right = sep ? rest.slice(sep.index + sep[0].length) : ''
  const [a, b] = [splitCondition(left, headers), splitCondition(right, headers)]
  const values = columnsOf(a.head, headers)
  const by = columnsOf(b.head, headers)[0]
  const chart = chartTypeOf(s) ?? (sep && /against|vs|versus/i.test(sep[0]) ? 'scatter' : undefined)
  const condition = [a.tail, b.tail].filter(Boolean).join(' and ')
  return { kind: 'chart', ...(chart ? { chart } : {}), ...(values.length ? { values } : {}), ...(by ? { by } : {}), ...(condition ? { condition } : {}) }
}

// ---- summary tables: "summarize units by region", "pivot table of sales by region and product", "average price by region"
const SUMMARY_START = [
  /^(?:summari[sz]e|tabulate|cross-?tab(?:ulate)?|pivot)\b/,
  /^(?:group|break ?down)\b(?=.*\b(?:by|per)\b)/,
  /^(?:(?:make|create|build|generate|insert|add|give|show|produce|prepare|set up|do)\b(?: me| us)?(?:\s+(?:a|an|the|new|simple|quick|basic|pivot-?style))*\s+)?(?:pivot(?: ?table)?|summary (?:table|report)|cross-?tab(?:le)?|summary(?= of\b.*\b(?:by|per)\b))\b/,
]
const SUMMARY_SEP = /\s+(?:by|per|for each|for every|across|grouped by|broken down by|split by)\s+/i
const SUMMARY_FN_WORDS: [RegExp, SummaryFn][] = [
  [/\b(?:average|averages|avg|mean)\b/, 'average'],
  [/\b(?:count|counts|number of|how many)\b/, 'count'],
  [/\b(?:minimum|min|lowest|smallest|least)\b/, 'min'],
  [/\b(?:maximum|max|highest|largest|biggest|most)\b/, 'max'],
  [/\b(?:sum|total|totals|add(?:ed)? up)\b/, 'sum'],
]
const SUMMARY_SHORT = /^(sum|total|count|average|avg|mean|minimum|min|maximum|max)\b(?: of)?\s+(.+?)\s+(by|per|for each)\s+(.+)$/i

// "average units per order" asks for one number across the orders, not for a table with a line for every order. So a
// word for a single row after "average ... per" leaves the request to the model, unless a column is called exactly that.
// The word has to end the phrase or lead into a condition ("per order in the North region"): "per sales rep" and
// "per order for each region" name a group. Words that are often the name of a group ("item", "line") are left out.
const ONE_ROW = /^(?:(?:an?|the|each|every|single)\s+)*(?:order|sale|transaction|invoice|purchase|booking|receipt|row|record|entry|unit)s?(?=\s*(?:$|[,;(])|\s+(?:in|on|at|for|from|of|with|without|within|where|during|since|until|between|before|after|over|under|above|below|excluding|including|except)\b(?!\s+(?:each|every)\b))/i

/** A column called by its whole name at the start of the phrase: "order date" or "order in March" (column "Order"). */
function startsWithColumn(phrase: string, headers: string[]): boolean {
  const flat = norm(phrase).replace(/^(?:(?:an?|the|each|every|single) )+/, '')
  return headers.some((h) => norm(h).length >= 2 && new RegExp(`^${escapeRe(norm(h))}s?(?![a-z0-9])`).test(flat))
}

const fnOf = (text: string): SummaryFn | undefined => SUMMARY_FN_WORDS.find(([re]) => re.test(text.toLowerCase()))?.[1]

function summaryFrom(fn: SummaryFn | undefined, left: string, right: string, headers: string[]): Intent {
  const [a, b] = [splitCondition(left, headers), splitCondition(right, headers)]
  const value = columnsOf(a.head, headers)[0]
  const fields = columnsOf(b.head, headers)
  const condition = [a.tail, b.tail].filter(Boolean).join(' and ')
  return { kind: 'summary', ...(fn ? { fn } : {}), ...(value ? { value } : {}), ...(fields[0] ? { rows: fields[0] } : {}), ...(fields[1] ? { cols: fields[1] } : {}), ...(condition ? { condition } : {}) }
}

function parseSummary(raw: string, s: string, headers: string[]): Intent | null {
  for (const re of SUMMARY_START) {
    const start = re.exec(s)
    if (!start) continue
    const rest = stripLeading(raw.slice(start[0].length))
    const sep = SUMMARY_SEP.exec(rest)
    return summaryFrom(fnOf(sep ? rest.slice(0, sep.index) : rest), sep ? rest.slice(0, sep.index) : rest, sep ? rest.slice(sep.index + sep[0].length) : '', headers)
  }
  // "sum units by region": only when both sides are real columns, so questions for the model are not taken over
  const short = SUMMARY_SHORT.exec(raw)
  if (short) {
    const [, word, what, separator, group] = short
    const oneNumber = fnOf(word) === 'average' && separator.toLowerCase() === 'per' && ONE_ROW.test(group) && !startsWithColumn(group, headers)
    const value = columnsOf(what, headers)[0]
    const fields = columnsOf(group, headers)
    if (!oneNumber && value && fields.length > 0) return summaryFrom(fnOf(word), what, group, headers)
  }
  return null
}

const NAMED_DELIMITERS: [RegExp, string][] = [
  [/\bcommas?\b/, ','], [/\bsemi-?colons?\b/, ';'], [/\btabs?\b/, '\t'], [/\b(?:spaces?|whitespace)\b/, ' '], [/\bpipes?\b/, '|'],
  [/\b(?:dash(?:es)?|hyphens?)\b/, '-'], [/\b(?:forward )?slash(?:es)?\b/, '/'], [/\bcolons?\b/, ':'],
  [/\b(?:periods?|dots?|full stops?)\b/, '.'], [/\bunderscores?\b/, '_'], [/\b(?:line ?breaks?|new ?lines?|carriage returns?)\b/, '\n'],
]

function delimitersFrom(s: string): string[] | undefined {
  const found: { at: number; ch: string }[] = []
  for (const [re, ch] of NAMED_DELIMITERS) {
    const m = re.exec(s)
    if (m) found.push({ at: m.index, ch })
  }
  if (found.length) return found.sort((a, b) => a.at - b.at).map((f) => f.ch)
  const quoted = /["']([^"']{1,5})["']/.exec(s)
  if (quoted) return [quoted[1]]
  const symbol = /\b(?:by|on|at|using|with|via|every|each|wherever there is an?|separated by|delimited by)\s+(?:the\s+)?(?:an?\s+)?(?:character\s+)?([^\w\s])(?:\s|$)/.exec(s)
  if (symbol) return [symbol[1]]
  if (/\bfirst\b.*\blast\b|\bfull names?\b/.test(s)) return [' ']
  return undefined
}

const FORMATS: [RegExp, FormatKind][] = [
  [/\b(?:currency|dollars?|money|usd)\b/, 'currency'],
  [/\b(?:percent(?:age)?s?|%)/, 'percent'],
  [/\bdates?\b/, 'date'],
  [/\b(?:whole numbers?|integers?)\b/, 'integer'],
  [/\b(?:plain )?text\b/, 'text'],
  [/\b(?:numbers?|decimals?)\b/, 'number'],
]

// ---- work plans: "plan the launch of our website in 6 weeks", "make a project plan for the move", "break down X into tasks"
const PLAN_VERBS = '(?:make|create|build|draft|write|prepare|generate|produce|give|put together|set up|do|develop|outline)'
const PLAN_KINDS = '(?:(?:detailed|quick|simple|short|rough|basic|high[- ]level|new) )*(?:(?:project|work|task|action|implementation|rollout|launch|event|marketing|migration|release|study|delivery) )?'
/** "the plan column", "a plan sheet": about the grid, not a request for a plan. */
const NOT_GRID = '(?!\\s+(?:column|columns|col|cell|cells|row|rows|sheet|tab|header|headers|values?|field|price|amount)\\b)'
const PLAN_REQUESTS: RegExp[] = [
  /^plan:\s*(.*)$/i,
  new RegExp(`^${PLAN_VERBS}(?: me| us)?\\s+(?:a |an |the )?${PLAN_KINDS}(?:plan|roadmap|work breakdown(?: structure)?|gantt(?: chart)?)\\b${NOT_GRID}(?:\\s+(?:for|to|of|on|about))?\\s*(.*)$`, 'i'),
  new RegExp(`^${PLAN_VERBS}(?: me| us)?\\s+(?:a |an |the )?${PLAN_KINDS}(?:schedule|timeline)\\s+(?:for|to)\\s+(.*)$`, 'i'),
  /^plan\s+(?:out\s+)?(?:for\s+)?((?:the|our|my|a|an|this|how|next)\b(?![^,]{0,30}\b(?:column|columns|col|row|rows|cell|cells)\b).*)$/i,
  /^break(?: down)?\s+(.+?)\s+(?:down )?into\s+(?:a (?:list of )?)?(?:tasks|steps|a plan|a work plan)$/i,
]

// ---- data from the web: "get data from https://…", a pasted link on its own, "get data"
const WEB_ADDRESS = /^(?:(?:get|import|load|fetch|pull|read|open|download)(?: me)?(?: the| some| this)?(?: data| json| csv| table| file)?(?: from)?\s*:?\s+)?(https?:\/\/\S+)$/i
const GET_DATA = /^(?:get|import|load|fetch|pull)(?: some)? (?:web |online |open |external )?data(?: from (?:the )?(?:web|internet|a url|a website|an api))?$/i

function parseDataRequest(raw: string): Intent | null {
  const link = WEB_ADDRESS.exec(raw)
  if (link) return { kind: 'getdata', url: link[1] }
  return GET_DATA.test(raw) ? { kind: 'getdata', url: '' } : null
}

// ---- printing: only the whole request, so that "print the total of column B" stays a question about the data
const PRINT = /^(?:print(?: (?:this|the|my))?(?: (?:sheet|spreadsheet|table|page|workbook))?|print preview|page setup)$/
const PDF = /^(?:(?:save|export|convert|print)(?: (?:this|the|my))?(?: (?:sheet|spreadsheet|table|page|workbook|it))?(?: (?:as|to|into))?(?: a)? pdf|(?:make|create)(?: me)?(?: a)? pdf(?: of (?:this|the|my) (?:sheet|spreadsheet|table|page|workbook))?|pdf)$/

// "check my data", "clean up this sheet": the whole table, not one kind of clean-up
const DATA_WORDS = '(?:data|sheet|table|spreadsheet|file|list|export)'
const CHECK_DATA = new RegExp('^(?:' + [
  `(?:check|inspect|validate|review|scan)(?: over| through)?(?: my| this| the)? ${DATA_WORDS}(?: for (?:errors|problems|mistakes|issues))?`,
  `(?:what(?:'s| is) wrong with|find (?:the )?(?:errors|problems|mistakes|issues) (?:in|with)) (?:my|this|the) ${DATA_WORDS}`,
  `(?:clean|tidy)(?: up)? (?:my|this|the) (?:${DATA_WORDS}|mess)(?: up)?`,
  '(?:clean|tidy) (?:it|this) up',
  `(?:my|this|the) ${DATA_WORDS} is (?:a )?(?:mess|messy)\\b.*`,
].join('|') + ')$')

function parsePlanRequest(raw: string): Intent | null {
  for (const re of PLAN_REQUESTS) {
    const m = re.exec(raw)
    if (m) return { kind: 'plan', goal: (m[1] ?? '').trim() }
  }
  return null
}

const EVERY_ROW = /\b(?:for|in|on|to) (?:each|every) (?:row|line|item|record|entry)\b|\b(?:each|every) row\b|\ball (?:the )?rows\b|\bper row\b|\b(?:add|make|create|insert) (?:a |an )?(?:new )?(?:[a-z]{1,20} )?column\b|\bnew column\b|\bcolumn (?:for|with|called|named)\b/

/**
 * A request for a formula on every row ("price times units for each row", "add a profit column"): the model writes the
 * formula for one row and the app fills it down. `header` is the new column's name when the request gives one.
 */
export function asksForEveryRow(request: string): { header?: string } | null {
  const s = tidyKeepCase(request)
  if (!EVERY_ROW.test(s.toLowerCase())) return null
  const name = /\bcolumn (?:called|named) "?([\p{L}][\p{L}\p{N} %_-]{0,30}?)"?(?=$| (?:for|with|that|which|=|as)\b| *[=:,])/iu.exec(s)?.[1]
    ?? /\b(?:add|make|create|insert) (?:a |an )?(?:new )?(?!new\b)([\p{L}]{2,20}) column\b/iu.exec(s)?.[1]
    ?? /^(?:(?:add|calculate|work out) )?"?([\p{L}][\p{L}\p{N} %_-]{0,30}?)"? *=/iu.exec(s)?.[1]
    ?? /\bcolumn for (?:the )?([\p{L}][\p{L}\p{N} %_-]{0,30}?)(?=$| *[=:,]| (?:that|which|=|as)\b)/iu.exec(s)?.[1]
  return name ? { header: name.trim().replace(/^./, (c) => c.toUpperCase()) } : {}
}

const HIGHLIGHT_VERB = /^(?:highlight|hi-?lite|colou?r(?: in)?|shade|conditionally format|apply (?:a )?conditional format(?:ting)? (?:to|on|for))(?![a-z])/
const HIGHLIGHT_CLEAR = /^(?:remove|clear|delete|turn off|get rid of|stop|undo)\b.*\b(?:highlight(?:ing|s|ed)?|conditional format(?:ting|s)?|colou?r(?:ing)? rules?)\b|^un-?highlight\b/
const COLOR = '(?:(?:light|pale|bright|dark) )?(red|green|yellow|blue|orange|purple|violet|pink|gr[ae]y)(?: (?:colou?r|fill|background|text))?(?![a-z])'
// "in red" anywhere; a colour on its own after the verb, after "cells"/"rows" or at the end, but not where it is a value
// ("rows where colour is red")
const COLOR_PHRASES = [
  `\\s*\\b(?:in|with|using|as)(?: an?)? ${COLOR}`,
  `^\\s*${COLOR}`,
  `(?<=\\b(?:rows?|cells?|them|it))\\s+${COLOR}`,
  `(?<!\\b(?:is|are|equals|equal to|contains?|containing|not|the)|=)\\s+${COLOR}$`,
].map((source) => new RegExp(source))

/** "highlight units over 100", "colour the rows where status is done green", "highlight the top 5 sales". */
function parseHighlight(request: string, raw: string, s: string, headers: string[]): Intent | null {
  if (HIGHLIGHT_CLEAR.test(s)) return { kind: 'highlight', test: 'clear' }
  const verb = HIGHLIGHT_VERB.exec(s)
  if (!verb || /\b(?:chart|graph|plot|tab)\b/.test(s)) return null
  let rest = s.slice(verb[0].length)
  const named = new Set(headers.flatMap((h) => [norm(h), `${norm(h)}s`]))
  let color: HighlightColor | undefined
  for (const [i, phrase] of COLOR_PHRASES.entries()) {
    const m = phrase.exec(rest)
    if (!m || (i && named.has(m[1]))) continue
    color = (m[1] === 'gray' ? 'grey' : m[1] === 'violet' ? 'purple' : m[1]) as HighlightColor
    rest = rest.slice(0, m.index) + rest.slice(m.index + m[0].length)
    break
  }
  rest = rest.trim()
  const rows = /\brows?\b/.test(rest)
  const column = findColumn(request, headers)
  const make = (test: HighlightTest, more: Partial<Extract<Intent, { kind: 'highlight' }>> = {}): Intent =>
    ({ kind: 'highlight', test, ...(column ? { column } : {}), ...(rows ? { rows } : {}), ...(color ? { color } : {}), ...more })

  if (/^(?:the )?(?:table )?(?:header|title|heading)s?(?: rows?| cells?)?$/.test(rest)) return { kind: 'highlight', test: 'header', ...(color ? { color } : {}) }

  // what is being coloured is not part of the condition ("all the cells where ..."), unless a column has that name
  let body = rest.replace(/^(?:(?:all|any|every|each|the|those|these|of|only|just|me) )+/, '')
  body = body.replace(/^(?:(?:whole|entire|full) )?(rows?|cells?|values?|entries|records|lines|ones|numbers?)(?![a-z])/, (hit, word) => (named.has(word) ? hit : '')).trim()

  const contains = /\b(?:contain(?:s|ing)?|includes?|including|mention(?:s|ing)?|(?:with|has|have|having) the (?:word|text|phrase))\b:?\s*/i.exec(raw)
  if (contains) {
    let text = raw.slice(contains.index + contains[0].length).replace(new RegExp(`\\s+(?:in|with|using|as)(?: an?)? ${COLOR}$`, 'i'), '')
    text = text.replace(/\s+in (?:the )?column [a-z]{1,3}$/i, '').trim().replace(/^["']|["']$/g, '')
    for (const h of headers) if (text.toLowerCase().endsWith(` in ${h.toLowerCase()}`)) text = text.slice(0, -(h.length + 4))
    return make('contains', { text })
  }
  if (/\b(?:duplicat(?:e|es|ed|ion)|repeated)\b/.test(body)) return make('duplicates')
  if (/\b(?:blank|blanks|empty|missing)\b/.test(body)) return make('blanks')
  const sign = /\b(negative|positive)\b/.exec(body)
  if (sign) return make('condition', { condition: sign[1] === 'negative' ? 'under 0' : 'over 0' })
  const average = /\b(above|over|greater than|higher than|more than|bigger than|larger than|below|under|less than|lower than|smaller than)(?: the)? (?:average|mean)\b/.exec(body)
  if (average) return make(/^(?:below|under|less|lower|smaller)/.test(average[1]) ? 'below' : 'above')
  const rank = /^(top|highest|largest|biggest|maximum|max|best|bottom|lowest|smallest|minimum|min|worst)\b(?:\s+(\d{1,4})\b)?(\s*%| percent\b)?/.exec(body)
  if (rank && !/\b(?:over|under|above|below|than|is|are)\b|[<>=]/.test(body)) {
    const by = /\bby (?:the )?(.+)$/.exec(body)
    const ranked = by ? findColumn(by[1], headers) : column
    return make(/^(?:bottom|lowest|smallest|minimum|min|worst)$/.test(rank[1]) ? 'bottom' : 'top', {
      count: rank[2] ? Number(rank[2]) : /^(?:top|bottom)$/.test(rank[1]) ? 10 : 1,
      ...(rank[3] ? { percent: true } : {}), ...(ranked ? { column: ranked } : {}), ...(by ? { rows: true } : {}),
    })
  }
  if (/^(?:column [a-z]{1,3}|[a-z]{1,3} column)$/.test(body) || named.has(body) || named.has(body.replace(/ column$/, ''))) return make('column')

  let condition = body
    .replace(/\b(?:is )?greater than or equal to\b/, '>=').replace(/\b(?:is )?less than or equal to\b/, '<=')
    .replace(/\b(?:bigger|larger) than\b/, 'greater than').replace(/\bsmaller than\b/, 'less than').replace(/\bequal to\b/, 'equals')
    .replace(/\b(?:that|which) (?=(?:is|are)\b)/g, '')
  if (column && 'letters' in column) condition = condition.replace(/(?:\s*\b(?:in|of))?\s*\b(?:the )?col(?:umn)? [a-z]{1,3}\b/, ' ').trim()
  // "values over 100 in units": the column is said last
  if (column && 'header' in column && /^(?:is |are )?(?:[<>=]|at |over|under|above|below|more|less|greater|higher|lower|between|-?\d)/.test(condition)) {
    condition = condition.replace(new RegExp(`\\s+(?:in|of) (?:the )?${escapeRe(norm(column.header))}(?: column)?$`), '')
  }
  return make('condition', { condition: condition.replace(/\s+/g, ' ').trim() })
}

/** Fill down, explain, the overview of a table and a totals row. */
function parseHelper(raw: string, s: string): Intent | null {
  const written = /^(?:explain|describe|what does)\s+(=.+?)(?:\s+(?:do|mean|calculate))?$/i.exec(raw)
  if (written) return { kind: 'explain', formula: written[1] }
  const cell = /\b(?:cell )?([a-z]{1,3}[1-9]\d{0,6})\b/.exec(s)?.[1]?.toUpperCase()
  const explain = (): Intent => ({ kind: 'explain', ...(cell ? { cell } : {}) })
  if (/^(?:explain|describe)(?: to me)?(?: (?:this|that|the|my))?(?: (?:formula|cell|calculation|error))?(?: (?:in|at|of))?(?: (?:cell )?[a-z]{1,3}\d{1,7})?$/.test(s)) return explain()
  if (/^(?:what|how) (?:does|is) (?:this|that|the|my) (?:formula|calculation)(?: (?:in|at) (?:cell )?[a-z]{1,3}\d{1,7})?(?: (?:do|doing|mean|calculate|for|work))?$/.test(s)) return explain()
  if (/^(?:what|how) (?:does|do) (?:this|it|(?:cell )?[a-z]{1,3}\d{1,7}) (?:do|mean|calculate|work)(?: here)?$/.test(s)) return explain()
  if (/^why (?:is|does|am i|do i|do we)\b.*(?:#(?:ref|div|n\/a|name|value|num|null|spill|calc)|\berror\b)/.test(s)) return explain()

  if (/^(?:summari[sz]e|describe|profile|analy[sz]e|give me (?:an? )?(?:quick )?(?:overview|summary) of|show (?:me )?(?:an? )?overview of|overview of|what(?:'s| is) in)\s+(?:this|the|my)\s+(?:whole )?(?:table|data|sheet|spreadsheet|dataset|file)$/.test(s)
    || /^(?:(?:data|table|sheet) )?overview$/.test(s)) return { kind: 'overview' }

  if (/^(?:fill|copy|drag|extend|repeat|apply)(?: (?:it|this|that|the|my))?(?: formula)?(?: all the way)? down\b(?!.*\bcolumns?\b)/.test(s)
    || /^(?:fill|copy|extend|apply|use)(?: (?:it|this|that|the|my))?(?: formula)? (?:to|for|in|down) (?:all|every|each|the other|the remaining|the rest of the)(?: the)? (?:rows?|cells?)(?: below)?$/.test(s)) {
    const to = /\b(?:to|until|through) row (\d{1,7})$/.exec(s)?.[1]
    return { kind: 'fillDown', ...(to ? { to: Number(to) } : {}) }
  }

  if (/^(?:add|insert|put|create|make)(?: (?:a|the))? (?:totals?|sums?)(?: (?:row|line))?(?: (?:at the bottom|below|under(?: the (?:table|data))?|to (?:the )?(?:table|data|bottom|columns)))?$/.test(s)) return { kind: 'totals' }
  return null
}

export function parseIntent(request: string, headers: string[] = []): Intent | null {
  if (!request.trim() || request.length > 2000) return null
  // a web address keeps its punctuation, so it is matched before the request is tidied
  const address = parseDataRequest(request.trim()) ?? parseDataRequest(tidyKeepCase(request))
  if (address) return address
  if (request.length > 1000) return null
  // a work plan needs no data on the sheet, and its description may be long
  const planned = parsePlanRequest(tidyKeepCase(request))
  if (planned) return planned
  if (request.length > 300) return null
  const s = tidy(request)
  if (PRINT.test(s)) return { kind: 'print', pdf: false }
  if (PDF.test(s)) return { kind: 'print', pdf: true }
  if (CHECK_DATA.test(s)) return { kind: 'check' }
  const column = findColumn(request, headers)
  const col = column ? { column } : {}

  // ---- charts and summary tables (they need their own words; they come first because "make a chart of the dates" would
  // otherwise look like "make ... dates" = a number format)
  const raw = tidyKeepCase(request)
  const help = parseHelper(raw, s) ?? parseHighlight(request, raw, s, headers)
  if (help) return help
  // a formula on every row is not a summary table, although it may say "total"
  const asked = parseChart(raw, s, headers) ?? (EVERY_ROW.test(s) ? null : parseSummary(raw, s, headers))
  if (asked) return asked

  // ---- Text to Columns
  if (/\btext to columns?\b/.test(s) || /\b(?:separated|delimited)\b.*\b(?:into|to)\s+(?:separate\s+)?columns?\b/.test(s) || /^put each\b.*\b(?:own|separate|different|individual) columns?\b/.test(s)
    || (/^(?:split|separate|break(?: up)?)\b/.test(s) && (/\bcolumns?\b|\bcells?\b|\btext\b|\bnames?\b/.test(s) || delimitersFrom(s)))) {
    const delimiters = delimitersFrom(s)
    return { kind: 'split', ...col, ...(delimiters ? { delimiters } : {}) }
  }

  // ---- Remove Duplicates
  if ((/^(?:remove|delete|drop|get rid of|eliminate|clear)\b.*\bduplicat/.test(s) && !/\bduplicate (?:spaces?|whitespace)\b/.test(s)) || /^(?:dedupe|de-?duplicate)\b/.test(s) || /^keep (?:only )?(?:the )?unique\b/.test(s)) {
    return { kind: 'dedupe', ...col }
  }

  // ---- text to numbers
  if (/\b(?:text|strings?) (?:to|into|as) (?:real )?(?:numbers?|numeric|dates?)\b/.test(s) || /\bnumbers? (?:stored|formatted|saved) as text\b/.test(s)
    || /^(?:convert|change|turn|make|fix)\b.*\b(?:to|into) (?:real )?numbers?$/.test(s) || /^(?:convert|make|fix)\b.*\bnumeric$/.test(s)) {
    return { kind: 'numbers', ...col }
  }

  // ---- number format: "format column C as currency", "show column D as a percentage"
  // (needs a column or a selection word, so "show the total in dollars" stays a question for the model)
  if (/^(?:format|make|set|change|convert|turn|show|display)\b/.test(s) && !/\b(?:bold|italic|upper|lower|capital|proper|title case)/.test(s)
    && (column || /\b(?:columns?|cells?|selection|selected|range)\b/.test(s))) {
    const hit = FORMATS.find(([re]) => re.test(s))
    if (hit && (/\b(?:as|to|into|in)\b/.test(s) || /^(?:format|make)\b/.test(s))) return { kind: 'format', ...col, format: hit[1] }
  }

  // ---- clean up text
  if (/^trim\b/.test(s) || /^(?:remove|delete|get rid of|strip|clean(?: up)?)\b.*\b(?:extra|leading|trailing|unnecessary|double|duplicate|stray)\b.*\bspaces?\b/.test(s)
    || /^(?:remove|delete|get rid of|strip)\b.*\bwhitespace\b/.test(s)) return { kind: 'clean', op: 'trim', ...col }
  if (/^(?:remove|delete|strip|get rid of|replace)\b.*\b(?:line ?breaks?|new ?lines?|carriage returns?|non-?printing|hidden characters)\b/.test(s)) return { kind: 'clean', op: 'clean', ...col }
  if (/^(?:capitali[sz]e|proper ?case)\b/.test(s) || (/^(?:make|change|convert|turn|set|put|transform|format)\b/.test(s) && /\b(?:proper ?case|title ?case|capitali[sz]ed|capitali[sz]e|first letters?)\b/.test(s))) return { kind: 'clean', op: 'proper', ...col }
  if (/^upper ?case\b/.test(s) || (/^(?:make|change|convert|turn|set|put|transform|format)\b/.test(s) && /\b(?:upper ?case|all caps|capital letters|capitals|in caps)\b/.test(s))) return { kind: 'clean', op: 'upper', ...col }
  if (/^lower ?case\b/.test(s) || (/^(?:make|change|convert|turn|set|put|transform|format)\b/.test(s) && /\b(?:lower ?case|small letters|all lower)\b/.test(s))) return { kind: 'clean', op: 'lower', ...col }

  // ---- empty rows
  if (/^(?:delete|remove|drop|get rid of|clear)\b.*\b(?:empty|blank)\s+(?:rows?|lines?)\b/.test(s)) return { kind: 'emptyRows' }

  // ---- sort
  if (/^sort\b/.test(s)) {
    const descending = /\b(?:desc(?:ending)?|z to a|z-a|largest to smallest|biggest to smallest|highest to lowest|newest to oldest|newest first|largest first|biggest first|highest first|reverse)\b/.test(s)
    return { kind: 'sort', ...col, descending }
  }

  // ---- freeze panes
  if (/^(?:freeze|lock|pin)\b/.test(s)) {
    const n = /\b(?:first|top)\s+(\d+)\s+rows?\b/.exec(s)
    const rows = n ? Number(n[1]) : /\b(?:top|first|header|heading|title)\b.*\brow|\bheaders?\b|\bheadings?\b|\brows?\b|\bpanes?\b/.test(s) ? 1 : 0
    const nc = /\b(?:first|left)\s+(\d+)\s+columns?\b/.exec(s)
    const cols = nc ? Number(nc[1]) : /\b(?:first|left|leftmost)\b.*\bcolumn/.test(s) ? 1 : 0
    const frozenRows = /\bcolumn/.test(s) && !/\brow/.test(s) && !/\bheader|\bpanes?\b/.test(s) ? 0 : rows
    return frozenRows > 0 || cols > 0 ? { kind: 'freeze', rows: frozenRows, cols } : null
  }
  if (/^(?:unfreeze|un-freeze|unlock)\b/.test(s) || /^(?:remove|clear|turn off|cancel)\b.*\bfreez/.test(s)) return { kind: 'freeze', rows: 0, cols: 0 }

  // ---- column widths
  if (/^(?:auto-?\s?fit|auto-?\s?size|resize|fit|widen|adjust)\b/.test(s) && /\bcolumns?\b|\bwidths?\b/.test(s)) return { kind: 'autofit' }
  if (/^make\b.*\bcolumns?\b.*\b(?:fit|wide enough|the right width|wider)\b/.test(s)) return { kind: 'autofit' }

  // ---- bold
  if (/^(?:make|set|format|turn|put)\b.*\b(?:header|headers|header row|top row|first row|title row|headings?)\b.*\bbold\b/.test(s) || /^bold\b.*\b(?:header|headers|top row|first row|headings?)\b/.test(s)) return { kind: 'bold', target: 'header' }
  if (/^(?:make|set|format)\b.*\bcolumns?\b.*\bbold\b/.test(s) || /^bold\b.*\bcolumns?\b/.test(s)) return { kind: 'bold', target: 'column', ...col }

  // ---- filters
  if (/^(?:add|turn on|enable|apply|create|show|put)\b.*\bfilters?\b/.test(s)) return { kind: 'filter', on: true }
  if (/^(?:remove|turn off|disable|clear|delete|hide)\b.*\bfilters?\b/.test(s)) return { kind: 'filter', on: false }

  return null
}
